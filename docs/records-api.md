# Synchronize local notes

Start `doodle serve --project DIR --records` to enable the [v1 protocol](../contracts/v1/schema.json). Without this flag the route is absent. Treat the owner file as write access to this project. The owner sends JSON to `POST /api/v1` on its pinned TLS connection. Use the private owner file from this launch only.

A browser requires the normal [request code](serve.md) and a separate decision. Use `doodle approve-records OWNER_FILE CODE` to allow that tab to read notes and project change metadata. An ordinary `approve` still allows metadata only. Browser requests need the same origin and the approved bearer header. A browser cannot create or edit notes. Headless mode disables both browser routes. Revocation cancels the grant and rotates the owner credential.

## Make a request

Send one UTF-8 object with Content-Type application/json, at most 64 KiB. Check the HTTP status first. Access failures, invalid media types, oversized requests and internal failures have no protocol reply. On HTTP 200 check the reply kind. An error never contains the original note or a database path.

| Operation | Additional fields | Result |
| --- | --- | --- |
| discover | None | Operations allowed to this caller |
| createNote | projectId, key, text | New note at revision 1 |
| editNote | projectId, id, key, expectedRevision, text | Saved revision or conflict |
| readNote | projectId, id | Active note |
| listNotes | projectId, cursor, limit | Active notes ordered by ID |
| changes | projectId, cursor, limit | Ordered research record change metadata for all record kinds |

Every request includes version 1 and operation. Unknown operations return unsupportedOperation. Job cancellation, uploads, reference resolution and a live subscription are outside this subset. Notes currently have no attached reference IDs. The owner is a single local actor. Keep a distinct key per intended mutation. Retry an uncertain result with the original payload and key. Successful receipts persist with the record history across restarts. A conflict requires reconciliation and a fresh key.

## Resume a projection

Start with a null cursor and a limit of 1 through 100. Follow next until null. Keep the last applied change ID as a checkpoint for the next poll, even when next is null. A reader can disconnect between pages. No database rows stay open while a client receives its response.

Cursors are signed for one project, query and launch. An invalid cursor or sequence gap returns cursorExpired. Discard the stale projection. Read to the current end of changes, list active notes from a null cursor, then replay changes since that checkpoint. If the log was empty, replay from null. Read each changed note by ID and keep its latest revision. Remove a missing record from the projection. List pages alone are not a transactional snapshot.

Run `make contracts` and `make race PKG=./internal/server`. The real storage tests repeat mutations, resume after concurrent commits and reject a cursor carried into another project or server.
