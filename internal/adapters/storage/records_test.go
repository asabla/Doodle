package storage

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func newRecord(project string, kind research.Kind, key string) research.Command {
	return research.Command{Operation: "create", Actor: "reviewer", Key: key, Target: research.Ref{Project: project}, Kind: kind, Text: "North Sound"}
}

func apply(t *testing.T, p *Project, cmd research.Command) research.Record {
	t.Helper()

	r, err := p.Mutate(t.Context(), cmd, time.Unix(42, 0))
	if err != nil {
		t.Fatal(err)
	}

	return r
}

func TestReceiptSurvivesReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "project")

	p, err := Create(path, "Fieldwork")
	if err != nil {
		t.Fatal(err)
	}

	create := newRecord(inspect(t, p).ID, research.Note, "create-1")
	first := apply(t, p, create)
	closeProject(t, p)

	p, err = Open(path, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	edit := research.Command{Actor: "reviewer", Operation: "edit", Key: "edit-1", Target: first.Ref, Expected: 1, Text: "Revised"}

	updated := apply(t, p, edit)
	if got := apply(t, p, create); got != first {
		t.Fatal("retried create returned current revision", got)
	}

	if got := apply(t, p, edit); got != updated {
		t.Fatal("retried edit changed the result", got)
	}

	create.Text = "different"
	if _, err := p.Mutate(t.Context(), create, time.Now()); !errors.Is(err, research.ErrKeyReuse) {
		t.Fatal(err)
	}

	events, err := p.Changes(t.Context(), first.Ref.Project, 0, 100)
	if err != nil || len(events) != 2 {
		t.Fatal(events, err)
	}

	if events[0].Record != first || events[0].Actor != "reviewer" || events[0].At.Unix() != 42 || events[1].Record != updated {
		t.Fatal(events)
	}

	page, err := p.Changes(t.Context(), first.Ref.Project, events[0].Sequence, 1)
	if err != nil || len(page) != 1 || page[0] != events[1] {
		t.Fatal(page, err)
	}
}

func scratch(t *testing.T) *Project {
	t.Helper()

	p, err := Temporary("North")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { closeProject(t, p) })

	return p
}

func TestSharedNote(t *testing.T) {
	p := scratch(t)
	first := apply(t, p, newRecord(inspect(t, p).ID, research.Note, "new"))
	left, right := first.Ref, first.Ref
	clone := apply(t, p, research.Command{Actor: "reviewer", Key: "copy", Operation: "copy", Target: left, Expected: 1})
	results := make(chan error, 2)

	for _, actor := range []string{"left", "right"} {
		go func() {
			cmd := research.Command{Actor: actor, Key: "edit", Operation: "edit", Target: first.Ref, Expected: 1, Text: actor}

			_, err := p.Mutate(t.Context(), cmd, time.Unix(50, 0))
			results <- err
		}()
	}

	a, b := <-results, <-results
	if a == nil {
		a, b = b, a
	}

	var conflict research.Conflict
	if b != nil || !errors.As(a, &conflict) || conflict.Current != 2 {
		t.Fatalf("expected one winner and one conflict, got %v and %v", a, b)
	}

	got, err := p.Record(t.Context(), left)
	if err != nil || got.Revision != 2 || got.Text == first.Text {
		t.Fatal(got, err)
	}

	if r, err := p.Record(t.Context(), right); err != nil || r != got {
		t.Fatal(r, err)
	}

	if r, err := p.Record(t.Context(), clone.Ref); err != nil || r.Text != first.Text || r.Ref == left {
		t.Fatal(r, err)
	}
}

func TestEventFailureRollsBack(t *testing.T) {
	p := scratch(t)
	cmd := newRecord(inspect(t, p).ID, research.Source, "first")

	_, err := p.db.Exec("CREATE TRIGGER reject_event BEFORE INSERT ON research_changes BEGIN SELECT RAISE(ABORT,'fail'); END")
	if err != nil {
		t.Fatal(err)
	}

	if _, err := p.Mutate(t.Context(), cmd, time.Now()); err == nil {
		t.Fatal("unexpected success")
	}

	list, err := p.ListRecords(t.Context(), cmd.Target.Project, RecordFilter{Limit: 10})
	if err != nil || len(list) != 0 {
		t.Fatal("record survived event rollback", list, err)
	}

	if _, err := p.db.Exec("DROP TRIGGER reject_event"); err != nil {
		t.Fatal(err)
	}

	apply(t, p, cmd)
}

func TestBacklinks(t *testing.T) {
	p := scratch(t)
	id := inspect(t, p).ID
	q := apply(t, p, newRecord(id, research.Question, "a"))
	s := apply(t, p, newRecord(id, research.Source, "b"))
	link := newRecord(id, research.Relationship, "c")
	link.From, link.To, link.Text = q.Ref, s.Ref, "challenges"
	apply(t, p, link)

	note := newRecord(id, research.Annotation, "d")
	note.To = s.Ref
	apply(t, p, note)

	page := RecordFilter{Incoming: s.Ref.ID, Limit: 1}

	first, err := p.ListRecords(t.Context(), id, page)
	if err != nil || len(first) != 1 {
		t.Fatal(first, err)
	}

	page.After = first[0].Ref.ID

	next, err := p.ListRecords(t.Context(), id, page)
	if err != nil || len(next) != 1 || next[0].Kind == first[0].Kind {
		t.Fatal(next, err)
	}

	page = RecordFilter{Incoming: q.Ref.ID, Limit: 10}
	if rows, err := p.ListRecords(t.Context(), id, page); err != nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}

	link.Key = "foreign"

	link.To.Project = "elsewhere"
	if _, err := p.Mutate(t.Context(), link, time.Now()); !errors.Is(err, research.ErrInvalid) {
		t.Fatal(err)
	}

	link.To = research.Ref{Project: id, ID: "missing"}
	if _, err := p.Mutate(t.Context(), link, time.Now()); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}

func TestArchiveRestore(t *testing.T) {
	p := scratch(t)

	id := inspect(t, p).ID
	for _, kind := range []research.Kind{research.Tag, research.Collection} {
		first := apply(t, p, newRecord(id, kind, string(kind)))
		cmd := research.Command{Actor: "reviewer", Operation: "archive", Key: string(kind), Target: first.Ref, Expected: 1}

		inactive := apply(t, p, cmd)
		if !inactive.Archived || inactive.Revision != 2 {
			t.Fatal(inactive)
		}

		if got, err := p.ListRecords(t.Context(), id, RecordFilter{Kind: kind, Limit: 1}); err != nil || len(got) != 0 {
			t.Fatal(got, err)
		}

		cmd.Operation = "restore"
		cmd.Expected = 2

		active := apply(t, p, cmd)
		if active.Archived || active.Ref != first.Ref || active.Revision != 3 {
			t.Fatal(active)
		}
	}
}
