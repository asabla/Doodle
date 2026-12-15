export class CanvasRejection extends Error {}
export class CanvasConflict extends CanvasRejection {}

/** @typedef {import("./library.js").Locator} Locator */
/** @typedef {{id:string,kind:string,x:number,y:number,width:number,height:number,text?:string,parent?:string,locator?:Locator,noteId?:string,shape?:string,points?:Point[]}} Item */
/** @typedef {{id:string,from:string,to:string,label?:string}} Edge */
/** @typedef {{title:string,items:Item[],edges:Edge[]}} Board */
/** @typedef {{x:number,y:number,zoom:number}} Camera */
/** @typedef {{x:number,y:number}} Point */

/** @param {unknown} value @returns {Record<string,unknown>} */
export function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Missing record");
  }
  return /** @type {Record<string,unknown>} */ (value);
}

/** @param {unknown} value */
export function text(value) {
  if (typeof value !== "string") {
    throw new Error("Invalid text");
  }
  return value;
}

/** @param {unknown} value */
export function integer(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error("Invalid number");
  }
  return value;
}

/** @param {unknown} value @returns {unknown[]} */
export function array(value) {
  if (!Array.isArray(value)) {
    throw new Error("Invalid array");
  }
  return value;
}

/** @param {unknown} value */
function readPath(value) {
  const raw = array(value);
  if (raw.length < 2 || raw.length > 2048) {
    throw new Error("Invalid stroke length");
  }
  /** @type {Point[]} */
  const points = [];
  for (const point of raw) {
    const sample = record(point);
    const x = integer(sample.x);
    const y = integer(sample.y);
    const previous = points.at(-1);
    if (
      x < 0 ||
      x > 10000 ||
      y < 0 ||
      y > 10000 ||
      (previous?.x === x && previous.y === y)
    ) {
      throw new Error("Invalid stroke sample");
    }
    points.push({ x, y });
  }
  return points;
}

/** @param {unknown} value @param {string} project @returns {Item} */
function item(value, project) {
  const data = record(value);
  const result = {
    id: text(data.id),
    kind: text(data.kind),
    x: integer(data.x),
    y: integer(data.y),
    width: integer(data.width),
    height: integer(data.height),
    ...(data.parent !== undefined ? { parent: text(data.parent) } : {}),
  };
  switch (result.kind) {
    case "stroke":
      return { ...result, points: readPath(data.points) };
    case "shape": {
      const shape = text(data.shape);
      if (!["ellipse", "rectangle", "diamond"].includes(shape)) {
        throw new Error("Unsupported shape");
      }
      return { ...result, shape };
    }
    case "section":
    case "text":
      return { ...result, text: text(data.text) };
    case "note":
      return { ...result, noteId: text(data.noteId) };
    case "passage": {
      const l = record(data.locator);
      if (l.projectId !== project || l.version !== 1) {
        throw new Error("Invalid project");
      }
      return {
        ...result,
        locator: {
          projectId: project,
          version: 1,
          id: text(l.id),
          versionId: text(l.versionId),
          sha256: text(l.sha256),
          startByte: integer(l.startByte),
          endByte: integer(l.endByte),
        },
      };
    }
    default:
      throw new Error("Unsupported placement");
  }
}

/** @param {unknown} value @param {string} project @returns {Board} */
export function readBoard(value, project) {
  const raw = record(value);
  const items = array(raw.items).map((entry) => item(entry, project));
  const edges = array(raw.edges).map((entry) => {
    const line = record(entry);
    return {
      id: text(line.id),
      from: text(line.from),
      to: text(line.to),
      label: text(line.label ?? ""),
    };
  });
  return { title: text(raw.title), items, edges };
}

// Only the view uses compact geometry and substituted endpoints. Every
// edit still starts with the complete board, including hidden descendants.
/** @param {Board} board @param {Set<string>} folded */
export function foldedView(board, folded) {
  /** @type {Map<string,string>} */ const hidden = new Map();
  /** @type {Map<string,number>} */ const counts = new Map();
  /** @type {Set<string>} */ const redirected = new Set();
  if (!folded.size) {
    return { board, hidden, counts, redirected };
  }
  const index = new Map(board.items.map((i) => [i.id, i]));
  for (const item of board.items) {
    let parent = item.parent;
    let outer = "";
    for (let remaining = index.size; parent && remaining > 0; remaining--) {
      if (folded.has(parent)) {
        outer = parent;
      }
      parent = index.get(parent)?.parent;
    }
    if (outer) {
      hidden.set(item.id, outer);
      counts.set(outer, (counts.get(outer) ?? 0) + 1);
    }
  }
  const items = board.items
    .filter((i) => !hidden.has(i.id))
    .map((i) => (folded.has(i.id) && i.kind === "section" ? compact(i) : i));
  const edges = [];
  for (const edge of board.edges) {
    const from = hidden.get(edge.from) ?? edge.from;
    const to = hidden.get(edge.to) ?? edge.to;
    if (from === to) {
      continue;
    }
    if (from !== edge.from || to !== edge.to) {
      redirected.add(edge.id);
    }
    edges.push({ ...edge, from, to });
  }
  return { board: { ...board, items, edges }, hidden, counts, redirected };
}

/** @param {Item} item */
export function compact(item) {
  return {
    ...item,
    width: Math.min(item.width, 230),
    height: Math.min(item.height, 66),
  };
}

/** @param {Board} board @param {string} id */
export function descendants(board, id) {
  return members(board, new Set([id]));
}

/** @param {Board} board @param {Set<string>} roots */
export function members(board, roots) {
  const group = new Set(roots);
  let size = 0;
  while (group.size > size) {
    size = group.size;
    for (const entry of board.items) {
      if (entry.parent && group.has(entry.parent)) {
        group.add(entry.id);
      }
    }
  }
  return group;
}

/** @param {Board} board @param {string} id @param {number} dx @param {number} dy @param {Set<string>} [group] */
export function moveGroup(board, id, dx, dy, group = descendants(board, id)) {
  const moved = board.items.filter((entry) => group.has(entry.id));
  const shift = (
    /** @type {number[]} */ positions,
    /** @type {number} */ amount,
  ) =>
    Math.min(
      1000000 - Math.max(...positions),
      Math.max(-1000000 - Math.min(...positions), Math.round(amount)),
    );
  const x = shift(
    moved.map((entry) => entry.x),
    dx,
  );
  const y = shift(
    moved.map((entry) => entry.y),
    dy,
  );
  for (const entry of moved) {
    entry.x += x;
    entry.y += y;
  }
}

/** @param {Board} board @param {string} id */
export function removePlacement(board, id) {
  board.items = board.items.filter((entry) => entry.id !== id);
  for (const entry of board.items) {
    if (entry.parent === id) {
      delete entry.parent;
    }
  }
  board.edges = board.edges.filter(
    (line) => line.id !== id && line.from !== id && line.to !== id,
  );
}

/** @param {Camera} camera @param {Point} p */
export function worldPoint(camera, p) {
  return {
    x: (p.x - camera.x) / camera.zoom,
    y: (p.y - camera.y) / camera.zoom,
  };
}

/** @param {Camera} camera @param {Point} p @param {number} scale */
export function zoomAt(camera, p, scale) {
  const anchor = worldPoint(camera, p);
  const zoom = Math.max(0.01, Math.min(4, scale));
  return { zoom, x: p.x - anchor.x * zoom, y: p.y - anchor.y * zoom };
}

/** @param {Board} board @param {number} width @param {number} height @param {Point[]} [labels] @returns {Camera} */
export function fit(board, width, height, labels = []) {
  if (!board.items.length) {
    return { zoom: 1, x: width / 2, y: height / 2 };
  }
  const left = Math.min(
    ...board.items.map((i) => i.x),
    ...labels.map((p) => p.x - 90),
  );
  const top = Math.min(
    ...board.items.map((i) => i.y),
    ...labels.map((p) => p.y - 18),
  );
  const right = Math.max(
    ...board.items.map((i) => i.x + i.width),
    ...labels.map((p) => p.x + 90),
  );
  const bottom = Math.max(
    ...board.items.map((i) => i.y + i.height),
    ...labels.map((p) => p.y + 18),
  );
  const zoom = Math.min(
    1,
    Math.max(1, width - 120) / (right - left),
    Math.max(1, height - 140) / (bottom - top),
  );
  return {
    zoom,
    x: (width - (left + right) * zoom) / 2,
    y: (height - (top + bottom) * zoom) / 2,
  };
}

/** @param {Item} a @param {Item} b */
export function endpoints(a, b) {
  const dx = b.x + b.width / 2 - a.x - a.width / 2;
  const dy = b.y + b.height / 2 - a.y - a.height / 2;
  /** @param {Item} box @param {number} direction */
  const border = (box, direction) => {
    const factor =
      direction /
      Math.max(
        (2 * Math.abs(dx)) / box.width,
        (2 * Math.abs(dy)) / box.height,
        0.001,
      );
    return {
      x: box.x + box.width / 2 + factor * dx,
      y: box.y + box.height / 2 + factor * dy,
    };
  };
  return [border(a, 1), border(b, -1)];
}

// Search the visible neighborhood first. Sections can sit behind cards.
/** @param {Board} board @param {Item} item @param {Point} center @param {boolean} [reserveContents] */
export function placeNear(board, item, center, reserveContents = false) {
  /** @param {number} n */
  const clamp = (n) =>
    reserveContents
      ? Math.round(n)
      : Math.max(-1000000, Math.min(1000000, Math.round(n)));
  item.x = clamp(center.x - item.width / 2);
  item.y = clamp(center.y - item.height / 2);
  const peers = board.items.filter(
    (i) =>
      reserveContents || (item.kind === "section") === (i.kind === "section"),
  );
  for (const [col, row] of /** @type {[number,number][]} */ ([
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ])) {
    const x = clamp(item.x + col * (item.width + 64));
    const y = clamp(item.y + row * (item.height + 48));
    // A group also needs valid coordinates for its children.
    if (
      reserveContents &&
      (Math.min(x, y) < -1000000 ||
        x + item.width > 1000000 ||
        y + item.height > 1000000)
    ) {
      continue;
    }
    if (
      peers.every(
        (i) =>
          i.x + i.width + 16 <= x ||
          x + item.width + 16 <= i.x ||
          i.y + i.height + 16 <= y ||
          y + item.height + 16 <= i.y,
      )
    ) {
      item.x = x;
      item.y = y;
      return true;
    }
  }
  return false;
}

/** @param {Board} board @param {Point} a @param {Point} b */
export function enclosed(board, a, b) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x, b.x);
  const bottom = Math.max(a.y, b.y);
  return new Set(
    board.items
      .filter(
        (i) =>
          i.x >= left &&
          i.y >= top &&
          i.x + i.width <= right &&
          i.y + i.height <= bottom,
      )
      .map((i) => i.id),
  );
}

// Keep frames in their existing slots so raising a card never raises a frame over its children.
/** @param {Board} board @param {Set<string>} ids @param {boolean} front */
export function stackCards(board, ids, front) {
  const cards = board.items.filter((i) => i.kind !== "section");
  const selected = cards.filter((i) => ids.has(i.id));
  const rest = cards.filter((i) => !ids.has(i.id));
  const ordered = front ? [...rest, ...selected] : [...selected, ...rest];
  let index = 0;
  return board.items.map((i) =>
    i.kind === "section" ? i : (ordered[index++] ?? i),
  );
}

/** @param {Board} board @param {Point} a @param {Point} b */
export function drawFrame(board, a, b) {
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  const right = Math.round(Math.max(a.x, b.x));
  const bottom = Math.round(Math.max(a.y, b.y));
  const width = right - x;
  const height = bottom - y;
  if (
    Math.abs(x) > 1000000 ||
    Math.abs(y) > 1000000 ||
    width < 48 ||
    width > 32768 ||
    height < 48 ||
    height > 32768
  ) {
    return;
  }
  const ids = enclosed(board, { x, y }, { x: right, y: bottom });
  for (const item of board.items) {
    if (item.parent) {
      ids.delete(item.id);
    }
  }
  return { bounds: { x, y, width, height }, ids };
}

// Wrap siblings without flattening nested groups or capturing nearby material.
/** @param {Board} board @param {Set<string>} selected */
export function wrapFrame(board, selected) {
  const included = members(board, selected);
  const roots = board.items.filter(
    (i) => selected.has(i.id) && (!i.parent || !included.has(i.parent)),
  );
  const parent = roots[0]?.parent;
  if (!roots.length || roots.some((i) => i.parent !== parent)) {
    return;
  }
  const items = board.items.filter((i) => included.has(i.id));
  const a = {
    x: Math.min(...items.map((i) => i.x)) - 32,
    y: Math.min(...items.map((i) => i.y)) - 58,
  };
  const b = {
    x: Math.max(...items.map((i) => i.x + i.width)) + 32,
    y: Math.max(...items.map((i) => i.y + i.height)) + 32,
  };
  const frame = drawFrame(board, a, b);
  if (!frame) {
    return;
  }
  return {
    bounds: { ...frame.bounds, ...(parent ? { parent } : {}) },
    ids: new Set(roots.map((i) => i.id)),
  };
}

/** @param {Board} board @param {Item} frame @param {Set<string>} ids */
export function insertFrame(board, frame, ids) {
  for (const i of board.items) {
    if (ids.has(i.id)) {
      i.parent = frame.id;
    }
  }
  const index = frame.parent
    ? board.items.findIndex((i) => i.id === frame.parent) + 1
    : 0;
  board.items.splice(index, 0, frame);
}

// Keep the same world point at the centre when the window changes size.
/** @param {string} value @param {Point} center @returns {Camera} */
export function restoreView(value, center) {
  const { x, y, zoom } = record(JSON.parse(value));
  if (
    typeof zoom !== "number" ||
    !(zoom >= 1e-7 && zoom <= 4) ||
    typeof x !== "number" ||
    typeof y !== "number" ||
    !(Math.abs(x) <= 1e9 && Math.abs(y) <= 1e9)
  ) {
    throw new Error("Invalid saved view");
  }
  return { x: center.x - x * zoom, y: center.y - y * zoom, zoom };
}
