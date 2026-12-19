import assert from "node:assert/strict";
import test from "node:test";
import { readSearch } from "./search-file.js";

const query = {
  search: 1,
  projectId: "north",
  phrase: "  Åsa 𝄞 ",
  kind: "source",
  history: true,
};
const read = (raw) => readSearch(new Blob([raw]), "north");

test("search files preserve literal whitespace and the exact UTF-8 limit", async () => {
  for (const phrase of [query.phrase, "Å".repeat(512)]) {
    const saved = { ...query, phrase };
    assert.deepEqual(await read(JSON.stringify(saved)), saved);
  }
});

test("reject ambiguous, oversized, malformed and unrelated search files", async () => {
  for (const entry of [
    { search: 2 },
    { projectId: "south" },
    { phrase: " " },
    { phrase: "a\nb" },
    { phrase: "Å".repeat(513) },
    { phrase: "\ud800" },
    { kind: "other" },
    { history: 0 },
    { cursor: "stale" },
  ]) {
    await assert.rejects(read(JSON.stringify({ ...query, ...entry })));
  }
  for (const raw of [
    Uint8Array.of(0xff),
    "null",
    JSON.stringify(query).replace('{"search":1', '{"search":2,"search":1'),
    JSON.stringify(query) + " ".repeat(8192),
  ]) {
    await assert.rejects(read(raw));
  }
});
