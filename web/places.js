import { array, integer, record, text } from "./board.js";
import { element } from "./reader.js";

/** @typedef {import("./board.js").Item} Item */
/** @typedef {{board:string,revision:number,placement:string,source:Item}} Destination */
/** @typedef {{id:string,title:string,revision:number,ids:string[]}} Match */
/** @typedef {(body:object,signal:AbortSignal)=>Promise<Record<string,unknown>>} Request */

// Check both the revision and the full reference before changing the
// current board. An editor can reuse a placement ID for a different card.
/** @param {{id:string,revision:number,data:import("./board.js").Board}} board @param {Destination} destination */
export function destinationItem(board, destination) {
  if (
    board.id !== destination.board ||
    board.revision !== destination.revision
  ) {
    return;
  }
  const item = board.data.items.find((i) => i.id === destination.placement);
  const source = destination.source;
  if (!item || item.kind !== source.kind) {
    return;
  }
  if (source.noteId && item.noteId === source.noteId) {
    return item;
  }
  if (source.locator && item.locator) {
    const target = record(item.locator);
    if (
      Object.entries(source.locator).every(
        ([key, value]) => target[key] === value,
      )
    ) {
      return item;
    }
  }
  return undefined;
}

/** @param {Record<string,unknown>} reply @param {string} after */
export function placementPage(reply, after) {
  const next = text(reply.next);
  const raw = array(reply.items);
  if (reply.kind !== "placements" || raw.length > 8) {
    throw new Error("Wrong page");
  }
  /** @type {Match[]} */ const items = [];
  let previous = after;
  for (const entry of raw) {
    const row = record(entry);
    const id = text(row.id);
    const revision = integer(row.revision);
    const ids = array(row.placementIds).map(text);
    if (
      id <= previous ||
      revision < 1 ||
      ids.length < 1 ||
      ids.length > 512 ||
      ids.includes("") ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error("Invalid placement group");
    }
    items.push({ id, title: text(row.title), revision, ids });
    previous = id;
  }
  if (next && (next <= after || next < previous)) {
    throw new Error("Invalid cursor");
  }
  return { next, items };
}

/** @param {string} id */
function button(id) {
  const node = element(id);
  if (!(node instanceof HTMLButtonElement)) {
    throw new Error("Missing placement control");
  }
  return node;
}

export class PlacementFinder {
  message = element("places-message");
  list = element("places-list");
  next = button("places-next");
  previous = button("places-previous");
  /** @type {Item|undefined} */ source;
  /** @type {AbortController|undefined} */ request;
  cursors = [""];
  index = 0;
  current = "";

  /** @param {AbortSignal} signal @param {Request} call @param {(target:Destination)=>void} jump */
  constructor(signal, call, jump) {
    const dialog = element("places");
    if (!(dialog instanceof HTMLDialogElement)) {
      throw new Error("Missing placement dialog");
    }
    this.dialog = dialog;
    this.call = call;
    this.jump = jump;
    const options = { signal };
    this.previous.addEventListener(
      "click",
      () => this.load(this.index - 1),
      options,
    );
    this.next.addEventListener(
      "click",
      () => this.load(this.index + 1),
      options,
    );
    button("places-close").addEventListener(
      "click",
      () => this.close(),
      options,
    );
    this.dialog.addEventListener("cancel", () => this.close(), options);
    signal.addEventListener("abort", () => this.close(), { once: true });
  }

  close() {
    this.request?.abort();
    this.dialog.close();
    this.list.replaceChildren();
    this.message.textContent = "";
    this.source = undefined;
    this.current = "";
    this.cursors = [""];
    this.index = 0;
  }

  /** @param {Item} source @param {string} board */
  show(source, board) {
    this.source = source;
    this.current = board;
    element("places-title").textContent = source.locator
      ? "Placements of this exact passage"
      : "Placements of this shared note";
    this.dialog.showModal();
    this.load(0);
  }

  /** @param {number} index */
  load(index) {
    const after = this.cursors[index];
    const source = this.source;
    if (after === undefined || !source) {
      return;
    }
    this.request?.abort();
    this.request = new AbortController();
    const { signal } = this.request;
    this.previous.disabled = this.next.disabled = true;
    this.list.replaceChildren();
    this.message.textContent = "Checking canvases…";
    const target = source.locator
      ? { locator: source.locator }
      : { noteId: source.noteId };
    this.call({ operation: "placements", ...target, after }, signal)
      .then((reply) => {
        if (signal.aborted) {
          return;
        }
        const page = placementPage(reply, after);
        const rows = page.items.map((group) => this.row(group, source));
        this.list.replaceChildren(...rows);
        this.list.scrollTop = 0;
        this.index = index;
        this.cursors.length = index + 1;
        if (page.next) {
          this.cursors.push(page.next);
        }
        this.previous.disabled = index === 0;
        this.next.disabled = !page.next;
        const count = page.items.reduce(
          (sum, item) => sum + item.ids.length,
          0,
        );
        this.message.textContent =
          "Page " +
          (index + 1) +
          " · " +
          count +
          (count === 1 ? " placement" : " placements") +
          (page.next ? " · More canvases to check" : " · Last page");
        const first = this.list.querySelector("select");
        if (first) {
          first.focus();
        } else if (page.next) {
          this.next.focus();
        } else {
          button("places-close").focus();
        }
      })
      .catch(() => {
        if (signal.aborted) {
          return;
        }
        this.previous.disabled = this.index === 0;
        this.next.disabled = !this.cursors[this.index + 1];
        this.message.textContent =
          "Cannot check these canvases. Close and try again.";
      });
  }

  /** @param {Match} group @param {Item} source */
  row(group, source) {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent =
      group.title + (group.id === this.current ? " · Current canvas" : "");
    const info = document.createElement("small");
    info.textContent = group.id + " · Revision " + group.revision;
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Placement on " + group.title);
    for (const [index, id] of group.ids.entries()) {
      const current = group.id === this.current && id === source.id;
      const label =
        index +
        1 +
        " of " +
        group.ids.length +
        " · " +
        id +
        (current ? " · Selected" : "");
      select.add(new Option(label, id, false, current));
    }
    const show = document.createElement("button");
    show.textContent = "Show on canvas";
    show.addEventListener("click", () => {
      const placement = select.value;
      this.close();
      this.jump({
        board: group.id,
        revision: group.revision,
        placement,
        source,
      });
    });
    row.append(title, info, select, show);
    return row;
  }
}
