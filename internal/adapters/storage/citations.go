package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"unicode/utf8"

	"github.com/asabla/Doodle/internal/app/research"
)

type Citation struct {
	Ref, Source, Version research.Ref
	Revision, Parent     int64
	Selector             research.Selector
	Quote, Digest        string
}

// A reader interprets only the verified bytes of the requested version.
type Reader func(context.Context, Asset, io.Reader) (research.View, error)

type Preview struct{ target Citation }

func (v Preview) Target() Citation { return v.target }

func (p *Project) readView(ctx context.Context, ref research.Ref, read Reader) (Asset, research.View, error) {
	if read == nil {
		return Asset{}, research.View{}, research.ErrInvalid
	}

	a, err := p.Asset(ctx, ref)
	if err != nil {
		return Asset{}, research.View{}, err
	}

	f, err := p.OpenAsset(ctx, ref)
	if err != nil {
		return Asset{}, research.View{}, err
	}

	defer func() { _ = f.Close() }()

	view, err := read(ctx, a, f)

	return a, view, err
}

func (p *Project) Preview(ctx context.Context, version research.Ref, s research.Selector, read Reader) (Preview, error) {
	a, v, err := p.readView(ctx, version, read)
	if err != nil {
		return Preview{}, err
	}

	match := s.Select(v)
	if match.State != research.Exact || !utf8.ValidString(match.Quote) {
		return Preview{}, research.ErrInvalid
	}

	return Preview{Citation{Version: version, Source: a.Source, Selector: s, Quote: match.Quote, Digest: a.Digest}}, nil
}

func (p *Project) Resolve(ctx context.Context, ref research.Ref, revision int64, read Reader) (Citation, research.Match, error) {
	c, err := p.Citation(ctx, ref, revision)
	if err != nil {
		return Citation{}, research.Match{State: research.Unavailable}, err
	}

	a, v, err := p.readView(ctx, c.Version, read)
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, research.ErrMissing) || errors.Is(err, ErrNoContent) {
		return c, research.Match{State: research.Unavailable, Quote: c.Quote}, nil
	}

	if errors.Is(err, ErrCorrupt) || err == nil && a.Digest != c.Digest {
		return c, research.Match{State: research.Stale, Quote: c.Quote}, nil
	}

	if err != nil {
		return c, research.Match{State: research.Unavailable}, err
	}

	return c, c.Selector.Check(v, c.Quote), nil
}

func (p *Project) Cite(ctx context.Context, v Preview) (Citation, error) {
	return p.appendCitation(ctx, Citation{Ref: research.Ref{Project: v.target.Source.Project, ID: rand.Text()}}, v.target)
}

func (p *Project) Reattach(ctx context.Context, ref research.Ref, expected int64, v Preview) (Citation, error) {
	if expected < 1 {
		return Citation{}, research.ErrInvalid
	}

	current, err := p.Citation(ctx, ref, expected)
	if err != nil {
		return Citation{}, err
	}

	if current.Source != v.target.Source {
		return Citation{}, research.ErrInvalid
	}

	target := v.target
	target.Parent = current.Revision

	return p.appendCitation(ctx, current, target)
}

func (p *Project) UndoAttachment(ctx context.Context, ref research.Ref, expected int64) (Citation, error) {
	if expected < 1 {
		return Citation{}, research.ErrInvalid
	}

	current, err := p.Citation(ctx, ref, expected)
	if err != nil {
		return Citation{}, err
	}

	if current.Parent == 0 {
		return Citation{}, research.ErrInvalid
	}

	prior, err := p.Citation(ctx, ref, current.Parent)
	if err != nil {
		return Citation{}, err
	}

	return p.appendCitation(ctx, current, prior)
}

func (p *Project) appendCitation(ctx context.Context, current, target Citation) (Citation, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return Citation{}, ErrReadOnly
	}

	if target.Version.ID == "" || target.Version.Project != current.Ref.Project {
		return Citation{}, research.ErrInvalid
	}

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return Citation{}, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, current.Ref.Project); err != nil {
		return Citation{}, err
	}

	var latest int64
	if err := tx.QueryRow("SELECT COALESCE(MAX(revision),0) FROM citation_history WHERE id=?", current.Ref.ID).Scan(&latest); err != nil {
		return Citation{}, err
	}

	if latest != current.Revision {
		return Citation{}, research.Conflict{Current: latest}
	}

	target.Ref = current.Ref

	target.Revision = latest + 1
	if err := insertCitation(tx, target); err != nil {
		return Citation{}, err
	}

	if err := tx.Commit(); err != nil {
		return Citation{}, err
	}

	return target, nil
}

func insertCitation(tx *sql.Tx, c Citation) error {
	data, err := json.Marshal(c.Selector)
	if err != nil {
		return err
	}

	result, err := tx.Exec(`INSERT INTO citation_history(id,revision,parent,version_id,selector,digest,quote)
 SELECT ?,?,?,id,?,digest,? FROM asset_versions WHERE id=? AND source_id=? AND digest=? AND status='complete'`,
		c.Ref.ID, c.Revision, c.Parent, data, c.Quote, c.Version.ID, c.Source.ID, c.Digest)
	if err != nil {
		return err
	}

	n, err := result.RowsAffected()
	if err != nil {
		return err
	}

	if n != 1 {
		return research.ErrMissing
	}

	return nil
}
