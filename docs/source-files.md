# Preserve originals and derived files

Format 4 adds version metadata, a private `staging/` directory and a private `blobs/` directory. It requires a disk project. The directories are created on the first write. Keep both with the database when moving a closed project. The [metadata upgrade backup](project-storage.md) does not contain the source bytes.

## Store one delivery

Select a [source record](research-records.md) and pass its project and ID to `Project.Acquire`. Supply the origin, acquisition time, expected byte count and an authorized reader. The caller must enforce the configured input limit and close the reader. A context cancellation stops copying between reads. To interrupt a blocked reader, the caller must also cancel the input operation.

1. Stream into a new private staging file. Hash the bytes with SHA-256. Read at most one byte past the declared size to detect an overrun. Reject a short read, extra byte or stream error.
2. Sync the completed file. Link it into `blobs/` under its lowercase digest. If that path exists, check its bytes before reusing it. Never replace damaged content automatically.
3. Recheck the source inside a transaction. Record a fresh acquisition ID, version ID, origin, UTC timestamp, size and digest. Only committed versions are visible to readers.

Two deliveries of H07.csv can share the same bytes. Each acquisition still has its own identity. A changed delivery adds a new version. Each call represents a distinct delivery. A future batch importer must retain a retry receipt to distinguish another delivery from a lost acknowledgement.

## Reprocess and read

Pass the ordered input versions, parser name, parser version, non-secret options and terminal status to `Project.Derive`. The first input must belong to the selected source. Additional inputs must belong to the same project. For a failed run, pass a nil stream and zero size. A failed result records the attempt and has no readable output. Each successful run has its own version, even if its output matches a previous result.

Use `Versions` to page through one source in delivery order. Use the last asset sequence to continue. `Asset` returns the metadata for an exact version. `OpenAsset` verifies the size and digest before returning a reader. Close the reader after use. Missing bytes return a filesystem error. A mismatch returns `ErrCorrupt`. Neither case selects a later version.

## Inspect an interruption

`StagingReport` waits for active transfers and lists leftover regular files ending in `.part`. This is a dry run. It cannot remove a file. The report never treats a stored blob as disposable. A failed metadata transaction can leave an unreferenced blob. Keep it until a separate recovery operation has verified every current and historical reference. Never use a missing latest version as proof that an earlier file is unused.

Run `go test -race -count=1 ./internal/adapters/storage`. The tests use the North Sound digest, stop a separate process during a transfer, inject a failed database write and check an altered file of the same size.
