import assert from "node:assert/strict";
import test from "node:test";
import { originalRange } from "./passage-picker.js";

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
