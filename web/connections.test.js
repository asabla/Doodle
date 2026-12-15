import assert from "node:assert/strict";
import test from "node:test";
import { fit } from "./board.js";
import { labelPositions, route } from "./connections.js";

test("local routes clear both cards in tight horizontal and vertical gaps", () => {
  const a = { x: -120, y: -60, width: 120, height: 60 };
  for (const b of [{ ...a, x: 10 }, { ...a, y: 10 }, { ...a }]) {
    const { label, points } = route(a, b);
    assert.equal(points.length, 4);
    for (const item of [a, b]) {
      assert.ok(label.y + 18 <= item.y || label.x - 90 >= item.x + item.width);
    }
    assert.notDeepEqual(points[1], points[2]);
  }
  const b = { ...a, x: 400 };
  assert.deepEqual(route(a, b).points, [
    { x: 0, y: -30 },
    { x: 400, y: -30 },
  ]);
  assert.deepEqual(route(b, a).points, route(a, b).points.reverse());
});

test("fitting a vertical pair includes the full label outside its right edge", () => {
  const a = { id: "a", x: 0, y: 0, width: 400, height: 120 };
  const b = { ...a, id: "b", y: 128 };
  const board = { items: [a, b], edges: [{ from: "a", to: "b" }] };
  const labels = labelPositions(board);
  const camera = fit(board, 480, 520, labels);
  assert.ok(camera.x + (labels[0].x + 90) * camera.zoom <= 480);
  assert.ok(camera.x >= 0);
});
