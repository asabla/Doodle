package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
)

const RequestLimit = 64 << 10

// Call sends one bounded v1 request to the active project owner.
func Call(ctx context.Context, file string, data []byte) (*http.Response, error) {
	return ownerRequest(ctx, file, http.MethodPost, "/api/v1", bytes.NewReader(data))
}

func readMessage(w http.ResponseWriter, r *http.Request) []byte {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return nil
	}

	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, RequestLimit))
	if err != nil {
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return nil
	}

	return data
}

func (a *access) browserRecords(w http.ResponseWriter, r *http.Request) {
	data := readMessage(w, r)
	if data == nil {
		return
	}

	a.mu.Lock()
	ok := r.Header.Get("Origin") != "" && a.allowRecords && a.now().Before(a.active.until) && authorized(r.Header.Values("Authorization"), a.active.token)
	a.mu.Unlock()

	if !ok {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	result, err := a.api.call(r.Context(), data, false, a.now())
	if !a.valid(r.Header.Values("Authorization")) {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	send(w, result, err)
}

func (c *control) ownerRecords(a *access, w http.ResponseWriter, r *http.Request) {
	data := readMessage(w, r)
	if data == nil {
		return
	}

	// Serialize revocation with commits. No client I/O under the credential lock.
	c.mu.Lock()
	if !c.permits(a, r) {
		c.mu.Unlock()
		w.WriteHeader(http.StatusForbidden)

		return
	}

	result, err := a.api.call(r.Context(), data, true, a.now())
	c.mu.Unlock()
	send(w, result, err)
}

func send(w http.ResponseWriter, result reply, err error) {
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}
