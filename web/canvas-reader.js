import { element } from "./reader.js";
import { verifyPassage } from "./library.js";
import { integer, record, text } from "./board.js";

/** @typedef {import("./board.js").Item} Item */
/** @typedef {(route:string,body:object,signal:AbortSignal)=>Promise<Record<string,unknown>>} Post */

export class CanvasReader {
  pane = element("canvas-reader");
  article = element("material-body");
  /** @type {AbortController|undefined} */ pending;
  placement = "";

  /** @param {string} project @param {Post} post */
  constructor(project, post) {
    this.project = project;
    this.post = post;
  }

  close() {
    this.pending?.abort();
    this.placement = "";
    this.pane.hidden = true;
    this.article.replaceChildren();
    element("material-kind").textContent = "";
  }

  /** @param {Set<string>} placements */
  retain(placements) {
    if (this.placement && !placements.has(this.placement)) {
      this.close();
    }
  }

  /** @param {Item} item @param {AbortSignal} signal */
  async read(item, signal) {
    const l = item.locator;
    if (l) {
      const response = await this.post("/passage", l, signal);
      const source = await verifyPassage(response, l);
      return {
        heading: source.origin,
        body: source.quote,
        context: source,
        info:
          source.info +
          "\nVersion " +
          l.versionId +
          " · Bytes " +
          l.startByte +
          "–" +
          (l.endByte - 1),
      };
    }
    const result = await this.post(
      "",
      {
        version: 1,
        projectId: this.project,
        operation: "readNote",
        id: item.noteId,
      },
      signal,
    );
    const note = record(result.note);
    if (
      !item.noteId ||
      note.id !== item.noteId ||
      note.projectId !== this.project
    ) {
      throw new Error("Wrong note");
    }
    return {
      heading: "Shared note · r" + integer(note.revision),
      body: text(note.text),
      info: "Note " + item.noteId,
    };
  }

  /** @param {Item} item */
  open(item) {
    this.close();
    this.pending = new AbortController();
    const { signal } = this.pending;
    this.placement = item.id;
    this.pane.hidden = false;
    element("material-kind").textContent = item.locator
      ? "Original passage"
      : "Project note";
    this.article.textContent = "Opening material…";
    this.article.focus();
    this.read(item, signal)
      .then((material) => {
        if (!signal.aborted) {
          this.render(material);
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          this.article.textContent = item.locator
            ? "Cannot verify the original version and selection. Check the source and try again."
            : "Cannot open this note. Check the shared record and try again.";
        }
      });
  }

  /** @param {Awaited<ReturnType<CanvasReader["read"]>>} material */
  render(material) {
    const heading = document.createElement("h2");
    heading.textContent = material.heading;
    const metadata = document.createElement("small");
    metadata.textContent = material.info;
    const paragraph = document.createElement("p");
    this.article.replaceChildren(metadata, heading, paragraph);
    this.article.scrollTop = 0;
    if (!material.context) {
      paragraph.textContent = material.body;
      return;
    }
    const mark = document.createElement("mark");
    mark.textContent = material.body;
    paragraph.append(material.context.before, mark, material.context.after);
    const offset =
      mark.getBoundingClientRect().top -
      this.article.getBoundingClientRect().top;
    if (offset > this.article.clientHeight - 48) {
      this.article.scrollTop = offset - this.article.clientHeight / 3;
    }
  }
}
