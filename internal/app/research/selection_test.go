package research

import "testing"

func TestOffsets(t *testing.T) {
	v := View{Kind: "text", Text: "Åsa"}

	s := Selector{Kind: "text", End: 2}
	if got := s.Select(v); got.Quote != "Å" {
		t.Fatal(got)
	}

	s.End = 1
	if got := s.Select(v); got.State != Stale {
		t.Fatal(got)
	}

	s.End = 2

	v.Text = "A Å Å"
	if got := s.Check(v, "Å"); got.State != Ambiguous {
		t.Fatal(got)
	}

	interval := Selector{Kind: "media", Start: 1000, End: 1250}
	for duration, want := range map[int64]string{1250: Exact, 1249: Stale} {
		if got := interval.Select(View{Kind: "media", DurationMS: duration}); got.State != want {
			t.Fatal(got)
		}
	}
}

func TestReorderedRows(t *testing.T) {
	a := Row{"H07-01", map[string]string{"level_db": "62"}}
	b := Row{"H07-03", map[string]string{"level_db": "97"}}
	s := Selector{Kind: "row", RowID: b.ID, Column: "level_db"}

	v := View{Kind: "row", Rows: []Row{b, a}}
	if got := s.Check(v, "97"); got.State != Exact {
		t.Fatal(got)
	}

	v.Rows = []Row{a, b, b}
	if got := s.Check(v, "97"); got.State != Ambiguous {
		t.Fatal(got)
	}

	v.Rows = []Row{a}
	if got := s.Check(v, "97"); got.State != Unavailable {
		t.Fatal(got)
	}
}

func TestChangedGeometryAndPath(t *testing.T) {
	v := View{Kind: "region", Pages: []Raster{{160, 90, 90}}}

	s := Selector{Kind: "region", X: 40, Y: 24, Width: 40, Height: 32}
	if got := s.Check(v, "160x90@0"); got.State != Stale {
		t.Fatal(got)
	}

	s.X = 1 << 62
	if got := s.Select(v); got.State != Stale {
		t.Fatal(got)
	}

	file := View{Kind: "code", Commit: "bb13441299a646dd69c8dde18952d126a83002c0", Path: "timing.py", Text: "first\nsecond\n"}

	lines := Selector{Kind: "code", Commit: file.Commit, Path: "align.py", Start: 2, End: 2}
	if got := lines.Check(file, "second"); got.State != Stale {
		t.Fatal(got)
	}

	file.Path = lines.Path
	if got := lines.Check(file, "second"); got.State != Exact {
		t.Fatal(got)
	}

	lines.End = 3
	if got := lines.Select(file); got.State != Stale {
		t.Fatal("invented a trailing line", got)
	}
}
