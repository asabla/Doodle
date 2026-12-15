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
	for _, tc := range []struct {
		scope  permission
		fields string
	}{
		{editCanvas, `"operation":"save","id":"map","key":"first","expectedRevision":0,"document":{"title":"Before","items":[],"edges":[]}`},
		{manageLinks, `"operation":"archiveRelationship","id":"link","key":"first","expectedRevision":1,"fromId":"a","toId":"b"`},
		{promoteLinks, `"operation":"promote","id":"map","key":"first","expectedRevision":1,"edgeId":"e","fromId":"a","toId":"b","predicate":"names"`},
	} {
		a := testAPI(t)
		a.active = grant{scope: tc.scope, token: "tab", until: time.Now().Add(time.Minute)}
		data := `{"version":1,"projectId":"` + a.project.ID + `",` + tc.fields + `}`
		body := revokedBody{reader: strings.NewReader(data), revoke: a.revoke}
		req := httptest.NewRequest(http.MethodPost, "http://"+local+canvasPath, body)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer tab")
		req.Header.Set("Origin", "http://"+local)

		w := httptest.NewRecorder()
		a.browserCanvas(w, req)

		if w.Code != http.StatusForbidden || w.Body.Len() != 0 {
			t.Fatal(tc.scope, w.Code)
		}
	}
}

func TestCanvasDrawings(t *testing.T) {
	const (
		prefix = `{"version":1,"projectId":"north","operation":"save","id":"map","key":"first","expectedRevision":0,"document":{"title":"Draw","items":[{"id":"a","x":0,"y":0,"width":200,"height":120,`
		suffix = `}],"edges":[]}}`
		stroke = `"kind":"stroke","points":[{"x":0,"y":0},`
	)
	for _, tc := range []struct {
		fields string
		valid  bool
	}{
		{`"kind":"shape","shape":"diamond"`, true},
		{`"kind":"shape","shape":"circle"`, false},
		{`"kind":"shape","shape":"ellipse","points":[]`, false},
		{stroke + `{"x":10000,"y":0}]`, true},
		{stroke + `{"x":10000,"y":0}],"text":""`, false},
		{stroke + `{"x":1,"x":2,"y":0}]`, false},
		{stroke + `{"x":1,"Y":0}]`, false},
		{stroke + `{"x":1,"y":null}]`, false},
		{stroke + `{"x":1}]`, false},
		{stroke + `{"x":2,"y":0,"z":0}]`, false},
		{stroke + `{"x":0.2,"y":0}]`, false},
	} {
		if _, ok := decodeCanvas([]byte(prefix+tc.fields+suffix), "north"); ok != tc.valid {
			t.Error(tc.fields, ok)
		}
	}
}
