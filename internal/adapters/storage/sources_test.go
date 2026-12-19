package storage

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func listSources(t *testing.T, index *Index, q research.SourceQuery) research.SourcePage {
	t.Helper()

	page, err := index.Sources(t.Context(), q)
	if err != nil {
		t.Fatal(err)
	}

	return page
}

func TestSourceVersions(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	index := p.Index()
	q := research.SourceQuery{Project: source.Project, Limit: 20}

	if page := listSources(t, index, q); page.Total != 0 || page.Items == nil {
		t.Fatal(page)
	}

	old := acquire(t, p, source, "Åland/%_report.txt", "same")
	latest := acquire(t, p, source, "changed.bin", "\x00")
	other := apply(t, p, newRecord(q.Project, research.Source, "independent"))
	copyOfOld := acquire(t, p, other.Ref, "copy.txt", "same")
	run := Process{Inputs: []research.Ref{latest.Version}, Parser: "demo", ParserVersion: "1", Status: "complete"}

	if _, err := p.Derive(t.Context(), source, run, time.Unix(78, 0), 4, strings.NewReader("text")); err != nil {
		t.Fatal(err)
	}

	page := listSources(t, index, q)
	if page.Total != 2 || len(page.Items) != 2 || page.Items[0].Version != copyOfOld.Version.ID || page.Items[1].Version != latest.Version.ID || page.Items[1].Earlier {
		t.Fatal(page)
	}

	q.Name = "%_"
	if got := listSources(t, index, q); got.Total != 0 {
		t.Fatal(got)
	}

	q.History = true

	want := research.SourceVersion{
		Source: source.ID, Version: old.Version.ID, Origin: old.Origin, Earlier: true,
		Captured: old.At, Size: old.Size, Digest: copyOfOld.Digest,
	}

	got := listSources(t, index, q)
	if got.Total != 1 || len(got.Items) != 1 || got.Items[0] != want {
		t.Fatal(got)
	}

	if index.cache != nil {
		t.Fatal("listing sources populated the text index")
	}
}

func TestSourcePageChanges(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	index := p.Index()
	q := research.SourceQuery{Project: source.Project, History: true, Limit: 1}
	first := acquire(t, p, source, "one", "first")
	acquire(t, p, source, "two", "second")
	q.Cursor = listSources(t, index, q).Next
	apply(t, p, newRecord(q.Project, research.Note, "independent"))

	page := listSources(t, index, q)
	if page.Total != 2 || page.Next != "" || len(page.Items) != 1 || page.Items[0].Version != first.Version.ID {
		t.Fatal(page)
	}

	changed := q
	changed.Name = "one"
	expectStaleSources(t, index, changed)

	changed = q
	changed.History = false
	expectStaleSources(t, index, changed)
	expectStaleSources(t, p.Index(), q)
	acquire(t, p, source, "three", "third")
	expectStaleSources(t, index, q)

	q.Cursor = ""
	q.Cursor = listSources(t, index, q).Next
	apply(t, p, research.Command{Actor: "reviewer", Operation: "archive", Key: "archive", Target: source, Expected: 1})
	expectStaleSources(t, index, q)

	q.Cursor = ""
	if got := listSources(t, index, q); got.Total != 0 || len(got.Items) != 0 {
		t.Fatal(got)
	}
}

func expectStaleSources(t *testing.T, index *Index, q research.SourceQuery) {
	t.Helper()

	if _, err := index.Sources(t.Context(), q); !errors.Is(err, research.ErrCursor) {
		t.Fatal(err)
	}
}
