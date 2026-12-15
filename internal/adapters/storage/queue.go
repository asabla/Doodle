package storage

import (
	"context"
	"database/sql"
	"errors"

	"github.com/asabla/Doodle/internal/app/research"
)

// Count and page share a read transaction. A later write can change both
// the order and membership, so refuse to continue an old projection.
func (p *Project) Questions(ctx context.Context, project string, q research.QuestionQuery) (research.QuestionPage, error) {
	var page research.QuestionPage
	if !q.Valid() {
		return page, research.ErrInvalid
	}

	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return page, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, project); err != nil {
		return page, err
	}

	err = tx.QueryRowContext(ctx, "SELECT COALESCE(max(sequence),0) FROM research_changes").Scan(&page.Sequence)
	if err != nil {
		return page, err
	}

	if q.Sequence != 0 && q.Sequence != page.Sequence {
		return page, research.ErrQueueChanged
	}

	const where = ` FROM research_records WHERE kind='question' AND archived=0
	  AND (?='' OR question_state=?) AND instr(body,?)>0`

	args := []any{q.State, q.State, q.Filter}
	if err := tx.QueryRowContext(ctx, "SELECT count(*)"+where, args...).Scan(&page.Total); err != nil {
		return page, err
	}

	order := " DESC"
	if q.Order == "oldest" {
		order = " ASC"
	}

	const activity = ` ORDER BY (SELECT sequence FROM research_changes
	  WHERE record_id=research_records.id AND revision=research_records.revision)`

	rows, err := tx.QueryContext(ctx, "SELECT "+recordColumns+where+activity+order+", id LIMIT 25 OFFSET ?", append(args, q.Offset)...)
	if err != nil {
		return page, err
	}

	defer func() { _ = rows.Close() }()

	for rows.Next() {
		item, err := scanRecord(rows, project)
		if err != nil {
			return page, err
		}

		page.Items = append(page.Items, item)
	}

	return page, rows.Err()
}

// QuestionHistory starts at an exact revision so a concurrent decision cannot
// shift the remaining pages. Only active questions expose prior wording.
func (p *Project) QuestionHistory(ctx context.Context, ref research.Ref, through int64) ([]research.Change, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, ref.Project); err != nil {
		return nil, err
	}

	current, err := lookup(tx, ref)
	if err != nil {
		return nil, err
	}

	if current.Kind != research.Question {
		return nil, research.ErrMissing
	}

	if current.Archived {
		return nil, research.ErrArchived
	}

	if through < 1 || through > current.Revision {
		return nil, research.ErrInvalid
	}

	rows, err := tx.QueryContext(ctx, `SELECT sequence,actor,operation,changed_at,snapshot
	  FROM research_changes WHERE record_id=? AND revision<=? ORDER BY revision DESC LIMIT 10`, ref.ID, through)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	return readQuestionHistory(rows, ref, through)
}

func readQuestionHistory(rows *sql.Rows, ref research.Ref, through int64) ([]research.Change, error) {
	var changes []research.Change

	for rows.Next() {
		change, err := scanChange(rows)
		if err != nil {
			return nil, err
		}

		r := change.Record
		if r.Ref != ref || r.Kind != research.Question || r.Revision != through-int64(len(changes)) {
			return nil, errors.New("inconsistent question history")
		}

		changes = append(changes, change)
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}

	if int64(len(changes)) != min(through, 10) {
		return nil, errors.New("incomplete question history")
	}

	return changes, nil
}
