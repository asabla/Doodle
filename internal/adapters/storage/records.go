package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

// Mutate receives the authenticated actor and clock from the caller. The
// project owns a single connection, so competing writers serialize here.
func (p *Project) Mutate(ctx context.Context, c research.Command, at time.Time) (research.Record, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return research.Record{}, ErrReadOnly
	}

	if err := c.Validate(); err != nil {
		return research.Record{}, err
	}

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return research.Record{}, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, c.Target.Project); err != nil {
		return research.Record{}, err
	}

	saved, found, err := receipt(tx, c)
	if err != nil || found {
		return saved, err
	}

	// A replay must still work if the user has since removed the line.
	if c.Origin != (research.CanvasLine{}) {
		if err := checkLine(tx, c); err != nil {
			return research.Record{}, err
		}
	}

	next, err := candidate(tx, c)
	if err != nil {
		return research.Record{}, err
	}

	if err := saveRecord(tx, c, next, at); err != nil {
		return research.Record{}, err
	}

	if err := tx.Commit(); err != nil {
		return research.Record{}, err
	}

	return next, nil
}

func scope(q query, project string) error {
	var id string
	if err := q.QueryRow("SELECT id FROM project WHERE singleton=1").Scan(&id); err != nil {
		return err
	}

	if id != project {
		return research.ErrMissing
	}

	return nil
}

func receipt(tx *sql.Tx, c research.Command) (research.Record, bool, error) {
	var request, snapshot []byte

	err := tx.QueryRow("SELECT request,snapshot FROM research_changes WHERE actor=? AND operation=? AND request_key=?", c.Actor, c.Operation, c.Key).Scan(&request, &snapshot)
	if errors.Is(err, sql.ErrNoRows) {
		return research.Record{}, false, nil
	}

	if err != nil {
		return research.Record{}, false, err
	}

	var old research.Command
	if err := json.Unmarshal(request, &old); err != nil {
		return research.Record{}, false, err
	}

	if old != c {
		return research.Record{}, false, research.ErrKeyReuse
	}

	var r research.Record
	if err := decodeSnapshot(snapshot, &r); err != nil {
		return research.Record{}, false, err
	}

	return r, true, nil
}

func candidate(tx *sql.Tx, c research.Command) (research.Record, error) {
	var current research.Record

	if c.Operation != "create" {
		var err error

		current, err = lookup(tx, c.Target)
		if err != nil {
			return research.Record{}, err
		}
	}

	next, err := c.Next(current, rand.Text())
	if err != nil {
		return research.Record{}, err
	}

	if !next.Archived {
		for _, ref := range []research.Ref{next.From, next.To} {
			if ref.ID == "" {
				continue
			}

			endpoint, err := lookup(tx, ref)
			if err != nil {
				return research.Record{}, err
			}

			if endpoint.Archived {
				return research.Record{}, research.ErrArchived
			}
		}
	}

	return next, nil
}

func saveRecord(tx *sql.Tx, c research.Command, r research.Record, at time.Time) error {
	if r.Revision == 1 {
		_, err := tx.Exec(`INSERT INTO research_records (id,kind,body,from_id,to_id,revision,archived,question_state,question_reason)
   VALUES (?,?,?,NULLIF(?,''),NULLIF(?,''),1,0,?,?)`, r.Ref.ID, r.Kind, r.Text, r.From.ID, r.To.ID, r.Progress.State, r.Progress.Reason)
		if err != nil {
			return err
		}
	} else {
		_, err := tx.Exec("UPDATE research_records SET body=?, revision=?, archived=?,question_state=?,question_reason=? WHERE id=?", r.Text, r.Revision, r.Archived, r.Progress.State, r.Progress.Reason, r.Ref.ID)
		if err != nil {
			return err
		}
	}

	request, err := json.Marshal(c)
	if err != nil {
		return err
	}

	snapshot, err := json.Marshal(r)
	if err != nil {
		return err
	}

	stamp, err := at.UTC().MarshalText()
	if err != nil {
		return err
	}

	_, err = tx.Exec(`INSERT INTO research_changes(actor,operation,request_key,request,record_id,revision,snapshot,changed_at)
  VALUES (?,?,?,?,?,?,?,?)`, c.Actor, c.Operation, c.Key, request, r.Ref.ID, r.Revision, snapshot, string(stamp))

	return err
}
