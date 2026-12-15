# Verify a change

Run `make setup` once per checkout and after a tool update. See the [host requirements](../README.md#check-a-change). Stage new files so the integrity scan can see them. Run `make -j4 verify` before review. A package selection cannot narrow this command.

## Reproduce a failure

Open the failing job in the [Verify workflow](https://github.com/asabla/Doodle/actions/workflows/verify.yml). Find its first failed command. Use the same target locally.

| Job | Setup | Repeat | Checks |
| --- | --- | --- | --- |
| go | `make setup-go` | `make -j4 verify-go` | Go tests, vet, formatting, lint and race detection |
| web | `make setup-web` | `make -j4 verify-web` | Types, unit tests, formatting, lint, HTML, CSS and keyboard interaction in Chrome |
| integration | `make setup-integration` | `make -j4 verify-integration` | Build inputs, secret scan, workflow tests, contracts, sample corpus, package boundaries, portable build and smoke tests |

If a client is stale, check the schema change first. Run `make generate-client`, inspect the diff and run `make contracts`. For an unexpected change to the checkout, run `git status --short` and inspect the files. Each CI job runs `make ci-clean` after verification. Use it locally only when starting from a clean checkout.

The three jobs run in parallel on pull requests, merge groups and pushes to main. The final job, `verify`, reports each result. It requires three successes. A skipped, failed or cancelled prerequisite cannot give a passing result. If the entire run stops, require a completed success for the latest revision. No path exclusions apply.

Run `make check-ci` to test the triggers, job commands and result handling. Add each new mandatory check to a shared Make target and its regression test in the same change. Keep [online release checks and publishing credentials](../SECURITY.md) separate from pull requests.

## Diagnose a stalled keyboard test

Run `make -j4 verify-web` to include concurrent static checks or `make web-browser` for the browser alone. On failure, read the elapsed times from test start. Browser launch, context creation, the page event, page creation and route registration are separate steps. A zero request count before navigation means the test has not reached the version handshake. Preserve the first failure and the Chromium version. Keep the 20 second deadline.

## Verify an isolated installation

Run `make installed-browser` with Chromium and the browser test dependencies available to the test runner. The test copies only the unsigned executable into each temporary workspace. The child processes use empty search paths and separate homes. The browser allows requests only to the loopback origin printed by the corresponding server. It uses a fresh context for each visit and the real approval flow. The test checks keyboard refresh, exclusive ownership, clean exit and project identity after restart.

To check the failure path, use a disposable checkout. Remove `status.js` from the embed directive in `web/bundle.go` and run `make installed-browser`. The failure must identify `/status.js`. Discard the temporary checkout.

## Follow a repeated passage through restart

Run `make installed-browser` after setup. The fresh installation checks run first. To repeat the field log scenario alone, run `make build` and `node --test tools/offline.test.mjs`.

The CLI imports the North Sound vessel log and prepares two sections and a shared note. The browser selects the second occurrence of “Holding position.” and connects it to a section and the note. The manifest line number and the original UTF-8 bytes determine the expected location. A competing CLI edit must survive a stale browser rename. After restart the same import key must return the original receipt. Removing the placement must leave the saved revision, note and original passage accessible.

To check the failure path in a disposable copy, remove the `Next occurrence` action from `tools/offline.test.mjs`. The prefix length check must fail even though the quote is unchanged. Record the expected and actual byte offsets. Keep owner paths and tokens private.

The test uses the local server with browser requests restricted to its loopback origin. It uses a note for the question. Web import, structured questions and host-level network isolation are outside this scenario.

## Protect main

On 2026-12-14 GitHub reported that main was unprotected, required status checks were off and the repository ruleset list was empty. The integration received HTTP 403 for the branch protection endpoint and could not change the settings. A failed workflow alone does not block a merge here.

The intended rule for main requires a pull request, an up-to-date branch and the `verify` status from GitHub Actions. Apply it to administrators too. Block direct pushes, force pushes and deletion. Keep this check name unique. After activation, use a disposable pull request to confirm a failed job blocks merging, then correct the failure and confirm the new revision passes. Record the rule and both runs in [#11](https://github.com/asabla/Doodle/issues/11).

Until the rule is active, the maintainer must check the final result on the current revision before merging. Always require [human review](../CONTRIBUTING.md#review-a-change) for high-impact changes, including changes to the workflow, its tests, permissions and pinned inputs. Inspect the diff for ways to omit or weaken a check. A sole maintainer records a separate review pass on the pull request. An agent cannot approve its own work.
