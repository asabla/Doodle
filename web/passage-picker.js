import { element, input } from "./reader.js";

/** @typedef {(start:number,end:number)=>void} Accept */

// Textarea offsets count UTF-16 units and normalize CRLF to one LF.
// Always slice the verified original so its line endings survive copying.
/** @param {string} text @param {number} offset */
function originalOffset(text, offset) {
  let index = 0;
  for (let i = 0; i < offset && index < text.length; i++) {
    index += text.startsWith("\r\n", index) ? 2 : 1;
  }
  return index;
}

/** @param {string} text @param {number} index */
function displayOffset(text, index) {
  return text.slice(0, index).replaceAll("\r\n", "\n").length;
}

/** @param {string} text @param {number} first @param {number} last */
export function originalRange(text, first, last) {
  const start = originalOffset(text, first);
  const end = originalOffset(text, last);
  const quote = text.slice(start, end);
  if (!quote || /[\uD800-\uDFFF]/u.test(quote)) {
    return undefined;
  }
  return { start, end };
}

// Find in the displayed text. Convert back to original offsets only on acceptance.
/** @param {string} text @param {string} phrase @param {number} start @param {number} end @param {boolean} backwards */
export function findRange(text, phrase, start, end, backwards) {
  if (!phrase) {
    return undefined;
  }
  let index = backwards
    ? text.slice(0, start).lastIndexOf(phrase)
    : text.indexOf(phrase, end);
  const wrapped = index < 0;
  if (wrapped) {
    index = backwards ? text.lastIndexOf(phrase) : text.indexOf(phrase);
  }
  return index < 0 ? undefined : { start: index, wrapped };
}

// Use the original LF boundaries from the text reader. The textarea
// normalizes CRLF and lone CR, so its displayed lines can differ.
/** @param {string} text @param {string} input */
export function lineRange(text, input) {
  const match = /^([1-9]\d{0,4})(?:-([1-9]\d{0,4}))?$/.exec(input.trim());
  if (!match) {
    return undefined;
  }
  const first = Number(match[1]);
  const last = Number(match[2] ?? match[1]);
  let start = 0;
  let offset = 0;
  for (let line = 1; line <= last && offset < text.length; line++) {
    if (line === first) {
      start = offset;
    }
    const lf = text.indexOf("\n", offset);
    offset = lf < 0 ? text.length : lf + 1;
    if (line === last && first <= last) {
      return { start, end: offset };
    }
  }
  return undefined;
}

export class PassagePicker {
  /** @type {AbortController|undefined} */ events;
  constructor() {
    const dialog = element("pick");
    const field = element("pick-text");
    if (
      !(dialog instanceof HTMLDialogElement) ||
      !(field instanceof HTMLTextAreaElement)
    ) {
      throw new Error("Missing passage controls");
    }
    this.dialog = dialog;
    this.field = field;
  }

  /** @param {string} text @param {number} start @param {number} end @param {Accept} accept */
  open(text, start, end, accept) {
    this.close();
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    this.field.value = text;
    this.bindFind(options);
    this.bindLines(text, options);
    this.dialog.addEventListener(
      "close",
      () => {
        if (!this.dialog.open) {
          this.close();
        }
      },
      options,
    );
    element("pick-apply").addEventListener(
      "click",
      () => {
        const range = originalRange(
          text,
          this.field.selectionStart,
          this.field.selectionEnd,
        );
        if (!range) {
          element("pick-error").textContent =
            "Select at least one complete character.";
          this.field.focus();
          return;
        }
        this.close();
        accept(range.start, range.end);
      },
      options,
    );
    this.dialog.showModal();
    this.select(displayOffset(text, start), displayOffset(text, end));
  }

  /** @param {string} text @param {{signal:AbortSignal}} options */
  bindLines(text, options) {
    const field = input("pick-lines");
    const status = element("pick-status");
    const choose = () => {
      const range = lineRange(text, field.value);
      element("pick-error").textContent = "";
      if (!range) {
        status.textContent =
          "Enter a line or range in this original, such as 3 or 3-7.";
        field.focus();
        return;
      }
      status.textContent =
        "Selected original lines " +
        field.value.trim() +
        " including line endings.";
      this.select(
        displayOffset(text, range.start),
        displayOffset(text, range.end),
      );
    };
    element("pick-select-lines").addEventListener("click", choose, options);
    field.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          choose();
        }
      },
      options,
    );
  }

  /** @param {{signal:AbortSignal}} options */
  bindFind(options) {
    const find = input("pick-find");
    find.addEventListener(
      "input",
      () => {
        element("pick-status").textContent = "";
      },
      options,
    );
    element("pick-prev").addEventListener(
      "click",
      () => this.find(true),
      options,
    );
    element("pick-next").addEventListener(
      "click",
      () => this.find(false),
      options,
    );
    this.dialog.addEventListener(
      "keydown",
      (event) => {
        if (event.isComposing) {
          return;
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          find.focus();
          find.select();
        } else if (event.target === find && event.key === "Enter") {
          event.preventDefault();
          this.find(event.shiftKey);
        }
      },
      options,
    );
  }

  /** @param {boolean} backwards */
  find(backwards) {
    const find = input("pick-find");
    const phrase = find.value;
    const status = element("pick-status");
    element("pick-error").textContent = "";
    if (!phrase) {
      status.textContent = "Enter text to find.";
      find.focus();
      return;
    }
    const match = findRange(
      this.field.value,
      phrase,
      this.field.selectionStart,
      this.field.selectionEnd,
      backwards,
    );
    if (!match) {
      status.textContent = "No matches in this original.";
      find.focus();
      return;
    }
    status.textContent = match.wrapped
      ? backwards
        ? "Wrapped to the last match."
        : "Wrapped to the first match."
      : "Match selected.";
    this.select(match.start, match.start + phrase.length);
  }

  /** @param {number} start @param {number} end */
  select(start, end) {
    this.field.focus();
    this.field.setSelectionRange(start, end);
    if (this.field.scrollHeight <= this.field.clientHeight) {
      return;
    }

    // Chromium can leave a programmatic selection off screen. Measure the
    // wrapped prefix at the same text width, excluding any scrollbar.
    const measure = document.createElement("textarea");
    measure.className = "passage-text";
    measure.tabIndex = -1;
    measure.style.visibility = "hidden";
    measure.style.position = "absolute";
    measure.style.height = "0";
    measure.style.overflow = "hidden";
    measure.style.border = "none";
    measure.style.width = this.field.clientWidth + "px";
    measure.value = this.field.value.slice(0, start) + "\u200b";
    this.dialog.append(measure);
    const top = measure.scrollHeight;
    measure.remove();
    this.field.scrollTop = top - this.field.clientHeight / 2;
  }

  close() {
    this.events?.abort();
    this.dialog.close();
    this.field.value = "";
    input("pick-find").value = "";
    input("pick-lines").value = "";
    element("pick-status").textContent = "";
    element("pick-error").textContent = "";
  }
}
