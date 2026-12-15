# Shared research records

The Go [research operations](../internal/app/research/record.go) use the [project storage adapter](project-storage.md). These are internal operations. Transport adapters must supply the authenticated actor, check access for each operation and use a trusted clock. A project ID only selects a namespace.

## Work with one record

Call `Project.Mutate` with a command and timestamp. Use a fresh key for each intended action. The service stores each successful command, the complete result and its change sequence in the same transaction. The logs contain private research text. Keep them inside the project.

| Operation | Input | Result |
| --- | --- | --- |
| create | Project, kind and text | A new ID at revision 1 |
| edit | Reference, expected revision and replacement text | Same ID, next revision |
| copy | Reference and expected revision | Independent record at revision 1. Its existing relationship endpoints stay unchanged. Copying a source record copies only its descriptive text. |
| archive or restore | Reference and expected revision | Same ID with updated visibility and revision |

A note, question, source, tag or collection can appear in many views. Store its project and ID in every placement and resolve with `Project.Record`. A placement never owns the record. Use a relationship with a source endpoint, a target endpoint and a named predicate to record a directed assertion or membership. An annotation points to one record and stores its own text. Archive an incorrect relationship and create its replacement to change endpoints.

`ListRecords` returns up to 100 active records ordered by ID. Set `Archived` for archived records, `Incoming` for backlinks or `Kind` for one type. Pass the last ID as `After` for another page. Archiving an endpoint preserves existing references. New links require active targets in the same project.

## Resolve a lost response

Retry the exact command. A receipt is scoped to the project, actor, operation and key. It returns the original snapshot even after later edits or a restart. Changing the payload under the same key returns `ErrKeyReuse`. A stale revision returns `research.Conflict` with the current revision. Keep the unsaved input, fetch the current record and reconcile before submitting a new key.

Receipts and previous revisions are retained for the lifetime of this format. Archive never erases them. `Changes` takes the last seen sequence, starting at zero. It returns committed snapshots in sequence order. Wall clock times can coincide. The project title revision and individual record revisions are independent.

Run `go test -race -count=1 ./internal/adapters/storage`. The cases cover a lost response, simultaneous edits, a failed event insert, directed backlinks and upgrade from an existing project with revision 17.

## Review a question

Format 9 stores a question's status and optional reason alongside its text. On the first writable open the project creates a backup. Existing questions start open. The upgrade keeps IDs, revisions and previous receipt bytes unchanged. Older builds cannot open the upgraded project. See [recovery](project-storage.md#recovery).

A review uses its own request key and the expected record revision. Deferring or resolving a question leaves its wording unchanged. A new review replaces the current reason. Earlier reasons remain in the revision history.

| Current status | Allowed next status |
| --- | --- |
| Open or reopened | Deferred or resolved |
| Deferred | Reopened or resolved |
| Resolved | Reopened |

Reopen a resolved question before changing the wording. A copy starts open without inheriting a decision. Archiving and restoring a record preserves its review status.
