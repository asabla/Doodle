# Review project questions

Start `doodle serve --project DIR --records`. Use `doodle questions OWNER_FILE < request.json` to send one UTF-8 request of at most 64 KiB. Replace `north` with the project ID from `doodle status OWNER_FILE`. Send each example separately. Use the actual ID returned by create in place of `q1`.

```jsonl
{"version":1,"operation":"create","projectId":"north","key":"clock-1","text":"Which clock?"}
{"version":1,"operation":"edit","projectId":"north","id":"q1","key":"clock-2","expectedRevision":1,"text":"Which clock did the crew use?"}
{"version":1,"operation":"review","projectId":"north","id":"q1","key":"clock-3","expectedRevision":2,"state":"deferred","reason":"Waiting for the log"}
{"version":1,"operation":"read","projectId":"north","id":"q1"}
{"version":1,"operation":"list","projectId":"north","state":"","filter":"","order":"newest","offset":0,"sequence":0}
```

A single question reply contains `question` with its ID, revision, text, state and reason. Questions start open. A review requires an explicit new state and a reason field, which may be empty. See [allowed transitions](research-records.md#review-a-question). Text and reason each have a 4,096 byte limit. An edit changes only the wording. A review changes only the state and reason.

Use a new key for each action. If a reply is lost, retry the same request as the same caller type. An earlier receipt can describe an older revision. For `conflict`, read the current question and reconcile the change before submitting with a new key. Rejected operations return `kind` equal to `error` and CLI exit status 2. Transport errors return status 1.

## Save a browser filter

Set the text, status and order. Open **Saved filters**, enter a unique name and choose **Save filter**. Select a saved name to run a fresh search from page one. Remove a filter with its **Remove** button. Removing a filter leaves the questions unchanged.

Saving is optional. This browser profile keeps up to 20 named filters per project at the same local address and port. The name, search phrase, status and order remain in plain text after revocation or closing the tab. Avoid sensitive phrases on shared profiles. The saved filter contains no results or session credentials. Use the same port when restarting the server to find the filters again.

## Page through the queue

List returns up to 25 active questions, a total count and a record change sequence. Use an empty state for all statuses. Filter by literal, case-sensitive text in the question, up to 1,024 UTF-8 bytes. Sort by most recent change with `newest` or `oldest`. Advance the offset by the number of items received and reuse the sequence. Start over at zero for a new filter, sort order or `queueChanged` reply. A change to any research record can invalidate the sequence.

## Read previous decisions

Use `{"version":1,"operation":"history","projectId":"north","id":"q1","throughRevision":3}` with the ID and revision from a question reply. The result contains up to ten revisions, newest first, including the requested revision. Send `nextRevision` as `throughRevision` to continue. Stop at zero. Changes made after the selected revision stay outside these pages.

Each item gives the complete wording, state and reason at that revision in `question`, plus `archived`, `operation`, UTC time `at` and `actor`. The actor identifies the calling client, not a person. Only an active question can be queried. A restored question includes any previous archive and restore events. The question grant permits reading this history, including earlier wording.

## Browser approval

An approved question tab sends the same JSON to `POST /api/v1/questions`. Request a code with `POST /api/question-session`. Only `doodle approve-questions OWNER_FILE CODE` grants this tab access to read, create, edit and review questions across the project. It includes note and change metadata reads. It cannot change notes, edit boards or read original files. Other browser approvals cannot use this endpoint. Use `doodle revoke OWNER_FILE` to end access.

## Work in the browser

Choose **Request question access** and approve the displayed code from the CLI. The queue opens on approval. Use **Notes** to read notes and **Questions** to return. You can also use **Commands**. The queue retains the current page, selection, history and draft when you switch views. Use **Refresh queue** to fetch current results. Expand **Question ID** to see the identifier for CLI operations.

While editing, **Questions** shows a draft indicator. Finish or cancel the edit before closing the reader. A draft stays in this tab only. A change from another client still requires a revision check when you save.

Search for a case-sensitive phrase, filter by status and page through the results. Select a row to read the full question and its latest reason. Choose **New question** to add one. Reopen a resolved question before editing its wording. Each change needs a separate confirmation. The queue returns to the first page with the same filters, so the changed question can move out of view.

If the question changed elsewhere, compare your draft with the current revision. Copy any text you need before you discard the draft. If a reply is lost, **Retry save** sends the same action again. **Refresh queue** leaves the editor and checks the current state. Closing the tab or losing access clears unsaved work.

Choose **View history** on a question to examine its wording, state and reason at each revision. Each page starts from the selected version or a specific earlier revision. **Older revisions** and **Newer revisions** move through ten entries at a time. Refresh the queue to include changes made since selection. History is read-only. The owner and browser labels describe the client that made a change.
