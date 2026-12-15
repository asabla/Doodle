# Doodle

A local research workspace for people and their tools. The first release will connect source material, notes and questions on a freeform canvas.

Create or open a [local project](docs/serve.md) and check its title and revision from a terminal or an approved browser tab. Use the [records CLI](docs/records-cli.md) to create and edit notes from scripts. [Import files](docs/imports.md) with the owner CLI. Use [project search](docs/note-reader.md#search-beside-a-note) to inspect an original beside a pinned note and copy a passage reference. Arrange notes and passages in [the canvas editor](docs/canvases.md#edit-in-the-browser). Use the CLI to edit shared notes.

## Run from a checkout

Install Go 1.27.5 and GNU Make. Run this from the repository root. Cache the pinned Go modules once with network access. Repeat after a dependency change.

```sh
make setup-storage
make dev
```

Open the printed loopback URL. Edit a file under `web/` and refresh the browser. The development server reads the public files on each request. Restart it after a Go change. Use Ctrl+C to stop.

The default port is dynamic so two worktrees can run together. Use `make dev PORT=8080` for a fixed address. The direct Go command is `go run -tags dev ./cmd/doodle serve`.

## Build a portable executable

```sh
make build
./bin/doodle version
./bin/doodle serve --project ./north-sound --create 'North Sound'
```

The Go compiler embeds the web files. You can move the executable to an empty directory on the same platform. Omit `--create` to reopen the project. Build offline after `make setup-storage`. The binary includes SQLite and the web client. It needs no C compiler, Node installation or database server. Use `doodle licenses` for notices. Go caches unchanged packages between builds.

Inspect [local settings](docs/settings.md) with `./bin/doodle config show`. A project directory can be selected for inspection without starting the server.

## Check a change

Use Linux or macOS on x86-64 or ARM64 for the full check suite. Install Node.js from `.node-version`, npm, curl, tar, a SHA-256 utility and a C compiler for race detection. On Windows use WSL for these development commands.

```sh
make setup
make -j4 check
make -j4 verify
```

Setup installs the pinned development tools in this worktree and downloads the Go modules for [project storage](docs/project-storage.md) to the shared module cache. For full verification, install Chrome or Chromium. Set `CHROME_BIN` to its executable if it is outside the standard Linux or macOS locations. The checks run offline. The installed binary never invokes Node or launches a browser.

| Command | Use |
| --- | --- |
| `make test PKG=./internal/server` | Test one Go package with Go alone |
| `make web` | Check browser types and run browser logic tests under Node |
| `make -j4 check-web` | Include formatting, lint, markup, CSS and keyboard checks |
| `make -j4 check` | Run both test suites and the type checker |
| `make regression` | Run Go tests, saved fuzz inputs and the [offline reference cases](docs/regression.md) |
| `make smoke` | Run two packaged servers from a directory without source files |
| `make installed-browser` | Check two isolated installations and a restart in Chromium |
| `make -j4 verify` | Include vet, formatting, static checks, the race detector and smoke tests |
| `make bench` | Measure clean, unchanged, Go edit and embedded CSS builds in an isolated copy with a temporary Go cache |

See [verification and branch rules](docs/verification.md) to reproduce a failed CI job or review a change to the required checks.

Read [the local privacy design](docs/project-privacy.md) before adding access to research data. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the review policy. See the [delivery plan](https://github.com/asabla/Doodle/issues/1) and [independent starting points](https://github.com/asabla/Doodle/issues?q=is%3Aissue%20label%3A%22start%20here%22).
