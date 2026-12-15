package server

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

// Records is available only for an explicitly enabled project.
type Records interface {
	QuestionHistory(context.Context, research.Ref, int64) ([]research.Change, error)
	Questions(context.Context, string, research.QuestionQuery) (research.QuestionPage, error)
	Record(context.Context, research.Ref) (research.Record, error)
	Mutate(context.Context, research.Command, time.Time) (research.Record, error)
	Changes(context.Context, string, int64, int) ([]research.Change, error)
	Notes(context.Context, string, string, int) ([]research.Record, error)
}

type reply map[string]any

func failure(code string) reply {
	return reply{"version": 1, "kind": "error", "code": code, "currentRevision": nil}
}

func note(r research.Record) reply {
	return reply{"id": r.Ref.ID, "projectId": r.Ref.Project, "revision": r.Revision, "text": r.Text, "referenceIds": []string{}}
}

type recordsAPI struct {
	records         Records
	project, secret string
}

func newRecords(project Project) recordsAPI {
	return recordsAPI{records: project.Records, project: project.ID, secret: rand.Text()}
}

func (api recordsAPI) call(ctx context.Context, data []byte, write bool, now time.Time) (reply, error) {
	c, code := decode(data)
	if code != "" {
		return failure(code), nil
	}

	if c.Operation == "discover" {
		ops := []string{"discover", "changes", "readNote", "listNotes"}
		if write {
			ops = append(ops, "createNote", "editNote")
		}

		return reply{"version": 1, "kind": "capabilities", "operations": ops}, nil
	}

	if c.Project != api.project {
		return failure("notFound"), nil
	}

	return recordResult(api.dispatch(ctx, c, write, now))
}

func recordResult(result reply, err error) (reply, error) {
	var conflict research.Conflict
	switch {
	case err == nil:
		return result, nil
	case errors.As(err, &conflict):
		response := failure("conflict")
		response["currentRevision"] = conflict.Current

		return response, nil
	case errors.Is(err, research.ErrQueueChanged):
		return failure("queueChanged"), nil
	case errors.Is(err, research.ErrInvalid):
		return failure("invalidRequest"), nil
	case errors.Is(err, research.ErrKeyReuse):
		return failure("keyReuse"), nil
	case errors.Is(err, research.ErrMissing), errors.Is(err, research.ErrArchived):
		return failure("notFound"), nil
	default:
		return nil, err
	}
}

func (api recordsAPI) dispatch(ctx context.Context, c command, write bool, now time.Time) (reply, error) {
	switch c.Operation {
	case "changes", "listNotes":
		return api.page(ctx, c)
	case "createNote", "editNote":
		if !write {
			return failure("unsupportedOperation"), nil
		}
	}

	ref := research.Ref{Project: c.Project, ID: c.ID}

	cmd := research.Command{Actor: "owner", Target: ref, Key: c.Key, Text: c.Text, Expected: c.Expected}
	if c.Operation == "createNote" {
		cmd.Operation = "create"
		cmd.Kind = research.Note
	} else {
		current, err := api.records.Record(ctx, ref)
		if err != nil {
			return nil, err
		}

		if current.Kind != research.Note {
			return nil, research.ErrMissing
		}

		if c.Operation == "readNote" {
			if current.Archived {
				return nil, research.ErrArchived
			}

			return reply{"version": 1, "kind": "note", "note": note(current)}, nil
		}

		// Kind is immutable. Let Mutate check the original receipt before
		// comparing revisions, including after a subsequent edit or archive.
		cmd.Operation = "edit"
	}

	saved, err := api.records.Mutate(ctx, cmd, now)
	if err != nil {
		return nil, err
	}

	return reply{"version": 1, "kind": "saved", "note": note(saved)}, nil
}

// Cursors are valid for one query on one launch. Clients cannot advance a
// sequence by guessing, or carry a record boundary into a different project.
func (api recordsAPI) sign(op, pos string) string {
	mac := hmac.New(sha256.New, []byte(api.secret))
	_, _ = mac.Write([]byte(api.project + "/" + op + "/" + pos))

	return pos + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (api recordsAPI) page(ctx context.Context, c command) (reply, error) {
	after := ""

	if c.Cursor != nil {
		pos, _, ok := strings.Cut(*c.Cursor, ".")
		if !ok || !hmac.Equal([]byte(*c.Cursor), []byte(api.sign(c.Operation, pos))) {
			return failure("cursorExpired"), nil
		}

		after = pos
	}

	if c.Operation == "changes" {
		return api.feed(ctx, c.Limit, after)
	}

	rows, err := api.records.Notes(ctx, api.project, after, c.Limit)
	if err != nil {
		return nil, err
	}

	items := []reply{}
	for _, r := range rows {
		items = append(items, note(r))
	}

	var next any

	if len(rows) == c.Limit {
		id := rows[len(rows)-1].Ref.ID

		more, err := api.records.Notes(ctx, api.project, id, 1)
		if err != nil {
			return nil, err
		}

		if len(more) > 0 {
			next = api.sign(c.Operation, id)
		}
	}

	return reply{"version": 1, "kind": "notes", "items": items, "next": next}, nil
}

func (api recordsAPI) feed(ctx context.Context, limit int, after string) (reply, error) {
	var seq int64

	if after != "" {
		n, err := strconv.ParseInt(after, 10, 64)
		if err != nil || n < 1 {
			return failure("cursorExpired"), nil
		}

		seq = n
	}

	changes, err := api.records.Changes(ctx, api.project, seq, limit)
	if err != nil {
		return nil, err
	}

	items := []reply{}

	var next any

	for _, change := range changes {
		if change.Sequence != seq+1 || change.Sequence > maxRevision || change.Record.Ref.Project != api.project {
			return failure("cursorExpired"), nil
		}

		seq = change.Sequence
		id := api.sign("changes", strconv.FormatInt(seq, 10))
		items = append(items, reply{"id": id, "projectId": api.project, "targetId": change.Record.Ref.ID, "revision": change.Record.Revision, "actorId": change.Actor, "at": change.At.UTC().Format(time.RFC3339Nano), "sequence": seq})
	}

	if len(items) == limit {
		more, err := api.records.Changes(ctx, api.project, seq, 1)
		if err != nil {
			return nil, err
		}

		if len(more) > 0 {
			next = items[len(items)-1]["id"]
		}
	}

	return reply{"version": 1, "kind": "changes", "items": items, "next": next}, nil
}
