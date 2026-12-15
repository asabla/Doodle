package research

import (
	"strings"
	"testing"
)

func TestQuestionTransitions(t *testing.T) {
	ref := Ref{Project: "north", ID: "q"}

	cmd := Command{Actor: "owner", Operation: "review", Target: ref, Expected: 1, Key: "next"}
	for _, from := range []string{"open", "deferred", "resolved", "reopened"} {
		q := Record{Ref: ref, Kind: Question, Revision: 1, Text: "Why?", Progress: Progress{State: from}}
		for _, to := range []string{"open", "deferred", "resolved", "reopened", "hidden", ""} {
			cmd.Decision = Progress{State: to}
			_, err := cmd.Next(q, "")

			allowed := map[string]bool{"open:deferred": true, "open:resolved": true, "deferred:resolved": true, "deferred:reopened": true, "resolved:reopened": true, "reopened:deferred": true, "reopened:resolved": true}
			if (err == nil) != allowed[from+":"+to] {
				t.Error(from, to, err)
			}
		}
	}
}

func TestQuestionBoundaries(t *testing.T) {
	ref := Ref{Project: "north", ID: "q"}
	q := Record{Ref: ref, Kind: Question, Revision: 1, Text: "Why?", Progress: Progress{State: "resolved", Reason: "Checked"}}

	cmd := Command{Actor: "owner", Operation: "edit", Target: ref, Expected: 1, Key: "next", Text: "When?"}
	if _, err := cmd.Next(q, ""); err != ErrInvalid {
		t.Error("resolved question changed", err)
	}

	cmd.Text = ""

	cmd.Operation = "copy"
	if got, err := cmd.Next(q, "copy"); err != nil || got.Progress != (Progress{State: "open"}) {
		t.Error(got, err)
	}

	cmd.Decision = Progress{State: "reopened"}
	if err := cmd.Validate(); err != ErrInvalid {
		t.Error("decision included in copy")
	}

	cmd.Operation = "review"

	q.Kind = Note
	if _, err := cmd.Next(q, ""); err != ErrInvalid {
		t.Error("reviewed a note", err)
	}

	for _, reason := range []string{"  ", "x\x00", "invalid\xff", strings.Repeat("å", 2049)} {
		cmd.Decision.Reason = reason
		if err := cmd.Validate(); err != ErrInvalid {
			t.Error("accepted invalid rationale")
		}
	}
}
