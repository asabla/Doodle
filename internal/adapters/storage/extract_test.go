package storage

import (
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/extract"
)

func TestStoredExtraction(t *testing.T) {
	p, source, dir := sourceProject(t)

	data, err := os.ReadFile("../../../testdata/north-sound/inputs/vessel-log.txt")
	if err != nil {
		t.Fatal(err)
	}

	original := acquire(t, p, source, "misleading.png", string(data))
	at := time.Unix(99, 0)

	first, err := p.ExtractText(t.Context(), original.Version, at)
	if err != nil {
		t.Fatal(err)
	}

	second, err := p.ExtractText(t.Context(), original.Version, at)
	if err != nil || first.Version == second.Version || first.Digest != second.Digest {
		t.Fatal(err)
	}

	closeProject(t, p)

	p, err = Open(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	stored, err := p.Asset(t.Context(), first.Version)
	if err != nil || stored.Parser != extract.Builtin || len(stored.Inputs) != 1 || stored.Inputs[0] != original.Version {
		t.Fatal(stored, err)
	}

	checkManifest(t, readContent(t, p, first.Version), data)
}

func checkManifest(t *testing.T, raw string, data []byte) {
	t.Helper()

	var m extract.Manifest
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		t.Fatal(err)
	}

	if !m.Complete || m.Text != string(data) || m.Version != 1 || len(m.Lines) == 0 || m.Lines[len(m.Lines)-1].End != len(data) {
		t.Fatal("lost original text or offsets")
	}
}

func TestFailedExtraction(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	original := acquire(t, p, source, "looks-like.txt", "a\x00b")

	failed, err := p.ExtractText(t.Context(), original.Version, time.Unix(99, 0))
	if !errors.Is(err, extract.ErrUnsupported) || failed.Status != "failed" {
		t.Fatal(failed, err)
	}

	if _, err := p.OpenAsset(t.Context(), failed.Version); !errors.Is(err, ErrNoContent) {
		t.Fatal(err)
	}

	if readContent(t, p, original.Version) != "a\x00b" {
		t.Fatal("lost original")
	}
}
