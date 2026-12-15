import {
  CanvasRejection,
  CanvasConflict,
  array,
  record,
  text,
} from "./board.js";
import { element, input } from "./reader.js";

/** @typedef {import("./board.js").Item} Item */
/** @typedef {import("./board.js").Edge} Edge */
/** @typedef {{id:string,revision:number,data:import("./board.js").Board}} Snapshot */
/** @typedef {{id:string,expectedRevision:number,edgeId:string,fromId:string,toId:string,key:string}} Proposal */
/** @typedef {Map<string,{heading:string,body:string}>} Previews */
/** @typedef {(fields:object)=>Promise<Record<string,unknown>>} Request */

/** @param {Item|undefined} item */
function identity(item) {
  return item?.noteId ?? item?.locator?.id;
}

/** @param {Item} item @param {Previews} previews */
function description(item, previews) {
  const preview = previews.get(item.id);
  const label = item.locator ? "Whole source" : "Note";
  const excerpt = item.locator ? preview?.heading : preview?.body;
  return (
    label +
    " · " +
    identity(item) +
    (excerpt ? " — " + excerpt.slice(0, 120) : "")
  );
}

/** @param {string} id */
function button(id) {
  const node = element(id);
  if (!(node instanceof HTMLButtonElement)) {
    throw new Error("Missing relationship control");
  }
  return node;
}

function dialog() {
  const node = element("link-dialog");
  if (!(node instanceof HTMLDialogElement)) {
    throw new Error("Missing relationship dialog");
  }
  return node;
}

/** @param {unknown} value @param {string} target */
function readLink(value, target) {
  const row = record(value);
  if (row.toId !== target) {
    throw new Error("Wrong target");
  }
  return {
    id: text(row.id),
    fromId: text(row.fromId),
    predicate: text(row.predicate),
  };
}

/** @param {HTMLElement} panel @param {string} target @param {Request} call */
function incoming(panel, target, call) {
  const list = document.createElement("ul");
  const state = document.createElement("p");
  state.role = "status";
  const more = document.createElement("button");
  more.textContent = "Show backlinks";
  panel.append(list, state, more);
  let after = "";
  const load = async () => {
    more.disabled = true;
    state.textContent = "Loading backlinks…";
    const data = await call({ operation: "backlinks", id: target, after });
    if (!more.isConnected) {
      return;
    }
    if (data.kind !== "backlinks" || data.id !== target) {
      throw new Error("Wrong record");
    }
    const page = array(data.items).map((value) => readLink(value, target));
    const fragment = document.createDocumentFragment();
    let previous = after;
    for (const row of page) {
      if (row.id <= previous) {
        throw new Error("Invalid page");
      }
      const item = document.createElement("li");
      item.textContent = row.predicate + " · From " + row.fromId;
      fragment.append(item);
      previous = row.id;
    }
    list.append(fragment);
    after = previous;
    state.textContent = after
      ? "Incoming relationships · " + list.childElementCount
      : "No incoming relationships.";
    more.textContent = "Load more backlinks";
    more.hidden = page.length < 100;
  };
  more.addEventListener("click", () => {
    load()
      .catch(() => {
        state.textContent = "Could not read backlinks. Try again.";
      })
      .finally(() => {
        more.disabled = false;
      });
  });
}

export class Relationships {
  panel = element("relationships");
  field = input("predicate");
  save = button("save-link");
  cancel = button("cancel-link");
  modal = dialog();
  /** @type {Proposal|undefined} */ proposal;
  /** @param {boolean} allowed @param {AbortSignal} signal @param {Request} call */
  constructor(allowed, signal, call) {
    this.allowed = allowed;
    this.call = call;
    this.signal = signal;
    const options = { signal };
    this.cancel.addEventListener("click", () => this.modal.close(), options);
    this.modal.addEventListener(
      "cancel",
      (e) => {
        if (this.cancel.disabled) {
          e.preventDefault();
        }
      },
      options,
    );
    this.modal.addEventListener("close", () => this.reset(), options);
    this.field.addEventListener(
      "input",
      () => this.field.setCustomValidity(""),
      options,
    );
    element("link-form").addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        this.submit().catch((error) => this.failed(error));
      },
      options,
    );
  }

  reset() {
    this.proposal = undefined;
    this.field.value = "";
    this.field.readOnly = false;
    this.field.setCustomValidity("");
    this.save.disabled = this.cancel.disabled = false;
    this.save.textContent = "Create relationship";
    this.cancel.textContent = "Cancel";
    for (const id of ["link-from", "link-to", "link-state"]) {
      element(id).textContent = "";
    }
  }

  clear() {
    this.modal.close();
    this.reset();
    this.panel.replaceChildren();
    this.panel.hidden = true;
  }

  /** @param {Snapshot|undefined} board @param {Item|undefined} item @param {Edge|undefined} edge @param {Previews} previews @param {boolean} redirected */
  show(board, item, edge, previews, redirected) {
    this.panel.replaceChildren();
    this.panel.hidden = true;
    if (!board || redirected) {
      return;
    }
    const target = identity(item);
    if (this.allowed && target) {
      this.panel.hidden = false;
      this.panel.textContent = item?.locator ? "Whole source" : "Note";
      incoming(this.panel, target, this.call);
      return;
    }
    if (!edge) {
      return;
    }
    this.panel.hidden = false;
    const from = board.data.items.find((i) => i.id === edge.from);
    const to = board.data.items.find((i) => i.id === edge.to);
    const fromId = identity(from);
    const toId = identity(to);
    if (!from || !to || !fromId || !toId || fromId === toId) {
      this.panel.textContent =
        "Choose two different notes or sources. Sections, drawings and text stay on this board.";
      return;
    }
    if (!this.allowed) {
      this.panel.textContent =
        "To create a project relationship, request canvas access with relationships enabled.";
      return;
    }
    const review = document.createElement("button");
    review.textContent = "Review relationship";
    review.addEventListener("click", () => {
      this.reset();
      this.proposal = {
        id: board.id,
        expectedRevision: board.revision,
        edgeId: edge.id,
        fromId,
        toId,
        key: crypto.randomUUID(),
      };
      element("link-from").textContent = description(from, previews);
      element("link-to").textContent = description(to, previews);
      this.modal.showModal();
      this.field.focus();
    });
    this.panel.append(review);
  }

  async submit() {
    const request = this.proposal;
    if (!request || this.save.disabled) {
      return;
    }
    const predicate = this.field.value.trim();
    if (!predicate || new TextEncoder().encode(predicate).length > 256) {
      this.field.setCustomValidity("Enter a name of 1 to 256 UTF-8 bytes.");
      this.field.reportValidity();
      return;
    }
    this.field.readOnly = true;
    this.cancel.disabled = this.save.disabled = true;
    const state = element("link-state");
    state.textContent = "Saving relationship…";
    const result = await this.call({
      operation: "promote",
      ...request,
      predicate,
    });
    if (this.signal.aborted) {
      return;
    }
    const link = readLink(result.relationship, request.toId);
    if (
      result.kind !== "relationship" ||
      link.fromId !== request.fromId ||
      link.predicate !== predicate ||
      !link.id
    ) {
      throw new Error("Wrong relationship");
    }
    this.modal.close();
    this.panel.textContent =
      "Relationship saved · " + predicate + ". The line remains local.";
  }

  /** @param {unknown} error */
  failed(error) {
    const state = element("link-state");
    if (this.signal.aborted) {
      return;
    }
    this.cancel.disabled = false;
    this.cancel.textContent = "Close";
    if (error instanceof CanvasConflict) {
      state.textContent =
        "The board changed. Close and reload before reviewing the line again.";
      return;
    }
    if (error instanceof CanvasRejection) {
      state.textContent =
        "Relationship rejected. Reload and check both records.";
      return;
    }
    // A retry must reuse both the key and the original predicate.
    state.textContent =
      "Save not confirmed. Retry here or check backlinks before creating another relationship.";
    this.save.disabled = false;
    this.save.textContent = "Retry relationship";
  }
}
