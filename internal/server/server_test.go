package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const local = "127.0.0.1:8123"

func TestPublicRoutes(t *testing.T) {
	app := handler(local, "test-build", nil)
	cases := []struct {
		path, mediaType, content string
	}{
		{"/", "text/html", "Doodle"},
		{"/app.js", "text/javascript", "serverStatus"},
		{"/passage-picker.js", "text/javascript", "PassagePicker"},
		{"/search-file.js", "text/javascript", "readSearch"},
		{"/source-list.js", "text/javascript", "sourcePage"},
		{"/image-view.js", "text/javascript", "verifyImage"},
		{"/library.js", "text/javascript", "enableLibrary"},
		{"/questions.js", "text/javascript", "enableQuestions"},
		{"/question-filters.js", "text/javascript", "enableFilters"},
		{"/canvas.js", "text/javascript", "enableCanvas"},
		{"/backlinks.js", "text/javascript", "incoming"},
		{"/relationships.js", "text/javascript", "Relationships"},
		{"/canvas-reader.js", "text/javascript", "CanvasReader"},
		{"/places.js", "text/javascript", "PlacementFinder"},
		{"/connections.js", "text/javascript", "positionLine"},
		{"/ink.js", "text/javascript", "renderInk"},
		{"/board.js", "text/javascript", "moveGroup"},
		{"/canvas.css", "text/css", "#studio"},
		{"/reader.js", "text/javascript", "openReader"},
		{"/status.js", "text/javascript", "/api/version"},
		{"/style.css", "text/css", "color-scheme"},
		{"/api/version", "text/plain", "test-build"},
	}

	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			res := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "http://"+local+tc.path, nil)
			app.ServeHTTP(res, req)

			if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), tc.content) {
				t.Fatalf("unexpected response %d %q", res.Code, res.Body.String())
			}

			if got := res.Header().Get("Content-Type"); !strings.HasPrefix(got, tc.mediaType) {
				t.Errorf("unexpected media type %q", got)
			}
		})
	}
}

func TestRejectedRequests(t *testing.T) {
	app := handler(local, "dev", nil)
	cases := []struct {
		method, host, path, origin string
		want                       int
	}{
		{"GET", local, "/assets.go", "", 404},
		{"GET", local, "/status.test.js", "", 404},
		{"GET", local, "/go.mod", "", 404},
		{"POST", local, "/api/version", "", 405},
		{"GET", "other.example", "/", "", 403},
		{"GET", local, "/api/version", "https://other.example", 403},
	}

	for _, tc := range cases {
		res := httptest.NewRecorder()

		req := httptest.NewRequest(tc.method, "http://"+tc.host+tc.path, nil)
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}

		app.ServeHTTP(res, req)

		if res.Code != tc.want {
			t.Errorf("%+v returned %d", tc, res.Code)
		}
	}
}
