package storage

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/asabla/Doodle/internal/app/research"
)

// Compute the version rank before filtering names. An old filename must
// never make a superseded delivery look current.
const sourceRows = `
WITH originals AS (
 SELECT a.sequence, a.source_id, a.id, a.digest, a.size, a.recorded_at,
 CASE WHEN length(CAST(a.origin AS BLOB)) <= 1024 THEN a.origin ELSE '' END AS origin,
 EXISTS (SELECT 1 FROM asset_versions newer WHERE newer.source_id=a.source_id
   AND newer.acquisition IS NOT NULL AND newer.sequence>a.sequence) AS earlier
 FROM asset_versions a JOIN research_records r ON a.source_id=r.id
 WHERE a.acquisition IS NOT NULL AND r.kind='source' AND r.archived=0
)
SELECT source_id,id,digest,size,recorded_at,origin,earlier,count(*) OVER ()
FROM originals WHERE (? OR NOT earlier) AND instr(origin,?)>0
ORDER BY sequence DESC LIMIT ? OFFSET ?`

func (i *Index) Sources(ctx context.Context, q research.SourceQuery) (research.SourcePage, error) {
	var page research.SourcePage
	if !q.Valid() {
		return page, research.ErrInvalid
	}

	i.p.lifetime.RLock()
	defer i.p.lifetime.RUnlock()

	tx, err := i.p.db.BeginTx(ctx, nil)
	if err != nil {
		return page, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, q.Project); err != nil {
		return page, err
	}

	stamp, err := sourceStamp(ctx, tx, q)
	if err != nil {
		return page, err
	}

	start, err := i.pageStart(stamp, q.Cursor)
	if err != nil {
		return page, err
	}

	page, err = sourcePage(ctx, tx, q, start)
	if err != nil {
		return research.SourcePage{}, err
	}

	end := start + len(page.Items)
	if end < page.Total {
		page.Next = i.cursor(stamp, end)
	}

	return page, nil
}

// Capture both append-only sequences in the page transaction. Acquiring
// another version need not change the source record. Archiving does.
func sourceStamp(ctx context.Context, tx *sql.Tx, q research.SourceQuery) ([]byte, error) {
	const watermarks = `SELECT
  COALESCE((SELECT max(sequence) FROM asset_versions WHERE acquisition IS NOT NULL),0),
  COALESCE((SELECT max(c.sequence) FROM research_changes c JOIN research_records r
    ON c.record_id=r.id WHERE r.kind='source'),0)`

	var acquisition, change int64
	if err := tx.QueryRowContext(ctx, watermarks).Scan(&acquisition, &change); err != nil {
		return nil, err
	}

	return json.Marshal([]any{"sources", q.Project, q.Name, q.History, acquisition, change})
}

func sourcePage(ctx context.Context, tx *sql.Tx, q research.SourceQuery, start int) (research.SourcePage, error) {
	page := research.SourcePage{Version: 1, Project: q.Project, Items: []research.SourceVersion{}}

	rows, err := tx.QueryContext(ctx, sourceRows, q.History, q.Name, q.Limit, start)
	if err != nil {
		return page, err
	}

	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var (
			item  research.SourceVersion
			stamp string
		)
		if err := rows.Scan(&item.Source, &item.Version, &item.Digest, &item.Size, &stamp, &item.Origin, &item.Earlier, &page.Total); err != nil {
			return page, err
		}

		if err := item.Captured.UnmarshalText([]byte(stamp)); err != nil {
			return page, err
		}

		page.Items = append(page.Items, item)
	}

	return page, rows.Err()
}
