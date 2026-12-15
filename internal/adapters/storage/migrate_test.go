package storage

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func fixture(t *testing.T) string {
	t.Helper()

	dir := t.TempDir()
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(dir, database)

	db, err := connect(path)
	if err != nil {
		t.Fatal(err)
	}

	// The old schema is independent of the current migration definitions.
	_, err = db.Exec(`
 CREATE TABLE project(singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL UNIQUE, title TEXT NOT NULL) STRICT;
 INSERT INTO project VALUES(1,'p1','North');
 CREATE TABLE objects(id TEXT PRIMARY KEY);
 INSERT INTO objects VALUES('n1'),('s1');
 CREATE TABLE links(src TEXT, dst TEXT);
 INSERT INTO links VALUES('n1','s1');
 PRAGMA user_version=1;`)
	if err != nil {
		t.Fatal(err)
	}

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	if err := os.Chmod(path, 0o600); err != nil {
		t.Fatal(err)
	}

	return dir
}

func TestStorageChild(t *testing.T) {
	if len(os.Args) < 3 || os.Args[len(os.Args)-1] != "storage-child" {
		return
	}

	dir, action := os.Getenv("DOODLE_FIXTURE"), os.Getenv("DOODLE_INTERRUPT")
	if dir == "" || action == "" {
		return
	}

	p, err := open(dir, false, "", func(at string) {
		if action == at {
			os.Exit(41)
		}
	})
	if errors.Is(err, ErrBusy) && action == "busy" {
		return
	}

	if err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)
	t.Fatal("did not reach", action)
}

func child(t *testing.T, dir, action string, want int) {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestStorageChild$", "--", "storage-child")

	cmd.Env = append(os.Environ(), "DOODLE_FIXTURE="+dir, "DOODLE_INTERRUPT="+action)

	out, err := cmd.CombinedOutput()
	if cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != want {
		t.Fatalf("%s: %v %s", action, err, out)
	}
}

func TestProcessLock(t *testing.T) {
	dir := fixture(t)

	p, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}

	child(t, dir, "busy", 0)
	closeProject(t, p)
	checkRows(t, filepath.Join(dir, database), 2)
}

func TestInterruptedMigration(t *testing.T) {
	for _, at := range []string{"backup-create", "backup-copy", "backup-sync", "backup-link", "backup-unlink", "backup-ready", "schema", "version", "commit"} {
		t.Run(at, func(t *testing.T) {
			dir := fixture(t)
			path := filepath.Join(dir, database)
			child(t, dir, at, 41)

			expected := 1
			if at == "commit" {
				expected = 2
			}

			checkRows(t, path, expected)

			p, err := Open(dir, false)
			if err != nil {
				t.Fatal(err)
			}

			closeProject(t, p)
			checkRows(t, path, 2)

			backups, err := filepath.Glob(filepath.Join(dir, "before-v1-*.sqlite"))
			if err != nil || len(backups) == 0 {
				t.Fatal("missing backup", err)
			}

			for _, backup := range backups {
				checkRows(t, backup, 1)
			}
		})
	}
}

func checkRows(t *testing.T, path string, format int) {
	t.Helper()

	db, err := connect(path)
	if err != nil {
		t.Fatal(err)
	}

	defer func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	}()

	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != format {
		t.Fatalf("version %d want %d: %v", version, format, err)
	}

	for query, want := range map[string]string{
		"SELECT id||':'||title FROM project":                                      "p1:North",
		"SELECT group_concat(id ORDER BY id) FROM objects":                        "n1,s1",
		"SELECT group_concat(src||'>'||dst) FROM links":                           "n1>s1",
		"SELECT count(*) FROM pragma_table_info('project') WHERE name='revision'": map[int]string{1: "0", 2: "1"}[format],
	} {
		var got string
		if err := db.QueryRow(query).Scan(&got); err != nil || got != want {
			t.Fatalf("%s: got %q want %q: %v", query, got, want, err)
		}
	}

	if format == 2 {
		var revision int
		if err := db.QueryRow("SELECT revision FROM project").Scan(&revision); err != nil || revision != 1 {
			t.Fatal(revision, err)
		}
	}
}

func TestVersionGuards(t *testing.T) {
	dir := fixture(t)

	path := filepath.Join(dir, database)
	if _, err := Open(dir, true); !errors.Is(err, ErrUpgrade) {
		t.Fatal(err)
	}

	db, err := connect(path)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := db.Exec("PRAGMA user_version=99"); err != nil {
		t.Fatal(err)
	}

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	for _, ro := range []bool{false, true} {
		if _, err := Open(dir, ro); !errors.Is(err, ErrNewer) {
			t.Fatal(err)
		}
	}

	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("newer metadata changed", err)
	}

	list, err := os.ReadDir(dir)
	if err != nil || len(list) != 1 {
		t.Fatal("unexpected project writes", err)
	}
}
