package storage

import (
	"context"
	"database/sql"
	"errors"
)

type runningJob struct {
	id     string
	cancel context.CancelFunc
}

var ErrTransient = errors.New("temporary worker failure")

// RunNext is synchronous. The calling worker must honor cancellation and
// return before its slot can be reused. No goroutine is detached on timeout.
func (q *Queue) RunNext(ctx context.Context, class string, work func(context.Context, Lease) error) error {
	slot, ok := q.slots[class]
	if !ok {
		return ErrJobState
	}

	select {
	case slot <- struct{}{}:
		defer func() { <-slot }()
	default:
		return ErrNoWork
	}

	l, err := q.Claim(ctx, class)
	if err != nil {
		return err
	}

	run, cancel := context.WithTimeout(ctx, q.limits[class].Runtime)
	defer cancel()

	if err := q.register(l, cancel); err != nil {
		return err
	}

	defer q.unregister(l.token)

	err = work(run, l)
	if run.Err() != nil {
		err = run.Err()
	}

	if err == nil {
		return q.Finish(run, l)
	}

	if errors.Is(err, context.DeadlineExceeded) {
		return errors.Join(err, q.timeout(context.WithoutCancel(ctx), l))
	}

	retryable := errors.Is(err, ErrTransient) || errors.Is(err, context.Canceled)
	// Expired leases are recovered by Claim. Cancellation has already removed
	// private output. Neither case may overwrite a newer owner's status.
	failure := q.Fail(context.WithoutCancel(ctx), l, retryable)
	if errors.Is(failure, ErrLease) {
		return err
	}

	return errors.Join(err, failure)
}

func (q *Queue) register(l Lease, cancel context.CancelFunc) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	j, err := q.Inspect(l.Job.ID)
	if err != nil {
		return err
	}

	if j.State != "running" || j.Attempt != l.Job.Attempt {
		return ErrLease
	}

	q.active[l.token] = runningJob{j.ID, cancel}

	return nil
}

func (q *Queue) unregister(id string) {
	q.mu.Lock()
	defer q.mu.Unlock()

	delete(q.active, id)
}

func (q *Queue) stop(id string) {
	q.mu.Lock()
	defer q.mu.Unlock()

	for _, job := range q.active {
		if job.id == id {
			job.cancel()
		}
	}
}

// An expired worker may report its timeout only until a new claim wins.
func (q *Queue) timeout(ctx context.Context, l Lease) error {
	return q.write(ctx, func(tx *sql.Tx) error {
		result, err := tx.Exec("UPDATE jobs SET state='failed',retryable=1 WHERE id=? AND state='running' AND lease=?", l.Job.ID, l.token)
		if err != nil {
			return err
		}

		n, err := result.RowsAffected()
		if err != nil || n == 0 {
			return err
		}

		return event(tx, l.Job.ID)
	})
}
