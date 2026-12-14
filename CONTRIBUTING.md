# Development

Start with the [local commands](README.md) and [repository rules](AGENTS.md). Use one branch per issue. Use a separate worktree for concurrent changes. Each worktree has its own output, local tools and web files. Leave the Go build cache shared.

## Change boundaries

| Area | Responsibility | Focused check |
| --- | --- | --- |
| `cmd/doodle` | Arguments, exit status and process lifetime | `make test PKG=./cmd/doodle` |
| `internal/server` | HTTP transport and loopback policy | `make test PKG=./internal/server` |
| `web` | Public assets, browser behavior and asset routes | `make web` and `make smoke` |
| `tools`, root manifests and CI | Build, test and distribution tooling | `make -j4 verify` |

The repository maintainer owns the CLI contract, local access policy and build inputs until module reviewers are named. Treat project formats, references and public commands as durable. Keep experiments isolated from them. Revisit ownership when other components start relying on an experiment.

The contributor who changes a dependency updates its manifest and lockfile together. The contract author owns the versioned schema, fixtures under `contracts/testdata` and regenerated clients when introduced. The storage author owns migration IDs and the upgrade fixture. Coordinate these files on the issue before starting. Check the combined branch before merge.

## Quality checks

For Go work, run `make setup-go` once per checkout and after a linter update. The pinned golangci-lint release includes gofumpt and goimports. Run `make -j3 check-go PKG=./internal/server` to test, vet and lint a package without installing Node. Use the same `PKG` with `make fmt` or `make race`. Omit it for all packages. The race detector needs a supported host and a C compiler. Run `make setup` for the full suite. `make -j4 verify` always checks the whole repository.

The limits for handwritten Go, including tests, are 40 statements, 15 cyclomatic complexity and 20 cognitive complexity. Statement count leaves room for multiline literals and explicit error handling. Branch count flags functions with many paths to test. Cognitive complexity flags nested decisions. For example, keep flag validation in `serve` and listener ownership in `server.Start`. Review the point where responsibility for closing the listener passes to the HTTP server. A passing score cannot establish that the failure path releases it.

When updating the linter, try functions at each limit and one above it in a temporary module. Confirm the higher values fail. Check an ignored error and a deliberate data race separately. Apply the formatters twice and check that the second pass changes nothing. Keep exceptions narrow and explain each one.

Use strict TypeScript for the browser modules through checked JavaScript. Keep third-party code and generated files separate. Serve each new public file explicitly in `web/assets.go` and add it to `web/bundle.go`. Check the packaged version as well as the dev server.

## Commits and pull requests

Use [Conventional Commits](AGENTS.md#commits). A commit body is optional. Follow the [pull request conventions](AGENTS.md#pull-requests) for the title and description. Explain why the change matters in plain paragraphs. Leave headings, file lists and validation results out of both bodies.

For example, a description for a change to port selection could read as follows.

> Developers often run two branches at once. Let each server choose an available port so starting a second checkout leaves the first one running.

## Review a change

Check the purpose of each operation, function responsibilities, evaluation order, resource lifetime, accessibility and new boundaries. Use a behavioral test for meaningful risks. Check the expected result independently of the implementation.

| Example | Failure | Review |
| --- | --- | --- |
| Fix a visible label | Low impact and obvious | Ship after automated checks and a structure review. |
| Change a search preview | Low impact but easy to miss | Show a sample beside the original excerpt. |
| Change startup or shutdown | High impact and visible | Ask a human to review the failure test and code. |
| Migrate references once | High impact and hard to detect | Ask a human to define the expected reference set and read the complete migration before merge. |

Stop if the premise conflicts with an existing guarantee. For example, reject a faster import that discards a distinct source origin to deduplicate identical bytes. Never remove the compatibility test to make the change pass.

Escalate a new dependency, weakened test, changed assumption or proposed exception. Use the linked issue or a review comment for reproduction steps, checks that CI cannot show, remaining uncertainty and the specific decision you need. A sole maintainer records a separate review pass for high-impact work. Do not treat an agent summary as approval.
