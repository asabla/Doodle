# Open a local project

The [storage adapter](../internal/adapters/storage) uses SQLite for transactional metadata. Use it from the Go composition root. The [project server](serve.md) owns the writer lock. Run `make setup-storage` once with network access before building or running the storage tests. This downloads and verifies the Go modules. Repeat after a pin changes.

## Lifecycle

- `Create(path, title)` requires a new directory under an existing parent. It creates a private directory (0700), reserves `metadata.sqlite` (0600) and assigns a random ID. It never replaces an existing directory. If creation stops before commit, inspect the unfinished directory and retry in a new one.
- `Open(path, true)` requests a shared read lock. A reader never upgrades a project. `ErrUpgrade` requires a separate writable open. `ErrNewer` requires a compatible Doodle build.
- `Open(path, false)` requests the exclusive lock. The process holding the directory descriptor owns it. `ErrBusy` means the caller must use the existing owner's service or wait for it to close. The future CLI and server must share one writer. Never infer ownership from a PID, delete a lock file or force a takeover.
- `Inspect(ctx)` returns the project ID, title, revision and format. `Update(ctx, expected, edit)` checks the revision before calling the edit. The callback uses only its supplied edit handle. Returning an error rolls back both data and revision. On `ErrConflict`, reread and reconcile. `Temporary(title)` runs the same transaction contract in memory.
- `Close()` waits for operations, closes SQLite and releases the directory descriptor. Process exit releases the lock too. Only move or copy a project after a clean close.

Use a private local filesystem on Linux or macOS with advisory directory locks, hard links and directory sync. Other platforms cannot open a disk project. Do not edit an open directory from outside Doodle. Advisory locks coordinate cooperating processes. They cannot exclude a program that ignores them. Keep machine preferences, authorizations and secrets outside the directory.

## Recovery

Format 1 stores a single identity and title. Format 2 adds an initial revision of one. Format 3 adds shared records and their change history. Format 4 tracks [original and derived files](source-files.md). Format 5 preserves [citations](references.md). Format 6 adds [background jobs](background-jobs.md). Format 7 adds [canvas revisions](canvases.md). Format 8 allows [strokes and shapes](canvases.md#drawing-placements). Format 9 adds [question status and reasons](research-records.md#review-a-question). See [research operations](research-records.md). The embedded migrations run in order inside one transaction. The schema counter is SQLite's `user_version`. Never edit a released migration. Append the next numbered file and extend the upgrade fixture. This adapter uses rollback journals. It rejects linked metadata, public permissions and WAL sidecars. Do not delete a recovery journal manually.

Before an upgrade, the writer reads the database to recover an interrupted transaction. It copies the committed file to a private, unique `.partial` file, syncs it and publishes a `before-vN-*.sqlite` backup without replacing earlier backups. It syncs the directory before editing the database. A partial copy is never a restore source. An interruption can leave an extra backup. Retain the original directory. For recovery, copy the completed backup as `metadata.sqlite` into a separate private directory, check it with the matching reader and compare IDs before using it. This snapshot covers metadata only. Backing up source bytes is separate work in [#53](https://github.com/asabla/Doodle/issues/53).

Run `go test -count=1 -v ./internal/adapters/storage`. The process tests attempt a second writer and stop an upgrade at each backup and SQL boundary. They compare p1, objects n1 and s1, the link from n1 to s1, the revision column and the format counter before and after reopening. These tests cover process termination. They cannot simulate failure of a disk controller.
