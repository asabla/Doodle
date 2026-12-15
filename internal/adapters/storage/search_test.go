package storage

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func find(t *testing.T, index *Index, q research.Search) research.Results {
	t.Helper()

	got, err := index.Search(t.Context(), q)
	if err != nil {
		t.Fatal(err)
	}

	return got
}

func TestSearchOriginal(t *testing.T) {
	p, source, dir := sourceProject(t)
	defer closeProject(t, p)

	data, err := os.ReadFile("../../../testdata/north-sound/inputs/vessel-log.txt")
	if err != nil {
		t.Fatal(err)
	}

	log := acquire(t, p, source, "log", string(data))
	q := research.Search{Project: source.Project, Phrase: "Port engine started.", Limit: 5}
	index := p.Index()

	result := find(t, index, q)
	if result.Total != 1 || result.Incomplete != 0 || result.Indexed != 2 {
		t.Fatal(result)
	}

	hit := result.Matches[0]
	if hit.Start != 98 || hit.End != 118 || hit.Version != log.Version.ID || hit.Digest != log.Digest || hit.Origin != "log" {
		t.Fatal(hit)
	}

	acquire(t, p, source, "updated", "Changed")

	if got := find(t, index, q); got.Total != 0 || got.Incomplete != 0 {
		t.Fatal(got)
	}

	q.History = true
	if got := find(t, index, q); got.Total != 1 || got.Matches[0] != hit {
		t.Fatal(got)
	}

	checkMissingBlob(t, dir, log.Digest, index, q)
}

func checkMissingBlob(t *testing.T, dir, digest string, index *Index, q research.Search) {
	t.Helper()

	if err := os.Remove(filepath.Join(dir, "blobs", digest)); err != nil {
		t.Fatal(err)
	}

	q.Rebuild = true
	if got := find(t, index, q); got.Total != 0 || got.Incomplete != 1 || got.Gaps[0].Reason != "failed" {
		t.Fatal(got)
	}
}

func TestIndexCoverageAndArchive(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	index := p.Index()

	q := research.Search{Project: source.Project, Phrase: "North Sound", Limit: 10}
	if got := find(t, index, q); got.Total != 1 || got.Gaps[0].Reason != "pending" {
		t.Fatal(got)
	}

	acquire(t, p, source, "image", "a\x00b")
	apply(t, p, newRecord(q.Project, research.Question, "question"))

	got := find(t, index, q)
	if got.Total != 2 || got.Incomplete != 1 || got.Gaps[0].Reason != "unsupported" {
		t.Fatal(got)
	}

	q.Rebuild = true
	if again := find(t, index, q); !reflect.DeepEqual(got, again) {
		t.Fatal(again)
	}

	apply(t, p, research.Command{Actor: "reviewer", Operation: "archive", Key: "archive", Target: source, Expected: 1})

	q.Rebuild = false
	if got := find(t, index, q); got.Total != 1 || got.Incomplete != 0 || got.Matches[0].Kind != research.Question {
		t.Fatal(got)
	}

	q.Project = "another"
	if _, err := index.Search(t.Context(), q); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}

func TestSearchCursor(t *testing.T) {
	p := scratch(t)
	id := inspect(t, p).ID
	index := p.Index()
	first := newRecord(id, research.Note, "a")
	first.Text = "Åsa Åsa"
	note := apply(t, p, first)
	first.Key = "b"
	first.Text = "Åsa"
	apply(t, p, first)

	q := research.Search{Project: id, Phrase: "Åsa", Limit: 1}

	result := find(t, index, q)
	if result.Next == "" || result.Matches[0].Count != 2 || result.Matches[0].ID != note.Ref.ID {
		t.Fatal(result)
	}

	q.Cursor = result.Next
	if got := find(t, index, q); got.Matches[0].Count != 1 || got.Next != "" {
		t.Fatal(got)
	}

	other := q

	other.Phrase = "North"
	if _, err := index.Search(t.Context(), other); !errors.Is(err, research.ErrCursor) {
		t.Fatal(err)
	}

	apply(t, p, research.Command{Actor: "reviewer", Key: "change", Operation: "edit", Target: note.Ref, Expected: 1, Text: "Updated"})

	if _, err := index.Search(t.Context(), q); !errors.Is(err, research.ErrCursor) {
		t.Fatal(err)
	}

	q.Cursor = ""
	if got := find(t, index, q); got.Total != 1 || got.Matches[0].ID == note.Ref.ID {
		t.Fatal(got)
	}
}
