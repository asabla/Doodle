# Review and import local files

Use a separate input directory outside the project. Preview reads the selected files locally. It prints a JSON report with relative names, sizes, detected media types, SHA-256 digests and duplicate candidates within this selection. A detected type is a hint. It grants no permission to parse or execute the file.

```sh
doodle preview ./delivery
doodle serve --project ./north-sound --imports --headless
```

Set OWNER to the second line printed by the server and PROJECT to the intended project ID. The owner file permits writes. Use the same ID and batch key to retry the same selection. Use a fresh key for a new delivery.

```sh
doodle add "$OWNER" "$PROJECT" delivery-1 ./delivery
printf '%s' 'A pasted account' | doodle add "$OWNER" "$PROJECT" paste-1 -
```

Preview is advisory. Add reads the selection again and verifies the bytes against its own digest during transfer. Do not edit the directory while importing. A changed file under an accepted key fails with keyReuse. Identical files in separate locations get separate source, acquisition and version IDs. Storage can reuse identical bytes. A duplicate flag on the receipt compares with prior originals in the project.

## Read the report

Add returns one entry per file or excluded subtree. The entry ID identifies the relative name. The retry key combines the batch key and relative name. Extra files found on a retry are new requests. A skipped directory represents the entire subtree. Hidden entries, nonregular files, links and owner.json are excluded. The directory walk skips project directories containing metadata.sqlite. Unreadable entries fail. Select trusted input directories. The CLI has the filesystem permissions of its user.

Sum ready, accepted, skipped and failed to check the entry count. Exit 2 means at least one entry failed. Successfully committed files remain available. Ctrl+C interrupts the CLI. After an interrupted transfer or a lost reply repeat the original request and compare the receipts. An interrupted batch may have committed only a prefix.

## Limits and recovery

The authenticated owner sends a JSON delivery line and the original bytes to POST /api/v1/import over the private TLS connection. The server checks its configured input size and concurrent worker limits. Standard input has a separate 64 MiB staging limit. The current HTTP read and write deadlines are ten seconds. A slow upload may require a retry.

Each upload is synchronous. No pending job is scheduled for an incomplete stream. Doodle checks the grant again before committing the source, change, acquisition, completed job, event and receipt in one transaction. A crash or failed transaction after blob installation can leave unreferenced private bytes. Do not remove them manually. Browser uploads, cancellation of queued imports and opening a receipt in a reader remain future work.

Run `make smoke` for a mixed directory and restart. Run `make race PKG='./internal/server ./internal/adapters/storage'` for revocation, shutdown and transaction rollback.
