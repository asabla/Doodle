package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

const passagePath = "/api/v1/passage"

func OpenPassage(ctx context.Context, file string, data []byte) (*http.Response, error) {
	return ownerRequest(ctx, file, http.MethodPost, passagePath, bytes.NewReader(data))
}

func locator(data []byte, project string) (research.TextLocator, bool) {
	var l research.TextLocator
	if !validUnicode(data) || !names(data).exact("version", "projectId", "id", "versionId", "sha256", "startByte", "endByte") || json.Unmarshal(data, &l) != nil {
		return l, false
	}

	return l, l.Project == project && l.Valid()
}

func (a *access) passage(w http.ResponseWriter, r *http.Request, allowed func() bool) {
	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readMessage(w, r)
	if data == nil {
		return
	}

	l, ok := locator(data, a.project.ID)
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	result, err := a.project.Search.Passage(r.Context(), l)
	switch {
	case !allowed():
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, research.ErrInvalid):
		w.WriteHeader(http.StatusUnprocessableEntity)
	case err != nil:
		// Do not leak local paths or substitute a nearby match for missing bytes.
		w.WriteHeader(http.StatusNotFound)
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(result)
	}
}
