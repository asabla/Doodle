import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import test from "node:test";
import { workspace } from "./workspace.mjs";

test("aborting one staged copy leaves the other queue intact", async (t) => {
  const [a, b] = await Promise.all([workspace(t), workspace(t)]);
  assert.notEqual(a.env.HOME, b.env.HOME);
  const target = ({ cwd }) => join(cwd, "queue", "import.part");
  const input = new PassThrough();
  const second = new PassThrough();
  const stop = new AbortController();
  const firstCopy = pipeline(input, createWriteStream(target(a)), {
    signal: stop.signal,
  });
  const otherCopy = pipeline(second, createWriteStream(target(b)));

  input.write("confidential A");
  second.write("source B");
  stop.abort();
  second.end(" complete");
  await Promise.all([
    assert.rejects(firstCopy, { name: "AbortError" }),
    otherCopy,
  ]);

  assert.deepEqual(await readdir(join(b.cwd, "queue")), ["import.part"]);
  assert.equal(await readFile(target(b), "utf8"), "source B complete");
});
