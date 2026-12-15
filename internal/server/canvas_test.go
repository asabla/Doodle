package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type revokedBody struct {
	reader io.Reader
	revoke func()
}

func (b revokedBody) Read(p []byte) (int, error) {
	b.revoke()
	return b.reader.Read(p)
}

func TestCanvasRevocationBeforeCommit(t *testing.T) {
	a := &access{now: time.Now, project: Project{ID: "north"}}
	a.active = grant{scope: editCanvas, token: "tab", until: time.Now().Add(time.Minute)}
	body := revokedBody{reader: strings.NewReader(`{"version":1,"projectId":"north","operation":"save","id":"map","key":"first","expectedRevision":0,"document":{"title":"Before","items":[],"edges":[]}}`), revoke: a.revoke}
	req := httptest.NewRequest(http.MethodPost, "http://"+local+canvasPath, body)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer tab")
	req.Header.Set("Origin", "http://"+local)

	w := httptest.NewRecorder()
	a.browserCanvas(w, req)

	if w.Code != http.StatusForbidden || w.Body.Len() != 0 {
		t.Fatal(w.Code)
	}
}
