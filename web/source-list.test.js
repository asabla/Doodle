import assert from "node:assert/strict";
import test from "node:test";
import { sourcePage } from "./source-list.js";

const item = {
  sourceId: "s",
  versionId: "v1",
  origin: "Station.txt",
  size: 9,
  sha256: "a".repeat(64),
  earlier: true,
  capturedAt: "2026-04-04T20:01:02.343233Z",
};
const page = { version: 1, projectId: "north", total: 1, items: [item] };

test("a delivery identifies an exact version even when two names and digests agree", () => {
  const data = {
    ...page,
    total: 2,
    items: [{ ...item, versionId: "v2", earlier: false }, item],
  };
  const { items } = sourcePage(data, "north", 0, 20);
  assert.equal(items[0].locator.versionId, "v2");
  assert.deepEqual(items[1].locator, {
    version: 1,
    projectId: "north",
    id: "s",
    versionId: "v1",
    sha256: item.sha256,
    startByte: 0,
    endByte: 9,
  });
  assert.equal(items[1].earlier, true);
});

test("reject pages from another project, inconsistent pagination and invalid versions", () => {
  for (const change of [
    { projectId: "other" },
    { version: 2 },
    { next: "unexpected" },
    { total: 22 },
    { items: [] },
  ]) {
    assert.throws(() => sourcePage({ ...page, ...change }, "north", 0, 20));
  }
  for (const change of [
    { versionId: "" },
    { sourceId: 3 },
    { sha256: "x".repeat(64) },
    { size: -1 },
    { capturedAt: "no date" },
    { earlier: 1 },
  ]) {
    assert.throws(() =>
      sourcePage({ ...page, items: [{ ...item, ...change }] }, "north", 0, 20),
    );
  }
});
