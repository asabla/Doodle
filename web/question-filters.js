import { element, input } from "./reader.js";
import { record, text, array } from "./board.js";

/** @param {string} id */
function select(id) {
  const node = element(id);
  if (!(node instanceof HTMLSelectElement)) {
    throw new Error("Missing filter");
  }
  return node;
}

/** @param {unknown} data */
function criteria(data) {
  const row = record(data);
  const name = text(row.name).trim();
  const filter = text(row.filter);
  const state = text(row.state);
  const order = text(row.order);
  if (
    !name ||
    name.length > 60 ||
    /[\r\n\0]/.test(name + filter) ||
    (filter && !filter.trim()) ||
    new TextEncoder().encode(filter).length > 1024 ||
    !["", "open", "deferred", "resolved", "reopened"].includes(state) ||
    !["oldest", "newest"].includes(order)
  ) {
    throw new Error("Invalid saved filter");
  }
  return { name, filter, state, order };
}

/** @param {string|null} raw */
export function filters(raw) {
  if (raw === null) {
    return [];
  }
  if (raw.length > 160000) {
    throw new Error("Too large");
  }
  const entries = array(JSON.parse(raw)).map(criteria);
  if (
    entries.length > 20 ||
    new Set(entries.map((row) => row.name)).size !== entries.length
  ) {
    throw new Error("Invalid filters");
  }
  return entries;
}

/** @param {string} label @param {()=>void} action */
function control(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

/** @param {string} project @param {AbortSignal} signal @param {()=>void} reload */
export function enableFilters(project, signal, reload) {
  const panel = element("q-saved");
  const list = element("q-choices");
  const title = element("q-saved-title");
  const feedback = element("q-feedback");
  const name = input("q-name");
  const form = element("q-store");
  let key = "";
  panel.hidden = true;
  const bytes = new TextEncoder().encode(project);
  crypto.subtle
    .digest("SHA-256", bytes)
    .then((digest) => {
      if (signal.aborted) {
        return;
      }
      key =
        "doodle.question-filters.v1." +
        Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
      panel.hidden = false;
      update();
    })
    .catch(() => {
      if (!signal.aborted) {
        panel.hidden = false;
        feedback.textContent = "Saved filters unavailable.";
      }
    });
  /** @param {ReturnType<typeof criteria>} row */
  function apply(row) {
    input("q-filter").value = row.filter;
    select("q-state").value = row.state;
    select("q-order").value = row.order;
    panel.removeAttribute("open");
    name.value = "";
    input("q-filter").focus();
    reload();
  }

  /** @param {ReturnType<typeof filters>} entries */
  function render(entries) {
    title.textContent = "Saved filters (" + entries.length + ")";
    list.replaceChildren();
    for (const row of entries) {
      const line = document.createElement("div");
      line.className = "q-buttons";
      const forget = control("Remove", () => {
        update(row, true);
        title.focus();
      });
      forget.setAttribute("aria-label", "Remove filter " + row.name);
      line.append(
        control(row.name, () => apply(row)),
        forget,
      );
      list.append(line);
    }
  }

  /** @param {ReturnType<typeof criteria>} [row] @param {boolean} [remove] */
  function update(row, remove = false) {
    if (signal.aborted || !key) {
      return;
    }
    feedback.textContent = "";
    try {
      let entries = filters(localStorage.getItem(key));
      render(entries);
      if (!row) {
        return;
      }
      if (remove) {
        entries = entries.filter(
          (item) =>
            item.name !== row.name ||
            item.filter !== row.filter ||
            item.state !== row.state ||
            item.order !== row.order,
        );
      } else if (entries.some((item) => item.name === row.name)) {
        feedback.textContent = "Choose a different name.";
        return;
      } else if (entries.length === 20) {
        feedback.textContent = "Remove a filter before saving another.";
        return;
      } else {
        entries.push(row);
      }
      if (entries.length) {
        localStorage.setItem(key, JSON.stringify(entries));
      } else {
        localStorage.removeItem(key);
      }
      render(entries);
      if (!remove) {
        name.value = "";
      }
      feedback.textContent = remove
        ? "Filter removed."
        : "Saved in this browser.";
    } catch {
      feedback.textContent =
        "Saved filters unavailable. Check this browser’s site storage.";
    }
  }
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      try {
        update(
          criteria({
            name: name.value,
            filter: input("q-filter").value,
            state: select("q-state").value,
            order: select("q-order").value,
          }),
        );
      } catch {
        feedback.textContent =
          "Enter a name and a valid filter of up to 1,024 UTF-8 bytes.";
      }
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    panel.removeAttribute("open");
    panel.hidden = true;
    name.value = "";
    feedback.textContent = "";
    list.replaceChildren();
    title.textContent = "Saved filters";
  });
}
