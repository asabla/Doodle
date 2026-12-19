package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

const searchPath = "/api/v1/search"

type Searcher interface {
	Sources(context.Context, research.SourceQuery) (research.SourcePage, error)
	Passage(context.Context, research.TextLocator) (research.Passage, error)
	Search(context.Context, research.Search) (research.Results, error)
}

func Query(ctx context.Context, file string, q research.Search) (*http.Response, error) {
	data, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}

	return ownerRequest(ctx, file, http.MethodPost, searchPath, bytes.NewReader(data))
}

func (c *control) granted(a *access, r *http.Request) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.permits(a, r)
}

func (a *access) search(w http.ResponseWriter, r *http.Request, allowed func() bool, owner bool) {
	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readMessage(w, r)
	if data == nil {
		return
	}

	var q research.Search
	if !validUnicode(data) || !names(data).exact("projectId", "phrase", "kind", "history", "limit", "cursor", "rebuild") || json.Unmarshal(data, &q) != nil || q.Project != a.project.ID || !q.Valid() {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	if q.Rebuild && !owner {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	result, err := a.project.Search.Search(r.Context(), q)

	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	if errors.Is(err, research.ErrCursor) {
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
