package storage

import (
	"context"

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
