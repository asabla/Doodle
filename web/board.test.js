import assert from "node:assert/strict";
import test from "node:test";
import {
  restoreView,
  foldedView,
  drawFrame,
  wrapFrame,
  insertFrame,
  members,
  enclosed,
  stackCards,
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

test("selection encloses whole cards and clamps a nested group as a single unit", () => {
  const board = {
    items: [
      { id: "f", kind: "section", x: -10, y: -20, width: 200, height: 200 },
      {
        id: "a",
        kind: "text",
        x: 0,
        y: 0,
        width: 160,
        height: 80,
        parent: "f",
      },
      { id: "b", kind: "text", x: 190, y: 0, width: 160, height: 80 },
      {
        id: "c",
        kind: "text",
        x: 999999,
        y: 0,
        width: 160,
        height: 80,
        parent: "f",
      },
    ],
  };
  const selected = enclosed(board, { x: 200, y: 200 }, { x: -10, y: -20 });
  assert.deepEqual([...selected], ["f", "a"]);
  moveGroup(board, "a", 40, -8, members(board, selected));
  assert.deepEqual(
    board.items.map((i) => i.x),
    [-9, 1, 190, 1000000],
  );
  assert.deepEqual(
    stackCards(board, selected, true).map((i) => i.id),
    ["f", "b", "c", "a"],
  );
});

test("drawing never steals a child and grouping preserves all nested parents", () => {
  const board = {
    items: [
      { id: "outer", x: -200, y: -150, width: 400, height: 300 },
      {
        id: "inner",
        parent: "outer",
        x: -100,
        y: -100,
        width: 200,
        height: 200,
      },
      { id: "child", parent: "inner", x: 0, y: 0, width: 60, height: 60 },
      { id: "peer", x: 90, y: 90, width: 60, height: 60 },
    ],
  };
  const frame = drawFrame(board, { x: -20, y: -20 }, { x: 160, y: 160 });
  assert.deepEqual([...frame.ids], ["peer"]);
  assert.equal(drawFrame(board, { x: 0, y: 0 }, { x: 40, y: 100 }), undefined);
  assert.equal(wrapFrame(board, new Set(["peer", "child"])), undefined);
  const wrapped = wrapFrame(board, new Set(["outer", "child"]));
  insertFrame(board, { ...wrapped.bounds, id: "new" }, wrapped.ids);
  assert.deepEqual(
    board.items.map((i) => i.parent),
    [undefined, "new", "outer", "inner", undefined],
  );
});

test("collapsed sections project external lines to the outermost boundary without editing them", () => {
  const board = {
    title: "Comparison",
    items: [
      { id: "ink", parent: "inner", kind: "stroke" },
      {
        id: "inner",
        kind: "section",
        parent: "outer",
        width: 240,
        height: 150,
      },
      { id: "outer", kind: "section", width: 600, height: 400 },
      { id: "note", kind: "note" },
    ],
    edges: [
      { id: "internal", from: "inner", to: "ink" },
      { id: "leave", from: "ink", to: "note" },
      { id: "enter", from: "note", to: "inner" },
      { id: "direct", from: "outer", to: "note" },
    ],
  };
  const original = structuredClone(board);
  const folded = new Set(["inner", "outer"]);
  const view = foldedView(board, folded);
  assert.deepEqual(
    view.board.items.map((i) => i.id),
    ["outer", "note"],
  );
  assert.deepEqual(
    view.board.edges.map((e) => [e.from, e.to]),
    [
      ["outer", "note"],
      ["note", "outer"],
      ["outer", "note"],
    ],
  );
  assert.deepEqual([...view.redirected], ["leave", "enter"]);
  assert.equal(view.counts.get("outer"), 2);
  folded.delete("outer");
  const nested = foldedView(board, folded);
  assert.equal(nested.board.edges[0].from, "inner");
  assert.equal(nested.hidden.get("ink"), "inner");
  assert.deepEqual(board, original);
});

test("restore the canvas centre in a different window and reject damaged views", () => {
  const center = { x: 250, y: 150 };
  const camera = restoreView('{"x":30,"y":-80,"zoom":2}', center);
  assert.deepEqual(worldPoint(camera, center), { x: 30, y: -80 });
  for (const data of [
    "null",
    "{}",
    '{"x":1e999,"y":2,"zoom":1}',
    '{"x":3,"y":2,"zoom":0}',
    '{"x":3,"y":2,"zoom":"1"}',
  ]) {
    assert.throws(() => restoreView(data, center));
  }
});

test("comparison reserves room for children and refuses a crowded or out-of-range view", () => {
  const frame = { kind: "section", width: 660, height: 264 };
  const center = { x: 0, y: 0 };
  const board = {
    items: [{ kind: "text", x: -25, y: -25, width: 50, height: 50 }],
  };
  assert.ok(placeNear(board, frame, center, true));
  assert.ok(frame.x > 25);
  board.items[0] = {
    kind: "text",
    x: -2000,
    y: -2000,
    width: 4000,
    height: 4000,
  };
  assert.equal(placeNear(board, frame, center, true), false);
  assert.equal(
    placeNear(board, frame, { x: 2000000, y: 2000000 }, true),
    false,
  );
});
