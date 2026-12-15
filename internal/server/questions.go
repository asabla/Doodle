package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

const (
	questionPath    = "/api/v1/questions"
	questionSession = "/api/question-session"
)

func QuestionRequest(ctx context.Context, file string, data []byte) (*http.Response, error) {
	return ownerRequest(ctx, file, http.MethodPost, questionPath, bytes.NewReader(data))
}

func (c *control) ownerQuestions(a *access, w http.ResponseWriter, r *http.Request) {
	a.questions(w, r, &c.mu, "question-owner", func() bool { return c.permits(a, r) })
}

func (a *access) browserQuestions(w http.ResponseWriter, r *http.Request) {
	a.questions(w, r, &a.mu, "question-browser", func() bool {
		return r.Header.Get("Origin") != "" && a.active.scope == manageQuestions && a.now().Before(a.active.until) && authorized(r.Header.Values("Authorization"), a.active.token)
	})
}

// Check the same grant again after reading the body. A revoke must either
// precede the mutation or wait for the transaction to finish.
func (a *access) questions(w http.ResponseWriter, r *http.Request, lock sync.Locker, actor string, allowed func() bool) {
	lock.Lock()
	ok := allowed()
	lock.Unlock()

	if !ok {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readMessage(w, r)
	if data == nil {
		return
	}

	var q questionRequest
	if !validUnicode(data) || json.Unmarshal(data, &q) != nil || q.Version != 1 || q.Project != a.project.ID || !q.valid(names(data)) {
		send(w, failure("invalidRequest"), nil)
		return
	}

	lock.Lock()
	if !allowed() {
		lock.Unlock()
		w.WriteHeader(http.StatusForbidden)

		return
	}

	result, err := recordResult(a.runQuestion(r.Context(), q, actor))
	lock.Unlock()
	send(w, result, err)
}

type questionRequest struct {
	Version   int    `json:"version"`
	Project   string `json:"projectId"`
	Operation string `json:"operation"`
	Key       string `json:"key"`
	ID        string `json:"id"`
	Text      string `json:"text"`
	Expected  int64  `json:"expectedRevision"`
	Reason    string `json:"reason"`
	Through   int64  `json:"throughRevision"`
	research.QuestionQuery
}

func (q questionRequest) valid(f fields) bool {
	switch q.Operation {
	case "history":
		return f.exact("version", "operation", "projectId", "id", "throughRevision") && identifier.MatchString(q.ID) && q.Through >= 1 && q.Through <= maxRevision
	case "list":
		return f.exact("version", "operation", "projectId", "state", "filter", "order", "offset", "sequence") && q.Sequence <= maxRevision && q.Offset <= maxRevision && q.Valid()
	case "read":
		return f.exact("version", "operation", "projectId", "id") && identifier.MatchString(q.ID)
	default:
		return q.validMutation(f)
	}
}

func (q questionRequest) validMutation(f fields) bool {
	switch q.Operation {
	case "create":
		return f.exact("version", "operation", "projectId", "key", "text") && len(q.Text) <= 4096
	case "edit":
		return f.exact("version", "operation", "projectId", "id", "key", "text", "expectedRevision") && len(q.Text) <= 4096 && q.Expected < maxRevision
	case "review":
		return f.exact("version", "operation", "projectId", "id", "key", "state", "reason", "expectedRevision") && q.Expected < maxRevision
	default:
		return false
	}
}

func (q questionRequest) mutation(actor string) research.Command {
	cmd := research.Command{Operation: q.Operation, Actor: actor, Target: research.Ref{Project: q.Project, ID: q.ID}, Text: q.Text, Key: q.Key, Expected: q.Expected}
	switch q.Operation {
	case "create":
		cmd.Kind = research.Question
	case "review":
		cmd.Decision = research.Progress{State: q.State, Reason: q.Reason}
	}

	return cmd
}

func question(r research.Record) reply {
	return reply{"id": r.Ref.ID, "revision": r.Revision, "text": r.Text, "state": r.Progress.State, "reason": r.Progress.Reason}
}

func (a *access) runQuestion(ctx context.Context, q questionRequest, actor string) (reply, error) {
	records := a.project.Records
	if q.Operation == "history" {
		return questionHistory(ctx, records, q)
	}

	if q.Operation == "list" {
		page, err := records.Questions(ctx, q.Project, q.QuestionQuery)
		if err != nil {
			return nil, err
		}

		items := make([]reply, 0, len(page.Items))
		for _, item := range page.Items {
			items = append(items, question(item))
		}

		return reply{"version": 1, "kind": "questions", "projectId": q.Project, "sequence": page.Sequence, "total": page.Total, "items": items}, nil
	}

	cmd := q.mutation(actor)
	if q.Operation != "read" && cmd.Validate() != nil {
		return nil, research.ErrInvalid
	}

	if q.Operation != "create" {
		// Kind is immutable. Revision checks belong after receipt lookup in Mutate.
		current, err := records.Record(ctx, cmd.Target)
		if err != nil {
			return nil, err
		}

		if current.Kind != research.Question {
			return nil, research.ErrMissing
		}

		if q.Operation == "read" {
			if current.Archived {
				return nil, research.ErrArchived
			}

			return questionReply(current), nil
		}
	}

	saved, err := records.Mutate(ctx, cmd, a.now())
	if err != nil {
		return nil, err
	}

	return questionReply(saved), nil
}

func questionReply(r research.Record) reply {
	return reply{"version": 1, "kind": "question", "projectId": r.Ref.Project, "question": question(r)}
}

func questionHistory(ctx context.Context, records Records, q questionRequest) (reply, error) {
	changes, err := records.QuestionHistory(ctx, research.Ref{Project: q.Project, ID: q.ID}, q.Through)
	if err != nil {
		return nil, err
	}

	items := make([]reply, 0, len(changes))
	for _, change := range changes {
		items = append(items, reply{
			"actor": change.Actor, "operation": change.Operation, "at": change.At.UTC().Format(time.RFC3339Nano),
			"question": question(change.Record), "archived": change.Record.Archived,
		})
	}

	return reply{"version": 1, "kind": "questionHistory", "projectId": q.Project, "items": items, "nextRevision": q.Through - int64(len(items))}, nil
}
