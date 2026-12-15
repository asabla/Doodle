package storage

import (
	"errors"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func boardEdit(project, note string) research.CanvasEdit {
	return research.CanvasEdit{Project: project, ID: "timeline", Key: "first", Document: research.Canvas{
		Title: "Timeline",
		Items: []research.Placement{
			{ID: "frame", Kind: "section", Text: "Ship", X: -500, Y: 100, Width: 500, Height: 400},
			{ID: "card", Kind: "note", Note: note, Parent: "frame", X: -400, Y: 200, Width: 200, Height: 120},
			{ID: "clock", Kind: "text", Text: "UTC", X: 60, Y: 160, Width: 180, Height: 120},
		}, Edges: []research.Connector{{ID: "link", From: "frame", To: "clock", Label: "check time"}},
	}}
}

func TestCanvasRecovery(t *testing.T) {
	p, source, dir := sourceProject(t)
	note := apply(t, p, newRecord(source.Project, research.Note, "note"))
	edit := boardEdit(source.Project, note.Ref.ID)
	ref := research.Ref{Project: source.Project, ID: edit.ID}

	first, err := p.SaveCanvas(t.Context(), edit)
	if err != nil || first.Revision != 1 {
		t.Fatal(err)
	}

	edit = boardEdit(source.Project, note.Ref.ID)
	edit.Document.Title = "Methods"
	edit.Document.Items[0].X += 100
	edit.Document.Items[1].X += 100
	edit.Document.Edges[0].Label = "same minute"
	edit.Key, edit.Expected = "move", 1
	failSave(t, p, edit, first)

	moved, err := p.SaveCanvas(t.Context(), edit)
	if err != nil || moved.Revision != 2 {
		t.Fatal(err)
	}

	closeProject(t, p)

	next, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, next)

	if retry, err := next.SaveCanvas(t.Context(), edit); err != nil || !reflect.DeepEqual(retry, moved) {
		t.Fatal(retry, err)
	}

	if got, err := next.Canvas(t.Context(), ref, 0); err != nil || !reflect.DeepEqual(got, moved) {
		t.Fatal(got, err)
	}

	if list, err := next.Canvases(t.Context(), source.Project, ""); err != nil || len(list) != 1 || list[0].Title != "Methods" {
		t.Fatal(list, err)
	}

	undoBoard(t, next, ref, note.Ref, first, edit)
}

func failSave(t *testing.T, p *Project, edit research.CanvasEdit, first research.CanvasRevision) {
	t.Helper()

	if _, err := p.db.Exec("CREATE TRIGGER stop_save AFTER INSERT ON canvas_revisions BEGIN SELECT RAISE(ABORT,'interrupted'); END"); err != nil {
		t.Fatal(err)
	}

	if _, err := p.SaveCanvas(t.Context(), edit); err == nil {
		t.Fatal("commit succeeded")
	}

	if _, err := p.db.Exec("DROP TRIGGER stop_save"); err != nil {
		t.Fatal(err)
	}

	got, err := p.Canvas(t.Context(), research.Ref{Project: edit.Project, ID: edit.ID}, 0)
	if err != nil || !reflect.DeepEqual(got, first) {
		t.Fatal(got, err)
	}
}

func undoBoard(t *testing.T, p *Project, ref, note research.Ref, first research.CanvasRevision, edit research.CanvasEdit) {
	t.Helper()
	apply(t, p, research.Command{Actor: "cli", Key: "edit", Operation: "edit", Target: note, Expected: 1, Text: "Changed elsewhere"})

	old, err := p.Canvas(t.Context(), ref, 1)
	if err != nil || !reflect.DeepEqual(old, first) {
		t.Fatal(err)
	}

	undo := research.CanvasEdit{Project: ref.Project, ID: ref.ID, Expected: 2, Key: "undo", Document: old.Document}
	if restored, err := p.SaveCanvas(t.Context(), undo); err != nil || restored.Revision != 3 {
		t.Fatal(err)
	}

	if got, err := p.Record(t.Context(), note); err != nil || got.Text != "Changed elsewhere" {
		t.Fatal(got, err)
	}

	if saved, err := p.SaveCanvas(t.Context(), edit); err != nil || saved.Revision != 2 {
		t.Fatal(err)
	}

	edit.Document.Title = "changed"
	if _, err := p.SaveCanvas(t.Context(), edit); !errors.Is(err, research.ErrKeyReuse) {
		t.Fatal(err)
	}

	edit.Key = "stale"
	if _, err := p.SaveCanvas(t.Context(), edit); !errors.Is(err, research.Conflict{Current: 3}) {
		t.Fatal(err)
	}
}

func TestCanvasTargets(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	asset := acquire(t, p, source, "log", "North Sound")

	e := boardEdit(source.Project, source.ID)
	if _, err := p.SaveCanvas(t.Context(), e); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}

	l := research.TextLocator{Version: 1, Project: source.Project, ID: "other", Original: asset.Version.ID, Digest: asset.Digest, Start: 0, End: 5}

	e.Document.Items[1] = research.Placement{ID: "card", Kind: "passage", Locator: &l, Width: 180, Height: 90}
	if _, err := p.SaveCanvas(t.Context(), e); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}

	l.ID = source.ID

	if _, err := p.SaveCanvas(t.Context(), e); err != nil {
		t.Fatal(err)
	}

	if _, err := p.db.Exec("UPDATE canvas_revisions SET document=x'7B7D'"); err != nil {
		t.Fatal(err)
	}

	if _, err := p.Canvas(t.Context(), research.Ref{Project: e.Project, ID: e.ID}, 0); err == nil {
		t.Fatal("damaged document read")
	}
}

func TestUpgradeSixKeepsNotes(t *testing.T) {
	p, source, dir := sourceProject(t)

	note := apply(t, p, newRecord(source.Project, research.Note, "note"))
	if _, err := p.db.Exec("DROP TABLE canvas_revisions; PRAGMA user_version=6"); err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)

	if _, err := Open(dir, true); !errors.Is(err, ErrUpgrade) {
		t.Fatal(err)
	}

	opened, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, opened)

	if got, err := opened.Record(t.Context(), note.Ref); err != nil || got != note {
		t.Fatal(got, err)
	}

	backups, err := filepath.Glob(filepath.Join(dir, "before-v6-*.sqlite"))
	if err != nil || len(backups) != 1 {
		t.Fatal(backups, err)
	}

	backup, err := connect(backups[0])
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = backup.Close() }()

	checkTables(t, backup, 6)

	if got, err := lookup(backup, note.Ref); err != nil || got != note {
		t.Fatal(got, err)
	}
}

func TestOnlyOneCanvasWriterWins(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	note := apply(t, p, newRecord(source.Project, research.Note, "shared"))
	done := make(chan error, 2)

	for _, key := range []string{"left", "right"} {
		go func() {
			edit := boardEdit(source.Project, note.Ref.ID)
			edit.Key = key
			edit.Document.Title = key

			_, err := p.SaveCanvas(t.Context(), edit)
			done <- err
		}()
	}

	a, b := <-done, <-done
	if a == nil {
		a, b = b, a
	}

	if !errors.Is(a, research.Conflict{Current: 1}) || b != nil {
		t.Fatal(a, b)
	}
}
