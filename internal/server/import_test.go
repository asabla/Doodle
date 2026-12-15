package server

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/adapters/storage"
	"github.com/asabla/Doodle/internal/app/research"
)

type paused struct {
	Importer
	ready   chan struct{}
	proceed chan struct{}
}

func (p paused) StageImport(ctx context.Context, d research.Delivery, r io.Reader) (research.Publish, error) {
	publish, err := p.Importer.StageImport(ctx, d, r)
	close(p.ready)

	select {
	case <-p.proceed:
		return publish, err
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
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()

	dir := filepath.Join(t.TempDir(), "project")

	p, err := storage.Create(dir, "Log")
	if err != nil {
		t.Fatal(err)
	}

	info, err := p.Inspect(ctx)
	if err != nil {
		t.Fatal(err)
	}

	importer := paused{p, make(chan struct{}), make(chan struct{})}
	a := &access{project: Project{ID: info.ID, Imports: importer, InputLimit: 1024}, uploads: make(chan struct{}, 1), now: time.Now}
	c := &control{file: filepath.Join(t.TempDir(), "owner.json")}

	l, err := c.listen()
	if err != nil {
		t.Fatal(err)
	}

	running, stop := context.WithCancel(ctx)
	defer stop()

	done := make(chan error, 1)
	go func() { done <- run(running, l, c.handler(a)) }()

	want := 1
	if revoke {
		want = 0
	}

	checkDraining(t, ctx, stop, c, importer, info.ID, revoke)

	if err := <-done; err != nil {
		t.Fatal(err)
	}

	if err := p.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := storage.Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = reopened.Close() }()

	changes, err := reopened.Changes(ctx, info.ID, 0, 10)
	if err != nil || len(changes) != want {
		t.Fatal(changes, err)
	}
}

func checkDraining(t *testing.T, ctx context.Context, stop context.CancelFunc, c *control, importer paused, id string, revoke bool) {
	t.Helper()

	upload := make(chan int, 1)

	go func() {
		d := research.Delivery{Project: id, Key: "retry", Name: "log", Method: "file", Size: 3, Digest: fmt.Sprintf("%x", sha256.Sum256([]byte("log")))}

		res, err := Upload(ctx, c.file, d, strings.NewReader("log"))
		if err != nil {
			upload <- 0
			return
		}

		_ = res.Body.Close()
		upload <- res.StatusCode
	}()

	select {
	case <-importer.ready:
	case <-ctx.Done():
		t.Fatal("upload did not reach staging")
	}

	want := http.StatusOK

	if revoke {
		res, err := OwnerRequest(ctx, c.file, http.MethodPost, "/revoke")
		if err != nil {
			t.Fatal(err)
		}

		_ = res.Body.Close()
		want = http.StatusForbidden
	}

	stop()
	close(importer.proceed)

	if got := <-upload; got != want {
		t.Fatalf("status %d, want %d", got, want)
	}
}
