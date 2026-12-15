package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func requestCode(t *testing.T, app http.Handler) (string, string) {
	t.Helper()

	r := httptest.NewRequest("POST", "http://"+local+"/api/session", nil)
	r.Header.Set("Origin", "http://"+local)

	w := httptest.NewRecorder()
	app.ServeHTTP(w, r)

	var pair struct{ Code, Token string }
	if err := json.Unmarshal(w.Body.Bytes(), &pair); err != nil || pair.Code == "" || pair.Token == "" || pair.Code == pair.Token || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("expected separate approval code and private credential")
	}

	return pair.Code, pair.Token
}

func checkRead(t *testing.T, app http.Handler, token string, want int) {
	t.Helper()

	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "http://"+local+"/api/project", nil)
	r.Header.Set("Authorization", "Bearer "+token)
	app.ServeHTTP(w, r)

	if w.Code != want || strings.Contains(w.Body.String(), "private-title") != (want == 200) || strings.Contains(w.Body.String(), token) {
		t.Fatalf("project read returned %d, want %d with correct disclosure", w.Code, want)
	}
}

func TestProjectGrants(t *testing.T) {
	now := time.Now()
	a := &access{project: Project{ID: "first", Title: "private-title"}, now: func() time.Time { return now }}
	app := handler(local, "dev", a)
	code, token := requestCode(t, app)
	checkRead(t, app, token, 401)

	if a.approve(token) || !a.approve(code) || a.approve(code) {
		t.Fatal("expected one approval by request code")
	}

	checkRead(t, app, code, 401)
	checkRead(t, app, token, 200)

	for _, id := range []string{"second", "first"} {
		fresh := handler(local, "dev", &access{project: Project{ID: id, Title: "private-title"}, now: time.Now})
		checkRead(t, fresh, token, 401)
	}

	next, replacement := requestCode(t, app)
	checkRead(t, app, token, 200)

	if !a.approve(next) {
		t.Fatal("rotation failed")
	}

	checkRead(t, app, token, 401)
	checkRead(t, app, replacement, 200)
	stale, _ := requestCode(t, app)
	now = now.Add(time.Minute)

	if a.approve(stale) {
		t.Fatal("accepted expired request")
	}

	now = now.Add(9 * time.Minute)

	checkRead(t, app, replacement, 401)
}

func TestOriginAndHeaderChecks(t *testing.T) {
	a := &access{now: time.Now}
	app := handler(local, "dev", a)

	code, token := requestCode(t, app)
	if !a.approve(code) {
		t.Fatal("approval failed")
	}

	for _, tc := range []struct {
		method, path string
		origins      []string
		want         int
	}{
		{"POST", "/api/session", nil, 403},
		{"GET", "/api/project", []string{""}, 403},
		{"POST", "/api/session", []string{"null"}, 403},
		{"POST", "/api/session", []string{"http://" + local, "http://other"}, 403},
		{"GET", "/api/project", []string{"http://other"}, 403},
		{"GET", "/api/project", nil, 401},
		{"GET", "/status", nil, 404},
		{"GET", "/metadata.sqlite", nil, 404},
	} {
		r := httptest.NewRequest(tc.method, "http://"+local+tc.path, nil)
		r.Header["Origin"] = tc.origins
		r.Header["Authorization"] = []string{"Bearer " + token, "Bearer " + token}
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)

		if w.Code != tc.want {
			t.Errorf("%s returned %d, want %d", tc.path, w.Code, tc.want)
		}
	}

	pending, _ := requestCode(t, app)

	a.revoke()

	if a.approve(pending) {
		t.Fatal("revocation left a pending grant")
	}

	checkRead(t, app, token, 401)
}

func TestOwnerExpiryAndOrigin(t *testing.T) {
	now := time.Now()
	a := &access{now: func() time.Time { return now }}
	c := &control{key: credential{Address: local, Token: "private"}, until: now.Add(time.Hour)}
	app := c.handler(a)
	read := func(origin string, want int) {
		t.Helper()

		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "https://"+local+"/status", nil)
		r.Header.Set("Authorization", "Bearer private")

		if origin != "" {
			r.Header.Set("Origin", origin)
		}

		app.ServeHTTP(w, r)

		if w.Code != want {
			t.Fatalf("owner access returned %d, want %d", w.Code, want)
		}
	}
	read("", 200)
	read("http://"+local, 403)

	now = c.until

	read("", 403)
}
