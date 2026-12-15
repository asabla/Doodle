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

Use the [regression guide](docs/regression.md) for controlled failures, fuzzing and compatibility review. Deleting, skipping or weakening a test, changing reference outputs or migrating a schema requires explicit human review.

For Go work, run `make setup-go` once per checkout and after a linter update. The pinned golangci-lint release includes gofumpt and goimports. Run `make -j3 check-go PKG=./internal/server` to test, vet and lint a package without installing Node. Use the same `PKG` with `make fmt` or `make race`. Omit it for all packages. The race detector needs a supported host and a C compiler. Run `make setup` for the full suite. `make -j4 verify` always checks the whole repository.

The limits for handwritten Go, including tests, are 40 statements, 15 cyclomatic complexity and 20 cognitive complexity. Statement count leaves room for multiline literals and explicit error handling. Branch count flags functions with many paths to test. Cognitive complexity flags nested decisions. For example, keep flag validation in `serve` and listener ownership in `server.Start`. Review the point where responsibility for closing the listener passes to the HTTP server. A passing score cannot establish that the failure path releases it.

When updating the linter, try functions at each limit and one above it in a temporary module. Confirm the higher values fail. Check an ignored error and a deliberate data race separately. Apply the formatters twice and check that the second pass changes nothing. Keep exceptions narrow and explain each one.

Use strict TypeScript for the browser modules through checked JavaScript. Keep third-party code and generated files separate. Serve each new public file explicitly in `web/assets.go` and add it to `web/bundle.go`. Check the packaged version as well as the dev server.

Run `make web` during edits and `make -j4 check-web` for the complete browser checks. Run `make web-browser` to repeat the keyboard test. Playwright drives a local Chrome or Chromium with a temporary profile and simulated HTTP responses. The test holds a request open while the user presses Space again, then checks focus and retry after a network failure.

TypeScript 7 checks production modules. The pinned ESLint parser still requires the TypeScript 6 API. Invoke the native checker through Make or `npm run check` to avoid ambiguous `tsc` links. Remove the second compiler when the parser supports the native version. Node unit tests run separately from the browser type environment.

The Go module ignores only the top-level `node_modules` tree. ESLint's transitive dependency `flatted` ships unrelated Go code. A web tool installation must leave the set of Go packages unchanged.

Use Prettier for web formatting. ESLint requires braces and one statement per line. The [reference limits](https://code-intent-evidence.emilsoderling.chatgpt.site/#languages) of 40 statements and 15 independent paths leave room for the connection handler's guard, request and cleanup to stay together. Reassess the limits with the first complex editor. Handle promise failures explicitly. Validate external values before use. Explain an exception at the offending line and name the rule. Never disable a check for the entire project to accommodate one handler.

## Commits and pull requests

Use [Conventional Commits](AGENTS.md#commits). A commit body is optional. Follow the [pull request conventions](AGENTS.md#pull-requests) for the title and description. Explain why the change matters in plain paragraphs. Leave headings, file lists and validation results out of both bodies.

For example, a description for a change to port selection could read as follows.

> Developers often run two branches at once. Let each server choose an available port so starting a second checkout leaves the first one running.

## Review a change

Check the purpose of each operation, function responsibilities, evaluation order, resource lifetime, accessibility and new boundaries. Use a behavioral test for meaningful risks. Check the expected result independently of the implementation.

Assess each change separately. What happens if it fails? How easily could someone miss that failure? Reassess the issue label against the diff. Follow the [project review policy](https://github.com/asabla/Doodle/issues/1) for each part before merging.

| Example | Failure | Review |
| --- | --- | --- |
| Fix a visible label | Low impact and obvious | Ship after automated checks and a structure review. |
| Change a search preview | Low impact but easy to miss | Show a sample beside the original excerpt. |
| Change startup or shutdown | High impact and visible | Ask a human to review the failure test and code. |
| Migrate references once | High impact and hard to detect | Ask a human to define the expected reference set and read the complete migration before merge. |

Stop if the premise conflicts with an existing guarantee. For example, reject a faster import that discards a distinct source origin to deduplicate identical bytes. Never remove the compatibility test to make the change pass.

In the linked issue or a review comment, describe the shortest reproduction, intended behavior, checks run and remaining uncertainty. Link existing results where possible. Flag a new dependency, changed assumption, skipped or weakened check or proposed exception. Ask one specific question when a decision is needed.

For example, the following notes belong with the review.

- **Ship** — Open the source menu. The corrected label reads “Import”. The browser test and visual check passed.
- **Show** — Search for “Holding position.” Compare both previews with their original lines. The sample preserves punctuation. Long quotations remain untested.
- **Ask** — Import two sources with identical bytes and different origins. Migrate once. The count still matches, but the test cannot detect swapped origins. Does each reference still open the original source and passage?

For a migration, the human reviewer records the expected source and passage for each reference from the original project before inspecting the output. Compare every reference and read the critical path line by line. A sole maintainer records a separate review pass for high-impact work. Do not treat an agent summary as approval.
