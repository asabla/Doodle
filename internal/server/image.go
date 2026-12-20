package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

const imagePath = "/api/v1/image"

type ImageReader interface {
	ReadImage(context.Context, research.ImageLocator) (research.ImageView, error)
}

func imageRequest(data []byte, project string) (research.ImageLocator, bool) {
	var l research.ImageLocator

	fields := names(data)

	full := fields.exact("version", "projectId", "id", "versionId", "sha256")
	if !full && !fields.exact("version", "projectId", "id", "versionId", "sha256", "x", "y", "width", "height") {
		return l, false
	}

	if !validUnicode(data) || json.Unmarshal(data, &l) != nil || l.Project != project || !l.Valid() {
		return l, false
	}

	return l, true
}

func (a *access) image(w http.ResponseWriter, r *http.Request, allowed func() bool) {
	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	data := readMessage(w, r)
	if data == nil {
		return
	}

	l, ok := imageRequest(data, a.project.ID)
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	// Bound the combined memory used by decoders and encoded replies on
	// both listeners. A slow client must not hold the approval lock.
	if !a.imageRead.TryLock() {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}

	defer a.imageRead.Unlock()

	result, err := a.project.Images.ReadImage(r.Context(), l)
	switch {
	case !allowed():
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, research.ErrInvalid):
		w.WriteHeader(http.StatusUnprocessableEntity)
	case errors.Is(err, research.ErrImage):
		w.WriteHeader(http.StatusUnsupportedMediaType)
	case err != nil:
		w.WriteHeader(http.StatusNotFound)
	default:
		writeImage(w, result, allowed)
	}
}

func writeImage(w http.ResponseWriter, view research.ImageView, allowed func() bool) {
	data, err := json.Marshal(view)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	if !allowed() {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}
