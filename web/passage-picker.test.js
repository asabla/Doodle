import assert from "node:assert/strict";
import test from "node:test";
import { findRange, originalRange, lineRange } from "./passage-picker.js";

test("range offsets preserve the exact line endings and repeated occurrence", () => {
  const text = "Å\r\n𝄞\rÅ\r\n𝄞";
  const displayed = "Å\n𝄞\nÅ\n𝄞";
  for (const [first, last] of [
    [0, 4],
    [1, 2],
    [4, 5],
    [5, 9],
    [7, 9],
  ]) {
    const { start, end } = originalRange(text, first, last);
    assert.equal(
      text.slice(start, end).replace(/\r\n?/g, "\n"),
      displayed.slice(first, last),
    );
    assert.equal(
      text.slice(0, start).replace(/\r\n?/g, "\n"),
      displayed.slice(0, first),
    );
  }
  for (const [first, last] of [
    [0, 0],
    [1, 3],
    [3, 4],
    [7, 8],
    [8, 9],
  ]) {
    assert.equal(originalRange(text, first, last), undefined);
  }
});

test("find wraps around a selection without changing original offsets", () => {
  const text = "Åsa\r\n𝄞 Åsa";
  const displayed = text.replace("\r\n", "\n");
  assert.deepEqual(findRange(displayed, "Åsa", 0, 3, false), {
    start: 7,
    wrapped: false,
  });
  assert.deepEqual(findRange(displayed, "Åsa", 0, 3, true), {
    start: 7,
    wrapped: true,
  });
  assert.deepEqual(originalRange(text, 7, 10), { start: 8, end: 11 });
  assert.deepEqual(findRange(displayed, "Åsa", 7, 10, true), {
    start: 0,
    wrapped: false,
  });
  assert.equal(findRange(displayed, "åsa", 0, 3, false), undefined);
  assert.equal(findRange(displayed, "", 0, 3, true), undefined);
});

test("numbered ranges include each original LF and never add a trailing line", () => {
  const text = "Å\r\n\n𝄞\rX\n";
  assert.deepEqual(lineRange(text, "1"), { start: 0, end: 3 });
  assert.deepEqual(lineRange(text, " 2-3 "), { start: 3, end: text.length });
  assert.deepEqual(lineRange(text, "2"), { start: 3, end: 4 });
  assert.deepEqual(lineRange("one\ntwo", "2"), { start: 4, end: 7 });
  for (const invalid of [
    "",
    "0",
    "4",
    "1-4",
    "3-2",
    "2-",
    "2.5",
    "00",
    "1e1",
    "1–2",
  ]) {
    assert.equal(lineRange(text, invalid), undefined);
  }
  assert.equal(lineRange("", "1"), undefined);
});
