import test from "node:test";
import assert from "node:assert/strict";
import { filters } from "./question-filters.js";

test("reject invalid browser filters before applying search inputs", () => {
  const item = {
    name: "Radio",
    filter: "Harbour",
    state: "open",
    order: "oldest",
  };
  assert.deepEqual(filters(null), []);
  assert.deepEqual(filters(JSON.stringify([item])), [item]);
  for (const other of [
    { state: "unknown" },
    { filter: 1 },
    { name: "  " },
    { order: "rank" },
    { filter: "å".repeat(513) },
    { filter: "a\nb" },
  ]) {
    assert.throws(() => filters(JSON.stringify([{ ...item, ...other }])));
  }
  assert.throws(() => filters(JSON.stringify([item, item])));
  assert.throws(() =>
    filters(
      JSON.stringify(
        Array.from({ length: 21 }, (_, i) => ({ ...item, name: String(i) })),
      ),
    ),
  );
  assert.throws(() => filters("x".repeat(160001)));
});
