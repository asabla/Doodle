package storage

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func TestPassageUsesSelectedOccurrenceAfterReopen(t *testing.T) {
	p, source, dir := sourceProject(t)
	asset := acquire(t, p, source, "log", "Å sea\r\nsea\n")
	acquire(t, p, source, "new", "sea differs")
	closeProject(t, p)

	reopened, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, reopened)

	index := reopened.Index()
	locator := research.TextLocator{Version: 1, Project: source.Project, ID: source.ID, Original: asset.Version.ID, Digest: asset.Digest, Start: 8, End: 11}

	got, err := index.Passage(t.Context(), locator)
	if err != nil || got.Locator != locator || got.Before != "Å sea\r\n" || got.Quote != "sea" || got.After != "\n" || got.Origin != "log" {
		t.Fatalf("%+v %v", got, err)
	}

	if err := os.Remove(filepath.Join(dir, "blobs", asset.Digest)); err != nil {
		t.Fatal(err)
	}

	if got, err := index.Passage(t.Context(), locator); err == nil || got != (research.Passage{}) {
		t.Fatal("missing version resolved")
	}
}

func TestPassageRejectsMismatchedIdentityAndRange(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	a := acquire(t, p, source, "log", "Å sea")
	other := apply(t, p, newRecord(source.Project, research.Source, "other"))
	same := acquire(t, p, other.Ref, "copy", "Å sea")
	index := p.Index()

	l := research.TextLocator{Version: 1, Project: source.Project, ID: source.ID, Original: a.Version.ID, Digest: a.Digest, Start: 3, End: 6}
	for _, change := range []func(*research.TextLocator){
		func(q *research.TextLocator) { q.Project = "wrong" },
		func(q *research.TextLocator) { q.Original = same.Version.ID },
		func(q *research.TextLocator) {
			q.Digest = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
		},
		func(q *research.TextLocator) { q.Version = 2 },
		func(q *research.TextLocator) { q.Start = 1 },
		func(q *research.TextLocator) { q.End = 7 },
		func(q *research.TextLocator) { q.Start = 6 },
	} {
		q := l
		change(&q)

		if got, err := index.Passage(t.Context(), q); err == nil || got != (research.Passage{}) {
			t.Fatalf("unexpected result for %+v", q)
		}
	}

	apply(t, p, research.Command{Actor: "reviewer", Operation: "archive", Key: "archive", Target: source, Expected: 1})

	if _, err := index.Passage(t.Context(), l); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}
