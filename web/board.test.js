import assert from "node:assert/strict";
import test from "node:test";
import {
  fit,
  moveGroup,
  placeNear,
  removePlacement,
  worldPoint,
  zoomAt,
  endpoints,
} from "./board.js";

test("moving a nested section translates each descendant once and detaching preserves world coordinates", () => {
  const board = {
    items: [
      { id: "a", x: -200, y: 40 },
      { id: "c", x: 0, y: 0, parent: "b" },
      { id: "b", parent: "a", x: 50, y: -90 },
      { id: "d", x: 1000, y: 0 },
    ],
    edges: [
      { id: "e", from: "a", to: "b" },
      { id: "f", from: "b", to: "d" },
    ],
  };
  moveGroup(board, "a", -120, 30);
  assert.deepEqual(
    board.items.map((i) => [i.x, i.y]),
    [
      [-320, 70],
      [-120, 30],
      [-70, -60],
      [1000, 0],
    ],
  );
  removePlacement(board, "a");
  assert.deepEqual(board.items[1], { id: "b", x: -70, y: -60 });
  assert.deepEqual(
    board.edges.map((e) => e.id),
    ["f"],
  );
});
test("zoom keeps the anchor and fitting never writes world coordinates", () => {
  const a = { x: -400, y: -200, width: 200, height: 100 };
  const b = { x: 100, y: -200, width: 200, height: 100 };
  const camera = fit({ items: [a, b] }, 900, 640);
  const anchor = { x: 250, y: 200 };
  const point = worldPoint(camera, anchor);
  assert.deepEqual(worldPoint(zoomAt(camera, anchor, 2), anchor), point);
  assert.deepEqual(endpoints(a, b), [
    { x: -200, y: -150 },
    { x: 100, y: -150 },
  ]);
});

test("new cards use nearby space inside a section without covering the first card", () => {
  const board = {
    items: [{ kind: "section", x: -500, y: -500, width: 1000, height: 1000 }],
  };
  const item = { kind: "text", width: 200, height: 100 };
  placeNear(board, item, { x: 0, y: 0 });
  assert.equal(item.x, -100);
  board.items.push(item);
  const next = { ...item };
  placeNear(board, next, { x: 0, y: 0 });
  assert.ok(next.x > item.x + item.width);
  placeNear(board, next, { x: 2000000, y: -2000000 });
  assert.deepEqual([next.x, next.y], [1000000, -1000000]);
});
