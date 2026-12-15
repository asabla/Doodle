# Doodle application protocol v1

Use the [JSON Schema](v1/schema.json) as the transport contract. Every message has a numeric version. The operations work on project records. No client needs a database path, connection or file layout. The [local server](../docs/records-api.md) exposes the note operations and change feed when the owner enables them. Discover operations before use. The example session and live server have different capabilities.

## Run one session

Run `make contracts` after setup. Go and TypeScript consume the same ordered [requests and expected responses](testdata/session.json). Run a single in-memory session from a checkout with the following command.

```sh
go run ./contracts/cmd/replay <<'EOF'
{"version":1,"operation":"discover"}
{"version":1,"operation":"editNote","projectId":"north","id":"n1","expectedRevision":1,"key":"save-1","text":"Times coincide."}
{"version":1,"operation":"changes","projectId":"north","cursor":null,"limit":10}
EOF
```

Each input line yields one JSON reply. Each process starts over. A Go test can instead call `fake.New().Call` and retain the service between calls. Use one instance per actor and project, and serialize requests. The example uses North Sound, actor reviewer, note n1 and queued job j1. It recognizes the text reference r1 in log-v1. Other selector shapes are defined for client development. The example resolver only handles text.

## What clients can rely on

- Discover available operations before use. Availability does not imply authorization. A project ID selects the project. The transport must authenticate the caller and check every operation separately. Reject unsupported versions before making changes.
- Use opaque project-scoped IDs. Never reuse an ID after removal. Each origin keeps its own acquisition ID even when two versions have identical bytes. Resolve references against the indicated immutable source version. Keep placement IDs separate from the IDs they display.
- All declared fields are required. No extra fields. Explicit null means unknown capture time, a whole row, an unpaged image, the start or end of pagination, or no revision on a non-conflict error, depending on the field. Omission is an error. Empty arrays are present. Use UTC RFC 3339 instants ending in Z. Preserve the original source clock separately. Numbers must be finite and integer fields must be safe JavaScript integers.
- A text selector counts UTF-8 bytes from zero in the specified version. Use code point boundaries. Media uses milliseconds from zero. Both include the start and exclude the end. Require a positive span. Pages and inclusive code lines start at one. Use the full commit ID and repository-relative path. Image coordinates start at the top left in pixels of the referenced raster. Row IDs survive sorting. Canvas positions use logical units independent of the camera.
- Supply the expected revision and a new idempotency key on each edit or cancellation. Within the actor, project and operation, retry an identical command with its original key. Return the original result before testing the revision again. Reject a different payload as keyReuse. Do not retry a conflict blindly. Read the new revision, reconcile the user's edit and use a new key. Retain receipts throughout a session. A production adapter must commit the result, change event and receipt atomically and define the retry retention window before accepting persistent writes.
- Cancel a queued job immediately. A running job can enter cancelRequested until its worker acknowledges the stop. A completed operation cannot be undone by cancellation. Repeating cancellation of an already cancelled job adds no event.
- Read changes in increasing sequence. Supply a null cursor initially, then pass the returned opaque next cursor unchanged with the same project and query. A null next ends the current read. Discard expired cursors and rebuild from a snapshot. The sample uses a fixed clock, so event sequence determines order.
- Error replies carry a stable code. Only conflict carries a non-null currentRevision. Reject invalid ranges before reading source data. Never resolve a missing version against another one. The schema covers message structure. Range ordering, target existence, access and revision checks also need application logic.

## Compatibility

Run `make generate-client` to refresh [TypeScript declarations](v1/client.ts). Generation never edits the checked-in schema fingerprint or expected replies. `make contracts` checks both the generated output and an independent SHA-256 baseline, compiles the consumer and replays the session. A changed schema fails even after generation. The fingerprint is deliberately conservative and includes formatting.

The contract contributor owns the schema, examples and generated output together. Review a schema diff against the previous version and the clients that use it before changing the baseline. Renaming a field, changing a unit, changing nullability, adding a required field or changing retry behavior requires a new protocol version. Keep the prior schema and session in verification. Announce deprecation with a replacement and migration example. Remove an old version only after all supported clients migrate and a maintainer approves removal. Never accept a change merely by updating hashes.

To rehearse a failure, rename expectedRevision in the schema in a temporary checkout. First verify that the client is stale. Regenerate and verify that the independent compatibility check still fails. A reviewer should check the retry and missing-cursor examples using the old client's assumptions.
