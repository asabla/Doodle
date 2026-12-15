package storage

import (
	"crypto/sha256"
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
	if _, err := p.db.Exec(withoutProgress + "DROP TABLE canvas_revisions; PRAGMA user_version=6"); err != nil {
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

	row := backup.QueryRow("SELECT "+baseColumns+",'','' FROM research_records WHERE id=?", note.Ref.ID)
	if got, err := scanRecord(row, note.Ref.Project); err != nil || got != note {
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

func TestUpgradeSevenKeepsCanvas(t *testing.T) {
	p, source, dir := sourceProject(t)
	note := apply(t, p, newRecord(source.Project, research.Note, "ship"))
	edit := boardEdit(source.Project, note.Ref.ID)
	first := research.CanvasRevision{ID: edit.ID, Revision: 1, Document: edit.Document}
	// Freeze the format 7 bytes independently of the current JSON encoder.
	// A field-order change would invalidate the existing retry digest.
	data := []byte(`{"title":"Timeline","items":[{"id":"frame","kind":"section","x":-500,"y":100,"width":500,"height":400,"text":"Ship"},{"id":"card","kind":"note","x":-400,"y":200,"width":200,"height":120,"parent":"frame","noteId":"` + note.Ref.ID + `"},{"id":"clock","kind":"text","x":60,"y":160,"width":180,"height":120,"text":"UTC"}],"edges":[{"id":"link","from":"frame","to":"clock","label":"check time"}]}`)

	digest := sha256.Sum256(data)
	if _, err := p.db.Exec("INSERT INTO canvas_revisions VALUES('timeline',1,'first','Timeline',?,?)", data, digest[:]); err != nil {
		t.Fatal(err)
	}

	if _, err := p.db.Exec(withoutProgress + "PRAGMA user_version=7"); err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)

	if _, err := Open(dir, true); !errors.Is(err, ErrUpgrade) {
		t.Fatal(err)
	}

	upgraded, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}

	ref := research.Ref{Project: source.Project, ID: edit.ID}
	if replay, err := upgraded.SaveCanvas(t.Context(), edit); err != nil || !reflect.DeepEqual(replay, first) {
		t.Fatal(replay, err)
	}

	edit.Expected, edit.Key = 1, "draw"
	edit.Document.Items = append(edit.Document.Items,
		research.Placement{ID: "line", Kind: "stroke", Parent: "frame", X: -240, Width: 120, Height: 90, Points: []research.InkPoint{{X: 0, Y: 10000}, {X: 10000, Y: 0}}},
		research.Placement{ID: "shape", Kind: "shape", Width: 90, Height: 90, Shape: "diamond"})
	edit.Document.Edges = append(edit.Document.Edges, research.Connector{ID: "next", From: "line", To: "shape"})

	second, err := upgraded.SaveCanvas(t.Context(), edit)
	if err != nil {
		t.Fatal(err)
	}

	closeProject(t, upgraded)

	next, err := Open(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, next)

	for _, want := range []research.CanvasRevision{first, second} {
		if got, err := next.Canvas(t.Context(), ref, want.Revision); err != nil || !reflect.DeepEqual(got, want) {
			t.Fatal(got, err)
		}
	}

	backups, err := filepath.Glob(filepath.Join(dir, "before-v7-*.sqlite"))
	if err != nil || len(backups) != 1 {
		t.Fatal(backups, err)
	}

	checkCanvasBackup(t, backups[0], edit.ID)
}

func checkCanvasBackup(t *testing.T, path, id string) {
	t.Helper()

	db, err := connect(path)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = db.Close() }()

	var revision, version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 7 {
		t.Fatal(version, err)
	}

	if err := db.QueryRow("SELECT MAX(revision) FROM canvas_revisions WHERE canvas_id=?", id).Scan(&revision); err != nil || revision != 1 {
		t.Fatal(revision, err)
	}
}
