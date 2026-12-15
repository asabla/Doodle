package storage

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func sourceProject(t *testing.T) (*Project, research.Ref, string) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "project")

	p, err := Create(dir, "North Sound")
	if err != nil {
		t.Fatal(err)
	}

	source := apply(t, p, newRecord(inspect(t, p).ID, research.Source, "source"))

	return p, source.Ref, dir
}

func acquire(t *testing.T, p *Project, source research.Ref, origin, data string) Asset {
	t.Helper()

	a, err := p.Acquire(t.Context(), source, origin, time.Unix(77, 0), int64(len(data)), strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}

	return a
}

func readContent(t *testing.T, p *Project, ref research.Ref) string {
	t.Helper()

	reader, err := p.OpenAsset(t.Context(), ref)
	if err != nil {
		t.Fatal(err)
	}

	data, err := io.ReadAll(reader)
	if err := errors.Join(err, reader.Close()); err != nil {
		t.Fatal(err)
	}

	return string(data)
}

func TestIndependentDeliveries(t *testing.T) {
	p, source, dir := sourceProject(t)

	csv, err := os.ReadFile("../../../testdata/north-sound/inputs/H07.csv")
	if err != nil {
		t.Fatal(err)
	}

	a := acquire(t, p, source, "H07.csv", string(csv))

	b := acquire(t, p, source, "archive/H07.csv", string(csv))
	checkDistinctDeliveries(t, a, b)

	changed := acquire(t, p, source, "H07.csv", "corrected")
	if changed.Digest == a.Digest {
		t.Fatal("new bytes reused old digest")
	}

	closeProject(t, p)

	entries, err := os.ReadDir(filepath.Join(dir, "blobs"))
	if err != nil || len(entries) != 2 {
		t.Fatal(entries, err)
	}

	p, err = Open(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	versions, err := p.Versions(t.Context(), source, 0, 10)
	if err != nil || !reflect.DeepEqual(versions, []research.Ref{a.Version, b.Version, changed.Version}) {
		t.Fatal(versions, err)
	}

	for _, expected := range []Asset{a, b, changed} {
		actual, err := p.Asset(t.Context(), expected.Version)
		if err != nil || !reflect.DeepEqual(actual, expected) {
			t.Fatal(actual, err)
		}
	}

	if readContent(t, p, a.Version) != string(csv) || readContent(t, p, changed.Version) != "corrected" {
		t.Fatal("lost original version")
	}
}

func TestDerivations(t *testing.T) {
	p, source, dir := sourceProject(t)
	first := acquire(t, p, source, "file", "original")
	second := acquire(t, p, source, "clock", "clock")
	run := Process{Inputs: []research.Ref{first.Version, second.Version}, Parser: "clock", ParserVersion: "1", Options: "offset=120", Status: "complete"}

	old, err := p.Derive(t.Context(), source, run, time.Unix(80, 0), 3, strings.NewReader("old"))
	if err != nil {
		t.Fatal(err)
	}

	run.ParserVersion = "2"

	fresh, err := p.Derive(t.Context(), source, run, time.Unix(81, 0), 3, strings.NewReader("new"))
	if err != nil || old.Version == fresh.Version {
		t.Fatal(fresh, err)
	}

	run.Status = "failed"

	fail, err := p.Derive(t.Context(), source, run, time.Unix(82, 0), 0, nil)
	if err != nil {
		t.Fatal(err)
	}

	closeProject(t, p)

	p, err = Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	for _, want := range []Asset{old, fresh, fail} {
		got, err := p.Asset(t.Context(), want.Version)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatal(got, err)
		}
	}

	if _, err := p.OpenAsset(t.Context(), fail.Version); !errors.Is(err, ErrNoContent) {
		t.Fatal(err)
	}

	if readContent(t, p, old.Version) != "old" || readContent(t, p, fresh.Version) != "new" || readContent(t, p, first.Version) != "original" {
		t.Fatal("reprocessing changed a previous result")
	}
}

func TestCorruptOrMissing(t *testing.T) {
	p, source, dir := sourceProject(t)
	defer closeProject(t, p)

	a := acquire(t, p, source, "A", "ABC")

	path := filepath.Join(dir, "blobs", a.Digest)
	if err := os.WriteFile(path, []byte("XYZ"), 0o600); err != nil {
		t.Fatal(err)
	}

	if _, err := p.OpenAsset(t.Context(), a.Version); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}

	if _, err := p.Acquire(t.Context(), source, "B", time.Now(), 3, strings.NewReader("ABC")); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}

	if _, err := p.OpenAsset(t.Context(), a.Version); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}

	if list, err := p.Versions(t.Context(), source, 0, 10); err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}
}

func TestRejectedStreams(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	for _, size := range []int64{-1, 2, 4} {
		if _, err := p.Acquire(t.Context(), source, "log", time.Now(), size, strings.NewReader("abc")); !errors.Is(err, ErrSize) {
			t.Fatal(err)
		}
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	if _, err := p.Acquire(ctx, source, "log", time.Now(), 3, strings.NewReader("abc")); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}

	if list, err := p.Versions(t.Context(), source, 0, 10); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}

	if list, err := p.StagingReport(); err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
}

func TestForeignInput(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	a := acquire(t, p, source, "log", "ABC")
	other := a.Version

	other.Project = "other"
	if _, err := p.OpenAsset(t.Context(), other); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}

	run := Process{Inputs: []research.Ref{other}, Parser: "a", ParserVersion: "1", Status: "complete"}
	if _, err := p.Derive(t.Context(), source, run, time.Now(), 1, strings.NewReader("A")); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}

func checkDistinctDeliveries(t *testing.T, a, b Asset) {
	t.Helper()

	if a.Digest != "175f3e7a8f4704c7fc9d63019b2e98de063a6438e853ecde9ee0698403593a72" || a.Digest != b.Digest {
		t.Fatal(a, b)
	}

	if a.Version == b.Version || a.Acquisition == b.Acquisition || a.Acquisition == a.Version.ID {
		t.Fatal("merged acquisition identities")
	}
}

func TestDeliveryRollback(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	original := acquire(t, p, source, "first", "ABC")
	if _, err := p.db.Exec("CREATE TRIGGER reject_delivery BEFORE INSERT ON asset_versions BEGIN SELECT RAISE(ABORT,'fail'); END"); err != nil {
		t.Fatal(err)
	}

	if _, err := p.Acquire(t.Context(), source, "second", time.Now(), 3, strings.NewReader("ABC")); err == nil {
		t.Fatal("delivery did not fail")
	}

	if list, err := p.Versions(t.Context(), source, 0, 10); err != nil || len(list) != 1 || list[0] != original.Version {
		t.Fatal(list, err)
	}

	if readContent(t, p, original.Version) != "ABC" {
		t.Fatal("rollback lost earlier bytes")
	}
}

func TestConcurrentDeliveries(t *testing.T) {
	p, source, dir := sourceProject(t)
	defer closeProject(t, p)

	results := make(chan error, 2)

	for _, origin := range []string{"path-A", "path-B"} {
		go func() {
			_, err := p.Acquire(t.Context(), source, origin, time.Unix(77, 0), 3, strings.NewReader("ABC"))
			results <- err
		}()
	}

	if err := errors.Join(<-results, <-results); err != nil {
		t.Fatal(err)
	}

	if refs, err := p.Versions(t.Context(), source, 0, 10); err != nil || len(refs) != 2 {
		t.Fatal(refs, err)
	}

	if entries, err := os.ReadDir(filepath.Join(dir, "blobs")); err != nil || len(entries) != 1 {
		t.Fatal(entries, err)
	}
}

func TestAttachToExistingSource(t *testing.T) {
	dir := fixture(t)

	db, err := connect(filepath.Join(dir, database))
	if err != nil {
		t.Fatal(err)
	}

	// Start with the released format 3 tables and an independently specified
	// source. The upgrade must leave the original change and retry receipt intact.
	_, err = db.Exec(addRevision + addRecords + `
 PRAGMA user_version=3;
 INSERT INTO research_records(id,kind,body,revision,archived) VALUES('s1','source','North Sound',1,0);
 INSERT INTO research_changes(actor,operation,request_key,request,record_id,revision,snapshot,changed_at)
 VALUES('reviewer','create','source',
 CAST('{"Actor":"reviewer","Key":"source","Operation":"create","Target":{"Project":"p1"},"Kind":"source","Text":"North Sound"}' AS BLOB),
 's1',1,CAST('{"Ref":{"Project":"p1","ID":"s1"},"Kind":"source","Text":"North Sound","Revision":1}' AS BLOB),
 '2026-06-18T08:42:00Z');`)
	if err != nil {
		t.Fatal(err)
	}

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	p, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	original := apply(t, p, newRecord("p1", research.Source, "source"))
	if original.Ref.ID != "s1" || original.Revision != 1 {
		t.Fatal(original)
	}

	asset := acquire(t, p, original.Ref, "H07.csv", "ABC")
	if asset.Source != original.Ref || readContent(t, p, asset.Version) != "ABC" {
		t.Fatal(asset)
	}

	events, err := p.Changes(t.Context(), "p1", 0, 10)
	if err != nil || len(events) != 1 || events[0].Record != original {
		t.Fatal(events, err)
	}
}
