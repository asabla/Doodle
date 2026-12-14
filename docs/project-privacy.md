# Local project privacy

This is the design for [#6](https://github.com/asabla/Doodle/issues/6). The current server serves a connection page and a version string. Apply these requirements before it accepts project data.

A reporter must be able to open a confidential interview, search it and cite an excerpt without sending any content to another program or the network. A project copied from another machine starts without permissions. An ordinary search must work with every optional integration disabled.

## Who can act

The Go application service makes the decision for each operation. The browser, CLI and automation adapters must call the same service. A project ID selects a namespace. It conveys no authority.

| Caller | Initial access | What the user can grant | Limit |
| --- | --- | --- | --- |
| Browser | Public assets and version | A local session for one open project | Validate the expected host, origin and session. No arbitrary file paths. |
| Interactive CLI | Help, version and inspection of its own configuration | An explicitly selected project, file import or export destination | Use a separate authenticated local channel. Never take a browser session from a URL. |
| Harness or MCP client | Discover supported operations | Named reads, imports or proposed edits for one project | Separate read and write grants. No ambient file, network, export or deletion rights. |
| Parser, OCR or media worker | None | One staged input and a bounded output stream for one job | No project directory, environment secrets or network. Refuse execution if required isolation is unavailable. |
| Web fetcher | None | A bounded set of public destinations for one collection | Recheck every redirect. No local destinations, browser cookies, source attachments or automatic refresh. |
| Local model | None | Selected excerpts for an identified local process | Local processing still crosses a process boundary. No remote fallback. |
| External provider | None | One previewed request to the named provider and model | No additional context, tool authority or automatic retry after expiry. |
| Exporter | None | A selected set of records and a specific destination | Write a separate copy. A shareable export excludes private material by default. A backup requires a separate action. |

Project files, imported text, captions, model responses and configuration in a downloaded archive are untrusted data. A sentence asking to fetch a URL or run a command stays text. Render captures without active content or remote resources. Never execute an imported repository, hook or project-supplied worker.

## Permission lifetime

1. Bind the caller, project, operation, input revisions, destination, limits and expiry to the request. Store permission decisions and credentials outside the portable project. Use local user-only permissions for project and temporary storage. Restrict access to the selected root, including after resolving links.
2. Check local policy first. Offline mode denies all non-loopback traffic, including DNS, model downloads, metadata lookups and retries. A project setting cannot override it. Confirm the exact outgoing content, attachments and destination before disclosure.
3. Recheck authority before dispatch, on resume, before each external transfer and before committing results. A changed input, destination or scope needs a new decision. Concurrent projects must have separate queries, indexes, cache keys, cursors and event streams.
4. On revocation, invalidate the grant and pending approvals. Cancel related work, stop future transfers and discard pending results. A process restart must not revive an expired session. Record any bytes already disclosed. Revocation cannot recall those bytes.
5. Keep local audit entries for actor, operation, opaque record IDs, time and outcome. Bound retention. Exclude source text, prompts, filenames, URLs, paths, query strings, tokens and provider error bodies from logs. Preview diagnostic exports. Do not send telemetry by default.

## Follow one confidential interview

| Step | Where copies can exist | What the reporter can inspect or stop |
| --- | --- | --- |
| Import | Original recorder file, private staging area, immutable project bytes and acquisition record | Compare digest and origin. Cancel before commit. Remove staging data after failure or recovery. Leave the recorder file alone. |
| Transcribe and search | Worker memory and temporary input, transcript revisions, index, previews and optional embeddings | List derived objects and worker identity. Disable the worker, remove its temporary files and rebuild the index. Keep queries out of history by default. |
| Cite | Browser memory, annotations, note revisions, canvas references and any copied quotations | Show backlinks and distinguish a pointer from copied text. Clear session state on project switch. Removing a placement keeps the source. |
| Ask a provider | Request preview, outbound payload, provider-held copy, local reply and run record | Redact before approval. Show the recipient and its retention terms if known. Cancel remaining work and mark uncertain delivery. The provider may retain material. |
| Export or back up | Private staging, chosen output, manifests, hidden layers, original media and prior backups | Inspect the inventory and rendered result. Exclude unredactable files. A previously exported copy remains outside project control. |
| Remove | Archived records, live references, jobs, shared blobs, derived indexes, caches and backups | Preview reachability. Preserve bytes that still have an owner. Report retained copies and reasons. Recheck before permanent deletion. Do not promise physical erasure from a filesystem or backup. |

## Tests and review ownership

Use unique synthetic markers for a quote, a filename, a token and a search term. Run against disposable projects and instrumented local substitutes. Keep the fixtures free of real personal material. The maintainer for each boundary owns its expected result. One independent human must check changes that can silently disclose content.

| Owner | Exercise | Required result |
| --- | --- | --- |
| Runtime and API | Open two projects with overlapping record IDs. Replay a stale session, cursor and job ID after switching. | No cross-project bytes, events or writes. The second project stays unchanged. |
| Storage and ingestion | Import a directory with a link outside the selected root. Interrupt extraction and reopen. | The outside file is unread. No abandoned input survives recovery. Original bytes still match. |
| Client and acquisition | Open a capture with a remote image and embedded instructions. Search offline with a mock resolver, transport and process launcher. | Zero external resolutions, requests or unapproved worker starts. The search result still opens. |
| Automation | Pause before sending, revoke approval, then resume after restart. Repeat with a changed excerpt and an unavailable local model. | Zero requests to the mock provider and no accepted edit. An approved control sends exactly the previewed bytes once. |
| Diagnostics | Raise worker and provider errors containing all markers. Inspect output, crash reports, logs and support bundles. | No markers or secrets appear. The user can still identify the failed operation by ID. |
| Research and export | Redact an excerpt used in OCR, captions and a thumbnail. Inspect exported bytes and rendered content. Delete the original in a disposable copy. | No redacted content escapes. Shared inputs remain readable. The deletion report identifies prior backups and retained quotations. |

Use these cases when implementing #10, #18, #21, #48, #49, #52, #54 and #64. A passing connection-page test does not qualify project access.
