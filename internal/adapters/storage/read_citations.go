package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/asabla/Doodle/internal/app/research"
)

const citationColumns = `h.id,h.revision,h.parent,h.version_id,h.selector,h.digest,h.quote,a.source_id
 FROM citation_history h JOIN asset_versions a ON a.id=h.version_id`

func scanCitation(row scanner, project string) (Citation, error) {
	var (
		c        Citation
		selector []byte
	)

	err := row.Scan(&c.Ref.ID, &c.Revision, &c.Parent, &c.Version.ID, &selector, &c.Digest, &c.Quote, &c.Source.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return Citation{}, research.ErrMissing
	}

	if err != nil {
		return Citation{}, err
	}

	c.Ref.Project = project
	c.Source.Project = project

	c.Version.Project = project
	if err := json.Unmarshal(selector, &c.Selector); err != nil {
		return Citation{}, err
	}

	return c, nil
}

// Revision zero reads the current target. Published references pin a positive revision.
func (p *Project) Citation(ctx context.Context, ref research.Ref, revision int64) (Citation, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if err := scope(p.db, ref.Project); err != nil {
		return Citation{}, err
	}

	row := p.db.QueryRowContext(ctx, "SELECT "+citationColumns+" WHERE h.id=? AND (?=0 OR h.revision=?) ORDER BY h.revision DESC LIMIT 1", ref.ID, revision, revision)

	return scanCitation(row, ref.Project)
}

// References includes historical targets because published citations can still
// use them. A blank version searches all versions of this source.
func (p *Project) References(ctx context.Context, source research.Ref, version string) ([]Citation, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if err := scope(p.db, source.Project); err != nil {
		return nil, err
	}

	rows, err := p.db.QueryContext(ctx, "SELECT "+citationColumns+" WHERE a.source_id=? AND (?='' OR h.version_id=?) ORDER BY h.id,h.revision", source.ID, version, version)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	out := []Citation{}

	for rows.Next() {
		c, err := scanCitation(rows, source.Project)
		if err != nil {
			return nil, err
		}

		out = append(out, c)
	}

	return out, rows.Err()
}
