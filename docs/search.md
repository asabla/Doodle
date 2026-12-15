# Search a running project offline

Use `doodle serve --project DIR --search`. The owner file gives access to text excerpts. Regular browser and records grants do not permit searches. Use the owner file path and intended project ID. The phrase comes from standard input to keep private searches out of command arguments.

```sh
printf '%s' 'Port engine started.' | doodle search "$OWNER" "$PROJECT"
printf '%s' '08:42' | doodle search "$OWNER" "$PROJECT" --kind source --history
printf '%s' 'Åsa' | doodle search "$OWNER" "$PROJECT" --rebuild
```

Search uses literal, case-sensitive UTF-8 bytes including newlines, up to 1024 bytes. Use `--kind note`, `--kind source` or `--kind question` to restrict the search. Source metadata and original content are separate documents. A source without an original has pending coverage. Only the latest acquisition for each source is included by default. History includes prior acquisitions. Archived records and their versions stay excluded.

## Interpret the results

The reply gives the number of matching documents and the first passage in each. Count is the number of non-overlapping occurrences. Higher counts come first. Ties use record ID, version rank and version ID. Start and end are UTF-8 byte positions with an exclusive end. Use the record ID and revision for metadata. Content also includes the exact version ID and digest. Verify those values before opening a passage. The excerpt is for display.

Pages default to 25 matches. Use `--limit` from 1 through 100. Pass next unchanged to `--after` with the same phrase and filters. A change to the matching inventory, project, query, coverage or server invalidates the cursor. Restart from the first page.

An incomplete count above zero sets exit status 2 even when no documents matched. The first 100 gaps include their object IDs and reasons. Pending means no acquisition. Unsupported means the reader rejected the bytes. Failed means the original could not be verified or read. Limit means a reader or index budget was exceeded. A successful first page can still have more matches. Errors such as an expired cursor or missing owner file return status 1.

## Rebuild and limits

The server builds an in-memory suffix array per document on demand. It reuses unchanged record revisions and immutable versions in the last query scope, checks the inventory on every request and discards the cache on close. It indexes up to 32 MiB of text per query scope. Index and inventory memory are additional. Each document is limited to 1 MiB. The [text reader](text-extraction.md) also limits line count. Other formats require separate readers.

Use `--rebuild` without a cursor to discard cached text and verify originals again. Cached results assume private files remain immutable while open. Rebuild after suspected damage. A cancelled rebuild does not replace project content. Searches serialize on their own lock. The project connection is free between inventory and individual source reads.

Run `make smoke` and `make race PKG=./internal/adapters/storage`. The North Sound engine-start passage must be at bytes 98 through 117, even after importing a revised log and requesting history.
