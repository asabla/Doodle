package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

// StageImport streams into private content storage without holding a SQL
// transaction. Unreferenced blobs are never served, including after a crash.
func (p *Project) StageImport(ctx context.Context, d research.Delivery, src io.Reader) (research.Publish, error) {
	if err := d.Validate(); err != nil {
		return nil, err
	}

	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if p.readOnly {
		return nil, ErrReadOnly
	}

	if err := scope(p.db, d.Project); err != nil {
		return nil, err
	}

	root, err := p.fileRoot()
	if err != nil {
		return nil, err
	}

	defer func() { _ = root.Close() }()

	p.transfers.RLock()
	defer p.transfers.RUnlock()

	_, err = installExpected(ctx, root, src, d.Size, d.Digest)
	if err != nil {
		return nil, err
	}

	return func(ctx context.Context, at time.Time) (research.Receipt, error) {
		return p.publishImport(ctx, d, at)
	}, nil
}

func (p *Project) publishImport(ctx context.Context, d research.Delivery, at time.Time) (research.Receipt, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return research.Receipt{}, err
	}

	defer func() { _ = tx.Rollback() }()

	if err := scope(tx, d.Project); err != nil {
		return research.Receipt{}, err
	}

	existing, err := priorImport(tx, d)
	if !errors.Is(err, sql.ErrNoRows) {
		return existing, err
	}

	result, err := recordImport(tx, d, at.UTC())
	if err != nil {
		return research.Receipt{}, err
	}

	if err := tx.Commit(); err != nil {
		return research.Receipt{}, err
	}

	return result, nil
}

func priorImport(tx *sql.Tx, d research.Delivery) (research.Receipt, error) {
	var data []byte

	err := tx.QueryRow(`SELECT c.content FROM jobs j JOIN job_chunks c ON c.job=j.id AND c.chunk=0
 WHERE j.actor='import' AND j.request_key=? AND j.class='import' AND j.state='completed'`, d.Key).Scan(&data)
	if err != nil {
		return research.Receipt{}, err
	}

	var old research.Receipt
	if json.Unmarshal(data, &old) != nil {
		return research.Receipt{}, ErrCorrupt
	}

	if old.Delivery != d {
		return research.Receipt{}, research.ErrKeyReuse
	}

	return old, nil
}

func recordImport(tx *sql.Tx, d research.Delivery, at time.Time) (research.Receipt, error) {
	cmd := research.Command{Actor: "import", Key: d.Key, Operation: "create", Kind: research.Source, Text: d.Name, Target: research.Ref{Project: d.Project}}

	record, err := cmd.Next(research.Record{}, rand.Text())
	if err != nil {
		return research.Receipt{}, err
	}

	if err := saveRecord(tx, cmd, record, at); err != nil {
		return research.Receipt{}, err
	}

	r := research.Receipt{Delivery: d, Source: record.Ref.ID, Acquisition: rand.Text(), Job: rand.Text(), Version: rand.Text(), Captured: at}
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM asset_versions WHERE digest=? AND acquisition IS NOT NULL)", d.Digest).Scan(&r.Duplicate); err != nil {
		return r, err
	}

	original := Asset{Source: record.Ref, Version: research.Ref{Project: d.Project, ID: r.Version}, Acquisition: r.Acquisition, Origin: d.Name, At: at, Size: d.Size, Digest: d.Digest, Process: Process{Status: "complete"}}
	if _, err := insertAsset(tx, original); err != nil {
		return r, err
	}

	return r, completeImport(tx, r)
}

// Imports are synchronous. There is no runnable job until the caller has
// supplied the entire stream. Commit its receipt and completion together.
func completeImport(tx *sql.Tx, r research.Receipt) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}

	_, err = tx.Exec(`INSERT INTO jobs(id,actor,request_key,class,input,state,attempt,progress,bytes,chunks)
 VALUES(?,'import',?,'import',?,'completed',1,100,?,1)`, r.Job, r.Key, r.Version, len(data))
	if err != nil {
		return err
	}

	if _, err := tx.Exec("INSERT INTO job_chunks(job,chunk,content) VALUES(?,0,?)", r.Job, data); err != nil {
		return err
	}

	return event(tx, r.Job)
}
