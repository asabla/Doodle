import { element } from "./reader.js";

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
    this.field.focus();
    this.field.setSelectionRange(
      displayOffset(text, start),
      displayOffset(text, end),
    );
  }

  close() {
    this.events?.abort();
    this.dialog.close();
    this.field.value = "";
    element("pick-error").textContent = "";
  }
}
