package research

import (
	"errors"
	"strings"
	"unicode/utf8"
)

var ErrCursor = errors.New("search changed, restart from the first page")

type Search struct {
	Project string `json:"projectId"`
	Phrase  string `json:"phrase"`
	Kind    Kind   `json:"kind"`
	History bool   `json:"history"`
	Limit   int    `json:"limit"`
	Cursor  string `json:"cursor"`
	Rebuild bool   `json:"rebuild"`
}

func (q Search) Valid() bool {
	if q.Limit < 1 || q.Limit > 100 || len(q.Phrase) > 1024 || !validText(q.Phrase) || !token(q.Project) {
		return false
	}

	if q.Rebuild && q.Cursor != "" {
		return false
	}

	return q.Kind == "" || q.Kind == Note || q.Kind == Question || q.Kind == Source
}

type MatchLocation struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision"`
	Kind     Kind   `json:"kind"`
	Version  string `json:"versionId,omitempty"`
	Digest   string `json:"sha256,omitempty"`
}

type Hit struct {
	MatchLocation
	Origin  string `json:"origin,omitempty"`
	Start   int    `json:"startByte"`
	End     int    `json:"endByte"`
	Count   int    `json:"count"`
	Excerpt string `json:"excerpt"`
}

type Gap struct {
	MatchLocation
	Reason string `json:"reason"`
}

type Results struct {
	Version    int    `json:"version"`
	Project    string `json:"projectId"`
	Matches    []Hit  `json:"matches"`
	Total      int    `json:"total"`
	Next       string `json:"next,omitempty"`
	Indexed    int    `json:"indexed"`
	Incomplete int    `json:"incomplete"`
	Gaps       []Gap  `json:"gaps"`
}

// Excerpts are display text. Coordinates always refer to the unchanged bytes.
func (l MatchLocation) Locate(text, phrase string) Hit {
	start := strings.Index(text, phrase)
	if start < 0 || phrase == "" {
		return Hit{}
	}

	end := start + len(phrase)

	left, right := max(0, start-64), min(len(text), end+64)
	for left < start && !utf8.RuneStart(text[left]) {
		left++
	}

	for right < len(text) && !utf8.RuneStart(text[right]) {
		right--
	}

	return Hit{MatchLocation: l, Start: start, End: end, Count: strings.Count(text, phrase), Excerpt: strings.Clone(text[left:right])}
}
