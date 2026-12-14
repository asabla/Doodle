# Working on separate modules

Run `make boundaries` after setup. Run `make -j4 verify` in a combined checkout before merging. A branch can pass alone and still collide with another branch's migration or generated client. These checks are independent of the installed executable.

| Change | Owner | Focused command |
| --- | --- | --- |
| Domain and application ports | Core contributor | `make -j3 check-go PKG=./internal/app/...` once the package exists |
| Go import rules | Core contributor | `go test -count=1 ./tools/boundary` |
| Browser feature and entry point | Feature contributor | `make -j4 check-web` and `node tools/boundaries.mjs` |
| Migration ID and upgrade examples | Storage contributor | `make boundaries` |
| Versioned schema, client and examples | Contract contributor | `make contracts` when [#10](https://github.com/asabla/Doodle/issues/10) lands |
| Process and workspace isolation | CLI contributor | `make smoke` and `node --test tools/workspace.test.mjs` |

## Dependency direction

Keep value rules in internal/domain. The application adds context, streaming and time types. Neither layer imports transport types, drivers, the web client or external providers. The compiler cannot distinguish an injected time from a wall clock call. Review that decision explicitly.

Keep drivers under internal/adapters by responsibility. Drivers can use the application ports and domain values. The server, CLI and harness use application operations and contracts. The bootstrap server alone can register web assets until the command entry point takes over. The Go test parses production files even behind platform tags. Test code may set up multiple layers.

A browser feature owns web/features/NAME. Another feature may import its index.js or index.ts. Use a relative path to the versioned client under contracts. Bare module specifiers and computed imports need review. Node built-ins are for test modules. The TypeScript parser checks static imports, re-exports, type imports and lazy imports.

## Parallel work

Use a separate Git worktree per issue. Run setup in each checkout. Share the Go compiler cache, never the project directory or queue. Let each server choose its port. Use `workspace(t)` from tools/workspace.mjs for packaged process tests. It supplies a private home, temp directory and working directory with an empty PATH. Always pass the returned environment as a whole. In Go, use `t.TempDir()` and explicit project paths.

The isolation test aborts one staged file transfer while a second one writes different bytes under the same project and queue names. The smoke test stops one server and rereads the other. Run the same case through the production importer and durable queue when they exist. Neither is present at bootstrap.

Reserve six-digit migration IDs with the storage owner. Use names like `internal/adapters/storage/migrations/000013_notes.sql`. IDs are unique across all migration directories. Resolve a collision by renumbering the unpublished migration and adjusting its upgrade case. Never change a published ID. A change to the schema and generated client belongs in one PR. Run generation after combining branches and review any difference before updating a fixture.

## Failure rehearsal

In a disposable checkout, add a domain import of database/sql, import a sibling feature's private file, then add two SQL migrations with the same numeric prefix. Run `make boundaries` after each edit. Remove each fault before the next one. The diagnostic must identify the offending import or both colliding filenames.
