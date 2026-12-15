# Use Doodle from a harness

Create a project once. The first command prints a JSON object with its projectId and releases the lock. The second keeps the project open while other processes connect.

```sh
doodle init ./north-sound 'North Sound'
doodle serve --project ./north-sound --records --headless
```

For a short run, start the server as a child process. Read two lines from stdout. The second gives the private owner file path. Stop the child with SIGTERM after processing the replies and wait for it to exit. If a server already owns the project, connect to it. Do not copy the file contents into command arguments, browser storage or logs.

In another terminal set OWNER to the printed owner file path and PROJECT to the projectId. Check the ID against `doodle status "$OWNER"`. Do not replace the intended ID with the result of a lookup on an unverified server.

```sh
printf '%s\n' '{"version":1,"operation":"discover"}' | doodle call "$OWNER"
printf '%s' 'Check the recorder clock.' | doodle note "$OWNER" "$PROJECT" clock-1
doodle list "$OWNER" "$PROJECT"
doodle changes "$OWNER" "$PROJECT"
```

Set NOTE to the returned note ID. Use the revision you read. Standard input supplies the exact UTF-8 text including any trailing newline.

```sh
doodle show "$OWNER" "$PROJECT" "$NOTE"
printf '%s' 'Compare both clocks.' | doodle edit "$OWNER" "$PROJECT" "$NOTE" 1 clock-2
```

List and changes accept a final cursor argument. They return up to 100 items. See [resuming a projection](records-api.md#resume-a-projection) for catch-up after a disconnect. Use call for any supported v1 request. The live service reports its capabilities. [File imports](imports.md) and [offline search](search.md) each need their own owner capability. Use [canvas relationships](relationships.md) for named connections and backlinks. Reference and job commands remain separate work.

## Process JSON Lines

Each input line is a [v1 request](../contracts/v1/schema.json) of up to 64 KiB. LF and CRLF are accepted. Each output line has version 1, the one-based input line number as itemId and a response object. Item numbers identify positions in this stream. The mutation key controls retries across streams. Empty, malformed and oversized lines produce an error item. Processing continues after a rejected request.

```sh
doodle batch "$OWNER" <<EOF_BATCH
{"version":1,"operation":"createNote","projectId":"$PROJECT","key":"a","text":"Check departure."}
{"version":1,"operation":"createNote","projectId":"$PROJECT","key":"b","text":"Check arrival."}
EOF_BATCH
```

| Exit | Meaning |
| --- | --- |
| 0 | All requests succeeded |
| 1 | Command, transport or I/O failure. Processing stopped. Earlier requests may have committed. |
| 2 | At least one request was rejected. Inspect each JSON reply. |

Read stdout as private data. Diagnostics go to stderr. On interruption or a lost response, retry with the same project ID, command, payload and key. Each successful change commits independently. A revision conflict needs a new decision and a new key. Reusing a key with different text fails.

Run `make smoke` to exercise the packaged commands, a mixed batch, browser reads, restart and retry without a toolchain in the child environment.
