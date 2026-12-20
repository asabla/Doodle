import { element, input } from "./reader.js";
import { array, record, text, integer } from "./board.js";

/** @param {boolean} browsing */
export function sourceMode(browsing) {
  const field = input("phrase");
  field.required = !browsing;
  field.setAttribute(
    "aria-label",
    browsing ? "File name contains" : "Exact phrase",
  );
  field.placeholder = browsing ? "File name contains…" : "Exact phrase";
  element("run-search").textContent = browsing ? "Filter" : "Search";
  element("browse").textContent = browsing ? "Search text" : "Browse sources";
  element("search-files").hidden = browsing;
  element("kind").hidden = browsing;
}

/** @param {unknown} value */
function id(value) {
  const token = text(value);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(token)) {
    throw new Error("Invalid source ID");
  }
  return token;
}

/** @param {unknown} value @param {string} projectId */
function sourceItem(value, projectId) {
  const item = record(value);
  const size = integer(item.size);
  const digest = text(item.sha256);
  const date = new Date(text(item.capturedAt));
  if (
    size < 0 ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    typeof item.earlier !== "boolean" ||
    !Number.isFinite(date.getTime())
  ) {
    throw new Error("Invalid source version");
  }
  return {
    locator: {
      version: 1,
      projectId,
      id: id(item.sourceId),
      versionId: id(item.versionId),
      sha256: digest,
      startByte: 0,
      endByte: size,
    },
    origin: text(item.origin),
    earlier: item.earlier,
    captured: date.toISOString().slice(0, 16).replace("T", " ") + " UTC",
  };
}

/** @param {unknown} value @param {string} project @param {number} index @param {number} limit */
export function sourcePage(value, project, index, limit) {
  const page = record(value);
  const total = integer(page.total);
  const entries = array(page.items);
  const next = text(page.next ?? "");
  const remaining = total - index * limit;
  const hasMore = remaining > limit;
  if (
    page.version !== 1 ||
    page.projectId !== project ||
    entries.length !== Math.min(limit, remaining) ||
    Boolean(next) !== hasMore
  ) {
    throw new Error("Invalid source page");
  }
  return {
    images: page.imageReader === true,
    total,
    next,
    items: entries.map((item) => sourceItem(item, project)),
  };
}

/** @param {ReturnType<typeof sourceItem>} item */
export function sourceRow(item) {
  const row = document.createElement("button");
  row.className = "source-row";
  const name = document.createElement("strong");
  name.dir = "auto";
  name.textContent = item.origin || item.locator.id;
  const detail = document.createElement("small");
  const size = item.locator.endByte;
  detail.textContent =
    (item.earlier ? "Earlier" : "Latest") +
    " · " +
    item.captured +
    " · " +
    size.toLocaleString() +
    (size === 1 ? " byte" : " bytes");
  const version = document.createElement("code");
  version.textContent = "Version " + item.locator.versionId;
  row.append(name, detail, version);
  return row;
}
