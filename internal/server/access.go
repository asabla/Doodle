package server

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"sync"
	"time"
)

// Project is the startup snapshot. Never include a path or a settings file here.
type Project struct {
	Images     ImageReader `json:"-"`
	Canvases   Canvases    `json:"-"`
	Search     Searcher    `json:"-"`
	Imports    Importer    `json:"-"`
	InputLimit int64       `json:"-"`
	Records    Records     `json:"-"`
	ID         string      `json:"id"`
	Title      string      `json:"title"`
	Revision   int64       `json:"revision"`
	Format     int         `json:"format"`
	Offline    bool        `json:"offline"`
	Restricted bool        `json:"restricted"`
	Workers    int         `json:"workers"`
	Headless   bool        `json:"headless"`
}

type permission uint8

const (
	metadataOnly permission = iota
	readRecords
	manageQuestions
	readLibrary
	editCanvas
	promoteLinks
	manageLinks
)

type grant struct {
	scope permission
	token string
	until time.Time
}

// A pending request can replace another request but cannot displace an approved tab.
type access struct {
	imageRead       sync.Mutex
	uploads         chan struct{}
	api             recordsAPI
	project         Project
	now             func() time.Time
	mu              sync.Mutex
	code            string
	pending, active grant
}

func (a *access) request(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") == "" {
		w.WriteHeader(http.StatusForbidden)
		return
	}

	code, token := rand.Text(), rand.Text()

	a.mu.Lock()
	a.code = code

	scope := metadataOnly

	switch r.URL.Path {
	case questionSession:
		scope = manageQuestions
	case canvasSession:
		scope = editCanvas
	case linkSession:
		scope = promoteLinks
	case manageSession:
		scope = manageLinks
	}

	a.pending = grant{scope: scope, token: token, until: a.now().Add(time.Minute)}
	a.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code, "token": token})
}

func (a *access) approve(code string) bool { return a.authorize(code, metadataOnly) }

// Every grant that permits writes must match the requested scope exactly.
func (scope permission) writes() bool {
	return scope == manageQuestions || scope >= editCanvas
}

func (a *access) authorize(code string, scope permission) bool {
	a.mu.Lock()
	defer a.mu.Unlock()

	if code == "" || code != a.code || !a.now().Before(a.pending.until) {
		return false
	}

	if (scope.writes() || a.pending.scope.writes()) && scope != a.pending.scope {
		return false
	}

	a.active = grant{scope: scope, token: a.pending.token, until: a.now().Add(10 * time.Minute)}
	a.pending = grant{}
	a.code = ""

	return true
}

func (a *access) revoke() {
	a.mu.Lock()
	defer a.mu.Unlock()

	a.active = grant{}
	a.pending = grant{}
	a.code = ""
}

func (a *access) valid(headers []string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()

	return a.now().Before(a.active.until) && authorized(headers, a.active.token)
}

func (a *access) inspect(w http.ResponseWriter, r *http.Request) {
	if !a.valid(r.Header.Values("Authorization")) {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}

	a.status(w, r)
}

func (a *access) status(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(a.project)
}

func (a *access) allows(r *http.Request, minimum permission) bool {
	a.mu.Lock()
	defer a.mu.Unlock()

	return r.Header.Get("Origin") != "" && a.active.scope >= minimum && a.now().Before(a.active.until) && authorized(r.Header.Values("Authorization"), a.active.token)
}
