package storage

import (
	"context"
	"database/sql"
	"errors"
	"io"

	"github.com/asabla/Doodle/internal/app/research"
)

func (q *Queue) leased(tx *sql.Tx, l Lease, finish bool) (Job, error) {
	j, err := readJob(tx, l.Job.ID)
	if err != nil {
		return Job{}, err
	}

	var (
		token    string
		deadline int64
	)
	if err := tx.QueryRow("SELECT lease,deadline FROM jobs WHERE id=?", j.ID).Scan(&token, &deadline); err != nil {
		return Job{}, err
	}

	if token == "" || l.token != token {
		return Job{}, ErrLease
	}

	if finish && j.State == "completed" {
		return j, nil
	}

	if j.State != "running" || q.now().UnixMilli() >= deadline {
		return Job{}, ErrLease
	}

	return j, nil
}

// Save advances the checkpoint and appends exactly one private chunk together.
// The next index is the committed chunk count, including after a restart.
func (q *Queue) Save(ctx context.Context, l Lease, index, progress int, checkpoint string, data []byte) error {
	return q.write(ctx, func(tx *sql.Tx) error {
		j, err := q.leased(tx, l, false)
		if err != nil {
			return err
		}

		if index != j.Chunks || progress < j.Progress || progress >= 100 || len(data) == 0 {
			return research.ErrInvalid
		}

		limits := q.limits[j.Class]

		n := int64(len(data))
		if n+int64(len(checkpoint)) > limits.BufferBytes || n > limits.OutputBytes-j.Bytes {
			return ErrQuota
		}

		if _, err := tx.Exec("INSERT INTO job_chunks(job,chunk,content) VALUES (?,?,?)", j.ID, index, data); err != nil {
			return err
		}

		_, err = tx.Exec("UPDATE jobs SET progress=?, checkpoint=?, bytes=bytes+?, chunks=chunks+1 WHERE id=?", progress, checkpoint, n, j.ID)
		if err != nil {
			return err
		}

		return event(tx, j.ID)
	})
}

func (q *Queue) Finish(ctx context.Context, l Lease) error {
	return q.write(ctx, func(tx *sql.Tx) error {
		j, err := q.leased(tx, l, true)
		if err != nil {
			return err
		}

		if j.State == "completed" {
			return nil
		}

		if _, err := tx.Exec("UPDATE jobs SET state='completed',progress=100 WHERE id=?", j.ID); err != nil {
			return err
		}

		return event(tx, j.ID)
	})
}

func (q *Queue) Fail(ctx context.Context, l Lease, retryable bool) error {
	return q.write(ctx, func(tx *sql.Tx) error {
		j, err := q.leased(tx, l, false)
		if err != nil {
			return err
		}

		if _, err := tx.Exec("UPDATE jobs SET state='failed',retryable=? WHERE id=?", retryable, j.ID); err != nil {
			return err
		}

		if !retryable {
			return discard(tx, j.ID)
		}

		return event(tx, j.ID)
	})
}

func discard(tx *sql.Tx, id string) error {
	if _, err := tx.Exec("DELETE FROM job_chunks WHERE job=?", id); err != nil {
		return err
	}

	if _, err := tx.Exec("UPDATE jobs SET bytes=0,chunks=0,checkpoint='',lease='',retryable=0 WHERE id=?", id); err != nil {
		return err
	}

	return event(tx, id)
}

func (q *Queue) Cancel(ctx context.Context, id string) error {
	err := q.write(ctx, func(tx *sql.Tx) error {
		j, err := readJob(tx, id)
		if err != nil {
			return err
		}

		if j.State == "cancelled" {
			return nil
		}

		if j.State == "completed" {
			return ErrJobState
		}

		if _, err := tx.Exec("UPDATE jobs SET state='cancelled' WHERE id=?", id); err != nil {
			return err
		}

		return discard(tx, id)
	})
	if err == nil {
		q.stop(id)
	}

	return err
}

func (q *Queue) Retry(ctx context.Context, id string) error {
	return q.write(ctx, func(tx *sql.Tx) error {
		j, err := readJob(tx, id)
		if err != nil {
			return err
		}

		if j.State != "failed" || !j.Retryable {
			return ErrJobState
		}

		if _, err := tx.Exec("UPDATE jobs SET state='waiting',retryable=0,lease='' WHERE id=?", id); err != nil {
			return err
		}

		return event(tx, id)
	})
}

// Chunk returns io.EOF after the last committed chunk.
func (q *Queue) Chunk(ctx context.Context, id string, index int) ([]byte, error) {
	j, err := q.Inspect(id)
	if err != nil {
		return nil, err
	}

	if j.State != "completed" {
		return nil, ErrJobState
	}

	if index < 0 {
		return nil, research.ErrInvalid
	}

	if index >= j.Chunks {
		return nil, io.EOF
	}

	var data []byte

	err = q.p.db.QueryRowContext(ctx, "SELECT content FROM job_chunks WHERE job=? AND chunk=?", id, index).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrCorrupt
	}

	return data, err
}

func (q *Queue) Events(ctx context.Context, after int64, limit int) ([]JobEvent, error) {
	if after < 0 || limit < 1 || limit > 100 {
		return nil, research.ErrInvalid
	}

	rows, err := q.p.db.QueryContext(ctx, "SELECT sequence,job,state,attempt,progress FROM job_events WHERE sequence>? ORDER BY sequence LIMIT ?", after, limit)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	result := []JobEvent{}

	for rows.Next() {
		var e JobEvent
		if err := rows.Scan(&e.Sequence, &e.Job, &e.State, &e.Attempt, &e.Progress); err != nil {
			return nil, err
		}

		result = append(result, e)
	}

	return result, rows.Err()
}
