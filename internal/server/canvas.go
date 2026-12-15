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
	CanvasLimit   = 2 << 20
)

type Canvases interface {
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
	a.canvas(w, r, &c.mu, func() bool { return c.permits(a, r) })
}

func (a *access) browserCanvas(w http.ResponseWriter, r *http.Request) {
	a.canvas(w, r, &a.mu, func() bool {
		return r.Header.Get("Origin") != "" && a.active.scope == editCanvas && a.now().Before(a.active.until) && authorized(r.Header.Values("Authorization"), a.active.token)
	})
}

// Serialize the credential check and commit with revocation. Never hold a
// credential lock during network reads, JSON validation or response writes.
func (a *access) canvas(w http.ResponseWriter, r *http.Request, lock sync.Locker, allowed func() bool) {
	lock.Lock()
	ok := allowed()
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

	lock.Lock()
	if !allowed() {
		lock.Unlock()
		w.WriteHeader(http.StatusForbidden)

		return
	}

	result, err := cmd.run(r.Context(), a.project.Canvases)
	lock.Unlock()
	send(w, result, err)
}

type canvasCommand struct {
	Version   int    `json:"version"`
	Operation string `json:"operation"`
	After     string `json:"after"`
	Revision  int64  `json:"revision"`
	research.CanvasEdit
}

func (c canvasCommand) run(ctx context.Context, store Canvases) (reply, error) {
	var (
		board research.CanvasRevision
		err   error
	)

	switch c.Operation {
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
	case errors.Is(err, research.ErrMissing):
		return failure("missing"), nil
	case errors.Is(err, research.ErrKeyReuse):
		return failure("keyReuse"), nil
	default:
		return nil, err
	}
}
