package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

type Importer interface {
	StageImport(context.Context, research.Delivery, io.Reader) (research.Publish, error)
}

const importPath = "/api/v1/import"

// Upload passes a bounded JSON line followed by unencoded bytes over the
// existing pinned connection. No path is resolved on the server.
func Upload(ctx context.Context, file string, d research.Delivery, src io.Reader) (*http.Response, error) {
	line, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}

	return ownerRequest(ctx, file, http.MethodPost, importPath, io.MultiReader(bytes.NewReader(append(line, '\n')), src))
}

func (c *control) receive(a *access, w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	allowed := c.permits(a, r)
	c.mu.Unlock()

	if !allowed {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	select {
	case a.uploads <- struct{}{}:
		defer func() { <-a.uploads }()
	default:
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}

	reader := bufio.NewReaderSize(r.Body, 8192)
	line, err := reader.ReadSlice('\n')

	var d research.Delivery
	if err != nil || !decodeDelivery(line, &d) || d.Project != a.project.ID {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	if d.Size > a.project.InputLimit {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return
	}

	publish, err := a.project.Imports.StageImport(r.Context(), d, reader)
	if err != nil {
		w.WriteHeader(http.StatusUnprocessableEntity)
		return
	}

	// An owner can revoke access while a slow client is still sending bytes.
	c.mu.Lock()
	if !c.permits(a, r) {
		c.mu.Unlock()
		w.WriteHeader(http.StatusForbidden)

		return
	}

	result, err := publish(r.Context(), a.now())
	c.mu.Unlock()

	if errors.Is(err, research.ErrKeyReuse) {
		w.WriteHeader(http.StatusConflict)
		return
	}

	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

func decodeDelivery(line []byte, d *research.Delivery) bool {
	return validUnicode(line) && names(line).exact("projectId", "key", "name", "method", "size", "sha256") && json.Unmarshal(line, d) == nil && d.Validate() == nil
}
