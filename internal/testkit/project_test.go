package testkit_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/testkit"
)

func TestParallelProjects(t *testing.T) {
	var paths [2]string

	t.Cleanup(func() {
		if paths[0] == "" || paths[1] == "" || paths[0] == paths[1] {
			t.Fatalf("expected two distinct paths, got %q", paths)
		}
	})

	for i, name := range []string{"north", "south"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			start := time.Date(2026, 6, 18, 8, 40, 0, 0, time.UTC)
			p := testkit.New(t, start, 7)
			paths[i] = filepath.Join(p.Dir, "note")
			checkProject(t, p, paths[i], name, start)
		})
	}
}

func checkProject(t *testing.T, p *testkit.Project, path, name string, start time.Time) {
	t.Helper()

	if err := os.WriteFile(path, []byte(name), 0o600); err != nil {
		t.Fatal(err)
	}

	got, err := os.ReadFile(path)
	if err != nil || string(got) != name {
		t.Fatalf("read %q, %v", got, err)
	}

	if p.NextID() != "test-7-1" || p.NextID() != "test-7-2" || p.Now() != start {
		t.Fatal("unexpected initial project state")
	}

	p.Advance(2 * time.Minute)

	if got := p.Now().Format(time.RFC3339); got != "2026-06-18T08:42:00Z" {
		t.Fatalf("station time %s", got)
	}
}

func TestOfflineClient(t *testing.T) {
	client := testkit.OfflineClient()
	for _, url := range []string{"https://example.invalid", "http://127.0.0.1"} {
		res, err := client.Get(url)
		if err == nil {
			_ = res.Body.Close()
		}

		if !errors.Is(err, testkit.ErrNetwork) {
			t.Fatalf("expected blocked request for %s, got %v", url, err)
		}
	}
}

func TestTruncatedWrite(t *testing.T) {
	for _, tc := range []struct {
		limit int
		want  string
		err   error
	}{
		{0, "", io.ErrShortWrite},
		{1, "a", io.ErrShortWrite},
		{2, "ab", io.ErrShortWrite},
		{3, "abc", nil},
	} {
		var dst bytes.Buffer

		worker := testkit.Worker{Chunks: []string{"a", "bc"}}

		err := worker.Run(t.Context(), testkit.Truncate(&dst, tc.limit))
		if !errors.Is(err, tc.err) || dst.String() != tc.want {
			t.Fatalf("limit %d: got %q, %v", tc.limit, dst.String(), err)
		}
	}
}

func TestWorkerFailure(t *testing.T) {
	var dst bytes.Buffer

	worker := testkit.Worker{Chunks: []string{"partial"}, Err: io.ErrUnexpectedEOF}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	if err := worker.Run(ctx, &dst); !errors.Is(err, context.Canceled) || dst.Len() != 0 {
		t.Fatalf("cancelled worker wrote %q, returned %v", dst.String(), err)
	}

	if err := worker.Run(t.Context(), &dst); !errors.Is(err, io.ErrUnexpectedEOF) || dst.String() != "partial" {
		t.Fatalf("failed worker wrote %q, returned %v", dst.String(), err)
	}
}
