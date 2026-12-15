package storage

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func textReader(_ context.Context, _ Asset, r io.Reader) (research.View, error) {
	b, err := io.ReadAll(r)
	return research.View{Kind: "text", Text: string(b)}, err
}

func TestCitationHistory(t *testing.T) {
	p, source, dir := sourceProject(t)
	a := acquire(t, p, source, "log", "first")
	b := acquire(t, p, source, "log", "later")
	s := research.Selector{Kind: "text", End: 5}

	v, err := p.Preview(t.Context(), a.Version, s, textReader)
	if err != nil {
		t.Fatal(err)
	}

	c, err := p.Cite(t.Context(), v)
	if err != nil {
		t.Fatal(err)
	}

	v, err = p.Preview(t.Context(), b.Version, s, textReader)
	if err != nil || v.Target().Quote != "later" {
		t.Fatal(v, err)
	}

	if got, err := p.Citation(t.Context(), c.Ref, 0); err != nil || got != c {
		t.Fatal("preview moved reference", err)
	}

	moved, err := p.Reattach(t.Context(), c.Ref, 1, v)
	if err != nil || moved.Revision != 2 || moved.Version != b.Version {
		t.Fatal(moved, err)
	}

	if _, err := p.Reattach(t.Context(), c.Ref, 1, v); !errors.Is(err, research.Conflict{Current: 2}) {
		t.Fatal(err)
	}

	closeProject(t, p)

	p, err = Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	checkUndo(t, p, c)

	checkMissingVersion(t, p, c, filepath.Join(dir, "blobs", a.Digest))
}

func checkMissingVersion(t *testing.T, p *Project, c Citation, path string) {
	t.Helper()

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}

	_, m, err := p.Resolve(t.Context(), c.Ref, 1, textReader)
	if err != nil || m.State != research.Unavailable || m.Quote != "first" {
		t.Fatal(m, err)
	}
}

func checkUndo(t *testing.T, p *Project, c Citation) {
	t.Helper()

	got, m, err := p.Resolve(t.Context(), c.Ref, 1, textReader)
	if err != nil || m.State != research.Exact || got != c {
		t.Fatal(got, m, err)
	}

	restored, err := p.UndoAttachment(t.Context(), c.Ref, 2)
	if err != nil || restored.Revision != 3 || restored.Version != c.Version {
		t.Fatal(restored, err)
	}

	if all, err := p.References(t.Context(), c.Source, ""); err != nil || len(all) != 3 {
		t.Fatal(all, err)
	}

	if pinned, err := p.References(t.Context(), c.Source, c.Version.ID); err != nil || len(pinned) != 2 {
		t.Fatal(pinned, err)
	}
}

func TestNorthSoundReferences(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	commit := "bb13441299a646dd69c8dde18952d126a83002c0"
	for _, tc := range []struct {
		file     string
		selector research.Selector
		view     research.View
		want     string
	}{
		{"vessel-log.txt", research.Selector{Kind: "text", Start: 98, End: 118}, research.View{}, "Port engine started."},
		{"clock-scan.png", research.Selector{Kind: "region", Page: 1, Width: 640, Height: 320}, research.View{Paged: true, Pages: []research.Raster{{Width: 640, Height: 320}}}, "640x320@0"},
		{"marker.png", research.Selector{Kind: "region", X: 40, Y: 24, Width: 40, Height: 32}, research.View{Pages: []research.Raster{{Width: 160, Height: 90}}}, "160x90@0"},
		{"H07.wav", research.Selector{Kind: "media", Start: 1000, End: 1250}, research.View{DurationMS: 2000}, "2000ms"},
		{"H07.csv", research.Selector{Kind: "row", RowID: "H07-03", Column: "level_db"}, research.View{Rows: []research.Row{{ID: "H07-03", Cells: map[string]string{"level_db": "97"}}}}, "97"},
		{"align.py", research.Selector{Kind: "code", Commit: commit, Path: "align.py", Start: 2, End: 2}, research.View{Commit: commit, Path: "align.py"}, "    offset_s = 120"},
	} {
		t.Run(tc.file, func(t *testing.T) {
			b, err := os.ReadFile("../../../testdata/north-sound/inputs/" + tc.file)
			if err != nil {
				t.Fatal(err)
			}

			a := acquire(t, p, source, tc.file, string(b))
			reader := func(_ context.Context, _ Asset, r io.Reader) (research.View, error) {
				data, err := io.ReadAll(r)
				v := tc.view
				v.Kind = tc.selector.Kind
				v.Text = string(data)

				return v, err
			}

			v, err := p.Preview(t.Context(), a.Version, tc.selector, reader)
			if err != nil {
				t.Fatal(err)
			}

			c, err := p.Cite(t.Context(), v)
			if err != nil {
				t.Fatal(err)
			}

			saved, m, err := p.Resolve(t.Context(), c.Ref, 1, reader)
			if err != nil || c != saved || m.State != research.Exact || m.Quote != tc.want {
				t.Fatal(saved, m, err)
			}
		})
	}
}
