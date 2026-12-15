import test from "node:test";
import assert from "node:assert/strict";
import { drawing, sample } from "./ink.js";

test("the same samples survive zoom, negative coordinates and a thin stroke", () => {
  const camera = { x: 540, y: 360, zoom: 2 };
  const line = drawing(
    "a",
    "stroke",
    [
      { x: 40, y: 20 },
      { x: 240, y: 20 },
    ],
    camera,
  );
  assert.deepEqual(line, {
    id: "a",
    kind: "stroke",
    x: -250,
    y: -194,
    width: 100,
    height: 48,
    points: [
      { x: 0, y: 5000 },
      { x: 10000, y: 5000 },
    ],
  });
  assert.equal(
    drawing(
      "a",
      "stroke",
      [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
      camera,
    ),
    undefined,
  );
  assert.equal(
    drawing(
      "a",
      "rectangle",
      [
        { x: 0, y: 0 },
        { x: 90000, y: 40 },
      ],
      camera,
    ),
    undefined,
  );
});

test("long strokes keep the first and last samples and fit the server limit", () => {
  const points = [];
  for (let i = 0; i < 6200; i++) {
    sample(points, { x: i, y: i % 50 });
  }
  assert.ok(points.length <= 2048);
  assert.deepEqual(points[0], { x: 0, y: 0 });
  assert.deepEqual(points.at(-1), { x: 6199, y: 49 });
});
