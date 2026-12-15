// Package storage owns the SQLite connection and the lifetime of a project lock.
package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sync"

	_ "modernc.org/sqlite"
)

const database = "metadata.sqlite"

var (
	ErrBusy     = errors.New("project is in use, connect to its owner or close it first")
	ErrNewer    = errors.New("newer project format, update Doodle")
	ErrUpgrade  = errors.New("open for writing to upgrade this project")
	ErrReadOnly = errors.New("project is read only")
	ErrConflict = errors.New("project revision changed")
)

type Project struct {
	// Keep the directory locked until every operation has left its transaction.
	lifetime  sync.RWMutex
	transfers sync.RWMutex
	db        *sql.DB
	dir       *os.File
	readOnly  bool
}

type Info struct {
	ID       string
	Title    string
	Revision int64
	Format   int
}

func Create(path, title string) (*Project, error) {
	if title == "" {
		return nil, errors.New("give the project a title")
	}

	if err := os.Mkdir(path, 0o700); err != nil {
		return nil, err
	}

	return open(path, false, title, nil)
}

// Open takes an exclusive writer lock or a shared reader lock. Inspection
// never upgrades the file. The owner must close the handle before moving it.
func Open(path string, readOnly bool) (*Project, error) {
	return open(path, readOnly, "", nil)
}

func open(path string, readOnly bool, title string, after checkpoint) (*Project, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}

	dir, err := lock(absolute, readOnly)
	if err != nil {
		return nil, err
	}

	p := &Project{dir: dir, readOnly: readOnly}
	if err := p.connect(title, after); err != nil {
		return nil, errors.Join(err, p.Close())
	}

	return p, nil
}

func (p *Project) connect(title string, after checkpoint) error {
	path, err := filepath.Abs(filepath.Join(p.dir.Name(), database))
	if err != nil {
		return err
	}

	if title != "" {
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
		if err != nil {
			return err
		}

		if err := file.Close(); err != nil {
			return err
		}
	} else if err := checkFiles(path); err != nil {
		return err
	}

	mode := "rw"
	if p.readOnly {
		mode = "ro"
	}

	location := url.URL{Scheme: "file", Path: path, RawQuery: "mode=" + mode + "&_pragma=trusted_schema(0)&_pragma=foreign_keys(1)"}

	p.db, err = connect(location.String())
	if err != nil {
		return err
	}

	return p.prepare(path, title, after)
}

func connect(dsn string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}

	db.SetMaxOpenConns(1)

	return db, nil
}

// Temporary runs the same migrations and transactions in a private memory database.
func Temporary(title string) (*Project, error) {
	if title == "" {
		return nil, errors.New("give the project a title")
	}

	db, err := connect(":memory:?_pragma=trusted_schema(0)&_pragma=foreign_keys(1)")
	if err != nil {
		return nil, err
	}

	p := &Project{db: db}
	if err := p.prepare("", title, nil); err != nil {
		return nil, errors.Join(err, p.Close())
	}

	return p, nil
}

func (p *Project) Close() error {
	p.lifetime.Lock()
	defer p.lifetime.Unlock()

	var err error
	if p.db != nil {
		err = p.db.Close()
	}

	if p.dir != nil {
		err = errors.Join(err, p.dir.Close())
	}

	return err
}

func (p *Project) Inspect(ctx context.Context) (Info, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	var info Info

	err := p.db.QueryRowContext(ctx, "SELECT id,title,revision FROM project WHERE singleton=1").Scan(&info.ID, &info.Title, &info.Revision)
	if err != nil {
		return Info{}, fmt.Errorf("read project: %w", err)
	}

	info.Format = len(steps)

	return info, nil
}

// Edit exposes only the operations permitted within one transaction.
type Edit struct{ tx *sql.Tx }

func (e Edit) Rename(title string) error {
	if title == "" {
		return errors.New("give the project a title")
	}

	_, err := e.tx.Exec("UPDATE project SET title=? WHERE singleton=1", title)

	return err
}

// Update commits the revision and the edit together. Do not call Project
// methods inside the callback, which owns the only connection.
func (p *Project) Update(ctx context.Context, expected int64, edit func(Edit) error) error {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return ErrReadOnly
	}

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	result, err := tx.Exec("UPDATE project SET revision=revision+1 WHERE singleton=1 AND revision=?", expected)
	if err != nil {
		return err
	}

	n, err := result.RowsAffected()
	if err != nil {
		return err
	}

	if n != 1 {
		return ErrConflict
	}

	if err := edit(Edit{tx}); err != nil {
		return err
	}

	return tx.Commit()
}
