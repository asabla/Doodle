package research

import (
	"encoding/hex"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Selector is internal. Zero page means an unpaged raster. An empty column
// selects the whole row. Transport adapters map these to the v1 nulls.
type Selector struct {
	Kind                      string
	Start, End                int64
	Page, X, Y, Width, Height int64
	RowID, Column             string
	Commit, Path              string
}

type (
	Raster struct {
		Width, Height int64
		Orientation   int
	}
	Row struct {
		ID    string
		Cells map[string]string
	}
)

// View is the reader's interpretation of one verified asset. Raster page 1
// is Pages[0]. Code readers must supply the actual commit and path.
type View struct {
	Paged              bool
	Kind               string
	Text, Commit, Path string
	Rows               []Row
	Pages              []Raster
	DurationMS         int64
}

const (
	Exact       = "exact"
	Unavailable = "unavailable"
	Stale       = "stale"
	Ambiguous   = "ambiguous"
	maxPrecise  = 1<<53 - 1
)

type Match struct {
	State string
	Quote string
}

func (s Selector) Select(v View) Match {
	if v.Kind != s.Kind {
		return Match{State: Stale}
	}

	switch s.Kind {
	case "text":
		return s.passage(v.Text)
	case "code":
		return s.lines(v)
	case "row":
		return s.row(v.Rows)
	case "region":
		if v.Paged != (s.Page > 0) {
			return Match{State: Stale}
		}

		return s.region(v.Pages)
	case "media":
		if s == (Selector{Kind: "media", Start: s.Start, End: s.End}) && s.span(v.DurationMS) {
			return Match{Exact, strconv.FormatInt(v.DurationMS, 10) + "ms"}
		}
	}

	return Match{State: Stale}
}

func (s Selector) span(limit int64) bool {
	return s.Start >= 0 && s.Start < s.End && s.End <= limit && s.End <= maxPrecise
}

func (s Selector) passage(text string) Match {
	if s != (Selector{Kind: "text", Start: s.Start, End: s.End}) || !s.span(int64(len(text))) || !utf8.ValidString(text) {
		return Match{State: Stale}
	}

	quote := text[s.Start:s.End]
	if !utf8.ValidString(quote) {
		return Match{State: Stale}
	}

	return Match{Exact, quote}
}

func (s Selector) lines(v View) Match {
	expected := Selector{Kind: "code", Start: s.Start, End: s.End, Commit: s.Commit, Path: s.Path}
	if s != expected || v.Path != s.Path || v.Commit != s.Commit || !validCode(s.Commit, s.Path) {
		return Match{State: Stale}
	}

	lines := strings.Split(strings.TrimSuffix(v.Text, "\n"), "\n")
	if v.Text == "" || !utf8.ValidString(v.Text) || s.Start < 1 || s.End < s.Start || s.End > int64(len(lines)) {
		return Match{State: Stale}
	}

	return Match{Exact, strings.Join(lines[s.Start-1:s.End], "\n")}
}

func validCode(commit, path string) bool {
	if len(commit) != 40 && len(commit) != 64 {
		return false
	}

	if _, err := hex.DecodeString(commit); err != nil || commit != strings.ToLower(commit) {
		return false
	}

	if strings.ContainsAny(path, "\\\x00") || !utf8.ValidString(path) {
		return false
	}

	for _, part := range strings.Split(path, "/") {
		if part == "" || part == ".." || part == "." {
			return false
		}
	}

	return true
}

func (s Selector) row(rows []Row) Match {
	if s != (Selector{Kind: "row", RowID: s.RowID, Column: s.Column}) || !token(s.RowID) {
		return Match{State: Stale}
	}

	var cells map[string]string

	found := false

	for _, row := range rows {
		if row.ID != s.RowID {
			continue
		}

		if found {
			return Match{State: Ambiguous}
		}

		cells = row.Cells
		found = true
	}

	if !found {
		return Match{State: Unavailable}
	}

	if s.Column == "" {
		return Match{Exact, wholeRow(cells)}
	}

	value, ok := cells[s.Column]
	if !ok {
		return Match{State: Stale}
	}

	return Match{Exact, value}
}

func wholeRow(cells map[string]string) string {
	names := make([]string, 0, len(cells))
	for name := range cells {
		names = append(names, name)
	}

	slices.Sort(names)

	var out strings.Builder
	for _, name := range names {
		out.WriteString(strconv.Quote(name) + "=" + strconv.Quote(cells[name]) + "\n")
	}

	return out.String()
}

func (s Selector) region(pages []Raster) Match {
	expected := Selector{Kind: "region", Page: s.Page, X: s.X, Y: s.Y, Width: s.Width, Height: s.Height}
	if s != expected || s.Page < 0 || s.Page > int64(len(pages)) || len(pages) == 0 {
		return Match{State: Stale}
	}

	if s.Page == 0 && len(pages) != 1 {
		return Match{State: Stale}
	}

	page := pages[max(0, s.Page-1)]
	if !fits(s.X, s.Width, page.Width) || !fits(s.Y, s.Height, page.Height) {
		return Match{State: Stale}
	}

	return Match{Exact, strconv.FormatInt(page.Width, 10) + "x" + strconv.FormatInt(page.Height, 10) + "@" + strconv.Itoa(page.Orientation)}
}

func fits(start, size, limit int64) bool {
	return start >= 0 && size > 0 && limit <= maxPrecise && size <= limit && start <= limit-size
}

// Check reports possible ambiguity without selecting another occurrence.
func (s Selector) Check(v View, quote string) Match {
	match := s.Select(v)
	if match.State == Ambiguous || match.State == Unavailable || match.State == Exact && match.Quote == quote {
		return match
	}

	if s.Kind == "text" && v.Kind == "text" && quote != "" && strings.Count(v.Text, quote) > 1 {
		return Match{Ambiguous, quote}
	}

	return Match{Stale, quote}
}
