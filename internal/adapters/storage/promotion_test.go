package storage

import (
	"errors"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func TestPromoteCanvasLine(t *testing.T) {
	p, source, dir := sourceProject(t)
	asset := acquire(t, p, source, "log", "Clock")
	note := apply(t, p, newRecord(source.Project, research.Note, "note"))
	board := boardEdit(source.Project, note.Ref.ID)
	board.Document.Items[2] = research.Placement{ID: "clock", Kind: "passage", Width: 180, Height: 120, Locator: &research.TextLocator{Version: 1, Project: source.Project, ID: source.ID, Original: asset.Version.ID, Digest: asset.Digest, Start: 1, End: 4}}

	board.Document.Edges = append(board.Document.Edges, research.Connector{ID: "direct", From: "card", To: "clock", Label: "visual"})
	if _, err := p.SaveCanvas(t.Context(), board); err != nil {
		t.Fatal(err)
	}

	c := newRecord(source.Project, research.Relationship, "share")
	c.Origin = research.CanvasLine{Board: board.ID, Edge: "direct", Revision: 1}
	c.From, c.To, c.Text = note.Ref, source, "mentions"
	bad := c
	bad.Origin.Edge = "link"
	rejectPromotion(t, p, bad, research.ErrInvalid)
	bad = c
	bad.From, bad.To = c.To, c.From
	rejectPromotion(t, p, bad, research.ErrInvalid)

	shared := apply(t, p, c)
	bad = c
	bad.Origin.Revision++
	rejectPromotion(t, p, bad, research.ErrKeyReuse)

	board.Key, board.Expected = "remove", 1

	board.Document.Edges = []research.Connector{}
	if _, err := p.SaveCanvas(t.Context(), board); err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)

	next, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, next)

	if got := apply(t, next, c); got != shared || got.Text != "mentions" {
		t.Fatal(got)
	}

	c.Key = "another"
	rejectPromotion(t, next, c, research.Conflict{Current: 2})
	c.Origin.Revision = 2
	rejectPromotion(t, next, c, research.ErrInvalid)

	got, err := next.Backlinks(t.Context(), source, "", false)
	if err != nil || len(got) != 1 || got[0] != shared {
		t.Fatal(got, err)
	}
}

func rejectPromotion(t *testing.T, p *Project, c research.Command, want error) {
	t.Helper()

	if _, err := p.Mutate(t.Context(), c, time.Unix(42, 0)); !errors.Is(err, want) {
		t.Fatalf("got %v, want %v", err, want)
	}
}

func TestPromotionRejectsArchivedNote(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	first := apply(t, p, newRecord(source.Project, research.Note, "a"))
	last := apply(t, p, newRecord(source.Project, research.Note, "b"))
	board := boardEdit(source.Project, first.Ref.ID)
	board.Document.Items[2] = research.Placement{ID: "clock", Kind: "note", Note: last.Ref.ID, Width: 120, Height: 60}

	board.Document.Edges[0].From = "card"
	if _, err := p.SaveCanvas(t.Context(), board); err != nil {
		t.Fatal(err)
	}

	apply(t, p, research.Command{Actor: "cli", Key: "archive", Operation: "archive", Target: last.Ref, Expected: 1})

	c := newRecord(source.Project, research.Relationship, "share")
	c.Origin = research.CanvasLine{Board: board.ID, Edge: "link", Revision: 1}
	c.From, c.To = first.Ref, last.Ref
	rejectPromotion(t, p, c, research.ErrArchived)
}
