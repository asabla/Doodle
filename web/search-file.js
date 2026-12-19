/** @param {unknown} value @returns {value is string} */
function validPhrase(value) {
  // A single-line input would silently remove line breaks on restore.
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\r\n\0\uD800-\uDFFF]/u.test(value) &&
    new TextEncoder().encode(value).length <= 1024
  );
}

/** @param {unknown} data @param {string} projectId */
function criteria(data, projectId) {
  if (
    !data ||
    typeof data !== "object" ||
    !("search" in data) ||
    data.search !== 1 ||
    !("projectId" in data) ||
    data.projectId !== projectId ||
    !("phrase" in data) ||
    !validPhrase(data.phrase) ||
    !("kind" in data) ||
    typeof data.kind !== "string" ||
    !["", "source", "note", "question"].includes(data.kind) ||
    !("history" in data) ||
    typeof data.history !== "boolean"
  ) {
    throw new Error("Invalid search");
  }
  return {
    search: 1,
    projectId,
    phrase: data.phrase,
    kind: data.kind,
    history: data.history,
  };
}

/** @param {Blob} file @param {string} projectId */
export async function readSearch(file, projectId) {
  if (file.size > 8192) {
    throw new Error("Search too large");
  }
  const bytes = await file.arrayBuffer();
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  const query = criteria(JSON.parse(raw), projectId);
  // Accept only the exported representation, including a single copy of each field.
  if (JSON.stringify(query) !== raw) {
    throw new Error("Invalid search format");
  }
  return query;
}

/** @param {string} projectId @param {string} phrase @param {string} kind @param {boolean} history */
export function saveSearch(projectId, phrase, kind, history) {
  const query = criteria(
    { search: 1, projectId, phrase, kind, history },
    projectId,
  );
  const file = new Blob([JSON.stringify(query)], { type: "application/json" });
  const link = document.createElement("a");
  link.download = "doodle-search.json";
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
