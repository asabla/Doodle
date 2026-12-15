package storage

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func (p *Project) Asset(ctx context.Context, ref research.Ref) (Asset, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	return p.asset(ctx, ref)
}

func (p *Project) asset(ctx context.Context, ref research.Ref) (Asset, error) {
	if err := scope(p.db, ref.Project); err != nil {
		return Asset{}, err
	}

	a := Asset{Version: ref, Source: research.Ref{Project: ref.Project}}

	var stamp string

	err := p.db.QueryRowContext(ctx, `SELECT sequence,source_id,COALESCE(acquisition,''),origin,recorded_at,COALESCE(digest,''),size,parser,parser_version,options,status
 FROM asset_versions WHERE id=?`, ref.ID).Scan(&a.Sequence, &a.Source.ID, &a.Acquisition, &a.Origin, &stamp, &a.Digest, &a.Size, &a.Parser, &a.ParserVersion, &a.Options, &a.Status)
	if errors.Is(err, sql.ErrNoRows) {
		return Asset{}, research.ErrMissing
	}

	if err != nil {
		return Asset{}, err
	}

	a.At, err = time.Parse(time.RFC3339Nano, stamp)
	if err != nil {
		return Asset{}, err
	}

	rows, err := p.db.QueryContext(ctx, "SELECT input FROM asset_inputs WHERE result=? ORDER BY position", ref.ID)
	if err != nil {
		return Asset{}, err
	}

	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return Asset{}, err
		}

		a.Inputs = append(a.Inputs, research.Ref{Project: ref.Project, ID: id})
	}

	return a, rows.Err()
}

func (p *Project) Versions(ctx context.Context, source research.Ref, after int64, limit int) ([]research.Ref, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if after < 0 || limit < 1 || limit > 100 {
		return nil, research.ErrInvalid
	}

	if err := scope(p.db, source.Project); err != nil {
		return nil, err
	}

	rows, err := p.db.QueryContext(ctx, "SELECT id FROM asset_versions WHERE source_id=? AND sequence>? ORDER BY sequence LIMIT ?", source.ID, after, limit)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	refs := []research.Ref{}

	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}

		refs = append(refs, research.Ref{Project: source.Project, ID: id})
	}

	return refs, rows.Err()
}

func (p *Project) OpenAsset(ctx context.Context, ref research.Ref) (io.ReadCloser, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	a, err := p.asset(ctx, ref)
	if err != nil {
		return nil, err
	}

	if a.Status != "complete" {
		return nil, ErrNoContent
	}

	root, err := p.fileRoot()
	if err != nil {
		return nil, err
	}

	defer func() { _ = root.Close() }()

	f, err := verified(ctx, root, a.Digest, a.Size)
	if err != nil {
		return nil, err
	}

	return f, nil
}

// StagingReport is a dry run. Never treat a file in blobs as abandoned,
// even if a failed transaction left no matching metadata.
func (p *Project) StagingReport() ([]string, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	p.transfers.Lock()
	defer p.transfers.Unlock()

	root, err := p.fileRoot()
	if err != nil {
		return nil, err
	}

	defer func() { _ = root.Close() }()

	if err := checkDirectory(root, "staging"); errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	} else if err != nil {
		return nil, err
	}

	dir, err := root.Open("staging")
	if err != nil {
		return nil, err
	}

	defer func() { _ = dir.Close() }()

	entries, err := dir.ReadDir(-1)
	if err != nil {
		return nil, err
	}

	names := []string{}

	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasSuffix(entry.Name(), ".part") {
			names = append(names, entry.Name())
		}
	}

	return names, nil
}
