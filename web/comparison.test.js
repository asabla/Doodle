import assert from "node:assert/strict";
import test from "node:test";
import { readComparison, readReference } from "./library.js";

const pinned = {
  version: 1,
  projectId: "north",
  id: "log",
  versionId: "v-1",
  sha256: "1".repeat(64),
  startByte: 2,
  endByte: 6,
};
const current = { ...pinned, startByte: 9, endByte: 13 };
const pair = { comparison: 1, pinned, current };
const compact = JSON.stringify(pair);
const read = (raw) => readComparison(new Blob([raw]), "north");

test("comparison preserves two ranges of the same original in order", async () => {
  assert.deepEqual(await read(compact), pair);
});

test("comparison rejects ambiguous fields, incompatible versions and oversized files", async () => {
  for (const raw of [
    compact.replace('"id":"log"', '"id":"other","id":"log"'),
    compact.replace('"comparison":1', '"comparison":2'),
    compact.replace('"version":1', '"version":2'),
    compact.replace('"comparison":1', '"comparison":1,"extra":false'),
    compact + " ".repeat(8192),
    Uint8Array.of(0xff),
    "null",
    "{}",
  ]) {
    await assert.rejects(read(raw));
  }
});

test("neither locator can change project or use an invalid reference", async () => {
  for (const change of [
    { projectId: "south" },
    { id: "" },
    { versionId: "v/1" },
    { sha256: "a".repeat(63) },
    { startByte: -1 },
    { startByte: 1.5 },
    { endByte: 2 },
    { endByte: 2 ** 53 },
  ]) {
    for (const side of ["pinned", "current"]) {
      await assert.rejects(
        read(JSON.stringify({ ...pair, [side]: { ...pair[side], ...change } })),
      );
    }
  }
});

test("reopen a single reference without dropping duplicate or unexpected fields", () => {
  assert.deepEqual(
    readReference(JSON.stringify(current, null, 2), "north"),
    current,
  );
  const raw = JSON.stringify(current);
  for (const invalid of [
    compact,
    raw.replace('"version":1', '"version":2,"version":1'),
    raw.replace('"id":"log"', '"id":"log","extra":0'),
    raw.replace('"north"', '"south"'),
    raw.replace('"startByte":9', '"startByte":9.00000000000000001'),
    raw + " ".repeat(4096),
    "null",
  ]) {
    assert.throws(() => readReference(invalid, "north"));
  }
});
