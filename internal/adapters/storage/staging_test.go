package storage

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

type stopProcess struct{}

func (stopProcess) Read([]byte) (int, error) {
	os.Exit(41)
	return 0, io.EOF
}

func interruptedTransfer(t *testing.T, p *Project) {
	t.Helper()
	id := inspect(t, p).ID

	records, err := p.ListRecords(t.Context(), id, RecordFilter{Kind: research.Source, Limit: 1})
	if err != nil || len(records) != 1 {
		t.Fatal(records, err)
	}

	src := io.MultiReader(strings.NewReader("unfinished"), stopProcess{})
	_, err = p.Acquire(t.Context(), records[0].Ref, "interrupted", time.Now(), 20, src)
	t.Fatal("expected process to stop mid-stream", err)
}

func TestInterruptedTransfer(t *testing.T) {
	p, source, dir := sourceProject(t)
	first := acquire(t, p, source, "original", "keep")
	closeProject(t, p)
	child(t, dir, "transfer", 41)

	p, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	list, err := p.StagingReport()
	if err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}

	contents, err := os.ReadFile(filepath.Join(dir, "staging", list[0]))
	if err != nil || string(contents) != "unfinished" {
		t.Fatal("dry run changed staged bytes", err)
	}

	versions, err := p.Versions(t.Context(), source, 0, 10)
	if err != nil || len(versions) != 1 || versions[0] != first.Version {
		t.Fatal(versions, err)
	}

	if readContent(t, p, first.Version) != "keep" {
		t.Fatal("lost original")
	}
}

func TestRejectStagingLink(t *testing.T) {
	p, source, dir := sourceProject(t)
	defer closeProject(t, p)

	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(dir, "staging")); err != nil {
		t.Fatal(err)
	}

	if _, err := p.Acquire(t.Context(), source, "file", time.Now(), 3, strings.NewReader("abc")); err == nil {
		t.Fatal("followed staging link")
	}

	if files, err := os.ReadDir(outside); err != nil || len(files) != 0 {
		t.Fatal(files, err)
	}
}
