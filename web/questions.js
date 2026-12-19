import { enableFilters } from "./question-filters.js";
import { element, input, showView } from "./reader.js";
import { array, record, text, integer } from "./board.js";

/** @typedef {{signal:AbortSignal,close:(reason:string)=>void}} Session */
/** @typedef {ReturnType<typeof question>} Question */
/** @typedef {{operation:string,state:string}} Action */

const actions = new Map([
  ["deferred", "Defer"],
  ["resolved", "Resolve"],
  ["reopened", "Reopen"],
]);

/** @param {unknown} data */
function question(data) {
  const row = record(data);
  const state = text(row.state);
  const revision = integer(row.revision);
  if ((!actions.has(state) && state !== "open") || revision < 1 || !row.id) {
    throw new Error("Invalid question");
  }
  return {
    id: text(row.id),
    state,
    revision,
    text: text(row.text),
    reason: text(row.reason),
  };
}

/** @param {string} id */
function button(id) {
  const node = element(id);
  if (!(node instanceof HTMLButtonElement)) {
    throw new Error("Missing button");
  }
  return node;
}

/** @param {string} id */
function value(id) {
  const node = element(id);
  if (!(node instanceof HTMLSelectElement)) {
    throw new Error("Missing filter");
  }
  return node.value;
}

/** @param {string} token @param {string} projectId @param {Session} session */
export function enableQuestions(token, projectId, session) {
  const field = element("q-text");
  const form = element("q-filters");
  if (
    !(field instanceof HTMLTextAreaElement) ||
    !(form instanceof HTMLFormElement)
  ) {
    throw new Error("Missing question controls");
  }
  const queue = new Queue(token, projectId, session, field);
  const options = { signal: session.signal };
  enableFilters(projectId, session.signal, () => queue.load());
  const open = () => {
    showView("questions-open");
    if (!queue.editor.hidden) {
      field.focus();
    } else if (queue.current) {
      element("q-heading").focus({ preventScroll: true });
    } else {
      input("q-filter").focus();
    }
  };
  button("questions-open").hidden = false;
  button("questions-open").addEventListener("click", open, options);
  button("q-refresh").addEventListener("click", () => queue.load(), options);
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      queue.load();
    },
    options,
  );
  for (const id of ["q-order", "q-state"]) {
    element(id).addEventListener("change", () => queue.load(), options);
  }
  input("q-filter").addEventListener("input", () => queue.clearPage(), options);
  button("q-prev").addEventListener(
    "click",
    () => queue.load(queue.offset - 25),
    options,
  );
  button("q-next").addEventListener(
    "click",
    () => queue.load(queue.offset + 25),
    options,
  );
  button("q-new").addEventListener(
    "click",
    () => queue.begin("create"),
    options,
  );
  button("q-discard").addEventListener(
    "click",
    () => {
      queue.reset();
      queue.load();
      input("q-filter").focus();
    },
    options,
  );
  queue.editor.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      queue.save();
    },
    options,
  );
  session.signal.addEventListener("abort", () => {
    queue.reset();
    queue.clearPage();
    form.reset();
    element("question-desk").hidden = true;
    button("questions-open").hidden = true;
  });
  form.reset();
  queue.load();
  open();
}

/** @param {unknown} value @param {string} id @param {number} revision */
function entry(value, id, revision) {
  const change = record(value);
  const row = question(change.question);
  const at = new Date(text(change.at));
  if (
    row.id !== id ||
    row.revision !== revision ||
    typeof change.archived !== "boolean" ||
    !Number.isFinite(at.getTime())
  ) {
    throw new Error("Unexpected revision");
  }
  const item = document.createElement("li");
  const heading = document.createElement("strong");
  heading.textContent =
    "Revision " +
    revision +
    " · " +
    row.state +
    (change.archived ? " · archived" : "");
  const meta = document.createElement("small");
  const actor =
    change.actor === "question-owner"
      ? "Owner"
      : change.actor === "question-browser"
        ? "Browser"
        : text(change.actor);
  meta.textContent =
    actor +
    " · " +
    text(change.operation) +
    " · " +
    at.toISOString().slice(0, 19).replace("T", " ") +
    " UTC";
  const wording = document.createElement("p");
  wording.textContent = row.text;
  item.append(heading, meta, wording);
  if (row.reason) {
    const reason = document.createElement("p");
    reason.textContent = "Reason · " + row.reason;
    item.append(reason);
  }
  return item;
}

class Queue {
  /** @type {AbortController|undefined} */ historyRead;
  offset = 0;
  sequence = 0;
  items = element("q-items");
  editor = element("q-editor");
  message = element("q-alert");
  /** @type {Question|undefined} */ current;
  /** @type {Action|undefined} */ action;
  /** @type {object|undefined} */ pending;
  /** @type {AbortController|undefined} */ loading;
  /** @param {string} token @param {string} projectId @param {Session} session @param {HTMLTextAreaElement} field */
  constructor(token, projectId, session, field) {
    this.token = token;
    this.projectId = projectId;
    this.session = session;
    this.field = field;
  }

  /** @param {object} request @param {AbortSignal} [signal] */
  async call(request, signal = this.session.signal) {
    const response = await fetch("/api/v1/questions", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: 1,
        projectId: this.projectId,
        ...request,
      }),
      signal: AbortSignal.any([
        signal,
        this.session.signal,
        AbortSignal.timeout(9000),
      ]),
    });
    if (response.status === 403 || response.status === 401) {
      this.session.close("Question access ended. Request a new code.");
    }
    if (!response.ok) {
      throw new Error("Questions unavailable");
    }
    const data = record(await response.json());
    if (
      data.version !== 1 ||
      (data.kind !== "error" && data.projectId !== this.projectId)
    ) {
      throw new Error("Invalid reply");
    }
    return data;
  }

  clearPage() {
    this.closeHistory();
    this.loading?.abort();
    this.items.replaceChildren();
    this.current = undefined;
    element("q-current").hidden = true;
    for (const id of [
      "q-count",
      "q-actions",
      "q-meta",
      "q-heading",
      "q-reason",
      "q-alert",
    ]) {
      element(id).replaceChildren();
    }
    button("q-prev").disabled = button("q-next").disabled = true;
  }

  /** @param {number} offset @param {string} notice */
  load(offset = 0, notice = "") {
    const sequence = offset ? this.sequence : 0;
    this.clearPage();
    this.loading = new AbortController();
    const { signal } = this.loading;
    this.message.textContent = "Loading questions…";
    const request = {
      operation: "list",
      state: value("q-state"),
      order: value("q-order"),
      filter: input("q-filter").value,
      offset,
      sequence,
    };
    this.call(request, signal)
      .then((data) => {
        if (signal.aborted) {
          return;
        }
        if (data.code === "queueChanged") {
          this.load(0, "Records changed. Showing the first page.");
          return;
        }
        if (data.kind !== "questions") {
          throw new Error("Invalid page");
        }
        this.render(data, offset, notice);
      })
      .catch(() => {
        if (!signal.aborted) {
          this.message.textContent =
            "Could not read the queue. Check the filter and search again.";
        }
      });
  }

  /** @param {Record<string,unknown>} data @param {number} offset @param {string} notice */
  render(data, offset, notice) {
    const rows = array(data.items).map(question);
    const total = integer(data.total);
    if (rows.length > 25 || total < offset + rows.length) {
      throw new Error("Invalid page");
    }
    this.sequence = integer(data.sequence);
    this.offset = offset;
    const end = offset + rows.length;
    element("q-count").textContent = total
      ? offset + 1 + "–" + end + " of " + total
      : "No questions";
    button("q-prev").disabled = offset === 0;
    button("q-next").disabled = end >= total;
    this.message.textContent =
      notice ||
      (total ? "Select a question to review." : "No matching questions.");
    for (const row of rows) {
      const item = document.createElement("button");
      item.type = "button";
      const state = document.createElement("small");
      state.textContent = row.state + " · r" + row.revision;
      item.append(
        state,
        row.text.length > 140 ? row.text.slice(0, 140) + "…" : row.text,
      );
      item.addEventListener("click", () => this.select(row, item));
      this.items.append(item);
    }
    this.items.scrollTop = 0;
  }

  /** @param {Question} row @param {HTMLButtonElement} item */
  select(row, item) {
    this.closeHistory();
    this.current = row;
    this.items.querySelector("[aria-current]")?.removeAttribute("aria-current");
    item.setAttribute("aria-current", "true");
    this.message.textContent = "";
    element("q-current").hidden = false;
    element("q-meta").textContent = row.state + " · Revision " + row.revision;
    const id = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Question ID";
    id.append(summary, row.id);
    element("q-meta").append(id);
    element("q-heading").textContent = row.text;
    element("q-reason").textContent = row.reason
      ? "Reason · " + row.reason
      : "";
    const controls = element("q-actions");
    controls.replaceChildren();
    if (row.state !== "resolved") {
      this.addAction("Edit question", "edit");
    }
    if (row.state === "open" || row.state === "reopened") {
      this.addAction("Defer", "review", "deferred");
    }
    if (row.state !== "resolved") {
      this.addAction("Resolve", "review", "resolved");
    }
    if (row.state === "deferred" || row.state === "resolved") {
      this.addAction("Reopen", "review", "reopened");
    }
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = "View history";
    toggle.setAttribute("aria-controls", "q-history");
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => {
      const opening = element("q-history").hidden;
      toggle.textContent = opening ? "Hide history" : "View history";
      toggle.setAttribute("aria-expanded", String(opening));
      if (opening) {
        this.history(row, row.revision);
      } else {
        this.closeHistory();
      }
    });
    controls.append(toggle);
    element("q-heading").focus();
  }

  closeHistory() {
    this.historyRead?.abort();
    element("q-history").hidden = true;
    for (const id of ["q-revisions", "q-log-pages", "q-log-status"]) {
      element(id).replaceChildren();
    }
  }

  /** @param {Question} row @param {number} through */
  history(row, through) {
    this.closeHistory();
    this.historyRead = new AbortController();
    const { signal } = this.historyRead;
    element("q-history").hidden = false;
    const status = element("q-log-status");
    status.textContent = "Loading revisions…";
    status.focus();
    this.call(
      { operation: "history", id: row.id, throughRevision: through },
      signal,
    )
      .then((data) => {
        if (signal.aborted) {
          return;
        }
        const page = array(data.items);
        const next = integer(data.nextRevision);
        if (
          data.kind !== "questionHistory" ||
          page.length !== Math.min(10, through) ||
          next !== through - page.length
        ) {
          throw new Error("Incomplete history");
        }
        const entries = page.map((value, i) =>
          entry(value, row.id, through - i),
        );
        element("q-revisions").replaceChildren(...entries);
        status.textContent =
          "Revisions " + through + "–" + (next + 1) + " of " + row.revision;
        if (through < row.revision) {
          this.historyButton("Newer revisions", row, through + 10);
        }
        if (next) {
          this.historyButton("Older revisions", row, next);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          status.textContent = "Could not verify these revisions.";
          this.historyButton("Retry history", row, through);
        }
      });
  }

  /** @param {string} label @param {Question} row @param {number} through */
  historyButton(label, row, through) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => this.history(row, through));
    element("q-log-pages").append(button);
  }

  /** @param {string} label @param {string} operation @param {string} state */
  addAction(label, operation, state = "") {
    const btn = document.createElement("button");
    btn.textContent = label;
    btn.type = "button";
    btn.addEventListener("click", () => this.begin(operation, state));
    element("q-actions").append(btn);
  }

  /** @param {string} operation @param {string} state */
  begin(operation, state = "") {
    this.loading?.abort();
    if (operation === "create") {
      this.clearPage();
    }
    this.closeHistory();
    this.action = { operation, state };
    this.message.textContent = "";
    element("q-actions").hidden = true;
    element("q-browser").inert = true;
    button("close").disabled = true;
    button("questions-open").setAttribute(
      "aria-description",
      "Draft in this tab",
    );
    this.editor.hidden = false;
    this.field.value = operation === "edit" ? (this.current?.text ?? "") : "";
    element("q-label").textContent = state ? "Reason (optional)" : "Question";
    button("q-save").textContent = state
      ? "Confirm · " + actions.get(state)
      : "Save question";
    this.field.focus();
  }

  reset() {
    this.pending = undefined;
    this.action = undefined;
    this.editor.hidden = true;
    this.field.value = "";
    this.field.readOnly = false;
    element("q-conflict").textContent = "";
    element("q-actions").hidden = false;
    element("q-browser").inert = false;
    button("q-discard").textContent = "Cancel";
    button("questions-open").removeAttribute("aria-description");
    button("close").disabled =
      button("q-discard").disabled =
      button("q-save").disabled =
        false;
  }

  save() {
    if (!this.action || button("q-save").disabled) {
      return;
    }
    const { operation, state } = this.action;
    const content = this.field.value;
    if (
      (!content.trim() && (content || !state)) ||
      new TextEncoder().encode(content).length > 4096 ||
      content.includes("\0")
    ) {
      this.message.textContent =
        "Use visible text up to 4,096 UTF-8 bytes or leave an optional reason empty.";
      return;
    }
    const target = this.current
      ? { id: this.current.id, expectedRevision: this.current.revision }
      : {};
    const fields = state ? { state, reason: content } : { text: content };
    // Keep the key and payload together until the server confirms the result.
    this.pending ??= {
      operation,
      key: crypto.randomUUID(),
      ...target,
      ...fields,
    };
    this.field.readOnly = true;
    button("q-save").disabled = button("q-discard").disabled = true;
    this.message.textContent = "Saving…";
    this.call(this.pending)
      .then((data) => {
        if (this.session.signal.aborted) {
          return;
        }
        if (data.kind === "error") {
          this.reject(data);
          return;
        }
        const saved = question(data.question);
        if (
          data.kind !== "question" ||
          (this.current &&
            (saved.id !== this.current.id ||
              saved.revision !== this.current.revision + 1))
        ) {
          throw new Error("Wrong question");
        }
        this.reset();
        this.load(
          0,
          "Saved · " + saved.state + " · Revision " + saved.revision,
        );
      })
      .catch(() => {
        if (this.session.signal.aborted) {
          return;
        }
        this.message.textContent =
          "Save not confirmed. Retry the same request or refresh the queue.";
        button("q-save").textContent = "Retry save";
        button("q-discard").textContent = "Refresh queue";
        button("q-save").disabled = button("q-discard").disabled = false;
      });
  }

  /** @param {Record<string,unknown>} data */
  reject(data) {
    button("q-discard").disabled = false;
    button("q-discard").textContent = "Discard draft";
    if (data.code !== "conflict" || !this.current) {
      this.message.textContent =
        "Save rejected. Copy any draft before you refresh.";
      return;
    }
    this.message.textContent =
      "Question changed. Copy your draft before discarding it.";
    const pending = this.pending;
    this.call({ operation: "read", id: this.current.id })
      .then((result) => {
        if (this.session.signal.aborted || pending !== this.pending) {
          return;
        }
        const latest = question(result.question);
        element("q-conflict").textContent =
          "Current revision " +
          latest.revision +
          " · " +
          latest.state +
          "\n" +
          latest.text +
          "\n" +
          latest.reason;
      })
      .catch(() => {
        if (!this.session.signal.aborted && pending === this.pending) {
          element("q-conflict").textContent =
            "The latest wording could not be loaded.";
        }
      });
  }
}
