package storage

import (
	"context"
	"errors"
	"io"
	"os"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func testQueue(t *testing.T, p *Project, now func() time.Time) *Queue {
	t.Helper()

	q, err := p.Queue(t.Context(), inspect(t, p).ID, map[string]Limits{
		"parse": {Concurrent: 1, Runtime: time.Second, BufferBytes: 8, OutputBytes: 6},
		"index": {Concurrent: 2, Runtime: time.Minute, BufferBytes: 8, OutputBytes: 6},
	}, now)
	if err != nil {
		t.Fatal(err)
	}

	return q
}

func enqueue(t *testing.T, q *Queue, key string) string {
	t.Helper()

	id, err := q.Enqueue(t.Context(), "owner", key, "parse", "input")
	if err != nil {
		t.Fatal(err)
	}

	return id
}

func claim(t *testing.T, q *Queue) Lease {
	t.Helper()

	l, err := q.Claim(t.Context(), "parse")
	if err != nil {
		t.Fatal(err)
	}

	return l
}

func interruptJob(t *testing.T, p *Project, action string) {
	t.Helper()
	q := testQueue(t, p, func() time.Time { return time.Unix(42, 0) })
	enqueue(t, q, "first")

	l := claim(t, q)
	if err := q.Save(t.Context(), l, 0, 50, "at3", []byte("one")); err != nil {
		t.Fatal(err)
	}

	if action == "commit-job" {
		if err := q.Finish(t.Context(), l); err != nil {
			t.Fatal(err)
		}
	}

	os.Exit(41)
}

func TestRestartWorkers(t *testing.T) {
	for _, action := range []string{"save-job", "commit-job"} {
		t.Run(action, func(t *testing.T) {
			p, _, dir := sourceProject(t)
			closeProject(t, p)
			child(t, dir, action, 41)

			p, err := Open(dir, false)
			if err != nil {
				t.Fatal(err)
			}
			defer closeProject(t, p)

			q := testQueue(t, p, func() time.Time { return time.Unix(44, 0) })
			id := enqueue(t, q, "first")
			checkWorkers(t, q)

			first, err := q.Chunk(t.Context(), id, 0)
			if err != nil || string(first) != "one" {
				t.Fatal(first, err)
			}

			second, err := q.Chunk(t.Context(), id, 1)
			if action == "save-job" {
				if err != nil || string(second) != "two" {
					t.Fatal(second, err)
				}
			} else if !errors.Is(err, io.EOF) {
				t.Fatal(second, err)
			}

			checkEvents(t, q, id)
		})
	}
}

func checkWorkers(t *testing.T, q *Queue) {
	t.Helper()

	done := make(chan error, 2)

	for range 2 {
		go func() {
			done <- q.RunNext(t.Context(), "parse", func(ctx context.Context, l Lease) error {
				if l.Job.Attempt != 2 || l.Job.Checkpoint != "at3" || l.Job.Chunks != 1 {
					return errors.New("wrong checkpoint")
				}

				return q.Save(ctx, l, 1, 90, "at6", []byte("two"))
			})
		}()
	}

	for range 2 {
		if err := <-done; err != nil && !errors.Is(err, ErrNoWork) {
			t.Fatal(err)
		}
	}

	if len(q.active) != 0 {
		t.Fatal("worker remained registered")
	}
}

func checkEvents(t *testing.T, q *Queue, id string) {
	t.Helper()

	var cursor int64

	completed := 0

	for {
		page, err := q.Events(t.Context(), cursor, 2)
		if err != nil {
			t.Fatal(err)
		}

		if len(page) == 0 {
			break
		}

		for _, event := range page {
			if event.Sequence <= cursor || event.Job != id {
				t.Fatal(event)
			}

			cursor = event.Sequence
			if event.State == "completed" {
				completed++
			}
		}
	}

	if completed != 1 {
		t.Fatal("completion count", completed)
	}
}

func TestExpiredLease(t *testing.T) {
	now := time.Unix(100, 0)
	q := testQueue(t, scratch(t), func() time.Time { return now })
	id := enqueue(t, q, "first")

	old := claim(t, q)
	if _, err := q.Claim(t.Context(), "parse"); !errors.Is(err, ErrNoWork) {
		t.Fatal(err)
	}

	now = now.Add(time.Second)

	live := claim(t, q)
	if err := q.Finish(t.Context(), old); !errors.Is(err, ErrLease) {
		t.Fatal(err)
	}

	if err := q.Save(t.Context(), old, 0, 10, "", []byte("bad")); !errors.Is(err, ErrLease) {
		t.Fatal(err)
	}

	for range 2 {
		if err := q.Finish(t.Context(), live); err != nil {
			t.Fatal(err)
		}
	}

	if _, err := q.Enqueue(t.Context(), "owner", "first", "parse", "changed"); !errors.Is(err, research.ErrKeyReuse) {
		t.Fatal(err)
	}

	checkEvents(t, q, id)
}

func TestCancelDuringOutput(t *testing.T) {
	q := testQueue(t, scratch(t), time.Now)
	id := enqueue(t, q, "cancel")
	saved := make(chan error, 1)
	done := make(chan error, 1)

	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()

	go func() {
		done <- q.RunNext(ctx, "parse", func(ctx context.Context, l Lease) error {
			saved <- q.Save(ctx, l, 0, 25, "at3", []byte("one"))

			<-ctx.Done()

			return ctx.Err()
		})
	}()

	select {
	case err := <-saved:
		if err != nil {
			t.Fatal(err)
		}
	case err := <-done:
		t.Fatal("worker stopped early", err)
	}

	if _, err := q.Chunk(ctx, id, 0); !errors.Is(err, ErrJobState) {
		t.Fatal(err)
	}

	if err := q.Cancel(ctx, id); err != nil {
		t.Fatal(err)
	}

	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}

	j, err := q.Inspect(id)
	if err != nil || j.Chunks != 0 || j.State != "cancelled" || len(q.active) != 0 {
		t.Fatal(j, err)
	}
}

func TestRetryAndLimits(t *testing.T) {
	q := testQueue(t, scratch(t), time.Now)
	id := enqueue(t, q, "retry")

	l := claim(t, q)
	if err := q.Save(t.Context(), l, 0, 25, "checkpoint", []byte("one")); !errors.Is(err, ErrQuota) {
		t.Fatal(err)
	}

	if err := q.Save(t.Context(), l, 0, 25, "", []byte("first")); err != nil {
		t.Fatal(err)
	}

	if err := q.Save(t.Context(), l, 1, 50, "", []byte("two")); !errors.Is(err, ErrQuota) {
		t.Fatal(err)
	}

	if err := q.Fail(t.Context(), l, true); err != nil {
		t.Fatal(err)
	}

	if err := q.Retry(t.Context(), id); err != nil {
		t.Fatal(err)
	}

	next := claim(t, q)
	if next.Job.Chunks != 1 {
		t.Fatal(next.Job)
	}

	if err := q.Fail(t.Context(), next, false); err != nil {
		t.Fatal(err)
	}

	if err := q.Retry(t.Context(), id); !errors.Is(err, ErrJobState) {
		t.Fatal(err)
	}
}

func TestWorkerDeadline(t *testing.T) {
	p := scratch(t)

	q, err := p.Queue(t.Context(), inspect(t, p).ID, map[string]Limits{"parse": {Concurrent: 1, Runtime: 10 * time.Millisecond, BufferBytes: 8, OutputBytes: 6}}, time.Now)
	if err != nil {
		t.Fatal(err)
	}

	id := enqueue(t, q, "timeout")

	err = q.RunNext(t.Context(), "parse", func(ctx context.Context, _ Lease) error {
		<-ctx.Done()
		return ctx.Err()
	})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}

	j, err := q.Inspect(id)
	if err != nil || j.State != "failed" || !j.Retryable || len(q.active) != 0 {
		t.Fatal(j, err)
	}
}
