/** @typedef {{id:string,text:string,revision:number}} Note */
/** @param {string} id */
export function element(id) {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error("Missing reader control");
  }
  return node;
}

/** @param {string} id */
export function input(id) {
  const field = element(id);
  if (!(field instanceof HTMLInputElement)) {
    throw new Error("Missing input");
  }
  return field;
}

/** @param {unknown} value @param {string} project @returns {Note} */
function asNote(value, project) {
  if (
    !value ||
    typeof value !== "object" ||
    !("projectId" in value) ||
    value.projectId !== project ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !("text" in value) ||
    typeof value.text !== "string" ||
    !("revision" in value) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision)
  ) {
    throw new Error("Invalid note");
  }
  return { id: value.id, text: value.text, revision: value.revision };
}

/** @param {string} token @param {{title:string,id:string}} project @param {(reason:string)=>void} onClose */
export function openReader(token, project, onClose) {
  const reader = new Reader(token, project.id, onClose);
  element("connection").hidden = true;
  element("project").textContent = project.title;
  element("actions").hidden = false;
  showView("back");
  reader.bind();
  reader.load(true);
  input("filter").focus();
  return {
    selected: () => reader.active?.id,
    hasPinnedNote: () => Boolean(reader.pinned),
    signal: reader.events.signal,
    close: reader.close.bind(reader),
  };
}

/** @param {"boards"|"back"|"explore"|"questions-open"} view */
export function showView(view) {
  for (const button of element("views").querySelectorAll("button")) {
    if (button.id === view) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
  element("desk").hidden = view !== "back" && view !== "explore";
  element("studio").hidden = view !== "boards";
  element("question-desk").hidden = view !== "questions-open";
  element("refresh").hidden = view !== "back";
  element("commands").hidden = view === "boards";
}

const rowHeight = 68;
const maxNotes = 2000;
class Reader {
  /** @type {Note[]} */ notes = [];
  /** @type {Note[]} */ filtered = [];
  /** @type {Note | undefined} */ active;
  activeIndex = -1;
  /** @type {Note | undefined} */ pinned;
  /** @type {string|null} */ cursor = null;
  events = new AbortController();
  busy = false;
  list = element("list");
  filter = input("filter");
  /** @param {string} token @param {string} project @param {(reason:string)=>void} onClose */
  constructor(token, project, onClose) {
    this.token = token;
    this.project = project;
    this.onClose = onClose;
  }

  bind() {
    const options = { signal: this.events.signal };
    element("back").addEventListener(
      "click",
      () => {
        showView("back");
        this.list.focus();
      },
      options,
    );
    this.filter.addEventListener("input", () => this.applyFilter(), options);
    this.filter.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          this.list.focus();
        }
      },
      options,
    );
    this.list.addEventListener(
      "keydown",
      (event) => this.navigate(event),
      options,
    );
    this.list.addEventListener("scroll", () => this.rows(), options);
    this.list.addEventListener(
      "click",
      (event) => {
        if (event.target instanceof Element) {
          const row = event.target.closest("[data-index]");
          if (row) {
            this.select(Number(row.getAttribute("data-index")));
            this.list.focus();
          }
        }
      },
      options,
    );
    element("pin").addEventListener("click", () => this.pin(), options);
    element("unpin").addEventListener("click", () => this.release(), options);
    element("close").addEventListener(
      "click",
      () => this.close("Reader closed. Request a new code to reconnect."),
      options,
    );
    element("more").addEventListener("click", () => this.load(false), options);
    element("refresh").addEventListener(
      "click",
      () => this.load(true),
      options,
    );
    window.addEventListener(
      "pagehide",
      () => this.close("Reader closed."),
      options,
    );
    const observer = new ResizeObserver(() => {
      if (this.active) {
        this.reveal(this.activeIndex);
      }
      this.rows();
    });
    observer.observe(this.list);
    const timer = setInterval(() => this.check(), 5000);
    options.signal.addEventListener("abort", () => {
      clearInterval(timer);
      observer.disconnect();
    });
    divider(options);
    comparisonDivider(options);
    commands(options);
  }

  /** @param {string} reason */
  close(reason) {
    if (this.events.signal.aborted) {
      return;
    }
    this.events.abort();
    this.token = "";
    this.notes = [];
    this.filtered = [];
    this.active = undefined;
    this.activeIndex = -1;
    this.pinned = undefined;
    this.filter.value = "";
    this.cursor = null;
    this.list.replaceChildren();
    this.list.removeAttribute("aria-rowcount");
    this.list.removeAttribute("aria-busy");
    element("count").textContent = "";
    element("notice").textContent = "";
    element("more").hidden = true;
    element("pin").hidden = true;
    this.list.removeAttribute("aria-activedescendant");
    element("fixed").hidden = true;
    for (const node of document.querySelectorAll("article")) {
      node.replaceChildren();
    }
    element("project").textContent = "Local server";
    element("desk").hidden = true;
    element("actions").hidden = true;
    element("connection").hidden = false;
    this.onClose(reason);
  }

  check() {
    fetch("/api/project", {
      headers: { Authorization: "Bearer " + this.token },
      redirect: "error",
      signal: AbortSignal.any([this.events.signal, AbortSignal.timeout(3500)]),
    })
      .then((response) => {
        if (!response.ok) {
          this.close("Access ended. Request a new code.");
        }
      })
      .catch(() => this.close("Connection lost. Request a new code."));
  }

  /** @param {boolean} reset */
  load(reset) {
    if (this.busy) {
      return;
    }
    this.busy = true;
    element("notice").textContent = "Loading notes…";
    this.list.setAttribute("aria-busy", "true");
    this.fetchPages(reset)
      .then(() => {
        if (this.events.signal.aborted) {
          return;
        }
        if (this.pinned) {
          const previous = this.pinned;
          this.pinned = this.notes.find((n) => n.id === previous.id);
          element("fixed").hidden =
            !this.pinned || !element("comparison").hidden;
          if (!sameNote(previous, this.pinned)) {
            renderNote("fixed", this.pinned);
          }
        }
        this.applyFilter();
      })
      .catch(() =>
        this.close(
          "Could not read notes. Check --records and approve-records, then request a new code.",
        ),
      )
      .finally(() => {
        this.busy = false;
        if (!this.events.signal.aborted) {
          this.list.removeAttribute("aria-busy");
        }
      });
  }

  /** @param {boolean} reset */
  async fetchPages(reset) {
    const count = reset
      ? Math.max(this.notes.length, 100)
      : this.notes.length + 100;
    const items = reset ? [] : [...this.notes];
    let cursor = reset ? null : this.cursor;
    do {
      const response = await fetch("/api/v1", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.token,
          "Content-Type": "application/json",
        },
        redirect: "error",
        signal: AbortSignal.any([
          this.events.signal,
          AbortSignal.timeout(6000),
        ]),
        body: JSON.stringify({
          version: 1,
          projectId: this.project,
          operation: "listNotes",
          cursor,
          limit: 100,
        }),
      });
      if (!response.ok) {
        throw new Error("Access denied");
      }
      /** @type {unknown} */
      const page = await response.json();
      const parsed = parsePage(page, this.project);
      items.push(...parsed.notes);
      cursor = parsed.next;
    } while (cursor && items.length < count);
    if (this.events.signal.aborted) {
      return;
    }
    this.notes = items;
    this.cursor = cursor;
    element("more").hidden = !cursor || items.length >= maxNotes;
  }

  applyFilter() {
    const query = this.filter.value.trim().toLowerCase();
    this.filtered = this.notes.filter((n) =>
      n.text.toLowerCase().includes(query),
    );
    element("count").textContent = String(this.filtered.length);
    // Set the scroll range before restoring a selection outside the previous filter.
    const spacer = document.createElement("div");
    spacer.style.height = String(this.filtered.length * rowHeight) + "px";
    spacer.setAttribute("role", "presentation");
    this.list.replaceChildren(spacer);
    const selected = this.filtered.findIndex((n) => n.id === this.active?.id);
    this.select(Math.max(0, selected));
    let detail = this.cursor ? " · More available" : "";
    if (this.cursor && this.notes.length >= maxNotes) {
      detail = " · Reader limit reached. Some notes are excluded.";
    }
    element("notice").textContent = this.notes.length + " loaded" + detail;
  }

  /** @param {number} index */
  select(index) {
    const position = Math.max(0, Math.min(index, this.filtered.length - 1));
    const previous = this.active;
    this.active = this.filtered[position];
    this.activeIndex = this.active ? position : -1;
    this.reveal(position);
    this.rows();
    if (!sameNote(previous, this.active)) {
      renderNote(
        "current",
        this.active,
        this.notes.length ? "No matching notes" : "No notes yet",
      );
    }
    element("pin").hidden = !this.active || Boolean(this.pinned);
    element("place-note").hidden = element("boards").hidden || !this.active;
  }

  /** @param {number} position */
  reveal(position) {
    const top = position * rowHeight;
    const end = top + rowHeight - this.list.clientHeight;
    if (top < this.list.scrollTop || end > this.list.scrollTop) {
      this.list.scrollTop = Math.min(top, Math.max(end, this.list.scrollTop));
    }
  }

  /** @param {KeyboardEvent} event */
  navigate(event) {
    const pos = this.activeIndex;
    const page = Math.max(1, Math.floor(this.list.clientHeight / rowHeight));
    const keys = new Map([
      ["ArrowUp", pos - 1],
      ["ArrowDown", pos + 1],
      ["PageUp", pos - page],
      ["PageDown", pos + page],
      ["Home", 0],
      ["End", this.filtered.length - 1],
    ]);
    const next = keys.get(event.key);
    if (next !== undefined) {
      event.preventDefault();
      if (event.key === "PageUp" || event.key === "PageDown") {
        this.list.scrollTop += (next - pos) * rowHeight;
      }
      this.select(next);
    }
    if (event.key === "Enter") {
      element("selected-text").focus();
      element("current").scrollIntoView({ block: "nearest" });
    }
  }

  rows() {
    const nodes = document.createDocumentFragment();
    this.list.setAttribute("aria-rowcount", String(this.filtered.length));
    const start = Math.max(0, Math.floor(this.list.scrollTop / rowHeight) - 4);
    const end = Math.min(
      this.filtered.length,
      start + Math.ceil(this.list.clientHeight / rowHeight) + 9,
    );
    // Keep the grid's active descendant available when the user scrolls past it.
    const indices = [];
    if (this.activeIndex >= 0 && this.activeIndex < start) {
      indices.push(this.activeIndex);
    }
    for (let n = start; n < end; n++) {
      indices.push(n);
    }
    if (this.activeIndex >= end) {
      indices.push(this.activeIndex);
    }

    for (const n of indices) {
      const note = this.filtered[n];
      if (!note) {
        continue;
      }
      const row = noteRow(note, n);
      row.setAttribute("aria-selected", String(n === this.activeIndex));
      nodes.append(row);
    }
    this.list.firstElementChild?.replaceChildren(nodes);
    if (this.activeIndex >= 0) {
      this.list.setAttribute(
        "aria-activedescendant",
        "row-" + this.activeIndex,
      );
    } else {
      this.list.removeAttribute("aria-activedescendant");
    }
  }

  pin() {
    if (!this.active) {
      return;
    }
    this.pinned = this.active;
    element("fixed").hidden = false;
    renderNote("fixed", this.pinned);
    this.select((this.activeIndex + 1) % this.filtered.length);
    this.list.focus();
  }

  release() {
    this.pinned = undefined;
    element("fixed").hidden = true;
    renderNote("fixed", undefined);
    element("pin").hidden = !this.active;
    (element("explorer").hidden ? input("phrase") : this.list).focus();
  }
}

/** @param {unknown} page @param {string} project */
function parsePage(page, project) {
  if (
    !page ||
    typeof page !== "object" ||
    !("kind" in page) ||
    page.kind !== "notes" ||
    !("version" in page) ||
    page.version !== 1 ||
    !("items" in page) ||
    !Array.isArray(page.items) ||
    page.items.length > 100 ||
    !("next" in page) ||
    !(page.next === null || typeof page.next === "string")
  ) {
    throw new Error("Invalid response");
  }
  if (page.next !== null && !page.items.length) {
    throw new Error("Invalid cursor");
  }
  return {
    notes: page.items.map((item) => asNote(item, project)),
    next: page.next,
  };
}

/** @param {Note} note @param {number} n */
function noteRow(note, n) {
  const row = document.createElement("div");
  row.id = "row-" + n;
  row.dataset.index = String(n);
  row.style.top = String(n * rowHeight) + "px";
  row.setAttribute("role", "row");
  row.setAttribute("aria-rowindex", String(n + 1));
  const label = document.createElement("strong");
  const detail = document.createElement("small");
  const [title, ...lines] = note.text.trim().split("\n");
  label.textContent = title || note.id;
  row.setAttribute("aria-label", label.textContent);
  detail.textContent = lines.join(" ").trim() || "Revision " + note.revision;
  const cell = document.createElement("div");
  cell.setAttribute("role", "gridcell");
  cell.append(label, detail);
  row.append(cell);
  return row;
}

/** @param {Note|undefined} previous @param {Note|undefined} next */
function sameNote(previous, next) {
  return (
    previous &&
    next &&
    previous.id === next.id &&
    previous.revision === next.revision &&
    previous.text === next.text
  );
}

/** @param {string} pane @param {Note|undefined} note @param {string} [empty] */
function renderNote(pane, note, empty = "") {
  const article = element(pane).querySelector("article");
  if (!article) {
    return;
  }
  article.replaceChildren();
  article.scrollTop = 0;
  const title = document.createElement("h2");
  const text = document.createElement("p");
  if (!note) {
    title.textContent = empty;
    text.textContent =
      empty === "No notes yet"
        ? "Create a note with the owner CLI, then refresh."
        : "Try another filter or load the next page.";
    article.append(title, text);
    return;
  }
  const meta = document.createElement("small");
  meta.textContent = "Revision " + note.revision + "  /  " + note.id;
  const newline = note.text.indexOf("\n");
  if (newline > 0 && newline < 150) {
    title.textContent = note.text.slice(0, newline);
    text.textContent = note.text.slice(newline + 1);
  } else {
    text.textContent = note.text;
  }
  article.append(meta, title, text);
}

/** @param {{signal:AbortSignal}} options */
function divider(options) {
  const grip = element("divider");
  const desk = element("desk");
  /** @param {number} requested */
  const resize = (requested) => {
    const maxWidth = Math.max(
      220,
      Math.min(540, Math.floor(desk.clientWidth * 0.46)),
    );
    grip.setAttribute("aria-valuemax", String(maxWidth));
    const width = Math.max(220, Math.min(maxWidth, requested));
    desk.style.setProperty("--sidebar", width + "px");
    grip.setAttribute("aria-valuenow", String(Math.round(width)));
    grip.setAttribute("aria-valuetext", Math.round(width) + " pixels");
  };
  resize(320);
  grip.addEventListener(
    "pointerdown",
    (e) => grip.setPointerCapture(e.pointerId),
    options,
  );
  grip.addEventListener(
    "pointermove",
    (e) => {
      if (grip.hasPointerCapture(e.pointerId)) {
        resize(e.clientX);
      }
    },
    options,
  );
  grip.addEventListener(
    "keydown",
    (event) => {
      const width = Number(grip.getAttribute("aria-valuenow"));
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        resize(width + (event.key === "ArrowLeft" ? -24 : 24));
      }
    },
    options,
  );
  window.addEventListener(
    "resize",
    () => resize(Number(grip.getAttribute("aria-valuenow"))),
    options,
  );
}

/** @param {{signal:AbortSignal}} options */
function comparisonDivider(options) {
  const grip = element("split");
  const panes = element("readers");
  let preferred = 50;
  let share = 50;
  const available = () => panes.clientWidth - grip.offsetWidth;

  // Keep the preferred ratio when a temporary window size limits either pane.
  const layout = () => {
    const width = available();
    if (width <= 0) {
      return;
    }
    const min = Math.min(50, Math.max(30, Math.ceil((280 / width) * 100)));
    share = Math.max(min, Math.min(100 - min, preferred));
    panes.style.setProperty("--pinned-share", String(share));
    grip.setAttribute("aria-valuemin", String(min));
    grip.setAttribute("aria-valuemax", String(100 - min));
    grip.setAttribute("aria-valuenow", String(share));
    grip.setAttribute("aria-valuetext", share + "% pinned");
  };
  const observer = new ResizeObserver(layout);
  observer.observe(panes);
  observer.observe(grip);
  options.signal.addEventListener("abort", () => observer.disconnect());
  layout();

  grip.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button === 0) {
        grip.setPointerCapture(event.pointerId);
      }
    },
    options,
  );
  grip.addEventListener(
    "pointermove",
    (event) => {
      if (!grip.hasPointerCapture(event.pointerId) || available() <= 0) {
        return;
      }
      const x =
        event.clientX -
        panes.getBoundingClientRect().left -
        grip.offsetWidth / 2;
      preferred = Math.round((x / available()) * 100);
      layout();
      preferred = share;
    },
    options,
  );
  grip.addEventListener(
    "keydown",
    (event) => {
      const next = new Map([
        ["ArrowLeft", share - 5],
        ["ArrowRight", share + 5],
        ["Home", 0],
        ["End", 100],
        ["Enter", 50],
      ]).get(event.key);
      if (next !== undefined) {
        event.preventDefault();
        preferred = next;
        layout();
        preferred = share;
      }
    },
    options,
  );
}

/** @param {{signal:AbortSignal}} options */
function commands(options) {
  const dialog = element("palette");
  if (!(dialog instanceof HTMLDialogElement)) {
    return;
  }
  const find = input("find");
  const choices = element("options");
  const show = () => {
    find.value = "";
    populate(dialog, "");
    dialog.showModal();
    find.focus();
  };
  element("commands").addEventListener("click", show, options);
  find.addEventListener("input", () => populate(dialog, find.value), options);
  find.addEventListener(
    "keydown",
    (event) => {
      const first = choices.querySelector("button");
      if (event.key === "Enter") {
        event.preventDefault();
        first?.click();
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        first?.focus();
      }
    },
    options,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        element("studio").hidden &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        if (!document.querySelector("dialog[open]")) {
          show();
        }
      }
    },
    options,
  );
  options.signal.addEventListener("abort", () => {
    dialog.close();
    find.value = "";
    choices.replaceChildren();
  });
}

/** @param {HTMLDialogElement} dialog @param {string} query */
function populate(dialog, query) {
  const choices = element("options");
  choices.replaceChildren();
  for (const [id, title] of new Map([
    ["boards", "Canvases"],
    ["questions-open", "Questions"],
    ["q-filter", "Filter questions"],
    ["q-new", "New question"],
    ["q-refresh", "Refresh queue"],
    ["place-note", "Place note"],
    ["place-passage", "Place passage"],
    ["explore", "Search project"],
    ["back", "Notes"],
    [
      "phrase",
      input("phrase").required ? "Focus exact phrase" : "Filter file names",
    ],
    ["browse", element("browse").textContent ?? "Browse sources"],
    ["browse-select", "Select passage"],
    ["copy", "Copy reference"],
    ["adjust-passage", "Select passage"],
    ["open-reference", "Open reference"],
    ["open-comparison", "Open comparison"],
    ["save-comparison", "Save comparison"],
    ["place-comparison", "Place comparison"],
    ["pin-original", "Pin passage"],
    ["unpin-original", "Unpin passage"],
    ["copy-pinned", "Copy pinned reference"],
    ["return-pinned", "Go to pinned passage"],
    ["filter", "Filter loaded notes"],
    ["list", "Focus note list"],
    ["pin", "Pin for comparison"],
    ["unpin", "Unpin note"],
    ["more", "Load more notes"],
    ["refresh", "Refresh notes"],
    ["close", "Close reader"],
  ])) {
    const control = element(id);
    if (
      control.closest("[hidden], [inert], :disabled") ||
      !title.toLowerCase().includes(query.trim().toLowerCase())
    ) {
      continue;
    }
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = title;
    item.addEventListener("click", () => {
      dialog.close();
      control.focus();
      if (control instanceof HTMLButtonElement) {
        control.click();
      }
    });
    choices.append(item);
  }
  if (!choices.childElementCount) {
    choices.textContent = "No matching commands";
  }
}
