package server

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/adapters/storage"
	"github.com/asabla/Doodle/internal/app/research"
)

// Upload errors may contain a private path or a URL. Record fixed phase
// names and error categories only, including for errors wrapped by HTTP.
func importFailure(err error) string {
	var network net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "deadline exceeded"
	case errors.Is(err, context.Canceled):
		return "canceled"
	case errors.Is(err, io.EOF):
		return "unexpected disconnect"
	case errors.As(err, &network) && network.Timeout():
		return "network timeout"
	default:
		return "other request failure"
	}
}

type importTrace struct {
	start  time.Time
	mu     sync.Mutex
	events []string
}

func (tr *importTrace) mark(phase string) {
	tr.mu.Lock()
	defer tr.mu.Unlock()

	tr.events = append(tr.events, fmt.Sprintf("%s at %s", phase, time.Since(tr.start).Round(time.Millisecond)))
}

func (tr *importTrace) report(t *testing.T) {
	if t.Failed() {
		tr.mu.Lock()
		defer tr.mu.Unlock()

		t.Log("import timeline:", strings.Join(tr.events, ", "))
	}
}

type paused struct {
	trace *importTrace
	Importer
	ready   chan struct{}
	proceed chan struct{}
}

func (p paused) StageImport(ctx context.Context, d research.Delivery, r io.Reader) (research.Publish, error) {
	p.trace.mark("staging started")

	publish, err := p.Importer.StageImport(ctx, d, r)
	if err != nil {
		p.trace.mark("staging failed: " + importFailure(err))
	} else {
		p.trace.mark("staged")
	}

	close(p.ready)

	select {
	case <-p.proceed:
		if err != nil {
			return nil, err
		}

		return func(ctx context.Context, at time.Time) (research.Receipt, error) {
			p.trace.mark("publication started")

			result, err := publish(ctx, at)
			if err != nil {
				p.trace.mark("publication failed: " + importFailure(err))
			} else {
				p.trace.mark("published")
			}

			return result, err
		}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestStopDuringImport(t *testing.T) {
	for _, revoke := range []bool{false, true} {
		t.Run(fmt.Sprintf("revoked=%v", revoke), func(t *testing.T) { stopDuringImport(t, revoke) })
	}
}

func stopDuringImport(t *testing.T, revoke bool) {
	trace := &importTrace{start: time.Now()}

	t.Cleanup(func() { trace.report(t) })

	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()

	dir := filepath.Join(t.TempDir(), "project")

	p, err := storage.Create(dir, "Log")
	if err != nil {
		t.Fatal("create project:", importFailure(err))
	}

	closeProject := sync.OnceValue(p.Close)

	t.Cleanup(func() { _ = closeProject() })

	info, err := p.Inspect(ctx)
	if err != nil {
		t.Fatal("inspect project:", importFailure(err))
	}

	trace.mark("project ready")
	importer := paused{trace, p, make(chan struct{}), make(chan struct{})}
	a := &access{project: Project{ID: info.ID, Imports: importer, InputLimit: 1024}, uploads: make(chan struct{}, 1), now: time.Now}
	c := &control{file: filepath.Join(t.TempDir(), "owner.json")}

	l, err := c.listen()
	if err != nil {
		t.Fatal("start owner listener:", importFailure(err))
	}

	running, stop := context.WithCancel(ctx)
	defer stop()

	done := make(chan error, 1)
	go func() { done <- run(running, l, c.handler(a)) }()

	wait := sync.OnceValue(func() error { return <-done })

	t.Cleanup(func() { _ = wait() })

	trace.mark("listener ready")
	checkDraining(t, ctx, stop, c, importer, info.ID, revoke)

	if err := wait(); err != nil {
		t.Fatal("server shutdown:", importFailure(err))
	}

	trace.mark("server stopped")

	if err := closeProject(); err != nil {
		t.Fatal("close project:", importFailure(err))
	}

	checkStoredImport(t, ctx, trace, dir, info.ID, revoke)
}

func checkStoredImport(t *testing.T, ctx context.Context, trace *importTrace, dir, id string, revoke bool) {
	t.Helper()

	want := 1
	if revoke {
		want = 0
	}

	reopened, err := storage.Open(dir, false)
	if err != nil {
		t.Fatal("reopen project:", importFailure(err))
	}

	defer func() { _ = reopened.Close() }()

	trace.mark("project reopened")

	changes, err := reopened.Changes(ctx, id, 0, 10)
	if err != nil {
		t.Fatal("read changes:", importFailure(err))
	}

	if len(changes) != want {
		t.Fatalf("got %d changes after restart, want %d", len(changes), want)
	}
}

func checkDraining(t *testing.T, ctx context.Context, stop context.CancelFunc, c *control, importer paused, id string, revoke bool) {
	t.Helper()

	type outcome struct {
		status int
		err    error
	}

	upload := make(chan outcome, 1)

	go func() {
		d := research.Delivery{Project: id, Key: "retry", Name: "log", Method: "file", Size: 3, Digest: fmt.Sprintf("%x", sha256.Sum256([]byte("log")))}

		res, err := Upload(ctx, c.file, d, strings.NewReader("log"))
		if err != nil {
			upload <- outcome{err: err}
			return
		}

		_ = res.Body.Close()
		upload <- outcome{status: res.StatusCode}
	}()

	select {
	case <-importer.ready:
	case got := <-upload:
		if got.err != nil {
			t.Fatalf("before staging completed: %s", importFailure(got.err))
		}

		t.Fatalf("before staging completed: HTTP %d", got.status)
	case <-ctx.Done():
		t.Fatalf("waiting for staging: %s", importFailure(ctx.Err()))
	}

	want := http.StatusOK

	if revoke {
		importer.trace.mark("revoking")

		res, err := OwnerRequest(ctx, c.file, http.MethodPost, "/revoke")
		if err != nil {
			t.Fatal("revocation:", importFailure(err))
		}

		_ = res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("revocation: HTTP %d", res.StatusCode)
		}

		want = http.StatusForbidden
	}

	importer.trace.mark("stopping server and releasing upload")
	stop()
	close(importer.proceed)

	got := <-upload

	importer.trace.mark("upload returned")

	if got.err != nil {
		t.Fatalf("upload during shutdown: %s, want HTTP %d", importFailure(got.err), want)
	}

	if got.status != want {
		t.Fatalf("status %d, want %d", got.status, want)
	}
}

func TestImportFailureHidesPrivateDetails(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want string
	}{
		{fmt.Errorf("private URL: %w", context.DeadlineExceeded), "deadline exceeded"},
		{fmt.Errorf("private token: %w", context.Canceled), "canceled"},
		{io.EOF, "unexpected disconnect"},
		{errors.New("private owner file"), "other request failure"},
	} {
		if got := importFailure(tc.err); got != tc.want {
			t.Errorf("got %q, want %q", got, tc.want)
		}
	}
}
