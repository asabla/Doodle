import { imageIdentity, imageView, region, verifyImage } from "./image-view.js";
import { sourceMode, sourcePage, sourceRow } from "./source-list.js";
import { readSearch, saveSearch } from "./search-file.js";
import { PassagePicker } from "./passage-picker.js";
import { element, input, showView } from "./reader.js";

/** @typedef {{projectId:string,version:number,id:string,versionId:string,sha256:string,startByte:number,endByte:number}} Locator */
/** @typedef {{signal:AbortSignal,hasPinnedNote:()=>boolean,close:(reason:string)=>void}} Session */
/** @typedef {{id:string,label:string,excerpt:string,locator:Locator|null,count:number}} Hit */

const encoder = new TextEncoder();
const pageSize = 20;

/** @param {unknown} value @returns {Record<string,unknown>} */
function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid object");
  }
  return /** @type {Record<string,unknown>} */ (value);
}

/** @param {unknown} value */
function string(value) {
  if (typeof value !== "string") {
    throw new Error("Invalid text");
  }
  return value;
}

/** @param {unknown} value */
function number(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid count");
  }
  return value;
}

/** @param {unknown} value @param {number} limit @returns {unknown[]} */
function array(value, limit) {
  if (!Array.isArray(value) || value.length > limit) {
    throw new Error("Invalid page");
  }
  return value;
}

/** @param {unknown} value */
function identifier(value) {
  const id = string(value);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(id)) {
    throw new Error("Invalid ID");
  }
  return id;
}

/** @param {unknown} value @param {string} projectId */
function savedIdentity(value, projectId) {
  const row = object(value);
  const locator = {
    version: 1,
    projectId: identifier(row.projectId),
    id: identifier(row.id),
    versionId: identifier(row.versionId),
    sha256: string(row.sha256),
  };
  if (
    row.version !== 1 ||
    locator.projectId !== projectId ||
    !/^[a-f0-9]{64}$/.test(locator.sha256)
  ) {
    throw new Error("Invalid original");
  }
  return locator;
}

/** @param {unknown} value @param {string} projectId @returns {Locator} */
function savedLocator(value, projectId) {
  const row = object(value);
  const locator = {
    ...savedIdentity(row, projectId),
    startByte: number(row.startByte),
    endByte: number(row.endByte),
  };
  if (locator.startByte >= locator.endByte) {
    throw new Error("Invalid selection");
  }
  return locator;
}

/** @param {string} raw @param {string} project */
export function readReference(raw, project) {
  if (raw.length > 4096) {
    throw new Error("Reference too large");
  }
  const row = object(JSON.parse(raw));
  const locator =
    "width" in row
      ? { ...savedIdentity(row, project), ...region(row) }
      : savedLocator(row, project);
  // All values are integers or whitespace-free tokens. Compare the
  // input in its own key order to catch duplicate keys and rounded numbers.
  if (
    Object.keys(row).length !== Object.keys(locator).length ||
    JSON.stringify(row) !== raw.replace(/\s/g, "")
  ) {
    throw new Error("Invalid reference");
  }
  return locator;
}

/** @param {Blob} file @param {string} project */
export async function readComparison(file, project) {
  if (file.size > 8192) {
    throw new Error("Comparison too large");
  }
  const bytes = await file.arrayBuffer();
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  const view = object(JSON.parse(raw));
  const pair = {
    comparison: 1,
    pinned: savedLocator(view.pinned, project),
    current: savedLocator(view.current, project),
  };
  // Only accept the exact export format. JSON.parse alone hides duplicate keys.
  if (JSON.stringify(pair) !== raw) {
    throw new Error("Invalid comparison");
  }
  return pair;
}

/** @param {Locator|undefined} pinned @param {Locator|undefined} current */
function downloadComparison(pinned, current) {
  if (!pinned || !current) {
    return;
  }
  const file = new Blob(
    [
      JSON.stringify({
        comparison: 1,
        pinned,
        current,
      }),
    ],
    { type: "application/json" },
  );
  const link = document.createElement("a");
  link.download = "doodle-comparison.json";
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** @param {unknown} value @param {string} projectId @returns {Hit} */
function parseHit(value, projectId) {
  const item = object(value);
  const id = string(item.id);
  const kind = string(item.kind);
  const count = number(item.count);
  const excerpt = string(item.excerpt);
  if (!["note", "question", "source"].includes(kind) || !count || !id) {
    throw new Error("Invalid result");
  }
  if (item.versionId === undefined) {
    const label =
      kind === "source"
        ? "Source metadata"
        : kind === "note"
          ? "Note"
          : "Question";
    return { id, label, excerpt, count, locator: null };
  }
  const locator = {
    version: 1,
    projectId,
    id,
    versionId: string(item.versionId),
    sha256: string(item.sha256),
    startByte: number(item.startByte),
    endByte: number(item.endByte),
  };
  if (
    kind !== "source" ||
    !locator.versionId ||
    !/^[a-f0-9]{64}$/.test(locator.sha256)
  ) {
    throw new Error("Invalid source");
  }
  return {
    id,
    label: string(item.origin ?? "Original"),
    excerpt,
    count,
    locator,
  };
}

/** @param {unknown} data @param {string} project */
function parsePage(data, project) {
  const page = object(data);
  if (page.version !== 1 || page.projectId !== project) {
    throw new Error("Wrong project");
  }
  const hits = array(page.matches, pageSize).map((item) =>
    parseHit(item, project),
  );
  const gaps = array(page.gaps, 100).map((item) => {
    const gap = object(item);
    return (
      string(gap.reason) +
      " · " +
      string(gap.id) +
      (gap.versionId ? " / " + string(gap.versionId) : "")
    );
  });
  return {
    hits,
    gaps,
    total: number(page.total),
    indexed: number(page.indexed),
    incomplete: number(page.incomplete),
    next: string(page.next ?? ""),
  };
}

/** @param {unknown} value @param {Locator} locator */
export async function verifyPassage(value, locator) {
  const data = object(value);
  const actual = object(data.locator);
  if (Object.entries(locator).some(([k, v]) => actual[k] !== v)) {
    throw new Error("Wrong locator");
  }
  const before = string(data.before);
  const quote = string(data.quote);
  const after = string(data.after);
  const text = before + quote + after;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  const hex = Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  if (
    hex !== locator.sha256 ||
    !quote ||
    encoder.encode(before).length !== locator.startByte ||
    locator.startByte + encoder.encode(quote).length !== locator.endByte
  ) {
    throw new Error("Changed content");
  }
  const info =
    "Captured " +
    string(data.capturedAt)
      .replace(/\.\d+Z$/, "Z")
      .replace("T", " ")
      .replace("Z", " UTC") +
    " · " +
    string(data.parser) +
    " v" +
    string(data.parserVersion);
  return {
    before,
    quote,
    after,
    origin: string(data.origin),
    info,
  };
}

/** @param {unknown} value @param {Locator} locator @param {string} phrase @param {number} count */
async function verify(value, locator, phrase, count) {
  const { before, quote, after, info, origin } = await verifyPassage(
    value,
    locator,
  );
  if (quote !== phrase) {
    throw new Error("Changed content");
  }
  const text = before + quote + after;
  const positions = [];
  for (
    let at = text.indexOf(phrase);
    at >= 0;
    at = text.indexOf(phrase, at + phrase.length)
  ) {
    positions.push(at);
  }
  if (positions.length !== count || positions[0] !== before.length) {
    throw new Error("Changed matches");
  }
  return {
    locator,
    positions,
    phrase,
    text,
    info,
    origin,
  };
}

/** @param {string} id */
function button(id) {
  const control = element(id);
  if (!(control instanceof HTMLButtonElement)) {
    throw new Error("Missing button");
  }
  return control;
}

/** @param {boolean} searching */
function switchView(searching) {
  for (const id of ["explorer", "current", "notice"]) {
    element(id).hidden = searching;
  }
  for (const id of ["search-panel", "inspection", "coverage"]) {
    element(id).hidden = !searching;
  }
  element("divider").setAttribute(
    "aria-controls",
    searching ? "results" : "list",
  );
}

/** @param {string} token @param {string} project @param {Session} session */
export function enableLibrary(token, project, session) {
  const library = new Library(token, project, session);
  library.bind();
  return () => ({ current: library.selection, pinned: library.pinned.locator });
}

/** @param {{signal:AbortSignal}} options */
function bindResultKeys(options) {
  const hits = element("hits");
  const phrase = input("phrase");
  const preview = element("original");
  const current = () =>
    Array.from(hits.querySelectorAll("button")).find((row) =>
      row.hasAttribute("aria-current"),
    );
  phrase.addEventListener(
    "keydown",
    (event) => {
      const row = current() ?? hits.querySelector("button");
      if (event.key === "ArrowDown" && row && !event.isComposing) {
        event.preventDefault();
        row.focus();
      }
    },
    options,
  );

  // The result page takes one Tab stop. Browsing rows leaves the open passage intact.
  hits.addEventListener(
    "focusin",
    (event) => {
      if (event.target instanceof HTMLButtonElement) {
        for (const row of hits.querySelectorAll("button")) {
          row.tabIndex = row === event.target ? 0 : -1;
        }
      }
    },
    options,
  );
  hits.addEventListener(
    "keydown",
    (event) => {
      const row = event.target;
      if (
        !(row instanceof HTMLButtonElement) ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const target = new Map([
        ["ArrowUp", row.previousElementSibling ?? row],
        ["ArrowDown", row.nextElementSibling ?? row],
        ["Home", hits.firstElementChild],
        ["End", hits.lastElementChild],
        ["Escape", phrase],
        ["ArrowRight", preview],
      ]).get(event.key);
      if (target instanceof HTMLElement) {
        event.preventDefault();
        if (target === preview && row !== current()) {
          row.click();
        }
        target.focus();
      }
    },
    options,
  );
  preview.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        (current() ?? phrase).focus();
      }
    },
    options,
  );
}

// Native selections can run backwards and cross the mark for a search
// match. Work in document order and exclude the heading and metadata.
function highlightedText() {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  const passage = element("original").querySelector("p");
  if (
    !passage?.contains(range.startContainer) ||
    !passage.contains(range.endContainer)
  ) {
    return undefined;
  }
  return { range, passage };
}

// A DOM offset can land in the middle of a supplementary character.
/** @param {Node} node @param {number} offset */
function splitsCharacter(node, offset) {
  return (
    node instanceof Text && /[\uDC00-\uDFFF]/.test(node.data.charAt(offset))
  );
}

function selectableText() {
  const highlight = highlightedText();
  if (!highlight) {
    return undefined;
  }
  const { range } = highlight;
  if (
    splitsCharacter(range.startContainer, range.startOffset) ||
    splitsCharacter(range.endContainer, range.endOffset)
  ) {
    return undefined;
  }
  return highlight;
}

class Library {
  /** @type {AbortController|undefined} */ opening;
  /** @type {AbortController|undefined} */ pending;
  /** @type {Awaited<ReturnType<typeof verify>>|undefined} */ source;
  browsing = false;
  otherQuery = "";
  cursors = [""];
  index = 0;
  position = 0;
  /** @type {Locator|undefined} */ selection;
  citation = new Citation("");
  pinned = new Citation("pinned-");
  picker = new PassagePicker();
  start = 0;
  end = 0;
  /** @param {string} token @param {string} project @param {Session} session */
  constructor(token, project, session) {
    this.token = token;
    this.project = project;
    this.session = session;
  }

  bind() {
    const { signal } = this.session;
    const options = { signal };
    const form = element("query");
    if (!(form instanceof HTMLFormElement)) {
      throw new Error("Missing form");
    }
    form.reset();
    this.bindComparison(form);
    this.bindReference(options);
    bindResultKeys(options);
    element("explore").hidden = false;
    element("boards").addEventListener(
      "click",
      () => this.cancelRestore(),
      options,
    );
    this.reset();
    this.bindSearchFiles(options);
    this.bindSources(options);
    this.bindHighlights(options);
    element("explore").addEventListener(
      "click",
      () => {
        showView("explore");
        switchView(true);
        this.showComparison(true);
        input("phrase").focus();
      },
      options,
    );
    element("back").addEventListener(
      "click",
      () => {
        this.cancelRestore();
        switchView(false);
        this.showComparison(false);
        element("list").focus();
      },
      options,
    );
    form.addEventListener("input", () => this.reset(), options);
    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        this.reset();
        this.search(0);
      },
      options,
    );
    button("next-page").addEventListener(
      "click",
      () => this.search(this.index + 1),
      options,
    );
    button("previous-page").addEventListener(
      "click",
      () => this.search(this.index - 1),
      options,
    );
    button("earlier").addEventListener(
      "click",
      () => this.show(this.position - 1),
      options,
    );
    button("later").addEventListener(
      "click",
      () => this.show(this.position + 1),
      options,
    );
    button("adjust-passage").addEventListener(
      "click",
      () => {
        const source = this.source;
        if (source) {
          this.cancelRestore();
          this.picker.open(source.text, this.start, this.end, (start, end) => {
            if (this.source === source) {
              this.present(source, start, end);
              button("adjust-passage").focus();
            }
          });
        }
      },
      options,
    );
    button("match").addEventListener(
      "click",
      () => {
        this.show(this.position);
        button("adjust-passage").focus();
      },
      options,
    );
    button("copy").addEventListener(
      "click",
      () => this.citation.copy(),
      options,
    );
    button("copy-pinned").addEventListener(
      "click",
      () => this.pinned.copy(),
      options,
    );
    button("pin-original").addEventListener("click", () => this.pin(), options);
    button("unpin-original").addEventListener(
      "click",
      () => {
        this.release();
        if (this.selection) {
          button("pin-original").focus();
        } else {
          input("phrase").focus();
        }
      },
      options,
    );
    button("return-pinned").addEventListener(
      "click",
      () => {
        const article = element("pinned-original");
        article.focus();
        reveal(article);
      },
      options,
    );
    signal.addEventListener("abort", () => {
      this.token = "";
      this.release();
      this.reset();
      form.reset();
      switchView(false);
      element("explore").hidden = true;
      element("original").replaceChildren();
      element("summary").textContent = "";
    });
  }

  /** @param {{signal:AbortSignal}} options */
  bindHighlights(options) {
    const action = button("use-highlight");
    document.addEventListener(
      "selectionchange",
      () => {
        action.hidden = !this.source || !selectableText();
      },
      options,
    );
    // Keep the native range intact until the click handler can verify it.
    action.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      options,
    );
    action.addEventListener(
      "click",
      () => {
        const highlight = selectableText();
        if (!highlight || !this.source) {
          return;
        }
        // Only measure the prefix on acceptance, never on every pointer move.
        const { range, passage } = highlight;
        const prefix = document.createRange();
        prefix.selectNodeContents(passage);
        prefix.setEnd(range.startContainer, range.startOffset);
        const start = prefix.toString().length;
        const quote = range.toString();
        if (
          !quote ||
          passage.textContent !== this.source.text ||
          !this.source.text.startsWith(quote, start)
        ) {
          return;
        }
        document.getSelection()?.removeAllRanges();
        this.present(this.source, start, start + quote.length);
        element("original").focus();
      },
      options,
    );
  }

  /** @param {{signal:AbortSignal}} options */
  bindSources(options) {
    button("browse").addEventListener(
      "click",
      () => {
        const field = input("phrase");
        [field.value, this.otherQuery] = [this.otherQuery, field.value];
        this.browsing = !this.browsing;
        sourceMode(this.browsing);
        this.reset();
        field.focus();
        if (this.browsing) {
          this.search(0);
        }
      },
      options,
    );
    button("browse-select").addEventListener(
      "click",
      () => button("adjust-passage").click(),
      options,
    );
    options.signal.addEventListener("abort", () => {
      this.otherQuery = "";
      sourceMode(false);
    });
  }

  /** @param {{signal:AbortSignal}} options */
  bindSearchFiles(options) {
    const file = input("search-file");
    const kind = element("kind");
    const status = element("search-file-status");
    if (!(kind instanceof HTMLSelectElement)) {
      throw new Error("Missing search filter");
    }
    button("save-search").addEventListener(
      "click",
      () => {
        this.cancelRestore();
        try {
          saveSearch(
            this.project,
            input("phrase").value,
            kind.value,
            input("history").checked,
          );
        } catch {
          status.textContent = "Cannot save. Check the phrase and filters.";
        }
      },
      options,
    );
    button("open-search").addEventListener(
      "click",
      () => file.click(),
      options,
    );
    file.addEventListener(
      "change",
      () => {
        const selected = file.files?.[0];
        file.value = "";
        if (!selected) {
          return;
        }
        this.cancelRestore();
        this.opening = new AbortController();
        const { signal } = this.opening;
        readSearch(selected, this.project)
          .then((query) => {
            if (signal.aborted) {
              return;
            }
            this.reset();
            input("phrase").value = query.phrase;
            kind.value = query.kind;
            input("history").checked = query.history;
            status.textContent = "Review the search and press Enter to run it.";
            input("phrase").focus();
          })
          .catch(() => {
            if (!signal.aborted) {
              status.textContent =
                "Cannot open this search. Check the file and project.";
            }
          });
      },
      options,
    );
    options.signal.addEventListener("abort", () => {
      element("search-files").removeAttribute("open");
      file.value = "";
    });
  }

  /** @param {{signal:AbortSignal}} options */
  bindReference(options) {
    const dialog = element("reference-dialog");
    const field = element("reference-text");
    if (
      !(dialog instanceof HTMLDialogElement) ||
      !(field instanceof HTMLTextAreaElement)
    ) {
      throw new Error("Missing reference controls");
    }
    const status = element("reference-status");
    const submit = button("show-passage");
    let opening = new AbortController();
    const close = () => {
      opening.abort();
      dialog.close();
      field.value = "";
      status.textContent = "";
      field.readOnly = submit.disabled = false;
      submit.textContent = "Show passage";
    };
    button("open-reference").addEventListener(
      "click",
      () => {
        this.cancelRestore();
        dialog.showModal();
        field.focus();
      },
      options,
    );
    button("cancel-reference").addEventListener("click", close, options);
    dialog.addEventListener("cancel", close, options);
    options.signal.addEventListener("abort", close);
    field.addEventListener(
      "input",
      () => {
        status.textContent = "";
        submit.textContent = field.value.includes('"width"')
          ? "Show region"
          : "Show passage";
      },
      options,
    );
    submit.addEventListener(
      "click",
      () => {
        let locator;
        try {
          locator = readReference(field.value, this.project);
        } catch {
          status.textContent =
            "Paste a valid passage or region reference from this project.";
          field.focus();
          return;
        }
        opening = new AbortController();
        const { signal } = opening;
        status.textContent = "Checking the original…";
        field.readOnly = submit.disabled = true;
        const openingSource =
          "width" in locator
            ? this.resolveImage(locator, signal, locator)
            : this.resolve(locator, signal);
        openingSource
          .then((source) => {
            if (!signal.aborted) {
              close();
              if (source instanceof DocumentFragment) {
                this.pending?.abort();
                element("hits")
                  .querySelector("[aria-current]")
                  ?.removeAttribute("aria-current");
                this.showImage(source);
                element("original").focus();
              } else {
                this.showReference(source);
              }
            }
          })
          .catch(() => {
            if (!signal.aborted) {
              field.readOnly = submit.disabled = false;
              status.textContent =
                "Cannot verify this reference. Check the version and the original file.";
              field.focus();
            }
          });
      },
      options,
    );
  }

  /** @param {Awaited<ReturnType<typeof verify>>} source */
  showReference(source) {
    this.pending?.abort();
    element("hits")
      .querySelector("[aria-current]")
      ?.removeAttribute("aria-current");
    this.source = source;
    this.show(0);
    element("material").textContent = "Referenced passage";
    element("original").focus();
  }

  /** @param {HTMLFormElement} form */
  bindComparison(form) {
    const field = input("comparison-file");
    const options = { signal: this.session.signal };
    button("save-comparison").addEventListener(
      "click",
      () => downloadComparison(this.pinned.locator, this.selection),
      options,
    );
    button("open-comparison").addEventListener(
      "click",
      () => field.click(),
      options,
    );
    field.addEventListener(
      "change",
      () => {
        const file = field.files?.[0];
        field.value = "";
        if (file) {
          this.restore(file, form).catch(() => {
            element("comparison-status").textContent =
              "Cannot open comparison. Check the file, project and both originals.";
          });
        }
      },
      options,
    );
  }

  cancelRestore() {
    this.opening?.abort();
    element("search-file-status").textContent = "";
    element("comparison-status").textContent = "";
  }

  /** @param {Locator} locator @param {AbortSignal} signal */
  async resolve(locator, signal) {
    const data = await this.request("passage", locator, signal);
    const { before, quote, after, info, origin } = await verifyPassage(
      data,
      locator,
    );
    return {
      locator,
      positions: [before.length],
      phrase: quote,
      text: before + quote + after,
      info,
      origin,
    };
  }

  /** @param {File} file @param {HTMLFormElement} form */
  async restore(file, form) {
    this.cancelRestore();
    this.opening = new AbortController();
    const { signal } = this.opening;
    const status = element("comparison-status");
    status.textContent = "Checking both originals…";
    try {
      const pair = await readComparison(file, this.project);
      signal.throwIfAborted();
      const [left, right] = await Promise.all([
        this.resolve(pair.pinned, signal),
        this.resolve(pair.current, signal),
      ]);
      signal.throwIfAborted();
      this.browsing = false;
      this.otherQuery = "";
      sourceMode(false);
      this.reset();
      form.reset();
      this.pinned.set(left.locator, left.origin);
      this.source = right;
      this.showComparison(true);
      this.show(0);
      const start = left.positions[0] ?? 0;
      renderOriginal(
        element("pinned-original"),
        left,
        start,
        start + left.phrase.length,
      );
      element("summary").textContent =
        "Saved comparison opened. Search to change the right passage.";
      element("original").focus();
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    }
  }

  /** @param {boolean} searching */
  showComparison(searching) {
    const visible = searching && Boolean(this.pinned.locator);
    this.comparisonActions(visible);
    element("comparison").hidden = !visible;
    button("pin-original").hidden = visible;
    element("fixed").hidden = visible || !this.session.hasPinnedNote();
  }

  /** @param {boolean} visible */
  comparisonActions(visible) {
    const ready = visible && this.selection && this.pinned.locator;
    button("save-comparison").hidden = !ready;
    button("place-comparison").hidden =
      !ready ||
      button("place-passage").hidden ||
      this.pinned.reference === this.citation.reference;
  }

  pin() {
    if (!this.selection || !this.source || this.pinned.locator) {
      return;
    }
    this.cancelRestore();
    this.pinned.set(this.selection, this.source.origin);
    this.showComparison(true);
    renderOriginal(
      element("pinned-original"),
      this.source,
      this.start,
      this.end,
    );
    input("phrase").focus();
    input("phrase").select();
  }

  release() {
    this.cancelRestore();
    this.pinned.clear();
    element("pinned-original").replaceChildren();
    this.showComparison(false);
  }

  reset() {
    this.pending?.abort();
    this.cursors = [""];
    this.index = 0;
    element("results").scrollTop = 0;
    element("summary").textContent = this.browsing
      ? "Filter by exact, case-sensitive file name."
      : "Search uses exact, case-sensitive text.";
    element("coverage").textContent = this.browsing
      ? "Source inventory"
      : "Project search";
    element("hits").replaceChildren();
    element("pages").hidden = true;
    element("range").textContent = "";
    element("gaps").hidden = true;
    element("gaps").removeAttribute("open");
    element("gap-label").textContent = "";
    element("exclusions").replaceChildren();
    this.clear(
      "Choose an original to inspect its text. Pin a note before searching to compare it here.",
    );
  }

  /** @param {string} message */
  clear(message) {
    this.cancelRestore();
    this.comparisonActions(false);
    button("open-reference").disabled = false;
    this.picker.close();
    this.source = undefined;
    this.selection = undefined;
    this.citation.clear();
    element("use-highlight").hidden = true;
    element("browse-select").hidden = true;
    element("material").textContent = "Preview";
    element("original").textContent = message;
    element("original").scrollTop = 0;
    element("citation").hidden = element("occurrences").hidden = true;
    element("position").textContent = "";
  }

  /** @param {string} route @param {object} body @param {AbortSignal} signal @returns {Promise<unknown>} */
  async request(route, body, signal) {
    const response = await fetch("/api/v1/" + route, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + this.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([
        signal,
        this.session.signal,
        AbortSignal.timeout(9000),
      ]),
    });
    if (response.status === 403 || response.status === 401) {
      this.session.close(
        "Library access ended. Request a new code and use approve-library.",
      );
    }
    if (response.status === 404 && route === "passage") {
      throw new Error("No text reader");
    }
    if (response.status === 429) {
      throw new Error("busy");
    }
    if (response.status === 409) {
      throw new Error("stale");
    }
    if (!response.ok) {
      throw new Error("Unavailable");
    }
    return response.json();
  }

  /** @param {number} index */
  search(index) {
    const kind = element("kind");
    const phrase = input("phrase").value;
    const cursor = this.cursors[index];
    if (!(kind instanceof HTMLSelectElement) || cursor === undefined) {
      return;
    }
    const summary = element("summary");
    if (
      (!this.browsing || phrase !== "") &&
      (!phrase.trim() || encoder.encode(phrase).length > 1024)
    ) {
      summary.textContent = "Enter up to 1,024 UTF-8 bytes of visible text.";
      return;
    }
    this.pending?.abort();
    this.pending = new AbortController();
    const { signal } = this.pending;
    this.clear("Searching…");
    button("open-reference").disabled = true;
    summary.textContent = "Searching…";
    element("hits").replaceChildren();
    element("gaps").hidden = element("pages").hidden = true;
    element("coverage").textContent = "Searching…";
    const options = {
      projectId: this.project,
      history: input("history").checked,
      cursor,
      limit: pageSize,
    };
    const body = this.browsing
      ? { ...options, name: phrase }
      : { ...options, kind: kind.value, phrase, rebuild: false };
    this.request(this.browsing ? "sources" : "search", body, signal)
      .then((data) => {
        if (signal.aborted) {
          return;
        }
        if (this.browsing) {
          this.renderSources(
            sourcePage(data, this.project, index, pageSize),
            index,
          );
        } else {
          this.render(parsePage(data, this.project), index, phrase);
        }
      })
      .catch((error) => {
        if (signal.aborted) {
          return;
        }
        this.reset();
        summary.textContent =
          error instanceof Error && error.message === "stale"
            ? "Project changed. Search again from the first page."
            : "Search unavailable. Try again.";
      });
  }

  /** @param {ReturnType<typeof parsePage>} page @param {number} index @param {string} phrase */
  render(page, index, phrase) {
    element("summary").textContent =
      page.total +
      (page.total === 1 ? " matching document" : " matching documents");
    element("coverage").textContent =
      page.indexed + " indexed · " + page.incomplete + " excluded";
    element("gaps").hidden = !page.incomplete;
    element("gap-label").textContent =
      page.incomplete + " excluded · " + page.gaps.length + " listed";
    element("exclusions").replaceChildren(
      ...page.gaps.map((reason) => {
        const li = document.createElement("li");
        li.textContent = reason;
        return li;
      }),
    );
    this.clear(
      page.hits.length
        ? "Select a result to inspect it."
        : "No matches in the indexed material.",
    );
    for (const hit of page.hits) {
      const row = document.createElement("button");
      const name = document.createElement("strong");
      const excerpt = document.createElement("span");
      name.textContent =
        hit.label +
        " · " +
        hit.count +
        (hit.count === 1 ? " match" : " matches");
      highlight(excerpt, hit.excerpt, phrase);
      if (hit.locator && hit.locator.startByte > 64) {
        excerpt.prepend("…");
      }
      row.append(name, excerpt);
      this.addResult(row, () => this.open(hit, phrase));
    }
    this.finishPage(index, page.next);
  }

  /** @param {ReturnType<typeof sourcePage>} page @param {number} index */
  renderSources(page, index) {
    element("summary").textContent =
      page.total + (page.total === 1 ? " original" : " originals");
    element("coverage").textContent = "Source inventory · Newest first";
    this.clear(
      page.items.length
        ? "Select a file to inspect the original."
        : "No originals found. Check the name filter or import files from the CLI.",
    );
    for (const item of page.items) {
      this.addResult(sourceRow(item), () =>
        this.openOriginal(item.locator, page.images),
      );
    }
    this.finishPage(index, page.next);
  }

  /** @param {HTMLButtonElement} row @param {()=>void} open */
  addResult(row, open) {
    const hits = element("hits");
    row.type = "button";
    row.tabIndex = hits.childElementCount ? -1 : 0;
    row.addEventListener("click", () => {
      hits.querySelector("[aria-current]")?.removeAttribute("aria-current");
      row.setAttribute("aria-current", "true");
      open();
    });
    hits.append(row);
  }

  /** @param {number} index @param {string} next */
  finishPage(index, next) {
    const hits = element("hits");
    const paging = this.index !== index;
    this.index = index;
    this.cursors.length = index + 1;
    if (next) {
      this.cursors.push(next);
    }
    const first = index * pageSize;
    element("pages").hidden = !index && !next;
    button("previous-page").disabled = !index;
    button("next-page").disabled = !next;
    element("range").textContent =
      first + 1 + "–" + (first + hits.childElementCount);
    element("results").scrollTop = 0;
    if (paging && !element("search-panel").hidden) {
      hits.querySelector("button")?.focus();
    }
  }

  /** @param {import("./image-view.js").Identity} locator @param {AbortSignal} signal @param {import("./image-view.js").Region} [selected] */
  async resolveImage(locator, signal, selected) {
    const data = await this.request("image", imageIdentity(locator), signal);
    signal.throwIfAborted();
    const verified = await verifyImage(data, locator, selected);
    signal.throwIfAborted();
    return imageView(verified);
  }

  /** @param {DocumentFragment} view */
  showImage(view) {
    this.clear("");
    element("material").textContent = "Image";
    element("original").replaceChildren(view);
  }

  /** @param {Locator} locator @param {AbortSignal} signal */
  tryImage(locator, signal) {
    this.resolveImage(locator, signal)
      .then((view) => {
        if (!signal.aborted) {
          this.showImage(view);
        }
      })
      .catch((error) => {
        if (!signal.aborted) {
          this.clear(
            error instanceof Error && error.message === "busy"
              ? "Image reader busy. Open the file again."
              : "Cannot open this original. Check the format, image limits and version.",
          );
        }
      });
  }

  /** @param {Locator} locator @param {boolean} images */
  openOriginal(locator, images) {
    this.pending?.abort();
    this.clear("Verifying original…");
    const canReadImage =
      images && locator.endByte > 0 && locator.endByte <= 8 * 1024 * 1024;
    if (
      locator.endByte === 0 ||
      (locator.endByte > 1024 * 1024 && !canReadImage)
    ) {
      element("original").textContent =
        locator.endByte === 0
          ? "This file is empty."
          : "This file exceeds the 1 MiB text reader limit.";
      return;
    }
    this.pending = new AbortController();
    const { signal } = this.pending;
    if (locator.endByte > 1024 * 1024) {
      this.tryImage(locator, signal);
      return;
    }
    this.resolve(locator, signal)
      .then((source) => {
        if (signal.aborted) {
          return;
        }
        if (source.phrase !== source.text) {
          throw new Error("Incomplete original");
        }
        // The full range verifies the file. Only a deliberate selection is a reference.
        this.source = { ...source, positions: [], phrase: "" };
        this.start = this.end = this.position = 0;
        this.citation.identify(locator, source.origin);
        element("material").textContent = "Original";
        renderOriginal(element("original"), this.source, 0, 0);
        element("browse-select").hidden = false;
      })
      .catch((error) => {
        if (
          !signal.aborted &&
          canReadImage &&
          error instanceof Error &&
          error.message === "No text reader"
        ) {
          this.tryImage(locator, signal);
        } else if (!signal.aborted) {
          this.clear(
            "Cannot open this original. The file may be unavailable, unsupported or no longer verifiable.",
          );
        }
      });
  }

  /** @param {Hit} hit @param {string} phrase */
  open(hit, phrase) {
    this.pending?.abort();
    this.clear("Verifying original…");
    const locator = hit.locator;
    if (!locator) {
      element("material").textContent = hit.label + " excerpt";
      const id = document.createElement("small");
      id.textContent = hit.id;
      const text = document.createElement("p");
      highlight(text, hit.excerpt, phrase);
      element("original").replaceChildren(id, text);
      return;
    }
    this.pending = new AbortController();
    const { signal } = this.pending;
    this.request("passage", locator, signal)
      .then((data) => verify(data, locator, phrase, hit.count))
      .then((source) => {
        if (!signal.aborted) {
          this.source = source;
          this.show(0);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          this.clear(
            "Cannot verify this original. Check the source version and search again.",
          );
        }
      });
  }

  /** @param {number} position */
  show(position) {
    const source = this.source;
    const at = source?.positions[position];
    if (!source || at === undefined) {
      return;
    }
    this.position = position;
    this.present(source, at, at + source.phrase.length);
  }

  /** @param {Awaited<ReturnType<typeof verify>>} source @param {number} start @param {number} end */
  present(source, start, end) {
    this.cancelRestore();
    this.start = start;
    this.end = end;
    const position = this.position;
    const before = source.text.slice(0, start);
    const quote = source.text.slice(start, end);
    const startByte = encoder.encode(before).length;
    const endByte = startByte + encoder.encode(quote).length;
    this.selection = { ...source.locator, startByte, endByte };
    this.citation.set(this.selection, source.origin);
    this.comparisonActions(Boolean(this.pinned.locator));
    element("position").textContent =
      position + 1 + " of " + source.positions.length;
    const custom =
      start !== source.positions[position] || quote !== source.phrase;
    button("match").hidden = !custom || !source.positions.length;
    element("use-highlight").hidden = true;
    element("browse-select").hidden = true;
    element("material").textContent = custom ? "Selected passage" : "Original";
    element("citation").hidden = false;
    element("occurrences").hidden = source.positions.length < 2;
    const active = document.activeElement;
    button("earlier").disabled = position === 0;
    button("later").disabled = position === source.positions.length - 1;
    if (active instanceof HTMLButtonElement && active.disabled) {
      button(position === 0 ? "later" : "earlier").focus();
    }
    renderOriginal(element("original"), source, start, end);
  }
}

/** @param {HTMLElement} article @param {Awaited<ReturnType<typeof verify>>} source @param {number} start @param {number} end */
function renderOriginal(article, source, start, end) {
  const before = source.text.slice(0, start);
  const quote = source.text.slice(start, end);
  const heading = document.createElement("h2");
  heading.textContent = source.origin;
  const details = document.createElement("details");
  details.className = "passage-info";
  const summary = document.createElement("summary");
  summary.textContent = "Source details · " + source.info;
  const metadata = document.createElement("small");
  const { id, versionId, sha256 } = source.locator;
  metadata.textContent =
    "Source " + id + "\nVersion " + versionId + "\nSHA-256 " + sha256;
  details.append(summary, metadata);

  const passage = document.createElement("p");
  const mark = document.createElement("mark");
  mark.textContent = quote;
  if (quote) {
    passage.append(before, mark, source.text.slice(end));
  } else {
    passage.textContent = source.text;
  }
  article.replaceChildren(heading, details, passage);
  reveal(article);
}

/** @param {HTMLElement} article */
function reveal(article) {
  const mark = article.querySelector("mark");
  if (!mark) {
    return;
  }
  article.scrollTop = 0;
  const scroll =
    mark.getBoundingClientRect().top - article.getBoundingClientRect().top;
  if (scroll > article.clientHeight - 42) {
    article.scrollTop = scroll - article.clientHeight / 3;
  }
}

class Citation {
  /** @type {Locator|undefined} */ locator;
  get reference() {
    return this.locator ? JSON.stringify(this.locator) : "";
  }
  /** @param {string} prefix */
  constructor(prefix) {
    this.field = input(prefix + "reference");
    this.message = element(prefix + "copied");
    this.bytes = element(prefix + "bytes");
    this.identity = element((prefix || "current-") + "identity");
  }

  clear() {
    this.locator = undefined;
    this.field.hidden = true;
    this.field.value = "";
    this.message.textContent = "";
    this.bytes.textContent = "";
    this.identity.replaceChildren();
  }

  /** @param {Locator} locator @param {string} origin */
  identify(locator, origin) {
    const name = document.createElement("bdi");
    name.textContent = origin;
    name.title = origin;
    const version = document.createElement("span");
    version.textContent = "Version " + locator.versionId;
    this.identity.replaceChildren(name, version);
  }

  /** @param {Locator} locator @param {string} origin */
  set(locator, origin) {
    this.clear();
    this.identify(locator, origin);
    this.locator = locator;
    this.bytes.textContent =
      "Bytes " + locator.startByte + "–" + (locator.endByte - 1);
  }

  copy() {
    const reference = this.reference;
    if (!reference) {
      return;
    }
    const showReference = () => {
      if (reference !== this.reference) {
        return;
      }
      const field = this.field;
      field.hidden = false;
      field.value = reference;
      field.select();
      this.message.textContent = "Copy the selected JSON.";
    };
    if (!navigator.clipboard) {
      showReference();
      return;
    }
    navigator.clipboard
      .writeText(reference)
      .then(() => {
        if (reference === this.reference) {
          this.message.textContent = "Copied";
        }
      })
      .catch(showReference);
  }
}

/** @param {HTMLElement} node @param {string} excerpt @param {string} phrase */
function highlight(node, excerpt, phrase) {
  const at = excerpt.indexOf(phrase);
  if (at < 0) {
    node.textContent = excerpt;
    return;
  }
  const mark = document.createElement("mark");
  mark.textContent = phrase;
  node.append(excerpt.slice(0, at), mark, excerpt.slice(at + phrase.length));
}
