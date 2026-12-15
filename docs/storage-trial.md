# Storage decision for the first local project

Use SQLite for transactional metadata and ordinary immutable files for source bytes. Keep analytical engines optional. The [storage adapter](project-storage.md) implements this decision. The [project server](serve.md) now links the driver. The measurements below describe the original trial.

## Restore trial

On Linux amd64, use the eleven [North Sound inputs](../testdata/north-sound/inputs), including the malformed table as opaque data. Add a second delivery of H07.csv under the name archive-H07.csv. Do not parse the files. Both trials use the same procedure.

1. Copy each unique file to a fresh directory under its SHA-256 digest. Starting with an empty database, create the table below. Insert one pair of original name and lowercase hex digest per delivery.
2. Read all pairs ordered by origin and compare them with the input list. Close the database or stop the service cleanly. Include the service state and the file directory in the copy.
3. Copy the closed project to another path and remove the temporary original. Reopen using only the copy. Read every pair again. Recompute the digest of each referenced file and check it against the original input. Both deliveries of H07.csv must still be present.

```sql
CREATE TABLE originals (origin VARCHAR PRIMARY KEY, digest VARCHAR);
SELECT origin, digest FROM originals ORDER BY origin;
```

| Observed in one run | SQLite 3.53.1 | MiniLake 1.9.3 |
| --- | --- | --- |
| Restored origins and unique files | 12 and 11 | 12 and 11 |
| Total file bytes after clean close | 38,287 | 852,000 |
| Open through first successful SELECT 1 | About 0.3 ms | About 478 ms |
| Runtime for this trial | Python 3.12 standard SQLite binding | Separate Python process, SQL warehouse and local HTTP client |

The timing starts after staging the files. It includes service launch, readiness polling and warehouse creation for MiniLake. It excludes Python installation and startup of the test harness. These are startup observations from different deployment models. They do not measure throughput or predict production Go latency. This trial covers a clean restore only. Crash recovery, concurrent edits, old formats and interrupted migrations still need tests.

For the [MiniLake emulator](https://github.com/dmux/minilake), use a dedicated loopback port and an isolated Python environment. Set `MINILAKE_DATA_DIR` under the temporary project, `MINILAKE_PERSIST=1`, `MINILAKE_SERVICES=sql_statements,sql_warehouses,unity_catalog` and `MINILAKE_SPARK_PREWARM=0`. Set `MINILAKE_DUCKDB_EXTENSION_DIR` to an empty local directory to prevent installation on startup. Create a warehouse via `/api/2.0/sql/warehouses` and submit statements to `/api/2.0/sql/statements`. After restoring, point both directories at the copy and reuse the restored warehouse ID.

The ordinary SQL path worked without Spark or a downloaded Delta extension. The emulator reported that external Delta tables were unavailable. Do not infer air-gapped Delta support from this trial. The installed virtual environment occupied about 317 MiB on this machine. A prebuilt container is another deployment option. Neither is needed to open a Doodle project. Keep MiniLake for optional Databricks compatibility tests. Do not give an emulator general access to private projects.

## Cost of each candidate

| Candidate | What it buys | Cost and decision |
| --- | --- | --- |
| [SQLite](https://sqlite.org/whentouse.html) with [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) | Local transactions and indexes without a daemon. The pure Go driver permits a build with CGO disabled. | SQLite is public domain. The driver has a BSD three-clause license and transitive dependencies to review. Compare supported targets and cold builds before committing a driver. |
| [MiniLake](https://dmux.github.io/minilake/) | MIT-licensed local Databricks API and warehouse semantics | Adds an independently installed service, state and startup sequence. Keep it outside the default binary. |
| [DuckDB](https://duckdb.org/faq) | MIT-licensed columnar analytics over selected snapshots | The 1.5.6 Python binding read H07.csv offline and returned H07-03 at 97 dB as the maximum. Its native module alone occupied about 58 MiB here. Defer a separate worker until a workload justifies per-platform packaging and startup. |
| Native browser modules checked with TypeScript | Immediate refresh, no production package installation or extra web server | The Apache-2.0 checker stays in development. Keep the existing modules for now. Compare a component framework on keyboard behavior, cold load and embedded bytes when split readers and large lists are implemented. |

For a separate size check, build the bootstrap command twice with Go 1.27.5, `CGO_ENABLED=0` and `go build -buildvcs=false`. In a temporary copy, add only a blank import of modernc.org/sqlite v1.64.0 to the second build. The unstripped executable grew from 8,790,976 to 15,142,336 bytes. That measures driver registration, not a complete storage adapter. No driver or analytical engine is linked by this proposal.

The [project model](project-model.md) owns IDs, revisions and retention. Keep native table names, SQL identifiers and warehouse details out of its public interfaces. Test every candidate against the same snapshot and restore assertions before changing the default.
