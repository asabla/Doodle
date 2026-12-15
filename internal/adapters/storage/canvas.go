package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/asabla/Doodle/internal/app/research"
)

const canvasLimit = 1 << 20

// One insert publishes both the document and its retry receipt. A retry
// returns the original revision even if the board has advanced since.
func (p *Project) SaveCanvas(ctx context.Context, e research.CanvasEdit) (research.CanvasRevision, error) {
	if !e.Valid() {
		return research.CanvasRevision{}, research.ErrInvalid
	}

	data, err := json.Marshal(e.Document)
	if err != nil || len(data) > canvasLimit {
		return research.CanvasRevision{}, research.ErrInvalid
	}

	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return research.CanvasRevision{}, ErrReadOnly
	}

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return research.CanvasRevision{}, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, e.Project); err != nil {
		return research.CanvasRevision{}, err
	}

	if err := saveBoard(tx, e, data); err != nil {
		return research.CanvasRevision{}, err
	}

	if err := tx.Commit(); err != nil {
		return research.CanvasRevision{}, err
	}

	return research.CanvasRevision{ID: e.ID, Revision: e.Expected + 1, Document: e.Document}, nil
}

func saveBoard(tx *sql.Tx, e research.CanvasEdit, data []byte) error {
	var (
		id       string
		revision int64
		previous []byte
	)

	digest := sha256.Sum256(data)

	err := tx.QueryRow("SELECT canvas_id,revision,digest FROM canvas_revisions WHERE request_key=?", e.Key).Scan(&id, &revision, &previous)
	if err == nil {
		if id != e.ID || revision != e.Expected+1 || !bytes.Equal(previous, digest[:]) {
			return research.ErrKeyReuse
		}

		return nil
	}

	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	if err := tx.QueryRow("SELECT COALESCE(MAX(revision),0) FROM canvas_revisions WHERE canvas_id=?", e.ID).Scan(&revision); err != nil {
		return err
	}

	if revision != e.Expected {
		return research.Conflict{Current: revision}
	}

	if err := boardTargets(tx, e.Document); err != nil {
		return err
	}

	_, err = tx.Exec("INSERT INTO canvas_revisions(canvas_id,revision,request_key,title,document,digest) VALUES(?,?,?,?,?,?)", e.ID, revision+1, e.Key, e.Document.Title, data, digest[:])

	return err
}

// Check identity against metadata. Missing files must not make it impossible
// to move a placement. Opening a passage still verifies the actual content.
func boardTargets(tx *sql.Tx, b research.Canvas) error {
	for _, item := range b.Items {
		var row *sql.Row

		switch item.Kind {
		case "note":
			row = tx.QueryRow("SELECT 1 FROM research_records WHERE id=? AND kind='note'", item.Note)
		case "passage":
			l := item.Locator
			row = tx.QueryRow("SELECT 1 FROM asset_versions WHERE id=? AND source_id=? AND digest=? AND acquisition IS NOT NULL AND size>=?", l.Original, l.ID, l.Digest, l.End)
		default:
			continue
		}

		var found int
		if err := row.Scan(&found); errors.Is(err, sql.ErrNoRows) {
			return research.ErrMissing
		} else if err != nil {
			return err
		}
	}

	return nil
}

func (p *Project) Canvas(ctx context.Context, ref research.Ref, revision int64) (research.CanvasRevision, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if err := scope(p.db, ref.Project); err != nil {
		return research.CanvasRevision{}, err
	}

	if revision < 0 {
		return research.CanvasRevision{}, research.ErrInvalid
	}

	row := p.db.QueryRowContext(ctx, `SELECT revision,title,document,digest FROM canvas_revisions
 WHERE canvas_id=? AND (?=0 OR revision=?) ORDER BY revision DESC LIMIT 1`, ref.ID, revision, revision)

	return readCanvas(row, ref)
}

func readCanvas(row *sql.Row, ref research.Ref) (research.CanvasRevision, error) {
	var (
		data, saved []byte
		title       string
	)

	result := research.CanvasRevision{ID: ref.ID}

	err := row.Scan(&result.Revision, &title, &data, &saved)
	if errors.Is(err, sql.ErrNoRows) {
		return research.CanvasRevision{}, research.ErrMissing
	}

	if err != nil {
		return research.CanvasRevision{}, err
	}

	digest := sha256.Sum256(data)
	if len(data) > canvasLimit || !bytes.Equal(digest[:], saved) || json.Unmarshal(data, &result.Document) != nil || result.Document.Title != title || !result.Document.Valid(ref.Project) {
		return research.CanvasRevision{}, errors.New("invalid canvas revision")
	}

	return result, nil
}

// Canvases lists only the most recent revision of each board in ID order.
func (p *Project) Canvases(ctx context.Context, project, after string) ([]research.CanvasInfo, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if err := scope(p.db, project); err != nil {
		return nil, err
	}

	rows, err := p.db.QueryContext(ctx, `SELECT c.canvas_id,c.revision,c.title FROM canvas_revisions c
 WHERE c.canvas_id>? AND c.revision=(SELECT max(revision) FROM canvas_revisions WHERE canvas_id=c.canvas_id)
 ORDER BY c.canvas_id LIMIT 100`, after)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	list := []research.CanvasInfo{}

	for rows.Next() {
		var info research.CanvasInfo
		if err := rows.Scan(&info.ID, &info.Revision, &info.Title); err != nil {
			return nil, err
		}

		list = append(list, info)
	}

	return list, rows.Err()
}

func checkLine(tx *sql.Tx, c research.Command) error {
	ref := research.Ref{Project: c.Target.Project, ID: c.Origin.Board}
	row := tx.QueryRow(`SELECT revision,title,document,digest FROM canvas_revisions
 WHERE canvas_id=? ORDER BY revision DESC LIMIT 1`, ref.ID)

	latest, err := readCanvas(row, ref)
	if err != nil {
		return err
	}

	if latest.Revision != c.Origin.Revision {
		return research.Conflict{Current: latest.Revision}
	}

	if !c.MatchesLine(latest.Document) {
		return research.ErrInvalid
	}

	return nil
}

// Backlinks returns one page of active incoming relationships in ID order.
func (p *Project) Backlinks(ctx context.Context, target research.Ref, after string, archived bool) ([]research.Record, error) {
	return p.ListRecords(ctx, target.Project, RecordFilter{Kind: research.Relationship, Incoming: target.ID, Archived: archived, After: after, Limit: 100})
}
