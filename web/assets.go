// Package web exposes only the public files of the browser client.
package web

import (
	"io/fs"
	"net/http"
)

// Register keeps test files and Go source private in both build modes.
func Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /{$}", asset("index.html", "text/html; charset=utf-8"))
	mux.HandleFunc("GET /style.css", asset("style.css", "text/css; charset=utf-8"))
	mux.HandleFunc("GET /questions.js", asset("questions.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /question-filters.js", asset("question-filters.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /app.js", asset("app.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /canvas.js", asset("canvas.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /backlinks.js", asset("backlinks.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /relationships.js", asset("relationships.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /canvas-reader.js", asset("canvas-reader.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /places.js", asset("places.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /connections.js", asset("connections.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /ink.js", asset("ink.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /board.js", asset("board.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /canvas.css", asset("canvas.css", "text/css; charset=utf-8"))
	mux.HandleFunc("GET /passage-picker.js", asset("passage-picker.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /search-file.js", asset("search-file.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /source-list.js", asset("source-list.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /image-view.js", asset("image-view.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /library.js", asset("library.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /reader.js", asset("reader.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("GET /status.js", asset("status.js", "text/javascript; charset=utf-8"))
}

func asset(name, mediaType string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		data, err := fs.ReadFile(assets, name)
		if err != nil {
			http.Error(w, "Cannot load "+name, http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", mediaType)
		_, _ = w.Write(data)
	}
}
