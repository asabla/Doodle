package storage

import (
	"crypto/rand"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

//go:embed migrations/000001_project.sql
var createProject string

//go:embed migrations/000002_revision.sql
var addRevision string

var steps = []string{createProject, addRevision}

// checkpoint lets the crash test stop the actual process between writes.
type checkpoint func(string)

func (c checkpoint) reached(name string) {
	if c != nil {
		c(name)
	}
}

func (p *Project) prepare(path, title string, after checkpoint) error {
	var version int
	if err := p.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}

	if version > len(steps) {
		return ErrNewer
	}

	if title == "" {
		if version < 1 {
			return errors.New("unknown project format")
		}

		if err := validate(p.db, version); err != nil {
			return err
		}
	}

	if version == len(steps) {
		return nil
	}

	if p.readOnly {
		return ErrUpgrade
	}

	if version != 0 {
		if err := p.backup(path, version, after); err != nil {
			return fmt.Errorf("backup before upgrading: %w", err)
		}
	}

	return p.migrate(version, title, after)
}

type query interface{ QueryRow(string, ...any) *sql.Row }

func validate(q query, version int) error {
	var (
		id, title string
		revision  int64
	)

	columns := "id,title,1"
	if version >= 2 {
		columns = "id,title,revision"
	}

	err := q.QueryRow("SELECT "+columns+" FROM project WHERE singleton=1").Scan(&id, &title, &revision)
	if err != nil {
		return fmt.Errorf("invalid project: %w", err)
	}

	if id == "" || title == "" || revision < 1 {
		return errors.New("invalid project identity or revision")
	}

	return nil
}

func (p *Project) migrate(version int, title string, after checkpoint) error {
	tx, err := p.db.Begin()
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	for i := version; i < len(steps); i++ {
		if _, err := tx.Exec(steps[i]); err != nil {
			return fmt.Errorf("migration %d: %w", i+1, err)
		}

		after.reached("schema")

		if i == 0 {
			if _, err := tx.Exec("INSERT INTO project (singleton,id,title) VALUES (1,?,?)", rand.Text(), title); err != nil {
				return err
			}

			after.reached("identity")
		}

		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version=%d", i+1)); err != nil {
			return err
		}

		after.reached("version")
	}

	if err := validate(tx, len(steps)); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return err
	}

	after.reached("commit")

	return nil
}

// The first read has recovered any hot journal. With the directory locked
// and WAL excluded, the closed set of committed pages is the database file.
func (p *Project) backup(path string, version int, after checkpoint) error {
	source, err := os.Open(path)
	if err != nil {
		return err
	}

	defer func() { _ = source.Close() }()

	dest, err := os.CreateTemp(filepath.Dir(path), fmt.Sprintf("before-v%d-*.partial", version))
	if err != nil {
		return err
	}

	after.reached("backup-create")

	if err := copyBackup(dest, source, after); err != nil {
		return err
	}

	name := dest.Name()
	// Never replace an earlier backup, even after an interrupted upgrade.
	if err := os.Link(name, strings.TrimSuffix(name, ".partial")+".sqlite"); err != nil {
		return err
	}

	after.reached("backup-link")

	if err := os.Remove(name); err != nil {
		return err
	}

	after.reached("backup-unlink")

	if err := p.dir.Sync(); err != nil {
		return err
	}

	after.reached("backup-ready")

	return nil
}

func copyBackup(dest *os.File, src io.Reader, after checkpoint) (err error) {
	defer func() { err = errors.Join(err, dest.Close()) }()

	if _, err := io.Copy(dest, src); err != nil {
		return err
	}

	after.reached("backup-copy")

	if err := dest.Sync(); err != nil {
		return err
	}

	after.reached("backup-sync")

	return nil
}
