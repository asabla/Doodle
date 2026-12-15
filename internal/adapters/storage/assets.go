package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"io"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

// Asset identifies one acquisition or processing attempt. Inputs are ordered
// version references. Digest identifies bytes, never the delivery or attempt.
type Asset struct {
	Sequence            int64
	Version, Source     research.Ref
	Acquisition, Origin string
	At                  time.Time
	Digest              string
	Size                int64
	Process
}

type Process struct {
	Inputs                                 []research.Ref
	Parser, ParserVersion, Options, Status string
}

func (p *Project) Acquire(ctx context.Context, source research.Ref, origin string, at time.Time, size int64, src io.Reader) (Asset, error) {
	if origin == "" || src == nil {
		return Asset{}, research.ErrInvalid
	}

	asset := Asset{Source: source, Origin: origin, Acquisition: rand.Text(), At: at.UTC(), Size: size, Process: Process{Status: "complete"}}

	return p.store(ctx, asset, src)
}

// Derive records each attempt separately. A failure can never publish output.
func (p *Project) Derive(ctx context.Context, source research.Ref, run Process, at time.Time, size int64, src io.Reader) (Asset, error) {
	if len(run.Inputs) == 0 || run.Parser == "" || run.ParserVersion == "" {
		return Asset{}, research.ErrInvalid
	}

	switch run.Status {
	case "complete":
		if src == nil {
			return Asset{}, research.ErrInvalid
		}
	case "failed":
		if src != nil || size != 0 {
			return Asset{}, research.ErrInvalid
		}
	default:
		return Asset{}, research.ErrInvalid
	}

	return p.store(ctx, Asset{Source: source, At: at.UTC(), Size: size, Process: run}, src)
}

func (p *Project) store(ctx context.Context, a Asset, src io.Reader) (Asset, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return Asset{}, ErrReadOnly
	}

	if a.At.IsZero() {
		return Asset{}, research.ErrInvalid
	}

	if err := checkSource(p.db, a); err != nil {
		return Asset{}, err
	}

	root, err := p.fileRoot()
	if err != nil {
		return Asset{}, err
	}

	defer func() { _ = root.Close() }()
	// Keep the staging report out of active transfers. Database writers still
	// have access to the project while the reader streams into its private file.
	p.transfers.RLock()
	defer p.transfers.RUnlock()

	a.Version = research.Ref{Project: a.Source.Project, ID: rand.Text()}
	if src != nil {
		a.Digest, err = install(ctx, root, src, a.Size)
		if err != nil {
			return Asset{}, err
		}
	}

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return Asset{}, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := checkSource(tx, a); err != nil {
		return Asset{}, err
	}

	a.Sequence, err = insertAsset(tx, a)
	if err != nil {
		return Asset{}, err
	}

	if err := tx.Commit(); err != nil {
		return Asset{}, err
	}

	return a, nil
}

func checkSource(q query, a Asset) error {
	if err := scope(q, a.Source.Project); err != nil {
		return err
	}

	record, err := lookup(q, a.Source)
	if err != nil {
		return err
	}

	if record.Kind != research.Source {
		return research.ErrInvalid
	}

	if record.Archived {
		return research.ErrArchived
	}

	for i, input := range a.Inputs {
		if input.Project != a.Source.Project {
			return research.ErrMissing
		}

		var source string

		err := q.QueryRow("SELECT source_id FROM asset_versions WHERE id=? AND status='complete'", input.ID).Scan(&source)
		if errors.Is(err, sql.ErrNoRows) {
			return research.ErrMissing
		}

		if err != nil {
			return err
		}

		if i == 0 && source != a.Source.ID {
			return research.ErrInvalid
		}
	}

	return nil
}

func insertAsset(tx *sql.Tx, a Asset) (int64, error) {
	stamp, err := a.At.MarshalText()
	if err != nil {
		return 0, err
	}

	result, err := tx.Exec(`INSERT INTO asset_versions(id,source_id,acquisition,origin,recorded_at,digest,size,parser,parser_version,options,status)
 VALUES (?,?,NULLIF(?,''),?,?,NULLIF(?,''),?,?,?,?,?)`,
		a.Version.ID, a.Source.ID, a.Acquisition, a.Origin, string(stamp), a.Digest, a.Size, a.Parser, a.ParserVersion, a.Options, a.Status)
	if err != nil {
		return 0, err
	}

	for i, input := range a.Inputs {
		if _, err := tx.Exec("INSERT INTO asset_inputs(result,position,input) VALUES(?,?,?)", a.Version.ID, i, input.ID); err != nil {
			return 0, err
		}
	}

	return result.LastInsertId()
}
