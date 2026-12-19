import { endpoints } from "./board.js";

/** @typedef {import("./board.js").Item} Item */
/** @typedef {import("./board.js").Point} Point */

/** @param {Point} p @param {Item} item */
function clearsLabel(p, item) {
  return (
    p.x + 100 < item.x ||
    p.x - 100 > item.x + item.width ||
    p.y + 24 < item.y ||
    p.y - 24 > item.y + item.height
  );
}

/** @param {Point} a @param {Point} b */
function middle(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// A short line can put the label across both cards. Route outside the pair
// when the label and arrow cannot fit between the two facing borders.
/** @param {Item} a @param {Item} b */
export function route(a, b) {
  const [start, end] = endpoints(a, b);
  if (!start || !end) {
    throw new Error("Missing endpoints");
  }
  const label = middle(start, end);
  if (clearsLabel(label, a) && clearsLabel(label, b)) {
    return { points: [start, end], label };
  }
  // A narrower label can stay in the gap without a detour through the row
  // above. Reserve 12 units on each side for the line and arrowhead.
  const [left, right] = a.x < b.x ? [a, b] : [b, a];
  const clearance = Math.min(label.x - left.x - left.width, right.x - label.x);
  const maxWidth = Math.floor(2 * (clearance - 12));
  if (maxWidth >= 120) {
    return { points: [start, end], label, maxWidth };
  }
  const ax = a.x + a.width / 2;
  const bx = b.x + b.width / 2;
  const ay = a.y + a.height / 2;
  const by = b.y + b.height / 2;
  if (Math.abs(ay - by) > Math.abs(ax - bx)) {
    const right = Math.max(a.x + a.width, b.x + b.width) + 112;
    const turnA = { x: right, y: ay };
    const turnB = { x: right, y: by };
    return {
      points: [
        { x: a.x + a.width, y: ay },
        turnA,
        turnB,
        { x: b.x + b.width, y: by },
      ],
      label: middle(turnA, turnB),
    };
  }
  const top = Math.min(a.y, b.y) - 44;
  const offset = Math.abs(ax - bx) < 28 ? (ax <= bx ? 1 : -1) : 0;
  const turnA = { x: ax - (offset * a.width) / 4, y: top };
  const turnB = { x: bx + (offset * b.width) / 4, y: top };
  return {
    points: [{ x: turnA.x, y: a.y }, turnA, turnB, { x: turnB.x, y: b.y }],
    label: middle(turnA, turnB),
  };
}

/** @param {HTMLElement} line @param {Point} a @param {Point} b */
export function segment(line, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  line.style.left = a.x + "px";
  line.style.top = a.y + "px";
  line.style.width = Math.hypot(dx, dy) + "px";
  line.style.transform = "rotate(" + Math.atan2(dy, dx) + "rad)";
}

/** @param {Item} a @param {Item} b @param {HTMLElement} line @param {HTMLElement} label */
export function positionLine(a, b, line, label) {
  const path = route(a, b);
  const left = Math.min(...path.points.map((p) => p.x));
  const top = Math.min(...path.points.map((p) => p.y));
  line.style.left = left + "px";
  line.style.top = top + "px";
  line.style.width = Math.max(...path.points.map((p) => p.x)) - left + "px";
  line.style.height = Math.max(...path.points.map((p) => p.y)) - top + "px";
  if (line.childElementCount !== path.points.length - 1) {
    line.replaceChildren(
      ...path.points.slice(1).map(() => document.createElement("span")),
    );
  }
  const local = path.points.map((p) => ({ x: p.x - left, y: p.y - top }));
  local.forEach((point, index) => {
    const next = local[index + 1];
    const part = line.children.item(index);
    if (next && part instanceof HTMLElement) {
      segment(part, point, next);
    }
  });
  label.style.maxWidth = path.maxWidth ? path.maxWidth + "px" : "";
  label.style.left = path.label.x + "px";
  label.style.top = path.label.y + "px";
}

/** @param {import("./board.js").Board} board */
export function labelPositions(board) {
  const items = new Map(board.items.map((i) => [i.id, i]));
  const labels = [];
  for (const edge of board.edges) {
    const from = items.get(edge.from);
    const to = items.get(edge.to);
    if (from && to) {
      labels.push(route(from, to).label);
    }
  }
  return labels;
}

/** @param {Item} item */
function itemName(item) {
  if (item.locator) {
    return "passage " + item.locator.id + " at byte " + item.locator.startByte;
  }
  if (item.noteId) {
    return "note " + item.noteId;
  }
  return (
    item.text?.slice(0, 80) ||
    item.shape ||
    (item.points ? "stroke " + item.id : item.id)
  );
}

/** @param {Item} a @param {Item} b */
export function describeEnds(a, b) {
  return "From " + itemName(a) + " to " + itemName(b);
}
