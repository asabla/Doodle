const svgNS = "http://www.w3.org/2000/svg";

/** @param {import("./board.js").Item} item */
function mark(item) {
  if (item.points) {
    const stroke = document.createElementNS(svgNS, "polyline");
    stroke.setAttribute(
      "points",
      item.points.map((p) => p.x + "," + p.y).join(" "),
    );
    return stroke;
  }
  const path = document.createElementNS(svgNS, "path");
  const outline =
    item.shape === "diamond"
      ? "M5000 0 L10000 5000 5000 10000 0 5000 Z"
      : item.shape === "ellipse"
        ? "M0 5000 A5000 5000 0 1 1 10000 5000 A5000 5000 0 1 1 0 5000 Z"
        : "M0 0 H10000 V10000 H0 Z";
  path.setAttribute("d", outline);
  return path;
}

/** @param {HTMLButtonElement} card @param {import("./board.js").Item} item */
export function renderInk(card, item) {
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 10000 10000");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const line = mark(item);
  line.setAttribute("vector-effect", "non-scaling-stroke");
  const hit = line.cloneNode(true);
  if (hit instanceof SVGElement) {
    hit.classList.add("hit");
  }
  svg.append(line, hit);
  card.setAttribute("aria-label", item.shape ?? "Freehand stroke");
  card.replaceChildren(svg);
}

/** @typedef {import("./board.js").Point} Point */
/** @typedef {import("./board.js").Camera} Camera */
/** @typedef {import("./board.js").Item} Item */

/** @param {number[]} values */
function extent(values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const length = Math.max(48, Math.ceil(high - low));
  return { start: Math.round((high + low - length) / 2), length };
}

/** @param {number} n */
function fixed(n) {
  return Math.max(0, Math.min(10000, Math.round(n * 10000)));
}

/** @param {string} id @param {string} tool @param {Point[]} points @param {Camera} camera @returns {Item|undefined} */
export function drawing(id, tool, points, camera) {
  if (points.length < 2) {
    return;
  }
  const world = points.map((point) => ({
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  }));
  const horizontal = extent(world.map((p) => p.x));
  const vertical = extent(world.map((p) => p.y));
  const box = {
    id,
    x: horizontal.start,
    y: vertical.start,
    width: horizontal.length,
    height: vertical.length,
  };
  if (
    Math.abs(box.x) > 1000000 ||
    Math.abs(box.y) > 1000000 ||
    box.width > 32768 ||
    box.height > 32768
  ) {
    return;
  }
  if (tool !== "stroke") {
    return { ...box, kind: "shape", shape: tool };
  }
  /** @type {Point[]} */
  const path = [];
  for (const point of world) {
    const x = fixed((point.x - box.x) / box.width);
    const y = fixed((point.y - box.y) / box.height);
    const previous = path.at(-1);
    if (previous?.x !== x || previous.y !== y) {
      path.push({ x, y });
    }
  }
  if (path.length > 1) {
    return { ...box, kind: "stroke", points: path };
  }
  return undefined;
}

// Bound live input without dropping the beginning or end of a long stroke.
/** @param {Point[]} points @param {Point} next */
export function sample(points, next) {
  const previous = points.at(-1);
  if (previous && Math.hypot(previous.x - next.x, previous.y - next.y) < 1) {
    return;
  }
  if (points.length >= 2048) {
    const retained = points.filter((_, index) => index % 2 === 0);
    points.splice(0, points.length, ...retained);
  }
  points.push(next);
}

export class Sketch {
  /** @type {Camera} */ camera = { x: 0, y: 0, zoom: 1 };
  /** @type {Point[]} */ points = [];
  /** @type {number|undefined} */ pointer;
  cursor = { x: 0, y: 0 };
  tool = "";
  id = "";
  svg = document.createElementNS(svgNS, "svg");
  /** @param {HTMLElement} area */
  constructor(area) {
    this.area = area;
    area.replaceChildren(this.svg);
  }
  get active() {
    return Boolean(this.tool);
  }

  /** @param {string} tool @param {Camera} camera */
  begin(tool, camera) {
    this.tool = tool;
    this.id = crypto.randomUUID();
    this.camera = camera;
    this.area.hidden = false;
    this.cursor = {
      x: this.area.clientWidth / 2,
      y: this.area.clientHeight / 2,
    };
    this.area.focus();
    this.preview();
  }

  clear() {
    this.pointer = undefined;
    this.tool = "";
    this.area.hidden = true;
    this.svg.replaceChildren();
    this.points = [];
  }

  /** @param {{signal:AbortSignal}} options @param {(item?:Item)=>void} finish @param {(message:string)=>void} status */
  bind(options, finish, status) {
    const cancel = () => {
      this.clear();
      finish();
    };
    const save = () => {
      const item = this.value();
      this.clear();
      finish(item);
      if (!item) {
        status(
          "No drawing saved. Draw a longer line or zoom in to reduce its size.",
        );
      }
    };
    window.addEventListener(
      "blur",
      () => {
        if (this.active) {
          cancel();
        }
      },
      options,
    );
    this.area.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          cancel();
          return;
        }
        if (this.pointer === undefined) {
          this.keyboard(event, save);
        }
      },
      options,
    );
    this.area.addEventListener(
      "pointerdown",
      (e) => {
        if (!e.isPrimary || e.button !== 0 || this.pointer !== undefined) {
          return;
        }
        e.preventDefault();
        this.area.focus();
        this.area.setPointerCapture(e.pointerId);
        this.pointer = e.pointerId;
        this.points = [];
        this.track(e);
      },
      options,
    );
    this.area.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId === this.pointer) {
          this.track(e);
        }
      },
      options,
    );
    this.area.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId === this.pointer) {
          this.track(e);
          save();
        }
      },
      options,
    );
    for (const name of /** @type {const} */ ([
      "pointercancel",
      "lostpointercapture",
    ])) {
      this.area.addEventListener(
        name,
        (e) => {
          if (e.pointerId === this.pointer) {
            cancel();
          }
        },
        options,
      );
    }
  }

  /** @param {PointerEvent} event */
  track(event) {
    const bounds = this.area.getBoundingClientRect();
    this.cursor = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
    if (this.tool === "stroke" || !this.points.length) {
      sample(this.points, this.cursor);
    }
    this.preview();
  }

  /** @param {KeyboardEvent} event @param {()=>void} save */
  keyboard(event, save) {
    const step = event.shiftKey ? 40 : 8;
    const { x, y } = this.cursor;
    switch (event.key) {
      case "ArrowLeft":
        this.cursor = { x: x - step, y };
        break;
      case "ArrowRight":
        this.cursor = { x: x + step, y };
        break;
      case "ArrowUp":
        this.cursor = { x, y: y - step };
        break;
      case "ArrowDown":
        this.cursor = { x, y: y + step };
        break;
      case " ":
        if (this.tool === "stroke" || !this.points.length) {
          sample(this.points, this.cursor);
        }
        break;
      case "Enter":
        event.preventDefault();
        save();
        return;
      default:
        return;
    }
    event.preventDefault();
    this.cursor.x = Math.max(0, Math.min(this.cursor.x, this.area.clientWidth));
    this.cursor.y = Math.max(
      0,
      Math.min(this.cursor.y, this.area.clientHeight),
    );
    this.preview();
  }

  value() {
    const points = [...this.points];
    if (points.length) {
      sample(points, this.cursor);
    }
    return drawing(this.id, this.tool, points, this.camera);
  }

  preview() {
    const shape = this.value();
    this.svg.replaceChildren();
    if (shape) {
      const line = mark(shape);
      const { x, y, zoom } = this.camera;
      line.setAttribute("vector-effect", "non-scaling-stroke");
      line.setAttribute(
        "transform",
        "translate(" +
          (x + shape.x * zoom) +
          " " +
          (y + shape.y * zoom) +
          ") scale(" +
          (shape.width * zoom) / 10000 +
          " " +
          (shape.height * zoom) / 10000 +
          ")",
      );
      this.svg.append(line);
    }
    const cursor = document.createElementNS(svgNS, "circle");
    cursor.setAttribute("cx", String(this.cursor.x));
    cursor.setAttribute("cy", String(this.cursor.y));
    cursor.setAttribute("r", "5");
    this.svg.append(cursor);
  }
}
