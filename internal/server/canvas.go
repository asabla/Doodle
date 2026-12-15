package server

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"sync"

	"github.com/asabla/Doodle/internal/app/research"
)

const (
	canvasPath    = "/api/v1/canvas"
	canvasSession = "/api/canvas-session"
	linkSession   = "/api/link-session"
	CanvasLimit   = 2 << 20
)

type Canvases interface {
	Backlinks(context.Context, research.Ref, string) ([]research.Record, error)
	Canvases(context.Context, string, string) ([]research.CanvasInfo, error)
	Canvas(context.Context, research.Ref, int64) (research.CanvasRevision, error)
	SaveCanvas(context.Context, research.CanvasEdit) (research.CanvasRevision, error)
}

func (p Project) canvasBrowser() bool {
	return !p.Headless && p.Canvases != nil && p.Search != nil && p.Records != nil
}

func CanvasRequest(ctx context.Context, file string, data []byte) (*http.Response, error) {
	return ownerRequest(ctx, file, http.MethodPost, canvasPath, bytes.NewReader(data))
}

func (c *control) ownerCanvas(a *access, w http.ResponseWriter, r *http.Request) {
	a.canvas(w, r, &c.mu, "owner", func(permission) bool { return c.permits(a, r) })
}

func (a *access) browserCanvas(w http.ResponseWriter, r *http.Request) {
	a.canvas(w, r, &a.mu, "canvas-browser", func(minimum permission) bool {
		return r.Header.Get("Origin") != "" && a.active.scope >= minimum && a.now().Before(a.active.until) && authorized(r.Header.Values("Authorization"), a.active.token)
	})
}

// Serialize the credential check and commit with revocation. Never hold a
// credential lock during network reads, JSON validation or response writes.
func (a *access) canvas(w http.ResponseWriter, r *http.Request, lock sync.Locker, actor string, allowed func(permission) bool) {
	lock.Lock()
	ok := allowed(editCanvas)
	lock.Unlock()

	if !ok {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readJSON(w, r, CanvasLimit)
	if data == nil {
		return
	}

	cmd, valid := decodeCanvas(data, a.project.ID)
	if !valid {
		send(w, failure("invalidRequest"), nil)
		return
	}

	minimum := editCanvas
	if cmd.Operation == "promote" || cmd.Operation == "backlinks" {
		minimum = promoteLinks
	}

	lock.Lock()
	if !allowed(minimum) || (minimum == promoteLinks && a.project.Records == nil) {
		lock.Unlock()
		w.WriteHeader(http.StatusForbidden)

		return
	}

	result, err := a.runCanvas(r.Context(), cmd, actor)
	lock.Unlock()
	send(w, result, err)
}

type canvasCommand struct {
	Version   int                   `json:"version"`
	Operation string                `json:"operation"`
	After     string                `json:"after"`
	Revision  int64                 `json:"revision"`
	Edge      string                `json:"edgeId"`
	From      string                `json:"fromId"`
	To        string                `json:"toId"`
	Predicate string                `json:"predicate"`
	NoteID    string                `json:"noteId"`
	Locator   *research.TextLocator `json:"locator"`
	research.CanvasEdit
}

func (a *access) runCanvas(ctx context.Context, c canvasCommand, actor string) (reply, error) {
	store := a.project.Canvases

	var (
		board research.CanvasRevision
		err   error
	)

	switch c.Operation {
	case "promote":
		r, err := a.project.Records.Mutate(ctx, c.promotion(actor), a.now())
		if err != nil {
			return canvasFailure(err)
		}

		return reply{"version": 1, "projectId": c.Project, "kind": "relationship", "relationship": relationship(r)}, nil
	case "placements":
		return c.placements(ctx, store)
	case "backlinks":
		return c.backlinks(ctx, store)
	case "list":
		items, err := store.Canvases(ctx, c.Project, c.After)
		return reply{"version": 1, "kind": "canvases", "projectId": c.Project, "items": items}, err
	case "load":
		board, err = store.Canvas(ctx, research.Ref{Project: c.Project, ID: c.ID}, c.Revision)
	case "save":
		board, err = store.SaveCanvas(ctx, c.CanvasEdit)
	default:
		return failure("invalidRequest"), nil
	}

	if err != nil {
		return canvasFailure(err)
	}

	return reply{"version": 1, "projectId": c.Project, "kind": "canvas", "id": board.ID, "revision": board.Revision, "document": board.Document}, nil
}

func canvasFailure(err error) (reply, error) {
	var conflict research.Conflict
	switch {
	case errors.As(err, &conflict):
		result := failure("conflict")
		result["currentRevision"] = conflict.Current

		return result, nil
	case errors.Is(err, research.ErrInvalid):
		return failure("invalidRequest"), nil
	case errors.Is(err, research.ErrMissing), errors.Is(err, research.ErrArchived):
		return failure("missing"), nil
	case errors.Is(err, research.ErrKeyReuse):
		return failure("keyReuse"), nil
	default:
		return nil, err
	}
}

func (c canvasCommand) promotion(actor string) research.Command {
	return research.Command{
		Actor: actor, Operation: "create", Kind: research.Relationship, Key: c.Key, Text: c.Predicate,
		Target: research.Ref{Project: c.Project},
		From:   research.Ref{Project: c.Project, ID: c.From},
		To:     research.Ref{Project: c.Project, ID: c.To},
		Origin: research.CanvasLine{Board: c.ID, Revision: c.Expected, Edge: c.Edge},
	}
}

func relationship(r research.Record) reply {
	return reply{"id": r.Ref.ID, "fromId": r.From.ID, "toId": r.To.ID, "predicate": r.Text}
}

func (c canvasCommand) backlinks(ctx context.Context, store Canvases) (reply, error) {
	records, err := store.Backlinks(ctx, research.Ref{Project: c.Project, ID: c.ID}, c.After)
	if err != nil {
		return canvasFailure(err)
	}

	items := make([]reply, 0, len(records))
	for _, r := range records {
		items = append(items, relationship(r))
	}

	return reply{"version": 1, "kind": "backlinks", "projectId": c.Project, "id": c.ID, "items": items}, nil
}
