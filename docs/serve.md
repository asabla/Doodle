# Open a local project

On Linux or macOS, use a private local filesystem. Keep the system temporary directory outside the project. Use a new directory name for creation.

```sh
doodle serve --project ./north-sound --create "North Sound"
```

The first line gives the browser URL. The second gives the path to a private owner file. Wait for both before connecting. A busy `--port` fails before the project opens. The default chooses a free loopback port. Without a project, `doodle serve` prints only the connection page URL.

Opening for writing takes an exclusive lock and can [upgrade the database](project-storage.md). Use Ctrl+C or SIGTERM to stop the server. It allows active HTTP requests up to three seconds to finish, closes the project and removes the owner directory. Reopen with `doodle serve --project ./north-sound`. Use `--restricted` to ignore project overrides and force offline mode. New projects always start restricted. Restart to apply [settings](settings.md) changes.

## Use another terminal

Use the second printed line in place of OWNER_FILE. Quote the path if it contains spaces. Never paste the contents. Use only a file from your own running server. A process with access to this file can read the startup metadata and approve a browser.

```sh
doodle status OWNER_FILE
doodle revoke OWNER_FILE
```

Status returns the project ID, title, revision, format, offline and restricted flags, configured worker count and headless flag as JSON. Use `--headless` on the server to disable the browser session and project endpoints. Public files and version remain available. Neither mode launches a browser.

The CLI reads a private file (0600 in a 0700 directory) for each request. It uses a second loopback port with TLS 1.3 and trusts only that launch's certificate. The file contains a separate bearer credential. Revocation cancels the active and pending browser grants and replaces the owner credential at the same path. A copied credential stops working. A process with continued access to the private directory can read the replacement. Restart after 24 hours to renew CLI access, or if rotation fails. A restart uses a fresh file, certificate and credentials. After a crash, an old file cannot authenticate a new session.

## Approve a browser tab

1. Open the printed URL and select **Request code**. Only the latest request can be approved.
2. Within one minute, run `doodle approve OWNER_FILE CODE` with the public code shown in your tab. Approve only a request you initiated.
3. Select **Check approval**. The tab can now read the startup metadata for ten minutes. Approving another tab replaces the first grant. Reloading loses the credential.

The tab keeps its bearer credential in memory. The command line uses only the approval code. No credential goes in a URL or a cookie. Revoking access prevents later reads. Close the tab to clear information already on screen.

The optional [records API](records-api.md) requires `--records`. Ordinary browser approvals remain limited to startup metadata.

The server exposes no source bytes or file paths. The optional [import route](imports.md) accepts bytes only from the private owner client with `--imports`. Run `make smoke` for two-process checks and `make test PKG=./internal/server` for access and expiry tests.

## Allow a tab to search the library

Start `doodle serve --project DIR --records --search`. In a second terminal, use `doodle approve-library OWNER_FILE CODE` only for a tab you intend to trust with the entire searchable project. This grants access to notes, project change metadata, the [inventory of original files](search.md#list-imported-originals) including names of unsupported formats, search excerpts from notes, questions and sources, and **complete supported original text**, including older versions. The same ten-minute limit, single approved tab and revocation rules apply.

Add `--images` only if you intend to give the owner and tabs with library or canvas access permission to read [image pixels](image-reader.md). The default leaves this capability off.

This command requires both flags and a browser session. The two narrower approval commands keep their existing permissions. Replacing a library tab with a records tab removes library access. Neither tab can import files, rebuild the index or edit records.

A client uses same-origin JSON POST requests with the approved tab's bearer header. The search endpoint is `/api/v1/search`. Include projectId, phrase, kind (empty for all), history, limit, cursor (initially empty) and rebuild (false). The [locator and passage reply](search.md#reopen-a-passage) also apply to `/api/v1/passage`. Treat a 409 response as a changed result set. Discard pagination and search again. A missing original returns 404. Treat 403 as a refused request. A revocation during a lookup prevents the server from returning the result. It cannot recall data already sent.

Run `make smoke` to compare the three approvals on one project. Run `make race PKG=./internal/server` to exercise revocation while reading.

See [canvas access](canvases.md#approve-a-canvas-editor) for the separate editor approval. Read-only grants cannot edit boards. Only [relationship approval](relationships.md) lets a browser create named relationships or read their predicates.

See [question access](questions.md#browser-approval) for the separate approval to edit questions and review their status.
