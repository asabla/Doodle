# Reproduce a research error

Run `make regression` with Go, Git and Node. It runs every Go test, including saved fuzz inputs, and checks the offline North Sound corpus. It needs no package install. Run `make setup-web` then `make compatibility` for the Go and TypeScript session, generated client, schema baseline and source files. Both suites are part of [full verification](verification.md).

## Control one failure at a time

Use [testkit](../internal/testkit) from Go test files only. Create a new `testkit.New(t, start, seed)` per parallel subtest. Use its directory for project files. Inject `Now` and `NextID` separately. Advance time explicitly. The same seed gives the same sequence, so use different seeds when importing from two projects. Concurrent callers must coordinate if the order matters.

Pass `testkit.OfflineClient()` to HTTP consumers. It rejects requests before a lookup. It only controls calls through that client. Avoid the default client, raw sockets and process-wide changes. Use `testkit.Worker` for fixed output, cancellation or a final error. These helpers exercise caller behavior. The durable importer and job queue still need their own recovery tests when they exist.

| Failure | Small case | Repeat |
| --- | --- | --- |
| Partial write | Send "a" then "bc" through a writer limited to two bytes. It retains "ab" and returns `io.ErrShortWrite`. | `go test ./internal/testkit -run TestTruncatedWrite -count=1` |
| Shared directory | Write two different notes under the same filename. Both paths must differ. | `go test -race ./internal/testkit -run TestParallelProjects -count=25` |
| Clock error | In a disposable checkout, change only `log.stationTime` in [expected.json](../testdata/north-sound/expected.json) from 08:42:00 to 08:42:01. The check must report a clock offset error. | `make corpus` |
| Wrong source | Keep the exact engine passage but request log-v2. Resolution must fail. | `go test ./contracts/v1/fake -run 'FuzzResolve/seed#1$' -count=1` |

## Preserve a failure

The [extended workflow](../.github/workflows/regression.yml) runs each Monday at 03:23 UTC and on manual dispatch. Reproduce each job with `make race`, `make fuzz` or `make compatibility`. The fuzzer varies the source version and byte range. It locates the passage directly in the UTF-8 vessel log.

Go saves a minimized failing input under `contracts/v1/fake/testdata/fuzz/FuzzResolve/`. For a hosted failure, decode the base64 line in the failed run log into the named file. Inspect the input, run `go test ./contracts/v1/fake -run FuzzResolve/HASH` with its filename and commit the smallest case with the fix. Keep only synthetic inputs. Confirm that the case fails before the fix and passes afterwards.

For an intermittent failure, retain the first log, commit, seed, platform and command. Repeat with `-count=25 -shuffle=on` and record the shuffle seed. A passing retry leaves the failure open. Track the owner, impact and fix in an issue. Any temporary exclusion needs human approval, a narrow scope, a replacement check and an expiry date. An expired exception blocks merging until the test is restored or a human reviews a new decision. No exclusions are active.

## Challenge the expected result

Before reading new output, a human reviewer records the expected source version, byte span or timestamp using the original input and the [contract](../contracts/README.md). For example, line three of the vessel log gives 08:40:00. The calibration adds 120 seconds. Check 08:42:00 independently against row H07-03. Do not copy the program's answer into the fixture.

If the specification conflicts with the original, preserve the current case and open an issue with the conflicting rule, smallest input and effect on existing projects. Agree on the rule and any migration before changing the expectation. Review the old and new cases separately. Require a recorded human decision for deleted, skipped or weakened tests, schema migrations and changed reference outputs. A sole maintainer records a separate review pass.
