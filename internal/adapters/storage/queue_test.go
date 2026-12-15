package storage

import (
	"errors"
	"fmt"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func TestQuestionPages(t *testing.T) {
	p := scratch(t)
	id := inspect(t, p).ID

	var all []research.Record

	for i := range 503 {
		cmd := newRecord(id, research.Question, fmt.Sprintf("q%d", i))
		cmd.Text = fmt.Sprintf("Which log %03d?", i)
		all = append(all, apply(t, p, cmd))
	}

	apply(t, p, newRecord(id, research.Note, "other"))

	q := research.QuestionQuery{Order: "oldest"}
	for q.Offset < 503 {
		page, err := p.Questions(t.Context(), id, q)
		if err != nil || page.Total != 503 || len(page.Items) != min(25, 503-int(q.Offset)) {
			t.Fatal(page.Total, len(page.Items), err)
		}

		for _, item := range page.Items {
			if item != all[q.Offset] {
				t.Fatal("skipped or repeated question", q.Offset)
			}

			q.Offset++
		}

		q.Sequence = page.Sequence
	}

	changed := apply(t, p, research.Command{Target: all[1].Ref, Actor: "reviewer", Key: "done", Expected: 1, Operation: "review", Decision: research.Progress{State: "resolved"}})
	if _, err := p.Questions(t.Context(), id, q); !errors.Is(err, research.ErrQueueChanged) {
		t.Fatal(err)
	}

	checkFilteredQuestions(t, p, changed)
}

func checkFilteredQuestions(t *testing.T, p *Project, changed research.Record) {
	t.Helper()

	id := changed.Ref.Project
	q := research.QuestionQuery{Order: "newest", Filter: "log 00"}

	page, err := p.Questions(t.Context(), id, q)
	if err != nil || page.Total != 10 || page.Items[0] != changed {
		t.Fatal(page.Total, err)
	}

	q.State = "resolved"

	page, err = p.Questions(t.Context(), id, q)
	if err != nil || page.Total != 1 || page.Items[0] != changed {
		t.Fatal(page.Total, err)
	}

	if _, err := p.Questions(t.Context(), "other", q); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}
