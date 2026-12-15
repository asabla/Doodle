package storage

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func inspect(t *testing.T, p *Project) Info {
	t.Helper()

	info, err := p.Inspect(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	return info
}

func closeProject(t *testing.T, p *Project) {
	t.Helper()

	if err := p.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestTransactions(t *testing.T) {
	for _, kind := range []string{"disk", "memory"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "project ? # %")

			var (
				p   *Project
				err error
			)
			if kind == "disk" {
				p, err = Create(path, "North")
			} else {
				p, err = Temporary("North")
			}

			if err != nil {
				t.Fatal(err)
			}

			want := transactions(t, p)
			closeProject(t, p)

			if kind == "disk" {
				checkReopen(t, path, want)
			}
		})
	}
}

func transactions(t *testing.T, p *Project) Info {
	t.Helper()

	first := inspect(t, p)
	if first.ID == "" || first.Title != "North" || first.Format != 4 || first.Revision != 1 {
		t.Fatal(first)
	}

	stop := errors.New("stop")

	err := p.Update(t.Context(), 1, func(edit Edit) error {
		if err := edit.Rename("discarded"); err != nil {
			return err
		}

		return stop
	})
	if !errors.Is(err, stop) || inspect(t, p) != first {
		t.Fatal("failed edit changed the project", err)
	}

	if err := p.Update(t.Context(), 1, func(edit Edit) error { return edit.Rename("South") }); err != nil {
		t.Fatal(err)
	}

	if err := p.Update(t.Context(), 1, nil); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}

	want := Info{ID: first.ID, Title: "South", Revision: 2, Format: 4}
	if got := inspect(t, p); got != want {
		t.Fatal(got)
	}

	return want
}

func checkReopen(t *testing.T, path string, want Info) {
	t.Helper()

	if _, err := Create(path, "overwrite"); !errors.Is(err, os.ErrExist) {
		t.Fatal("replaced existing project")
	}

	p, err := Open(path, true)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	if got := inspect(t, p); got != want {
		t.Fatal(got)
	}

	if err := p.Update(t.Context(), 2, nil); !errors.Is(err, ErrReadOnly) {
		t.Fatal(err)
	}

	reader, err := Open(path, true)
	if err != nil {
		t.Fatal(err)
	}

	closeProject(t, reader)

	if _, err := Open(path, false); !errors.Is(err, ErrBusy) {
		t.Fatal("writer accepted with active reader", err)
	}
}

func TestMetadataLinks(t *testing.T) {
	dir := t.TempDir()

	path := filepath.Join(dir, database)
	if err := os.Symlink(filepath.Join(t.TempDir(), "elsewhere"), path); err != nil {
		t.Fatal(err)
	}

	if _, err := Open(dir, false); err == nil {
		t.Fatal("followed symlink")
	}
}
