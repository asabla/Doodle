# Resume background work

Format 6 adds a queue to each project. Use one `Project.Queue` per open project with an injected clock and locally approved limits. A server checks the actor and permissions before calling it. The queue is an internal Go interface. A request never selects its own limits.

1. Call `Enqueue` with the actor, stable request key, class and input identifier. Retrying the same request returns the original job ID. A changed input or class with the same key fails.
2. Run `RunNext` from a bounded pool of trusted workers. It claims the oldest waiting or expired job in the selected class. Each claim gets a fresh lease. An interrupted attempt can resume after the deadline. The prior lease cannot save data or complete the job.
3. Start at the returned checkpoint and chunk count. Call `Save` with the next index, progress from 0 to 99, the next checkpoint and a nonempty chunk. The bytes, progress and checkpoint commit together. A repeated index fails. No client can read partial output through `Chunk`.
4. Return success only when the complete result is ready. `Finish` publishes the chunks and records 100 percent in one transaction. Repeating it under the same lease creates no second completion. Read chunks in order until `io.EOF`.
5. Use `Events` with the last sequence, starting at zero. Retain the last accepted sequence across reconnects. Each page contains at most 100 transitions. Keep raw input and checkpoint data private.

## Failure and limits

A worker must observe context cancellation. The queue waits for a callback to exit before releasing its local slot. `Cancel` revokes the lease, removes unpublished chunks and signals the active worker. A transient failure or deadline leaves a retryable checkpoint. Call `Retry` explicitly. A permanent failure discards partial output. If a process stops without recording a failure, a later claim can recover the expired lease.

Set concurrent slots, maximum attempt duration, input and chunk buffer limits, and total output bytes per job class. The buffer limit applies separately to the input and to each output chunk plus checkpoint. The output limit counts payload bytes, excluding SQLite overhead. These limits cover queue operations. They cannot constrain arbitrary allocations or stop an uncooperative program. External workers still require isolation under [#21](https://github.com/asabla/Doodle/issues/21). Keep them disabled here.

Only the queue's own result has atomic publication. Importers must commit their acquisition receipt and job outcome together before exposing external side effects. Keep this integration under [#17](https://github.com/asabla/Doodle/issues/17) and [#22](https://github.com/asabla/Doodle/issues/22).

Run `go test -race -count=1 ./internal/adapters/storage`. The process tests exit after the first checkpoint or after publication before acknowledgement. Two new workers race to resume. The result must have one completion and no duplicated prefix.
