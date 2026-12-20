package server

import "net/http"

func (a *access) approval(scope permission) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !a.authorize(r.PathValue("code"), scope) {
			w.WriteHeader(http.StatusForbidden)
			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// Library reads check the grant again after storage returns. An owner may
// revoke access or approve a different tab while a lookup is running.
func (a *access) browserLibrary(w http.ResponseWriter, r *http.Request) {
	allowed := func() bool { return a.allows(r, readLibrary) }

	switch r.URL.Path {
	case imagePath:
		a.image(w, r, allowed)
	case passagePath:
		a.passage(w, r, allowed)
	case sourcesPath:
		a.sources(w, r, allowed)
	case searchPath:
		a.search(w, r, allowed, false)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}
