# What belongs to a project

A project owns the research. A workspace records how one person sees it. Opening the same project in another workspace must preserve its material and relationships. It can start with an empty desk. Local permission grants never travel in a project. See the [privacy design](project-privacy.md).

## One passage, two canvases

1. Import [the vessel log](../testdata/north-sound/inputs/vessel-log.txt). The import service stages the bytes, checks their size and digest, installs an immutable file and commits an acquisition, source S and version V1. A failure before commit leaves at most unreferenced bytes. Another delivery may share bytes. It still gets a distinct acquisition.
2. Select “Port engine started.” on line 3. Reference R names S, V1 and a selector for that passage. Capture the quote for verification. The repeated “Holding position.” on lines 2 and 4 shows why a string search alone cannot resolve a reference.
3. Place R on the Timeline canvas as P1 and on Methods as P2. Open Timeline twice with different zoom levels. Moving P1 affects both views of Timeline. P2 and both cameras stay put. Closing a view changes only that workspace.
4. Rename S and then import a corrected V2. Opening either placement reads V1, checks the digest and resolves R there. A newer version can be offered alongside it. If V1 is missing, show the unavailable target. If a replacement has two candidate passages, show both. Explicit reattachment creates a successor reference with history. Leave existing citations on R unless the user chooses to change them.
5. Remove P1. Its local connectors go with it. R, P2, the source and any named relationships survive. Undo restores P1 with its previous geometry and connectors in one edit.
6. Export a selection containing P2. Resolve R against V1, preview the selected excerpt and origin, apply the export grant and record the versions actually shared. Omit private layout, credentials, V2 and unrelated sources. A restorable backup has a separate scope and must include all reachable versions.

### What a line means

| Gesture | Stored result | Effect outside the canvas |
| --- | --- | --- |
| Move the passage next to H07-03 | Geometry | None |
| Draw a line labelled “same minute” | Connector between placements | None, even with a label |
| Save “coincides with” between two references | Directed relationship with its own ID and author | Appears in backlinks, survives placement removal |
| Run a join on corrected times | Derived match with inputs, parameters and run ID | Reproducible suggestion, never a user assertion without explicit acceptance |

The ship records 08:40. Adding 120 seconds gives 08:42 UTC. That matches H07-03. None of these operations establishes the cause of the sound.

## Identity and lifetime

IDs are opaque, immutable and scoped to a project. Never derive them from paths, display names, array positions or row numbers. A content digest identifies bytes. A revision detects conflicting edits to a record. A source version identifies a particular capture. These have different jobs.

Each row names the only application operation group allowed to write those records. The project transaction serializes writes from all clients. Services may call other operations within one transaction. Workers return proposals.

| Record and identity | Writer and owner | Retention |
| --- | --- | --- |
| Project ID, format revision | Project lifecycle, local owner | Keep until an explicit project deletion. Closing releases the lock. |
| Source ID, acquisition ID and immutable version ID | Import, project | Archive hides the source. Keep every cited version and its independent origins. |
| Blob digest and size | File store under import or derivation, project | Reclaim only after a reachability check including history, backups in progress and active jobs. |
| Derived result ID and run ID | Processing, project | Pin inputs, tool version and options. Replace disposable caches only. Keep cited results. |
| Reference ID and version-bound selector | Reference service, project | Retain while any citation or retained revision needs it. Never silently retarget. |
| Note ID, question ID and revisions | Research editing, project | Closing a question changes status. Removing a view never archives it. Keep prior cited revisions. |
| Relationship ID with typed endpoints | Relationship editing, project | Removing a connector cannot remove it. Archive explicitly. |
| Saved query ID, run ID and output ID | Analysis and publication respectively, project | Editing a query creates a new revision. Retain the inputs of saved results. A released file is a separate copy. |
| Canvas ID, placement ID, section ID, stroke ID and connector ID | Canvas editing, project | Delete only the selected layout objects and dependent local edges. Removing a frame keeps children by default. |
| Workspace ID and view instance ID | Workspace editing, local user | Persist pane order, camera, filter, selection, scroll and focus separately. Resetting layout retains project content. |
| Job ID and attempt number | Scheduler, project | Keep terminal status and any provenance needed by retained results. Discard temporary files after completion or recovery. |
| Change ID and sequence | Transaction coordinator, project | Commit alongside the mutation. Retain a replay window and require a fresh snapshot after expiry. |

A delete request must distinguish archive, removal from a view and permanent purge. Show affected references and retained copies before purge. Block purge while required records still depend on the target. For an explicit redaction, remove sensitive cached passages as well as bytes, leave an unavailable marker and identify exports or backups the app cannot recall. No client can turn a missing file into a deletion.

## Allowed dependencies

Arrows are allowed import directions in the target design. The current bootstrap server still registers embedded assets. Move that wiring to the command entry point as the first application services arrive.

```mermaid
flowchart TD
  Main["cmd/doodle"] --> Clients["CLI, HTTP and harness adapters"]
  Main --> Drivers["Storage, jobs, acquisition and analysis adapters"]
  Main --> Web["Embedded web assets"]
  Clients --> Contract["Versioned transport types"]
  Clients --> App["Application operations and ports"]
  Drivers --> App
  App --> Domain["Domain values and rules"]
  Drivers --> Domain
```

- `internal/domain` imports only standard value and validation packages. No IO, SQL, transport, provider SDK, generated client, wall clock or environment lookup.
- `internal/app` owns commands, queries, access decisions and the small interfaces each operation consumes. Import domain values. Keep transport conversion in the client adapters.
- Storage implements project transactions and immutable file reads. Jobs implement enqueue, cancel and progress. Acquisition returns a bounded stream and origin. Analysis accepts selected snapshots and produces a versioned result. Pass IDs and capabilities across these interfaces. Keep handles, SQL dialects, physical paths and provider credentials inside the adapter.
- The composition root supplies clock, ID generator and adapters. A worker cannot call a client, open a project for writing or bypass the application. Browser features use a generated client and the public entry point of another feature. No direct file or database access.

Require project scope, authority and an expected revision for edits. Bind retries to actor, project, operation and idempotency key. Reject key reuse with a different payload. Commit the new revision, retry result and change event together. A conflict returns the current revision. On reconnect, reread from the last acknowledged sequence.

Keep the [storage decision](storage-trial.md) behind these ports. [#10](https://github.com/asabla/Doodle/issues/10) owns the transport schema, [#16](https://github.com/asabla/Doodle/issues/16) the selector conventions and [#67](https://github.com/asabla/Doodle/issues/67) the canvas format. The example IDs above are explanatory only.
