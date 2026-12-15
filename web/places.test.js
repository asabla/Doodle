import test from "node:test";
import assert from "node:assert/strict";
import { destinationItem, placementPage } from "./places.js";

test("empty placement pages can advance but malformed groups cannot redirect navigation", () => {
  const page = { kind: "placements", next: "b", items: [] };
  assert.deepEqual(placementPage(page, "a"), { next: "b", items: [] });
  assert.throws(() => placementPage(page, "b"));
  const group = { id: "b", title: "Log", revision: 1, placementIds: ["ref"] };
  for (const items of [
    [group, group],
    [{ ...group, id: "c" }],
    [{ ...group, placementIds: ["ref", "ref"] }],
    [{ ...group, revision: 0 }],
  ]) {
    assert.throws(() => placementPage({ ...page, items }, "a"));
  }
});

test("a reused placement ID cannot redirect a jump to another source, version or occurrence", () => {
  const locator = {
    version: 1,
    projectId: "north",
    id: "log",
    versionId: "v1",
    sha256: "a".repeat(64),
    startByte: 40,
    endByte: 55,
  };
  const source = { kind: "passage", id: "a", locator };
  const destination = { board: "board", revision: 3, placement: "b", source };
  const item = { ...source, id: "b" };
  const board = { id: "board", revision: 3, data: { items: [item] } };
  assert.equal(destinationItem(board, destination), item);
  assert.equal(
    destinationItem({ ...board, revision: 4 }, destination),
    undefined,
  );
  for (const change of [
    { id: "other" },
    { versionId: "v2" },
    { startByte: 6, endByte: 21 },
    { sha256: "b".repeat(64) },
  ]) {
    item.locator = { ...locator, ...change };
    assert.equal(destinationItem(board, destination), undefined);
  }
});
