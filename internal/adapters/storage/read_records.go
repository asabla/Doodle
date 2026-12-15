package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

const (
	recordColumns = baseColumns + ",question_state,question_reason"
	baseColumns   = "id,kind,body,COALESCE(from_id,''),COALESCE(to_id,''),revision,archived"
)

type scanner interface{ Scan(...any) error }

func scanRecord(row scanner, project string) (research.Record, error) {
	var r research.Record

	err := row.Scan(&r.Ref.ID, &r.Kind, &r.Text, &r.From.ID, &r.To.ID, &r.Revision, &r.Archived, &r.Progress.State, &r.Progress.Reason)
	if errors.Is(err, sql.ErrNoRows) {
		return research.Record{}, research.ErrMissing
	}

	if err != nil {
		return research.Record{}, err
	}

	r.Ref.Project = project
	if r.From.ID != "" {
		r.From.Project = project
	}

	if r.To.ID != "" {
		r.To.Project = project
	}

	return r, nil
}

func lookup(q query, ref research.Ref) (research.Record, error) {
	return scanRecord(q.QueryRow("SELECT "+recordColumns+" FROM research_records WHERE id=?", ref.ID), ref.Project)
}

func (p *Project) Record(ctx context.Context, ref research.Ref) (research.Record, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	row := p.db.QueryRowContext(ctx, "SELECT "+recordColumns+" FROM research_records WHERE id=? AND ?=(SELECT id FROM project)", ref.ID, ref.Project)

	return scanRecord(row, ref.Project)
}

// Incoming restricts the result to relationships and annotations pointing to
// this ID in the selected project. After is the last returned ID.
type RecordFilter struct {
	Kind     research.Kind
	Incoming string
	Archived bool
	After    string
	Limit    int
}

func (p *Project) ListRecords(ctx context.Context, project string, f RecordFilter) ([]research.Record, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if f.Limit < 1 || f.Limit > 100 {
		return nil, research.ErrInvalid
	}

	if err := scope(p.db, project); err != nil {
		return nil, err
	}

	if f.Incoming != "" {
		if _, err := lookup(p.db, research.Ref{Project: project, ID: f.Incoming}); err != nil {
			return nil, err
		}
	}

	statement := "SELECT " + recordColumns + " FROM research_records WHERE id>? AND archived=?"

	args := []any{f.After, f.Archived}
	if f.Kind != "" {
		statement += " AND kind=?"

		args = append(args, f.Kind)
	}

	if f.Incoming != "" {
		statement += " AND to_id=?"

		args = append(args, f.Incoming)
	}

	rows, err := p.db.QueryContext(ctx, statement+" ORDER BY id LIMIT ?", append(args, f.Limit)...)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	result := []research.Record{}

	for rows.Next() {
		r, err := scanRecord(rows, project)
		if err != nil {
			return nil, err
		}

		result = append(result, r)
	}

	return result, rows.Err()
}

func (p *Project) Changes(ctx context.Context, project string, after int64, limit int) ([]research.Change, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if after < 0 || limit < 1 || limit > 100 {
		return nil, research.ErrInvalid
	}

	if err := scope(p.db, project); err != nil {
		return nil, err
	}

	rows, err := p.db.QueryContext(ctx, `SELECT sequence,actor,operation,changed_at,snapshot
  FROM research_changes WHERE sequence>? ORDER BY sequence LIMIT ?`, after, limit)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	result := []research.Change{}

	for rows.Next() {
		change, err := scanChange(rows)
		if err != nil {
			return nil, err
		}

		result = append(result, change)
	}

	return result, rows.Err()
}

func scanChange(row scanner) (research.Change, error) {
	var (
		change   research.Change
		stamp    string
		snapshot []byte
	)
	if err := row.Scan(&change.Sequence, &change.Actor, &change.Operation, &stamp, &snapshot); err != nil {
		return change, err
	}

	at, err := time.Parse(time.RFC3339Nano, stamp)
	if err != nil {
		return change, err
	}

	change.At = at

	err = decodeSnapshot(snapshot, &change.Record)

	return change, err
}

// Notes returns an active page for a snapshot rebuild.
func (p *Project) Notes(ctx context.Context, project, after string, limit int) ([]research.Record, error) {
	return p.ListRecords(ctx, project, RecordFilter{Kind: research.Note, After: after, Limit: limit})
}

// Older receipts and history have no progress field. Preserve their original
// bytes and interpret a pre-review question as open when it is read.
func decodeSnapshot(data []byte, r *research.Record) error {
	if err := json.Unmarshal(data, r); err != nil {
		return err
	}

	if r.Kind == research.Question && r.Progress == (research.Progress{}) {
		r.Progress.State = "open"
	}

	return nil
}
