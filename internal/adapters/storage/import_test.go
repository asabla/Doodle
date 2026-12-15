package storage

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func delivery(project string) research.Delivery {
	return research.Delivery{Project: project, Name: "ship/log.txt", Key: "batch-a", Method: "file", Size: 3, Digest: fmt.Sprintf("%x", sha256.Sum256([]byte("log")))}
}

func TestImportCommitBoundary(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	d := delivery(source.Project)

	publish, err := p.StageImport(t.Context(), d, strings.NewReader("log"))
	if err != nil {
		t.Fatal(err)
	}

	// Fail at the last insert, after the source and acquisition have been written.
	if _, err := p.db.Exec("CREATE TEMP TRIGGER fail_event BEFORE INSERT ON job_events BEGIN SELECT RAISE(ABORT,'stop'); END"); err != nil {
		t.Fatal(err)
	}

	if _, err := publish(t.Context(), time.Now()); err == nil {
		t.Fatal("expected failure")
	}

	checkImportCounts(t, p, 0)

	if _, err := p.db.Exec("DROP TRIGGER fail_event"); err != nil {
		t.Fatal(err)
	}

	r, err := publish(t.Context(), time.Now())
	if err != nil {
		t.Fatal(err)
	}

	again, err := publish(t.Context(), time.Now())
	if err != nil || again != r {
		t.Fatal("replayed receipt changed", err)
	}

	checkImportCounts(t, p, 1)

	if readContent(t, p, research.Ref{Project: d.Project, ID: r.Version}) != "log" {
		t.Fatal("wrong original")
	}
}

func checkImportCounts(t *testing.T, p *Project, want int) {
	t.Helper()

	for _, table := range []string{"research_changes", "research_records", "asset_versions", "jobs", "job_events", "job_chunks"} {
		var count int
		if err := p.db.QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil {
			t.Fatal(err)
		}

		if strings.HasPrefix(table, "research_") {
			count--
		}

		if count != want {
			t.Errorf("%s got %d, want %d", table, count, want)
		}
	}
}

func TestInterruptedImport(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	d := delivery(source.Project)
	if _, err := p.StageImport(t.Context(), d, strings.NewReader("x")); !errors.Is(err, ErrSize) {
		t.Fatal(err)
	}

	if _, err := p.StageImport(t.Context(), d, strings.NewReader("bad")); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}

	publish, err := p.StageImport(t.Context(), d, strings.NewReader("log"))
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	if _, err := publish(ctx, time.Now()); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}

	checkImportCounts(t, p, 0)
}
