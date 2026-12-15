# Build and release safeguards

Report a suspected disclosure privately to the repository maintainer, @asabla, using GitHub private vulnerability reporting when enabled. Otherwise ask the maintainer for a private channel without disclosing details. Do not attach live credentials, private projects or unredacted logs. Stop distribution of affected builds, revoke exposed credentials, preserve the affected revisions and record which releases must be replaced.

## Checks

- Run `make setup` after a pin changes. Run `make integrity` offline to compare build inputs and licenses and scan tracked working files with Gitleaks. Stage new files first. The scan excludes Git history, untracked data and build products. It does not certify that a project contains no secrets.
- Run `make audit` with network access before release and when updating dependencies. npm sends dependency metadata to its configured registry. The pinned Go scanner requests vulnerability data. A failed refresh or finding blocks `make release-check`. The online result can change as advisories change. Keep caches out of the release.
- Run `make -j4 release-check` from a clean checkout of the exact candidate. It combines verification with the online checks. This is a prerequisite for release. No job in this repository publishes a binary or signs a tag.

## What enters the build

| Input | Purpose and license | Review point |
| --- | --- | --- |
| Go toolchain and standard library | Build the CLI and embedded server. BSD three-clause with bundled notices | The Go version is in go.mod. The bootstrap executable uses only the standard library. The storage adapter has a separate dependency inventory below. |
| Local HTML, CSS and JavaScript | Embedded client | Check the explicit asset routes and embedded file list together. |
| Node and npm | Development checks. MIT and Artistic-2.0 respectively, with bundled notices | See .node-version and packageManager. Never run dependency install scripts in CI. |
| [npm inventory](security/npm.tsv) | TypeScript 7 checks types. TypeScript 6 supplies the ESLint API. ESLint, typescript-eslint and Stylistic inspect code. Prettier formats it. Stylelint and HTML Validate inspect assets. Playwright Core drives the local browser. js-yaml parses the workflow for tests. | Each row lists the installed path, version and license. Transitive packages support these tools. Optional packages are platform builds of the native TypeScript compiler. The lockfile records their parents and integrity hashes. |
| golangci-lint 2.16.0 and Gitleaks 8.30.1 | Go checks and secret scanning. GPL-3.0 and MIT respectively | Both are development executables. Installers verify platform-specific SHA-256 values before extraction. |
| govulncheck v1.11.0 | Online Go advisory check. BSD three-clause | Resolved through the Go module checksum system. No database or scanner ships in the CLI. |
| Chrome or Chromium and host C compiler | Keyboard tests and race tests | Host tools vary by platform. They are outside the released binary. No runtime worker, database, model or native plugin ships today. |
| GitHub checkout, setup-go and setup-node | Read-only CI provisioning. MIT | Review action source at the full commit ID and check the workflow against the approved digest. |

## Storage dependencies

The [SQLite adapter](docs/project-storage.md) uses modernc.org/sqlite v1.64.0 for transactions without a server or C compiler. It is exercised by Go tests. No driver is linked into the bootstrap command yet. See the [storage comparison](docs/storage-trial.md). Review [go.mod](go.mod) for selected versions and [go.sum](go.sum) for module and tool checksums. Both are pinned in the build input list. Run `go mod verify` and compare `go list -deps ./internal/adapters/storage` with `go list -deps ./cmd/doodle` before changing distribution.

| Inputs | License and purpose |
| --- | --- |
| modernc.org/sqlite, libc, mathutil and memory | BSD three-clause. Translated SQLite engine, platform support, arithmetic and allocation. SQLite itself is public domain. |
| github.com/google/uuid, github.com/remyoudompheng/bigfft and golang.org/x/sys | BSD three-clause. Identifier, arithmetic and OS support. |
| github.com/dustin/go-humanize, github.com/mattn/go-isatty and github.com/ncruces/go-strftime | MIT. Formatting, terminal detection and date conversion in the driver dependency graph. |

Before shipping a binary that imports the driver, include its LICENSE and LICENSE-3RD-PARTY.md from the pinned module. The latter includes inherited notices for Go, go-netdb, musl and NixOS components. Check the actual target and retain all required attributions. No vector extension is imported.

## Change and disclosure review

1. The dependency author explains the need, alternatives, runtime reach and license. Review upstream release provenance, installer hashes and the exact manifest and lockfile diff. Keep network installation separate from building. Review generated client diffs against the authoritative schema and run the contract check when present.
2. Generate a candidate list with `node tools/integrity.mjs --inventory`. Compare it with the previous inventory before replacing it. The svg-tags 1.0.0 exception is bound to the exact archive whose LICENSE says MIT. An unknown license requires separate approval. Update only the reviewed lines of [inputs.sha256](security/inputs.sha256) using `shasum -a 256 PATH`. Include every workflow. A checksum cannot approve its own change.
3. For each finding, record the advisory or rule, affected version and location, reachability, remedy, named reviewer and next review date in a private report for sensitive findings or the linked issue otherwise. @asabla owns the release decision. Exceptions need an exact scope, a reason and an expiry. No active exceptions or automatic bypasses exist. A failed release check must be resolved before distribution.
4. A fork can change code and tests. The verify workflow grants read-only repository access, retains no checkout credentials and has no publishing secrets. Review changes to checks and their baselines independently. A tag triggers no publishing job. Before introducing one, isolate it from PR execution, require a protected environment and human approval of the tested commit, and grant short-lived signing access only to that job. Keep release keys out of repository files, caches, artifacts and fork jobs.
