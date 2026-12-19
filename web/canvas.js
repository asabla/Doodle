import {
  positionLine,
  segment,
  labelPositions,
  describeEnds,
} from "./connections.js";
import { PlacementFinder, destinationItem } from "./places.js";
import { CanvasReader } from "./canvas-reader.js";
import { Relationships } from "./relationships.js";
import { Sketch, renderInk } from "./ink.js";
import { element, input, showView } from "./reader.js";
import {
  array,
  CanvasConflict,
  CanvasRejection,
  descendants,
  fit,
  integer,
  moveGroup,
  members,
  enclosed,
  foldedView,
  compact,
  drawFrame,
  wrapFrame,
  insertFrame,
  stackCards,
  placeNear,
  readBoard,
  record,
  removePlacement,
  text,
  restoreView,
  worldPoint,
  zoomAt,
} from "./board.js";

/** @typedef {"wire"|"resize"|"box"|"move"|"pan"} Gesture */
/** @typedef {import("./board.js").Item} Item */
/** @typedef {import("./board.js").Board} Board */
/** @typedef {import("./board.js").Camera} Camera */
/** @typedef {import("./board.js").Point} Point */
/** @typedef {import("./board.js").Locator} Locator */
/** @typedef {{signal:AbortSignal,close:(reason:string)=>void,selected:()=>string|undefined}} Session */
/** @typedef {ReturnType<typeof import("./library.js").enableLibrary>} Selections */
/** @typedef {{left:Locator,right:Locator}} Comparison */
/** @typedef {{id:string,revision:number,data:Board}} Snapshot */
/** @typedef {{next:Snapshot,key:string,action:string}} Edit */
/** @typedef {{heading:string,body:string}} Preview */

/** @param {string} id */
function button(id) {
  const node = element(id);
  if (!(node instanceof HTMLButtonElement)) {
    throw new Error("Missing button");
  }
  return node;
}
/** @param {string} id */
function select(id) {
  const node = element(id);
  if (!(node instanceof HTMLSelectElement)) {
    throw new Error("Missing menu");
  }
  return node;
}

function dialog() {
  const node = element("board-dialog");
  if (!(node instanceof HTMLDialogElement)) {
    throw new Error("Missing dialog");
  }
  return node;
}

function uid() {
  return crypto.randomUUID();
}

/** @param {string} token @param {string} project @param {Session} session @param {Selections} passage @param {boolean} links @param {boolean} manage */
export function enableCanvas(token, project, session, passage, links, manage) {
  const studio = new Studio(token, project, session, links, manage);
  studio.bind(passage);
}

/** @param {string} message */
function status(message) {
  element("board-state").textContent = message;
}

/** @param {string} message @param {string} initial @param {(value:string)=>void} save @param {number} [maxBytes] */
function ask(message, initial, save, maxBytes = 256) {
  const modal = dialog();
  const field = input("board-label");
  element("board-prompt").textContent = message;
  field.value = initial;
  const events = new AbortController();
  const options = { signal: events.signal };
  field.setCustomValidity("");
  field.addEventListener("input", () => field.setCustomValidity(""), options);
  element("label-form").addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      if (!field.value.trim()) {
        field.focus();
        return;
      }
      const value = field.value.trim();
      if (new TextEncoder().encode(value).length > maxBytes) {
        field.setCustomValidity("Use at most " + maxBytes + " UTF-8 bytes.");
        field.reportValidity();
        return;
      }
      modal.close();
      save(value);
    },
    options,
  );
  button("cancel-label").addEventListener(
    "click",
    () => modal.close(),
    options,
  );
  modal.addEventListener(
    "close",
    () => {
      events.abort();
      field.value = "";
    },
    { once: true },
  );
  modal.showModal();
  field.select();
}

/** @param {unknown} raw */
function previewText(raw) {
  const value = text(raw);
  return value.length > 4096 ? value.slice(0, 4096) + "…" : value;
}

class Studio {
  /** @type {Snapshot|undefined} */ current;
  /** @type {Edit|undefined} */ pending;
  /** @type {Board[]} */ past = [];
  /** @type {Board[]} */ future = [];
  /** @type {Map<string,Set<string>>} */ folds = new Map();
  /** @type {Set<string>} */ folded = new Set();
  /** @type {ReturnType<typeof foldedView>|undefined} */ view;
  viewKey = "";
  /** @type {Map<string,Camera>} */ cameras = new Map();
  /** @type {Map<string,HTMLButtonElement>} */ nodes = new Map();
  /** @type {Map<string,Preview>} */ previews = new Map();
  /** @type {Camera} */ camera = { x: 0, y: 0, zoom: 1 };
  /** @type {Item|Comparison|undefined} */ incoming;
  /** @type {{pointer:number,origin:Point,camera:Camera,data:Board,id:string,moved:boolean,mode:Gesture}|undefined} */ drag;
  /** @type {AbortController|undefined} */ reads;
  busy = false;
  /** @type {Set<string>} */ selection = new Set();
  get selected() {
    return this.selection.size === 1
      ? (this.selection.values().next().value ?? "")
      : "";
  }
  /** @param {string} id */
  set selected(id) {
    this.selection = new Set(id ? [id] : []);
  }
  /** @type {boolean|undefined} */ details;
  drawing = false;
  connecting = "";
  /** @type {{id:string,end:"from"|"to"}|undefined} */ replacement;
  surface = element("surface");
  world = element("world");
  sketch = new Sketch(element("sketch"));
  /** @param {string} token @param {string} project @param {Session} session @param {boolean} links @param {boolean} manage */
  constructor(token, project, session, links, manage) {
    this.links = new Relationships(links, manage, session.signal, (fields) =>
      this.call(fields),
    );
    this.token = token;
    this.project = project;
    this.places = new PlacementFinder(
      session.signal,
      (body, signal) => this.call(body, signal),
      (destination) =>
        this.run(async () => this.open(destination.board, destination)),
    );
    this.reader = new CanvasReader(project, (path, body, signal) =>
      this.post(path, body, signal),
    );
    this.session = session;
  }

  /** @param {Selections} passage */
  bind(passage) {
    const options = { signal: this.session.signal };
    input("remember-view").addEventListener(
      "change",
      () => this.persistView(true),
      options,
    );
    button("boards").hidden = false;
    button("place-passage").hidden = false;
    button("place-note").hidden = !this.session.selected();
    button("boards").addEventListener(
      "click",
      () => {
        if (element("studio").hidden) {
          this.enter();
        } else {
          this.surface.focus();
        }
      },
      options,
    );
    button("place-note").addEventListener(
      "click",
      () => {
        const noteId = this.session.selected();
        if (noteId) {
          this.enter(this.card("note", { noteId }));
        }
      },
      options,
    );
    button("place-passage").addEventListener(
      "click",
      () => {
        const locator = passage().current;
        if (locator) {
          this.enter(this.card("passage", { locator }));
        }
      },
      options,
    );
    button("place-comparison").addEventListener(
      "click",
      () => {
        const { pinned, current } = passage();
        if (pinned && current) {
          this.enter({ left: pinned, right: current });
        }
      },
      options,
    );
    // Finish the canvas transition before the reader changes its visible panes.
    for (const id of ["back", "explore", "close"]) {
      button(id).addEventListener(
        "click",
        (event) => {
          if (element("studio").hidden) {
            return;
          }
          if (this.blocked() || this.sketch.active) {
            event.stopImmediatePropagation();
            if (this.sketch.active) {
              status(
                "Finish the drawing or press Escape before switching views.",
              );
              element("sketch").focus();
            }
            return;
          }
          this.leave();
        },
        { ...options, capture: true },
      );
    }
    select("board-list").addEventListener(
      "change",
      () => this.load(select("board-list").value),
      options,
    );
    element("geometry").addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        this.applyGeometry();
      },
      options,
    );
    this.actions(options);
    this.gestures(options);
    this.drawingTools(options);
    this.session.signal.addEventListener("abort", () => this.close());
  }

  /** @param {{signal:AbortSignal}} options */
  actions(options) {
    /** @type {Record<string,()=>void>} */
    const controls = {
      "toggle-details": () => {
        this.details = Boolean(element("properties").hidden);
        this.updateDetails();
      },
      "find-places": () => {
        const item = this.item();
        if (item && this.current && !this.blocked()) {
          this.places.show(item, this.current.id);
        }
      },
      "read-beside": () => {
        const item = this.item();
        if (item && !this.blocked()) {
          this.reader.open(item);
        }
      },
      "close-material": () => {
        this.reader.close();
        (button("read-beside").hidden
          ? this.surface
          : button("read-beside")
        ).focus();
      },
      "new-board": () => this.create(),
      "drop-item": () => {
        const item = this.incoming;
        if (item && "left" in item) {
          ask("Comparison title or question", "Comparison", (title) =>
            this.placeComparison(item, title),
          );
        } else if (item) {
          this.incoming = undefined;
          this.add(item);
        }
      },
      "rename-board": () => this.rename(),
      "reload-board": () => this.refresh(),
      "add-text": () => this.insert("text"),
      "add-section": () => this.insert("section"),
      "draw-frame": () => this.drawMode(!this.drawing),
      wrap: () => this.wrap(),
      "fold-section": () => this.toggleFold(),
      "reveal-ends": () => this.reveal(),
      connect: () => this.connect(),
      "edit-label": () => this.editLabel(),
      "new-start": () => this.reconnect("from"),
      "new-end": () => this.reconnect("to"),
      reverse: () => this.reverse(),
      remove: () => this.remove(),
      "to-front": () => this.stack(true),
      "to-back": () => this.stack(false),
      undo: () => this.history("undo"),
      redo: () => this.history("redo"),
      "retry-board": () => this.retry(),
      "copy-board": () => this.saveCopy(),
      discard: () => this.discard(),
      smaller: () => this.zoom(this.camera.zoom / 1.2),
      larger: () => this.zoom(this.camera.zoom * 1.2),
      scale: () => this.zoom(1),
      fit: () => this.fit(),
    };
    for (const [id, action] of Object.entries(controls)) {
      button(id).addEventListener("click", action, options);
    }
  }

  /** @param {{signal:AbortSignal}} options */
  drawingTools(options) {
    const menu = select("sketch-tool");
    menu.addEventListener(
      "change",
      () => {
        const tool = menu.value;
        this.drawMode(false);
        this.stopConnecting();
        this.controls();
        if (!tool || this.blocked()) {
          this.saved();
          return;
        }
        menu.value = tool;
        this.sketch.begin(tool, this.camera);
        status(
          "Drag to draw or use the arrow keys. Space marks a point. Enter saves. Escape cancels.",
        );
      },
      options,
    );
    this.sketch.bind(
      options,
      (item) => {
        menu.value = "";
        this.surface.focus();
        if (item) {
          this.change((board) => {
            board.items.push(item);
            this.selected = item.id;
          });
        } else {
          this.saved();
        }
      },
      status,
    );
  }

  close() {
    this.reads?.abort();
    this.reader.close();
    this.links.clear();
    dialog().close();
    this.drawMode(false);
    this.clearWire();
    this.token = "";
    this.lockNavigation(false);
    this.current = undefined;
    this.details = undefined;
    this.view = undefined;
    this.folds.clear();
    this.folded.clear();
    this.cameras.clear();
    this.resetView();
    this.pending = undefined;
    this.drag = undefined;
    element("marquee").hidden = true;
    this.incoming = undefined;
    this.past = [];
    this.future = [];
    this.previews.clear();
    this.world.replaceChildren();
    this.nodes.clear();
    for (const id of [
      "target",
      "detail",
      "board-list",
      "parent",
      "board-state",
      "board-count",
      "empty-board",
    ]) {
      element(id).replaceChildren();
    }
    for (const id of [
      "boards",
      "place-note",
      "place-passage",
      "place-comparison",
      "studio",
    ]) {
      element(id).hidden = true;
    }
    element("detail-title").textContent = "Canvas";
    input("board-label").value = "";
    for (const id of ["pos-x", "pos-y", "size-w", "size-h"]) {
      input(id).value = "";
    }
  }

  /** @param {Item|Comparison} [item] */
  enter(item) {
    this.incoming = item;
    showView("boards");
    this.surface.focus();
    this.refresh();
  }

  leave() {
    this.drawMode(false);
    this.reads?.abort();
    this.reader.close();
    this.stopConnecting();
    this.incoming = undefined;
  }

  /** @param {string} route @param {object} body @param {AbortSignal} [signal] */
  async post(route, body, signal = this.session.signal) {
    const response = await fetch("/api/v1" + route, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([
        signal,
        this.session.signal,
        AbortSignal.timeout(9000),
      ]),
    });
    if (response.status === 401 || response.status === 403) {
      this.session.close("Canvas access ended. Request a new editor code.");
    }
    if (!response.ok) {
      throw new Error("Unavailable");
    }
    return record(await response.json());
  }

  /** @param {object} fields @param {AbortSignal} [signal] */
  async call(fields, signal) {
    const data = await this.post(
      "/canvas",
      {
        version: 1,
        projectId: this.project,
        ...fields,
      },
      signal,
    );
    if (data.kind === "error") {
      if (data.code === "conflict") {
        throw new CanvasConflict(
          "Conflict at revision " + integer(data.currentRevision) + ".",
        );
      }
      throw new CanvasRejection("This change was rejected.");
    }
    if (data.version !== 1 || data.projectId !== this.project) {
      throw new Error("Wrong project");
    }
    return data;
  }

  /** @param {()=>Promise<void>} operation */
  run(operation) {
    if (this.busy || this.session.signal.aborted) {
      return;
    }
    this.drawMode(false);
    this.stopConnecting();
    this.busy = true;
    this.controls();
    operation()
      .catch((error) => {
        if (this.session.signal.aborted) {
          return;
        }
        const reason =
          error instanceof CanvasConflict
            ? error.message
            : "Save not confirmed.";
        status(
          this.pending
            ? reason + " Retry or save a separate copy."
            : "Cannot open canvas. Reload to try again.",
        );
      })
      .finally(() => {
        this.busy = false;
        if (!this.session.signal.aborted) {
          this.controls();
        }
      });
  }

  refresh() {
    if (this.pending) {
      return;
    }
    this.reader.close();
    this.reads?.abort();
    this.previews.clear();
    status("Opening canvases…");
    this.run(async () => {
      const options = [];
      let after = "";
      do {
        const data = await this.call({ operation: "list", after });
        const page = array(data.items);
        for (const entry of page) {
          const info = record(entry);
          const id = text(info.id);
          if (id <= after) {
            throw new Error("Invalid page");
          }
          options.push(new Option(text(info.title), id));
          after = id;
        }
        if (page.length < 100) {
          break;
        }
      } while (!this.session.signal.aborted);
      if (this.session.signal.aborted) {
        return;
      }
      const menu = select("board-list");
      menu.replaceChildren(...options);
      menu.value = this.current?.id ?? options[0]?.value ?? "";
      if (menu.value) {
        await this.open(menu.value);
      } else {
        this.paint();
        status("Create a canvas to begin.");
      }
    });
  }

  /** @param {string} id */
  load(id) {
    if (!this.pending) {
      this.run(async () => this.open(id));
    }
  }

  /** @param {string} id @param {import("./places.js").Destination} [destination] */
  async open(id, destination) {
    const { board, key } = await this.readCanvas(id);
    if (this.session.signal.aborted) {
      return;
    }
    const target = destination && destinationItem(board, destination);
    const same = this.current?.id === id;
    const changed = this.current?.revision !== board.revision;
    if (destination && (!target || (same && changed))) {
      status("The destination changed. Reload and find placements again.");
      return;
    }
    // Preserve selection, camera and undo history only for an unchanged board.
    if (!same || changed) {
      this.activate(board, key);
    }
    if (target) {
      this.centerPlacement(board.data, target);
    }
    this.paint();
    this.fetchPreviews();
    this.saved();
    if (target) {
      this.node(target.id)?.focus({ preventScroll: true });
    }
  }

  /** @param {string} id */
  async readCanvas(id) {
    const [data, key] = await Promise.all([
      this.call({ operation: "load", id, revision: 0 }),
      this.viewAddress(id),
    ]);
    if (data.id !== id || data.kind !== "canvas") {
      throw new Error("Wrong canvas");
    }
    const board = {
      id,
      data: readBoard(data.document, this.project),
      revision: integer(data.revision),
    };
    return { board, key };
  }

  /** @param {Snapshot} board @param {string} key */
  activate(board, key) {
    const { id } = board;
    this.reader.close();
    this.current = board;
    this.updateMenu(board);
    this.selected = this.connecting = "";
    this.details = undefined;
    this.updateDetails();
    this.past = [];
    this.future = [];
    const sections = new Set(
      this.current.data.items
        .filter((i) => i.kind === "section")
        .map((i) => i.id),
    );
    this.folded = new Set(
      [...(this.folds.get(id) ?? [])].filter((key) => sections.has(key)),
    );
    this.folds.set(id, this.folded);
    this.startView(id, key);
    this.previews.clear();
  }

  /** @param {Board} board @param {Item} item */
  centerPlacement(board, item) {
    this.expandParents(board, [item.id]);
    this.selected = item.id;
    // Measure the usable width after the selection opens its details.
    this.updateDetails();
    this.camera = fit(
      { title: board.title, items: [item], edges: [] },
      this.surface.clientWidth,
      this.surface.clientHeight,
      [],
    );
  }

  /** @param {Snapshot} next */
  updateMenu(next) {
    const menu = select("board-list");
    const option = Array.from(menu.options).find((o) => o.value === next.id);
    if (option) {
      option.text = next.data.title;
    } else {
      menu.add(new Option(next.data.title, next.id));
    }
    menu.value = next.id;
  }

  saved() {
    if (this.current) {
      status("Saved · Revision " + this.current.revision);
    }
  }

  create() {
    ask("New canvas", "", (title) =>
      this.commit(
        { id: uid(), revision: 0, data: { title, items: [], edges: [] } },
        "new",
      ),
    );
  }

  rename() {
    const snap = this.current;
    if (snap) {
      ask("Rename canvas", snap.data.title, (title) =>
        this.change((data) => {
          data.title = title;
        }),
      );
    }
  }

  /** @param {(board:Board)=>void} edit */
  change(edit) {
    if (this.blocked() || !this.current) {
      return;
    }
    const data = structuredClone(this.current.data);
    edit(data);
    this.commit({ ...this.current, data }, "edit");
  }

  /** @param {Snapshot} next @param {string} action */
  commit(next, action) {
    if (this.pending || this.busy) {
      return;
    }
    this.pending = { next, action, key: uid() };
    this.retry();
  }

  retry() {
    const edit = this.pending;
    if (!edit || this.busy) {
      return;
    }
    const { next, key, action } = edit;
    status("Saving…");
    this.run(async () => {
      const result = await this.call({
        operation: "save",
        id: next.id,
        expectedRevision: next.revision,
        key,
        document: next.data,
      });
      if (this.session.signal.aborted) {
        return;
      }
      if (
        result.kind !== "canvas" ||
        result.id !== next.id ||
        result.revision !== next.revision + 1
      ) {
        throw new Error("Invalid revision");
      }
      const viewKey = action === "new" ? await this.viewAddress(next.id) : "";
      if (this.session.signal.aborted) {
        return;
      }
      if (action === "comparison" && next.data.items[0]) {
        this.centerPlacement(next.data, next.data.items[0]);
      }
      this.track(action);
      this.current = { ...next, revision: next.revision + 1 };
      this.pending = undefined;
      this.connecting = "";
      if (action === "new") {
        this.folded = new Set();
        this.reader.close();
        this.folds.set(next.id, this.folded);
        this.startView(next.id, viewKey);
        this.selected = "";
      }
      this.updateMenu(next);
      const retained = new Set(next.data.items.map((i) => i.id));
      this.reader.retain(retained);
      for (const id of this.previews.keys()) {
        if (!retained.has(id)) {
          this.previews.delete(id);
        }
      }
      this.paint();
      this.fetchPreviews();
      this.saved();
    });
  }

  saveCopy() {
    if (!this.pending || this.busy) {
      return;
    }
    const data = this.pending.next.data;
    this.pending = undefined;
    this.commit({ id: uid(), revision: 0, data }, "new");
  }

  discard() {
    if (this.busy) {
      return;
    }
    this.pending = undefined;
    this.refresh();
  }

  /** @param {string} action */
  track(action) {
    if (action === "new" || !this.current) {
      this.past = [];
      this.future = [];
      return;
    }
    if (action === "undo") {
      this.past.pop();
      this.future.push(this.current.data);
      return;
    }
    if (action === "redo") {
      this.future.pop();
    } else {
      this.future = [];
    }
    this.past.push(this.current.data);
    if (this.past.length > 40) {
      this.past.shift();
    }
  }

  /** @param {string} action */
  history(action) {
    const data = (action === "undo" ? this.past : this.future).at(-1);
    if (data && this.current && !this.blocked()) {
      this.commit({ ...this.current, data }, action);
    }
  }

  blocked() {
    return this.busy || Boolean(this.pending) || Boolean(this.drag);
  }

  /** @param {boolean} locked */
  lockNavigation(locked) {
    for (const id of ["back", "explore", "close"]) {
      button(id).disabled = locked;
    }
  }

  controls() {
    const disabled = this.blocked();
    this.lockNavigation(disabled);
    select("sketch-tool").disabled =
      disabled || !this.current || this.current.data.items.length >= 512;
    for (const id of ["new-board", "reload-board"]) {
      button(id).disabled = disabled;
    }
    const menu = select("board-list");
    menu.disabled = disabled || !menu.length;
    if (!this.busy && this.current) {
      menu.value = this.current.id;
    }
    for (const id of [
      "rename-board",
      "add-text",
      "add-section",
      "draw-frame",
      "connect",
    ]) {
      button(id).disabled = disabled || !this.current;
    }
    button("connect").setAttribute(
      "aria-pressed",
      String(Boolean(this.connecting)),
    );
    button("undo").disabled = disabled || !this.past.length;
    button("redo").disabled = disabled || !this.future.length;
    element("recovery").hidden = !this.pending || this.busy;
    this.updateDetails();
    if (this.pending && !this.busy) {
      this.reader.close();
      element("properties").scrollTop = 0;
    }
    button("reveal-ends").disabled = disabled;
    element("layers").inert = disabled;
    element("relationships").inert = disabled;
    element("geometry").inert = element("local-actions").inert = disabled;
    this.placementControl();
  }

  placementControl() {
    const place = button("drop-item");
    place.hidden = !this.incoming;
    place.textContent =
      this.incoming && "left" in this.incoming
        ? "Place both here"
        : "Place here";
    place.disabled = this.blocked() || !this.current;
  }

  /** @param {string} kind @param {{text?:string,noteId?:string,locator?:Locator}} properties @returns {Item} */
  card(kind, properties) {
    const section = kind === "section";
    return {
      id: uid(),
      kind,
      x: 0,
      y: 0,
      width: section ? 420 : 236,
      height: section ? 290 : 138,
      ...properties,
    };
  }

  /** @param {string} kind */
  insert(kind) {
    ask(
      kind === "text" ? "Canvas text" : "Section name",
      "",
      (value) => this.add(this.card(kind, { text: value })),
      4096,
    );
  }

  /** @param {Comparison} pair @param {string} title */
  placeComparison(pair, title) {
    if (!this.current || this.blocked() || this.incoming !== pair) {
      return;
    }
    const board = this.current.data;
    if (board.items.length > 509) {
      status(
        "A comparison needs space for a section and two passages. Choose another canvas or remove items.",
      );
      return;
    }
    const frame = {
      ...this.card("section", { text: title }),
      width: 660,
      height: 264,
    };
    const center = worldPoint(this.camera, this.center());
    if (!placeNear(board, frame, center, true)) {
      status("No free space nearby. Pan to an empty area and try again.");
      return;
    }
    const items = [pair.left, pair.right].map((locator, index) => ({
      ...this.card("passage", { locator }),
      parent: frame.id,
      x: frame.x + 24 + index * 320,
      y: frame.y + 56,
      width: 292,
      height: 184,
    }));
    this.incoming = undefined;
    this.selected = frame.id;
    const data = { ...board, items: [frame, ...board.items, ...items] };
    this.commit({ ...this.current, data }, "comparison");
  }

  /** @param {Item} item */
  add(item) {
    const center = worldPoint(this.camera, this.center());
    this.change((board) => {
      placeNear(board, item, center);
      if (item.kind === "section") {
        board.items.unshift(item);
      } else {
        board.items.push(item);
      }
      this.selected = item.id;
    });
  }

  /** @param {boolean} active */
  drawMode(active) {
    this.sketch.clear();
    select("sketch-tool").value = "";
    if (this.drawing && !active && !this.blocked()) {
      this.saved();
    }
    this.drawing = active;
    this.surface.classList.toggle("drawing", active);
    button("draw-frame").setAttribute("aria-pressed", String(active));
    if (active) {
      this.stopConnecting();
      this.controls();
      status("Drag around whole items to group them. Escape cancels.");
      this.surface.focus();
    }
  }

  toggleFold() {
    const item = this.item();
    if (!item || item.kind !== "section" || this.blocked()) {
      return;
    }
    if (!this.folded.delete(item.id)) {
      this.folded.add(item.id);
    }
    this.refreshView();
    this.node(item.id)?.focus({ preventScroll: true });
  }

  reveal() {
    const edge = this.edge();
    if (!edge || !this.current || this.blocked()) {
      return;
    }
    this.expandParents(this.current.data, [edge.from, edge.to]);
    this.refreshView();
    this.fit();
    this.node(edge.id)?.focus({ preventScroll: true });
  }

  /** @param {Board} board @param {string[]} ids */
  expandParents(board, ids) {
    const parents = new Map(board.items.map((i) => [i.id, i.parent]));
    for (const id of ids) {
      let parent = parents.get(id);
      for (let remaining = parents.size; parent && remaining > 0; remaining--) {
        this.folded.delete(parent);
        parent = parents.get(parent);
      }
    }
  }

  refreshView() {
    this.drawMode(false);
    this.stopConnecting();
    this.paint();
    this.controls();
    this.fetchPreviews();
    this.saved();
  }

  wrap() {
    if (!this.current) {
      return;
    }
    const frame = wrapFrame(this.current.data, this.selection);
    if (!frame) {
      status("Select items with the same parent that fit in a section.");
      return;
    }
    this.nameFrame(frame);
  }

  /** @param {NonNullable<ReturnType<typeof wrapFrame>>} frame */
  nameFrame(frame) {
    const count = frame.ids.size;
    ask(
      "Name section · " +
        count +
        (count === 1 ? " direct member" : " direct members"),
      "",
      (text) => {
        this.change((board) => {
          const item = { ...this.card("section", { text }), ...frame.bounds };
          insertFrame(board, item, frame.ids);
          this.selected = item.id;
        });
      },
      4096,
    );
  }

  connect() {
    this.drawMode(false);
    if (this.connecting) {
      this.stopConnecting();
      this.saved();
    } else {
      this.connecting = this.item()?.id ?? "?";
      status(
        this.connecting === "?"
          ? "Select the start item."
          : "Select the destination. Escape cancels.",
      );
    }
    this.controls();
  }

  stopConnecting() {
    this.connecting = "";
    this.replacement = undefined;
  }

  /** @param {"from"|"to"} end */
  reconnect(end) {
    const edge = this.edge();
    if (!edge) {
      return;
    }
    this.drawMode(false);
    this.replacement = { id: edge.id, end };
    this.connecting = end === "from" ? edge.to : edge.from;
    status(
      end === "from"
        ? "Select a new start. Escape cancels."
        : "Select a new end. Escape cancels.",
    );
    this.controls();
    this.surface.focus();
  }

  /** @param {string} id */
  choose(id) {
    if (this.blocked() || !this.current) {
      return;
    }
    if (this.connecting) {
      if (this.current.data.items.some((i) => i.id === id)) {
        this.endpoint(id);
      }
      return;
    }
    this.selected = id;
    this.decorate();
    this.inspect();
  }

  /** @param {string} id */
  endpoint(id) {
    if (this.connecting === "?") {
      this.connecting = this.selected = id;
      this.decorate();
      this.inspect();
      status("Select the destination.");
      return;
    }
    if (this.connecting === id) {
      status("Choose a different item for the other end.");
      return;
    }
    const change = this.replacement;
    const from = this.connecting;
    this.stopConnecting();
    this.controls();
    this.saved();
    if (change) {
      const edge = this.current?.data.edges.find((e) => e.id === change.id);
      if (edge && edge[change.end] !== id) {
        this.change((board) => {
          const line = board.edges.find((e) => e.id === change.id);
          if (line) {
            line[change.end] = id;
          }
        });
      }
      return;
    }
    this.link(from, id);
  }

  /** @param {string} from @param {string} to */
  link(from, to) {
    ask("Connection label", "", (label) =>
      this.change((board) => {
        const line = { id: uid(), from, to, label };
        board.edges.push(line);
        this.selected = line.id;
      }),
    );
  }

  /** @param {string} id */
  toggle(id) {
    if (this.edge()) {
      this.selection.clear();
    }
    if (!this.selection.delete(id)) {
      this.selection.add(id);
    }
    this.decorate();
    this.inspect();
  }

  /** @param {boolean} front */
  stack(front) {
    const data = this.current?.data;
    if (!data || this.blocked()) {
      return;
    }
    const items = stackCards(data, this.selection, front);
    if (items.some((item, n) => item !== data.items[n])) {
      this.change((board) => {
        board.items = items;
      });
    }
  }

  item() {
    return this.current?.data.items.find((i) => i.id === this.selected);
  }
  edge() {
    return this.current?.data.edges.find((e) => e.id === this.selected);
  }

  editLabel() {
    const initial = this.item()?.text ?? this.edge()?.label ?? "";
    ask(
      this.edge() ? "Connection label" : "Edit text",
      initial,
      (value) =>
        this.change((board) => {
          const line = board.edges.find((e) => e.id === this.selected);
          const item = board.items.find((i) => i.id === this.selected);
          if (line) {
            line.label = value;
          }
          if (item) {
            item.text = value;
          }
        }),
      this.edge() ? 256 : 4096,
    );
  }

  reverse() {
    this.change((board) => {
      const line = board.edges.find((e) => e.id === this.selected);
      if (line) {
        [line.from, line.to] = [line.to, line.from];
      }
    });
  }

  remove() {
    if (!this.selection.size) {
      return;
    }
    this.change((board) => {
      for (const id of this.selection) {
        removePlacement(board, id);
      }
      this.selected = "";
    });
  }

  applyGeometry() {
    const id = this.selected;
    this.change((board) => {
      const i = board.items.find((p) => p.id === id);
      if (!i) {
        return;
      }
      moveGroup(
        board,
        id,
        input("pos-x").valueAsNumber - i.x,
        input("pos-y").valueAsNumber - i.y,
      );
      i.width = input("size-w").valueAsNumber;
      i.height = input("size-h").valueAsNumber;
      const parent = select("parent").value;
      if (parent) {
        i.parent = parent;
      } else {
        delete i.parent;
      }
    });
  }

  /** @param {string} id */
  async viewAddress(id) {
    try {
      const data = new TextEncoder().encode(JSON.stringify([this.project, id]));
      const digest = await crypto.subtle.digest("SHA-256", data);
      return (
        "doodle.view.v1." +
        Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("")
      );
    } catch {
      return "";
    }
  }

  resetView() {
    this.viewKey = "";
    const toggle = input("remember-view");
    toggle.checked = false;
    toggle.disabled = true;
    element("view-warning").textContent = "";
  }

  /** @param {string} id @param {string} key */
  startView(id, key) {
    this.resetView();
    this.camera = this.cameras.get(id) ?? this.frame();
    if (!key) {
      return;
    }
    try {
      const value = localStorage.getItem(key);
      this.viewKey = key;
      const toggle = input("remember-view");
      toggle.disabled = false;
      toggle.checked = value !== null;
      if (value !== null && !this.cameras.has(id)) {
        this.camera = restoreView(value, this.center());
      }
    } catch {
      element("view-warning").textContent = "Saved view unavailable.";
    }
  }

  persistView(toggleChanged = false) {
    const toggle = input("remember-view");
    if (!this.viewKey || (!toggleChanged && !toggle.checked)) {
      return;
    }
    try {
      if (!toggleChanged && localStorage.getItem(this.viewKey) === null) {
        toggle.checked = false;
        return;
      }
      if (toggle.checked) {
        const center = worldPoint(this.camera, this.center());
        localStorage.setItem(
          this.viewKey,
          JSON.stringify({ ...center, zoom: this.camera.zoom }),
        );
      } else {
        localStorage.removeItem(this.viewKey);
      }
      element("view-warning").textContent = "";
    } catch {
      if (toggleChanged) {
        toggle.checked = !toggle.checked;
      }
      element("view-warning").textContent = "Could not update browser storage.";
    }
  }

  center() {
    return {
      x: this.surface.clientWidth / 2,
      y: this.surface.clientHeight / 2,
    };
  }
  frame() {
    const visible =
      this.current && foldedView(this.current.data, this.folded).board;
    return visible
      ? fit(
          visible,
          this.surface.clientWidth,
          this.surface.clientHeight,
          labelPositions(visible),
        )
      : { x: 0, y: 0, zoom: 1 };
  }
  fit() {
    if (this.sketch.active || this.drag) {
      return;
    }
    this.camera = this.frame();
    this.transform();
    this.persistView();
  }

  /** @param {number} scale @param {Point} [anchor] */
  zoom(scale, anchor = this.center()) {
    if (this.drag || this.sketch.active) {
      return;
    }
    this.camera = zoomAt(this.camera, anchor, scale);
    this.transform();
    this.persistView();
  }

  transform() {
    const { x, y, zoom } = this.camera;
    this.placeGrip(this.item());
    this.world.style.transform =
      "translate(" + x + "px," + y + "px) scale(" + zoom + ")";
    this.surface.style.backgroundPosition = x + "px " + y + "px";
    this.surface.style.backgroundSize =
      Math.max(8, 24 * zoom) + "px " + Math.max(8, 24 * zoom) + "px";
    button("scale").textContent = Number((zoom * 100).toFixed(2)) + "%";
    if (this.current) {
      this.cameras.set(this.current.id, this.camera);
    }
  }

  paint() {
    const source = this.current?.data;
    this.view = source && foldedView(source, this.folded);
    const board = this.view?.board;
    element("empty-board").hidden = Boolean(board?.items.length);
    element("empty-board").textContent = board
      ? "Draw, add text or place material from the reader."
      : "Choose New canvas to start a board.";
    element("board-count").textContent = board
      ? board.items.length +
        (board.items.length === 1 ? " item · " : " items · ") +
        board.edges.length +
        (board.edges.length === 1 ? " connection" : " connections")
      : "";
    if (board) {
      const ids = new Set(
        [...board.items, ...board.edges].map((item) => item.id),
      );
      for (const id of this.selection) {
        if (!ids.has(id)) {
          this.selection.delete(id);
        }
      }
    }
    if (this.view?.hidden.size) {
      element("board-count").textContent +=
        " · " + this.view.hidden.size + " hidden";
    }
    this.render(board);
    this.inspect();
    this.transform();
  }

  /** @param {Board|undefined} board */
  render(board) {
    const active = document.activeElement;
    const focus =
      active instanceof HTMLElement && this.world.contains(active)
        ? active.dataset.key
        : undefined;
    this.world.replaceChildren();
    this.nodes.clear();
    if (!board) {
      return;
    }
    const items = new Map(board.items.map((i) => [i.id, i]));
    for (const i of board.items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "placement " + i.kind;
      card.dataset.key = i.id;
      card.style.left = i.x + "px";
      card.style.top = i.y + "px";
      card.style.width = i.width + "px";
      card.style.height = i.height + "px";
      this.content(card, i);
      this.world.append(card);
      this.nodes.set(i.id, card);
    }
    for (const edge of board.edges) {
      const from = items.get(edge.from);
      const to = items.get(edge.to);
      if (from && to) {
        this.line(from, to, edge);
      }
    }
    this.decorate();
    if (focus) {
      this.node(focus)?.focus({ preventScroll: true });
    }
  }

  /** @param {string} id */
  node(id) {
    return this.nodes.get(id);
  }

  /** @param {HTMLButtonElement} card @param {Item} item */
  content(card, item) {
    if (item.kind === "section") {
      const folded = this.folded.has(item.id);
      card.setAttribute("aria-expanded", String(!folded));
      if (folded) {
        const count = this.view?.counts.get(item.id) ?? 0;
        const name = document.createElement("span");
        name.textContent = item.text ?? "Section";
        const badge = document.createElement("small");
        badge.textContent = count + " hidden";
        card.replaceChildren(name, badge);
        return;
      }
    }
    if (item.shape || item.points) {
      renderInk(card, item);
      return;
    }
    const preview = this.previews.get(item.id);
    const heading = document.createElement("strong");
    const body = document.createElement("span");
    heading.textContent =
      preview?.heading ??
      {
        section: "Section",
        text: "Text",
        passage: "Original",
        note: "Shared note",
      }[item.kind] ??
      "";
    body.textContent = item.text ?? preview?.body.slice(0, 240) ?? "Loading…";
    card.replaceChildren(heading, body);
  }

  /** @param {Item} a @param {Item} b @param {import("./board.js").Edge} edge */
  line(a, b, edge) {
    const line = document.createElement("div");
    line.className = "connector";
    const label = document.createElement("button");
    label.type = "button";
    label.className = "edge";
    label.dataset.key = edge.id;
    label.textContent = edge.label || "Connection";
    label.title = label.textContent;
    if (this.view?.redirected.has(edge.id)) {
      label.classList.add("redirected");
      label.setAttribute(
        "aria-description",
        "Endpoint inside a collapsed section. Show endpoints to edit.",
      );
    } else {
      label.setAttribute("aria-description", describeEnds(a, b));
    }
    positionLine(a, b, line, label);
    this.world.append(line, label);
    this.nodes.set(edge.id, label);
  }

  // Keep the focused DOM node and the previews mounted throughout a drag.
  /** @param {Board} board @param {Set<string>} moved */
  reposition(board, moved) {
    const visible = foldedView(board, this.folded).board;
    const items = new Map(visible.items.map((i) => [i.id, i]));
    for (const id of moved) {
      const card = this.node(id);
      const item = items.get(id);
      if (card && item) {
        card.style.left = item.x + "px";
        card.style.top = item.y + "px";
      }
    }
    for (const edge of visible.edges) {
      if (!moved.has(edge.from) && !moved.has(edge.to)) {
        continue;
      }
      const label = this.node(edge.id);
      const line = label?.previousElementSibling;
      const from = items.get(edge.from);
      const to = items.get(edge.to);
      if (label && line instanceof HTMLElement && from && to) {
        positionLine(from, to, line, label);
      }
    }
  }

  /** @param {Item|undefined} item */
  placeGrip(item) {
    const grip = element("grip");
    const folded = item?.kind === "section" && this.folded.has(item.id);
    grip.hidden = !item || folded;
    if (item && folded) {
      item = compact(item);
    }
    const port = element("port");
    port.hidden = !item;
    if (item) {
      const { x, y, zoom } = this.camera;
      port.style.left = x + (item.x + item.width) * zoom + "px";
      port.style.top = y + (item.y + item.height / 2) * zoom + "px";
      grip.style.left = x + (item.x + item.width) * zoom + "px";
      grip.style.top = y + (item.y + item.height) * zoom + "px";
    }
  }

  decorate() {
    const item = this.item();
    this.placeGrip(item);
    const group =
      this.current && item?.kind === "section"
        ? descendants(this.current.data, item.id)
        : new Set();
    for (const node of this.world.querySelectorAll("button")) {
      node.classList.toggle(
        "member",
        group.has(node.dataset.key) && node.dataset.key !== item?.id,
      );
      node.setAttribute(
        "aria-pressed",
        String(this.selection.has(node.dataset.key ?? "")),
      );
    }
  }

  updateDetails() {
    const recovering = !element("recovery").hidden;
    const visible = recovering || (this.details ?? this.selection.size > 0);
    const toggle = button("toggle-details");
    toggle.disabled = recovering || this.blocked();
    toggle.setAttribute("aria-expanded", String(visible));
    element("properties").hidden = !visible;
  }

  inspect() {
    this.updateDetails();
    const i = this.item();
    const edge = this.edge();
    const many = this.selection.size > 1;
    element("target").replaceChildren();
    this.describe(i, edge, many);
    button("find-places").hidden = button("read-beside").hidden = !(
      i?.locator || i?.noteId
    );
    button("remove").textContent = edge ? "Remove line" : "Remove";
    this.links.show(
      this.current,
      i,
      edge,
      this.previews,
      this.view?.redirected.has(this.selected) ?? false,
    );
    element("layers").hidden = !this.current?.data.items.some(
      (it) => it.kind !== "section" && this.selection.has(it.id),
    );
    this.sectionActions(i, many, Boolean(edge));
    button("wrap").hidden = Boolean(edge);
    button("new-start").hidden =
      button("new-end").hidden =
      button("reverse").hidden =
        !edge;
    button("edit-label").hidden = many || Boolean(i && !i.text);
  }

  /** @param {Item|undefined} item @param {boolean} many @param {boolean} edge */
  sectionActions(item, many, edge) {
    const redirected = this.view?.redirected.has(this.selected) ?? false;
    button("reveal-ends").hidden = !redirected;
    element("local-actions").hidden = redirected || (!item && !edge && !many);
    const folded = item?.kind === "section" && this.folded.has(item.id);
    const toggle = button("fold-section");
    toggle.hidden = item?.kind !== "section";
    toggle.textContent = folded ? "Expand" : "Collapse";
    element("geometry").hidden = !item || folded;
  }

  /** @param {Item|undefined} i @param {import("./board.js").Edge|undefined} edge @param {boolean} many */
  describe(i, edge, many) {
    element("detail-title").textContent = edge
      ? "Local connection"
      : i
        ? i.kind[0]?.toUpperCase() + i.kind.slice(1)
        : "Canvas";
    const detail = element("detail");
    if (edge) {
      const ends = this.node(edge.id)?.getAttribute("aria-description");
      detail.textContent =
        (edge.label || "Connection") +
        " · Local to this canvas. Removing the line keeps project relationships.";
      if (ends) {
        const direction = document.createElement("strong");
        direction.textContent = ends;
        element("target").append(direction);
      }
      return;
    }
    if (many) {
      element("detail-title").textContent = this.selection.size + " selected";
      detail.textContent =
        "Drag a selected item or use arrow keys to move the selection. Removing placements also removes their lines. Shared records stay in the project.";
      return;
    }
    if (!i || !this.current) {
      detail.textContent =
        "Shift-click items or Shift-drag a box to select several. Drag empty space to pan. Use the wheel to zoom.";
      return;
    }
    detail.textContent = this.itemDescription(i);
    this.geometry(this.current.data, i);
    this.showTarget(i);
  }

  /** @param {Item} i */
  itemDescription(i) {
    if (i.shape) {
      return "Shape · " + i.shape;
    }
    if (i.points) {
      return "Freehand stroke · " + i.points.length + " points";
    }
    if (i.kind === "section" && this.folded.has(i.id)) {
      return "Only this view is collapsed. Moving the section moves all hidden members. Removing the section keeps them.";
    }
    return i.kind === "section"
      ? "Moving a section moves its members. Removing it keeps them."
      : (i.text ?? "Removing this placement keeps the project record.");
  }

  /** @param {Board} board @param {Item} i */
  geometry(board, i) {
    input("pos-x").value = String(i.x);
    input("pos-y").value = String(i.y);
    input("size-w").value = String(i.width);
    input("size-h").value = String(i.height);
    const menu = select("parent");
    menu.replaceChildren(new Option("No section", ""));
    const members = descendants(board, i.id);
    for (const frame of board.items) {
      if (
        frame.kind === "section" &&
        !members.has(frame.id) &&
        !this.view?.hidden.has(frame.id) &&
        !this.folded.has(frame.id)
      ) {
        menu.add(new Option(frame.text, frame.id));
      }
    }
    menu.value = i.parent ?? "";
  }

  /** @param {Item} i */
  showTarget(i) {
    const preview = this.previews.get(i.id);
    if (!preview) {
      return;
    }
    const label = document.createElement("strong");
    label.textContent = preview.heading;
    const body = document.createElement("p");
    body.textContent = preview.body;
    const location = document.createElement("small");
    const l = i.locator;
    location.textContent = l
      ? "Version " +
        l.versionId +
        " · Bytes " +
        l.startByte +
        "–" +
        (l.endByte - 1)
      : "Note " + i.noteId;
    element("target").replaceChildren(label, body, location);
  }

  fetchPreviews() {
    this.reads?.abort();
    this.reads = new AbortController();
    const { signal } = this.reads;
    const queue =
      this.view?.board.items.filter(
        (i) => (i.noteId || i.locator) && !this.previews.has(i.id),
      ) ?? [];
    const worker = async () => {
      while (!signal.aborted) {
        const item = queue.shift();
        if (!item) {
          return;
        }
        const preview = await this.preview(item, signal).catch(() => ({
          heading: "Unavailable",
          body: "Cannot open this target. Reload to try again.",
        }));
        if (signal.aborted) {
          return;
        }
        this.previews.set(item.id, preview);
        const node = this.node(item.id);
        if (node) {
          this.content(node, item);
        }
        if (this.selected === item.id) {
          this.showTarget(item);
        }
      }
    };
    for (let i = 0; i < 3; i++) {
      worker().catch(() => {
        if (!signal.aborted) {
          status("Some previews are unavailable.");
        }
      });
    }
  }

  /** @param {Item} i @param {AbortSignal} signal @returns {Promise<Preview>} */
  async preview(i, signal) {
    const material = await this.reader.read(i, signal);
    return { heading: material.heading, body: previewText(material.body) };
  }

  /** @param {{signal:AbortSignal}} options */
  gestures(options) {
    this.surface.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoom(
          this.camera.zoom * Math.exp(-event.deltaY * 0.0015),
          this.point(event),
        );
      },
      { ...options, passive: false },
    );
    this.surface.addEventListener("pointerdown", (e) => this.start(e), options);
    this.surface.addEventListener("pointermove", (e) => this.move(e), options);
    this.surface.addEventListener("pointerup", (e) => this.finish(e), options);
    this.surface.addEventListener(
      "pointercancel",
      (e) => this.cancel(e.pointerId),
      options,
    );
    this.surface.addEventListener(
      "lostpointercapture",
      (e) => this.cancel(e.pointerId),
      options,
    );
    this.surface.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0 && event.target instanceof Element) {
          const key = event.target.closest("button")?.dataset.key;
          if (key) {
            this.choose(key);
          }
        }
      },
      options,
    );
    this.surface.addEventListener(
      "keydown",
      (event) => this.keyboard(event),
      options,
    );
  }

  /** @param {MouseEvent} e */
  point(e) {
    const bounds = this.surface.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  }

  /** @param {PointerEvent} e */
  focusTarget(e) {
    const node =
      e.target instanceof Element ? e.target.closest("button") : null;
    (node ?? this.surface).focus({ preventScroll: true });
    return node;
  }

  /** @param {PointerEvent} e */
  start(e) {
    if (this.blocked() || !this.current || e.button !== 0 || !e.isPrimary) {
      return;
    }
    e.preventDefault();
    if (this.drawing) {
      this.capture(e, "", "box");
      return;
    }
    if (e.target === element("port") && this.item() && !this.connecting) {
      this.surface.focus();
      this.capture(e, this.selected, "wire");
      return;
    }
    if (e.target === element("grip") && this.item() && !this.connecting) {
      this.surface.focus();
      this.capture(e, this.selected, "resize");
      return;
    }
    this.selectPointer(e);
  }

  /** @param {PointerEvent} e */
  selectPointer(e) {
    const node = this.focusTarget(e);
    const id = node?.dataset.key ?? "";
    if (this.connecting || node?.classList.contains("edge")) {
      this.choose(id);
      return;
    }
    if (e.shiftKey && id) {
      this.toggle(id);
      return;
    }
    const box = e.shiftKey && !id;
    if (!box && !this.selection.has(id)) {
      this.choose(id);
    }
    this.capture(e, id, box ? "box" : id ? "move" : "pan");
  }

  /** @param {PointerEvent} e @param {string} id @param {Gesture} mode */
  capture(e, id, mode) {
    if (!this.current) {
      return;
    }
    this.surface.setPointerCapture(e.pointerId);
    this.drag = {
      pointer: e.pointerId,
      origin: this.point(e),
      camera: this.camera,
      data: this.current.data,
      id,
      moved: false,
      mode,
    };
  }

  /** @param {PointerEvent} e */
  move(e) {
    const drag = this.drag;
    if (!drag || drag.pointer !== e.pointerId || !this.current) {
      return;
    }
    const point = this.point(e);
    const x = point.x - drag.origin.x;
    const y = point.y - drag.origin.y;
    if (!drag.moved && Math.hypot(x, y) < 3) {
      return;
    }
    drag.moved = true;
    if (drag.mode === "box") {
      const rect = element("marquee");
      rect.hidden = false;
      rect.style.left = Math.min(drag.origin.x, point.x) + "px";
      rect.style.top = Math.min(drag.origin.y, point.y) + "px";
      rect.style.width = Math.abs(x) + "px";
      rect.style.height = Math.abs(y) + "px";
      return;
    }
    if (drag.mode === "wire") {
      const wire = element("wire");
      wire.hidden = false;
      segment(wire, drag.origin, point);
      this.dropTarget(e);
      return;
    }
    if (drag.mode === "resize") {
      this.resize(x / drag.camera.zoom, y / drag.camera.zoom);
      return;
    }
    if (drag.mode === "pan") {
      this.camera = {
        x: drag.camera.x + x,
        y: drag.camera.y + y,
        zoom: drag.camera.zoom,
      };
      this.transform();
      return;
    }
    const board = this.current.data;
    const moved = members(board, this.selection);
    drag.data = {
      ...board,
      items: board.items.map((i) => (moved.has(i.id) ? { ...i } : i)),
    };
    moveGroup(
      drag.data,
      drag.id,
      x / drag.camera.zoom,
      y / drag.camera.zoom,
      moved,
    );
    this.reposition(drag.data, moved);
    this.placeGrip(drag.data.items.find((i) => i.id === this.selected));
  }

  /** @param {number} dx @param {number} dy */
  resize(dx, dy) {
    const drag = this.drag;
    const source = this.item();
    if (!drag || !source || !this.current) {
      return;
    }
    const item = {
      ...source,
      width: Math.max(48, Math.min(32768, source.width + Math.round(dx))),
      height: Math.max(48, Math.min(32768, source.height + Math.round(dy))),
    };
    const board = this.current.data;
    drag.data = {
      ...board,
      items: board.items.map((i) => (i.id === item.id ? item : i)),
    };
    const card = this.node(item.id);
    if (card) {
      card.style.width = item.width + "px";
      card.style.height = item.height + "px";
    }
    this.reposition(drag.data, new Set([item.id]));
    this.placeGrip(item);
  }

  /** @param {PointerEvent} e */
  dropTarget(e) {
    this.world.querySelector(".destination")?.classList.remove("destination");
    const card = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest(".placement");
    if (
      card instanceof HTMLButtonElement &&
      this.world.contains(card) &&
      card.dataset.key !== this.selected
    ) {
      card.classList.add("destination");
      return card.dataset.key;
    }
    return undefined;
  }

  clearWire() {
    element("wire").hidden = true;
    this.world.querySelector(".destination")?.classList.remove("destination");
  }

  /** @param {PointerEvent} e */
  finish(e) {
    const drag = this.drag;
    if (!drag || drag.pointer !== e.pointerId || !this.current) {
      return;
    }
    this.move(e);
    this.drag = undefined;
    if (drag.mode === "pan" && drag.moved) {
      this.persistView();
      return;
    }
    if (drag.mode === "wire") {
      const to = this.dropTarget(e);
      this.clearWire();
      if (drag.moved && to) {
        this.link(drag.id, to);
      }
      return;
    }
    if (drag.mode === "box" && drag.moved) {
      element("marquee").hidden = true;
      const a = worldPoint(drag.camera, drag.origin);
      const b = worldPoint(drag.camera, this.point(e));
      this.finishBox(this.current.data, a, b);
      return;
    }
    if (!drag.id) {
      return;
    }
    if (drag.moved) {
      this.commit({ ...this.current, data: drag.data }, "edit");
    } else if (this.selection.size > 1) {
      this.choose(drag.id);
    }
  }

  /** @param {Board} source @param {Point} a @param {Point} b */
  finishBox(source, a, b) {
    const board = this.view?.board ?? source;
    if (this.drawing) {
      this.drawMode(false);
      this.saved();
      const frame = drawFrame(board, a, b);
      if (frame) {
        this.nameFrame(frame);
      } else {
        status("Draw a section between 48 and 32,768 units on each side.");
      }
      return;
    }
    this.selection = enclosed(board, a, b);
    this.decorate();
    this.inspect();
  }

  /** @param {number} pointer */
  cancel(pointer) {
    if (this.drag?.pointer !== pointer) {
      return;
    }
    element("marquee").hidden = true;
    this.clearWire();
    this.drawMode(false);
    this.camera = this.drag.camera;
    this.drag = undefined;
    this.paint();
    this.saved();
  }

  selectAll() {
    this.selection = new Set(this.view?.board.items.map((i) => i.id));
  }

  /** @param {KeyboardEvent} event */
  shortcut(event) {
    if (!this.current || this.connecting) {
      return false;
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === "a") {
        event.preventDefault();
        this.selectAll();
        this.decorate();
        this.inspect();
        return true;
      }
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        this.history(event.shiftKey ? "redo" : "undo");
        return true;
      }
    }
    if (
      event.shiftKey &&
      event.key === " " &&
      event.target instanceof HTMLButtonElement &&
      event.target.classList.contains("placement")
    ) {
      event.preventDefault();
      if (!event.repeat) {
        this.toggle(event.target.dataset.key ?? "");
      }
      return true;
    }
    return false;
  }

  escape() {
    this.drawMode(false);
    if (this.drag) {
      this.cancel(this.drag.pointer);
    } else if (!this.connecting && !this.blocked()) {
      this.choose("");
    }
    this.stopConnecting();
    this.controls();
    if (!this.blocked()) {
      this.saved();
    }
  }

  /** @param {KeyboardEvent} event */
  keyboard(event) {
    if (event.key === "Escape") {
      this.escape();
      return;
    }
    if (this.blocked()) {
      return;
    }
    if (this.connecting || this.shortcut(event)) {
      return;
    }
    const id =
      event.target instanceof HTMLButtonElement
        ? event.target.dataset.key
        : this.selection.values().next().value;
    if (!id) {
      return;
    }
    const step = event.shiftKey ? 40 : 8;
    const direction = new Map([
      ["ArrowLeft", [-step, 0]],
      ["ArrowRight", [step, 0]],
      ["ArrowUp", [0, -step]],
      ["ArrowDown", [0, step]],
    ]).get(event.key);
    if (direction) {
      event.preventDefault();
      if (!this.selection.has(id)) {
        this.selected = id;
      }
      if (this.item() || this.selection.size > 1) {
        this.change((board) =>
          moveGroup(
            board,
            id,
            direction[0] ?? 0,
            direction[1] ?? 0,
            members(board, this.selection),
          ),
        );
      }
    }
  }
}
