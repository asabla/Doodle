# Search a running project offline

Use `doodle serve --project DIR --search`. The owner file gives access to excerpts and complete supported original text. Browser searches require separate [library approval](serve.md#allow-a-tab-to-search-the-library). Use the owner file path and intended project ID. The phrase comes from standard input to keep private searches out of command arguments.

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

## Reopen a passage

With `--search` enabled, send one text locator to `doodle passage OWNER_FILE` on standard input. The private owner route is `POST /api/v1/passage`. For example, take a result with a version ID from the first search page. This example uses jq.

```sh
printf '%s' 'Port engine started.' | doodle search "$OWNER" "$PROJECT" --kind source > results.json
jq -e '.projectId as $projectId | first(.matches[] | select(.versionId) | {version:1, $projectId, id, versionId, sha256, startByte, endByte})' results.json > locator.json
doodle passage "$OWNER" < locator.json
```

All seven fields are required. The byte range starts at zero and excludes the end position. A reference can select any nonempty range with complete UTF-8 characters in the original. A duplicate delivery with an identical digest still has its own source and version IDs. Keep the receipt and locator private.

The reply includes the locator, display origin, capture time, reader name and version. Concatenate before, quote and after to recover the full original text, including line endings. Protect this output as you would the original. This operation does not save a citation. To repeat the request after restart, use the new owner file.

The reader checks the version and bytes again even for a cached search. A newer acquisition does not replace the requested version. An archived source, unavailable original, invalid range or unsupported format fails with exit 1. No nearby passage is substituted. Run `make smoke` to check a repeated phrase across a restart and an incorrect source ID with identical content.

A matching original can also include an optional origin display name of up to 1,024 bytes. Use the version ID and digest for identification. The [browser reader](note-reader.md#search-beside-a-note) shows these matches in pages of 20.

## List imported originals

With `--search`, the owner can send a JSON POST to `/api/v1/sources`. Browser requests also require `--records`, a same-origin request and a [library grant](serve.md#allow-a-tab-to-search-the-library) or a canvas grant that includes library access. Approval exposes inventory metadata for all active acquisitions, even when the text reader cannot open the file.

```json
{"projectId":"north","name":"","history":false,"limit":20,"cursor":""}
```

All fields are required. The name filter is a literal, case-sensitive part of the display name, up to 1,024 UTF-8 bytes. Leave it empty to include every name. Pages hold 1 to 100 entries. Results use reverse acquisition order. By default only the newest original per source qualifies, even when an older name matches. Set `history` to true to include earlier versions. Archived sources, sources without an acquisition and derived files are excluded.

The reply contains `version` 1, `projectId`, `total`, `items` and an optional `next`. Each item has `sourceId`, `versionId`, `origin`, `capturedAt`, `size` in bytes, `sha256` and `earlier`. An origin longer than 1,024 bytes is omitted from display as an empty string. Listing reads metadata only. It does not open files, verify bytes or build a search index.

Pass `next` unchanged as the cursor with the same project and filters. A new original, a source record change, a restart or an invalid cursor returns HTTP 409. Restart at the first page. Unrelated note edits do not invalidate the list.

## List sources from a harness

Start the local project with `--search`. The owner can list sources in headless mode without a browser session. Keep the output private, including the names of files without a text reader.

```sh
doodle sources "$OWNER" "$PROJECT" --limit 25
printf '%s' 'vessel-log' | doodle sources "$OWNER" "$PROJECT" --name-stdin --history
```

The command returns one [inventory page](#list-imported-originals) as JSON. It reads no standard input unless you supply `--name-stdin`. Use `printf` without a trailing newline. The filter is literal and case-sensitive. An empty filter on standard input is an error.

If the page has a `next` field, repeat the command with the same filters and `--after "$NEXT"`. A stale page returns exit status 1 and no JSON. Restart without `--after`. Track each delivery by source ID and version ID. Two files with identical bytes can have different origins.
