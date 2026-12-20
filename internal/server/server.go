// Package server provides the loopback transport for the Doodle browser client.
package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/asabla/Doodle/web"
)

// Open runs only after binding. A port conflict must not create or upgrade a project.
type Open func() (Project, io.Closer, error)

func Start(ctx context.Context, port int, version string, out io.Writer, open Open) error {
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return fmt.Errorf("listen on loopback port %d: %w", port, err)
	}

	defer func() { _ = listener.Close() }()

	if open == nil {
		host := listener.Addr().String()
		if _, err := fmt.Fprintf(out, "http://%s/\n", host); err != nil {
			return err
		}

		return run(ctx, listener, handler(host, version, nil))
	}

	return serveProject(ctx, listener, version, out, open)
}

func serveProject(ctx context.Context, listener net.Listener, version string, out io.Writer, open Open) error {
	dir, err := os.MkdirTemp("", "doodle-")
	if err != nil {
		return err
	}

	defer func() { _ = os.RemoveAll(dir) }()

	owner := &control{file: filepath.Join(dir, "owner.json")}

	private, err := owner.listen()
	if err != nil {
		return fmt.Errorf("start private listener: %w", err)
	}

	defer func() { _ = private.Close() }()

	project, closer, err := open()
	if err != nil {
		return err
	}

	session := &access{uploads: make(chan struct{}, max(1, project.Workers)), project: project, now: time.Now, api: newRecords(project)}

	err = servePair(ctx, listener, private, owner, session, version, out)

	return errors.Join(err, closer.Close())
}

func servePair(ctx context.Context, public, private net.Listener, owner *control, session *access, version string, out io.Writer) error {
	host := public.Addr().String()

	path := "/"
	if !session.project.Headless {
		path = "/?project"
	}

	if _, err := fmt.Fprintf(out, "http://%s%s\n%s\n", host, path, owner.file); err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		done <- run(ctx, private, owner.handler(session))

		cancel()
	}()

	err := run(ctx, public, handler(host, version, session))

	cancel()

	return errors.Join(err, <-done)
}

func run(ctx context.Context, listener net.Listener, h http.Handler) error {
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}

	done := make(chan error, 1)
	go func() { done <- srv.Serve(listener) }()

	var result error

	select {
	case err := <-done:
		result = fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}

	shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	if err := srv.Shutdown(shutdown); err != nil {
		return errors.Join(result, err, srv.Close())
	}

	return result
}

func handler(host, version string, session *access) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/version", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, version)
	})

	if session != nil && !session.project.Headless {
		mux.HandleFunc("POST /api/session", session.request)

		if session.project.canvasBrowser() {
			mux.HandleFunc("POST "+canvasSession, session.request)
			mux.HandleFunc("POST "+linkSession, session.request)
			mux.HandleFunc("POST "+manageSession, session.request)
			mux.HandleFunc("POST "+canvasPath, session.browserCanvas)
		}

		mux.HandleFunc("GET /api/project", session.inspect)

		if session.project.Records != nil {
			mux.HandleFunc("POST /api/v1", session.browserRecords)
			mux.HandleFunc("POST "+questionSession, session.request)
			mux.HandleFunc("POST "+questionPath, session.browserQuestions)

			if session.project.Search != nil {
				if session.project.Images != nil {
					mux.HandleFunc("POST "+imagePath, session.browserLibrary)
				}

				mux.HandleFunc("POST "+searchPath, session.browserLibrary)
				mux.HandleFunc("POST "+sourcesPath, session.browserLibrary)
				mux.HandleFunc("POST "+passagePath, session.browserLibrary)
			}
		}
	}

	web.Register(mux)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origins := r.Header.Values("Origin")
		if r.Host != host || len(origins) > 1 || (len(origins) == 1 && origins[0] != "http://"+host) {
			http.Error(w, "Unexpected host or origin", http.StatusForbidden)
			return
		}

		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
		mux.ServeHTTP(w, r)
	})
}
