package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

const sourcesPath = "/api/v1/sources"

func ListSources(ctx context.Context, file string, q research.SourceQuery) (*http.Response, error) {
	data, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}

	return ownerRequest(ctx, file, http.MethodPost, sourcesPath, bytes.NewReader(data))
}

func (a *access) sources(w http.ResponseWriter, r *http.Request, allowed func() bool) {
	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readMessage(w, r)
	if data == nil {
		return
	}

	var q research.SourceQuery
	if !validUnicode(data) || !names(data).exact("projectId", "name", "history", "limit", "cursor") ||
		json.Unmarshal(data, &q) != nil || q.Project != a.project.ID || !q.Valid() {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	page, err := a.project.Search.Sources(r.Context(), q)
	switch {
	case !allowed():
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, research.ErrCursor):
		w.WriteHeader(http.StatusConflict)
	case err != nil:
		w.WriteHeader(http.StatusInternalServerError)
	default:
		w.Header().Set("Content-Type", "application/json")

		page.ImageReader = a.project.Images != nil
		_ = json.NewEncoder(w).Encode(page)
	}
}
