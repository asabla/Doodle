package storage

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

const withoutProgress = `DROP INDEX question_queue;
ALTER TABLE research_records DROP COLUMN question_reason;
ALTER TABLE research_records DROP COLUMN question_state;`

func TestUpgradeEightKeepsQuestionHistory(t *testing.T) {
	p, source, dir := sourceProject(t)
	cmd := newRecord(source.Project, research.Question, "first")
	// The receipt and snapshot use the previous format, independent of
	// today's encoder. Opening the project must not invent a review event.
	request := `{"Actor":"reviewer","Key":"first","Operation":"create","Target":{"Project":"` + source.Project + `"},"Kind":"question","Text":"North Sound"}`
	snapshot := `{"Ref":{"Project":"` + source.Project + `","ID":"q1"},"Kind":"question","Text":"North Sound","Revision":1}`

	if _, err := p.db.Exec(withoutProgress + `
	  INSERT INTO research_records(id,kind,body,revision,archived) VALUES('q1','question','North Sound',1,0);
	  PRAGMA user_version=8;`); err != nil {
		t.Fatal(err)
	}

	if _, err := p.db.Exec(`INSERT INTO research_changes(actor,operation,request_key,request,record_id,revision,snapshot,changed_at)
	VALUES ('reviewer','create','first',?,'q1',1,?,'2026-01-01T00:00:00Z')`, []byte(request), []byte(snapshot)); err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)

	if _, err := Open(dir, true); !errors.Is(err, ErrUpgrade) {
		t.Fatal(err)
	}

	next, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, next)

	want := research.Record{Ref: research.Ref{Project: source.Project, ID: "q1"}, Kind: research.Question, Text: "North Sound", Revision: 1, Progress: research.Progress{State: "open"}}
	if got, err := next.Record(t.Context(), want.Ref); err != nil || got != want {
		t.Fatal(got, err)
	}

	if got := apply(t, next, cmd); got != want {
		t.Fatal(got)
	}

	log, err := next.Changes(t.Context(), source.Project, 1, 10)
	if err != nil || len(log) != 1 || log[0].Record != want {
		t.Fatal(log, err)
	}

	var saved []byte
	if err := next.db.QueryRow("SELECT snapshot FROM research_changes WHERE record_id='q1'").Scan(&saved); err != nil || string(saved) != snapshot {
		t.Fatal(err)
	}

	checkQuestionBackup(t, dir, snapshot)
}

func checkQuestionBackup(t *testing.T, dir, snapshot string) {
	t.Helper()

	var saved []byte

	backups, err := filepath.Glob(filepath.Join(dir, "before-v8-*.sqlite"))
	if err != nil || len(backups) != 1 {
		t.Fatal(backups, err)
	}

	backup, err := connect(backups[0])
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = backup.Close() }()

	checkTables(t, backup, 8)

	if err := backup.QueryRow("SELECT snapshot FROM research_changes WHERE record_id='q1'").Scan(&saved); err != nil || string(saved) != snapshot {
		t.Fatal(err)
	}
}

func TestQuestionDecisions(t *testing.T) {
	p, source, dir := sourceProject(t)

	first := apply(t, p, newRecord(source.Project, research.Question, "when"))
	if first.Progress.State != "open" {
		t.Fatal(first)
	}

	review := research.Command{Operation: "review", Actor: "reviewer", Key: "defer", Target: first.Ref, Expected: 1, Decision: research.Progress{State: "deferred", Reason: "Waiting for log"}}
	later := apply(t, p, review)
	resolve := review
	resolve.Key = "finish"

	resolve.Decision = research.Progress{State: "resolved", Reason: "Checked the clock"}
	if _, err := p.Mutate(t.Context(), resolve, time.Now()); !errors.Is(err, research.Conflict{Current: 2}) {
		t.Fatal(err)
	}

	resolve.Expected = 2

	done := apply(t, p, resolve)
	if later.Progress != review.Decision || done.Text != first.Text || done.Progress != resolve.Decision || done.Revision != 3 {
		t.Fatal(later, done)
	}

	reopen := review
	reopen.Key = "again"
	reopen.Expected = 3
	reopen.Decision = research.Progress{State: "reopened"}
	active := apply(t, p, reopen)
	closeProject(t, p)
	checkReviewRecovery(t, dir, resolve, done, active)
}

func checkReviewRecovery(t *testing.T, dir string, resolve research.Command, done, active research.Record) {
	t.Helper()

	next, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, next)

	got, err := next.Record(t.Context(), active.Ref)
	if err != nil || got != active || got.Progress != (research.Progress{State: "reopened"}) || got.Revision != 4 {
		t.Fatal(got, err)
	}

	if apply(t, next, resolve) != done {
		t.Fatal("lost original receipt")
	}

	resolve.Decision.Reason = "Different"
	if _, err := next.Mutate(t.Context(), resolve, time.Now()); !errors.Is(err, research.ErrKeyReuse) {
		t.Fatal(err)
	}

	log, err := next.Changes(t.Context(), active.Ref.Project, 1, 10)
	if err != nil || len(log) != 4 || log[2].Record != done || log[3].Record != active {
		t.Fatal(log, err)
	}
}

func TestReviewRollback(t *testing.T) {
	p := scratch(t)

	q := apply(t, p, newRecord(inspect(t, p).ID, research.Question, "why"))
	if _, err := p.db.Exec(`CREATE TRIGGER stop_review BEFORE INSERT ON research_changes BEGIN SELECT RAISE(ABORT,'fail'); END`); err != nil {
		t.Fatal(err)
	}

	cmd := research.Command{Operation: "review", Actor: "reviewer", Key: "finish", Target: q.Ref, Expected: 1, Decision: research.Progress{State: "resolved"}}
	if _, err := p.Mutate(t.Context(), cmd, time.Now()); err == nil {
		t.Fatal("missing failure")
	}

	if got, err := p.Record(t.Context(), q.Ref); err != nil || got != q {
		t.Fatal(got, err)
	}
}
