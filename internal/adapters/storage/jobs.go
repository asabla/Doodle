package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

var (
	ErrNoWork   = errors.New("no available work")
	ErrLease    = errors.New("job lease expired or superseded")
	ErrQuota    = errors.New("job exceeds resource limits")
	ErrJobState = errors.New("operation is invalid in current job state")
)

type Limits struct {
	Concurrent               int
	Runtime                  time.Duration
	BufferBytes, OutputBytes int64
}

type Job struct {
	ID, Class, Input, State, Checkpoint string
	Attempt, Progress, Chunks           int
	Bytes                               int64
	Retryable                           bool
}

type Lease struct {
	Job   Job
	token string
}

type JobEvent struct {
	Sequence          int64
	Job, State        string
	Attempt, Progress int
}

// Use one queue per open project. Limits come from the local installation,
// never from a job, a downloaded project or a worker.
type Queue struct {
	p       *Project
	project string
	now     func() time.Time
	limits  map[string]Limits
	mu      sync.Mutex
	slots   map[string]chan struct{}
	active  map[string]runningJob
}

func (p *Project) Queue(ctx context.Context, project string, limits map[string]Limits, now func() time.Time) (*Queue, error) {
	info, err := p.Inspect(ctx)
	if err != nil {
		return nil, err
	}

	if info.ID != project {
		return nil, research.ErrMissing
	}

	if now == nil || len(limits) == 0 {
		return nil, research.ErrInvalid
	}

	q := &Queue{p: p, project: project, now: now, limits: map[string]Limits{}, slots: map[string]chan struct{}{}, active: map[string]runningJob{}}
	for name, l := range limits {
		if name == "" || l.Concurrent < 1 || l.Runtime < time.Millisecond || l.Runtime > 24*time.Hour || l.BufferBytes < 1 || l.OutputBytes < 1 {
			return nil, research.ErrInvalid
		}

		q.limits[name] = l
		q.slots[name] = make(chan struct{}, l.Concurrent)
	}

	return q, nil
}

func (q *Queue) write(ctx context.Context, action func(*sql.Tx) error) error {
	q.p.lifetime.RLock()
	defer q.p.lifetime.RUnlock()

	if q.p.readOnly {
		return ErrReadOnly
	}

	tx, err := q.p.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, q.project); err != nil {
		return err
	}

	if err := action(tx); err != nil {
		return err
	}

	return tx.Commit()
}

func event(tx *sql.Tx, id string) error {
	_, err := tx.Exec(`INSERT INTO job_events(job,state,attempt,progress)
 SELECT id,state,attempt,progress FROM jobs WHERE id=?`, id)

	return err
}

func (q *Queue) Enqueue(ctx context.Context, actor, key, class, input string) (string, error) {
	limits, ok := q.limits[class]
	if !ok || actor == "" || key == "" || len(actor) > 96 || len(key) > 96 {
		return "", research.ErrInvalid
	}

	if int64(len(input)) > limits.BufferBytes {
		return "", ErrQuota
	}

	var id string

	err := q.write(ctx, func(tx *sql.Tx) error {
		var priorClass, priorInput string

		err := tx.QueryRow("SELECT id,class,input FROM jobs WHERE actor=? AND request_key=?", actor, key).Scan(&id, &priorClass, &priorInput)
		if err == nil {
			if priorClass != class || priorInput != input {
				return research.ErrKeyReuse
			}

			return nil
		}

		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}

		id = rand.Text()
		if _, err := tx.Exec("INSERT INTO jobs(id,actor,request_key,class,input,state) VALUES(?,?,?,?,?,'waiting')", id, actor, key, class, input); err != nil {
			return err
		}

		return event(tx, id)
	})
	if err != nil {
		return "", err
	}

	return id, nil
}

func (q *Queue) Claim(ctx context.Context, class string) (Lease, error) {
	limits, ok := q.limits[class]
	if !ok {
		return Lease{}, research.ErrInvalid
	}

	var l Lease

	err := q.write(ctx, func(tx *sql.Tx) error {
		now := q.now()

		var count int
		if err := tx.QueryRow("SELECT count(*) FROM jobs WHERE class=? AND state='running' AND deadline>?", class, now.UnixMilli()).Scan(&count); err != nil {
			return err
		}

		if count >= limits.Concurrent {
			return ErrNoWork
		}

		var id string

		err := tx.QueryRow(`SELECT id FROM jobs WHERE class=? AND (state='waiting' OR (state='running' AND deadline<=?)) ORDER BY position LIMIT 1`, class, now.UnixMilli()).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNoWork
		}

		if err != nil {
			return err
		}

		l.token = rand.Text()

		_, err = tx.Exec("UPDATE jobs SET state='running',attempt=attempt+1,lease=?,deadline=? WHERE id=?", l.token, now.Add(limits.Runtime).UnixMilli(), id)
		if err != nil {
			return err
		}

		l.Job, err = readJob(tx, id)
		if err != nil {
			return err
		}

		return event(tx, id)
	})
	if err != nil {
		return Lease{}, err
	}

	return l, nil
}

func readJob(db query, id string) (Job, error) {
	var j Job

	err := db.QueryRow("SELECT id,class,input,state,attempt,progress,checkpoint,bytes,chunks,retryable FROM jobs WHERE id=?", id).
		Scan(&j.ID, &j.Class, &j.Input, &j.State, &j.Attempt, &j.Progress, &j.Checkpoint, &j.Bytes, &j.Chunks, &j.Retryable)
	if errors.Is(err, sql.ErrNoRows) {
		return Job{}, research.ErrMissing
	}

	return j, err
}

func (q *Queue) Inspect(id string) (Job, error) {
	return readJob(q.p.db, id)
}
