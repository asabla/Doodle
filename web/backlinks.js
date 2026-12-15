import {
  CanvasConflict,
  CanvasRejection,
  array,
  integer,
  record,
  text,
} from "./board.js";

/** @typedef {(fields:object)=>Promise<Record<string,unknown>>} Request */
/** @typedef {ReturnType<typeof readLink>} Link */

/** @param {unknown} value @param {string} target @param {boolean} archived */
export function readLink(value, target, archived) {
  const row = record(value);
  const revision = integer(row.revision);
  if (row.toId !== target || row.archived !== archived || revision < 1) {
    throw new Error("Wrong relationship");
  }
  return {
    id: text(row.id),
    fromId: text(row.fromId),
    toId: target,
    predicate: text(row.predicate),
    revision,
    archived,
  };
}

/** @param {string} label @param {()=>void} run */
function action(label, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", run);
  return button;
}

/** @param {Request} call @param {Link} row @param {string} key */
async function change(call, row, key) {
  const result = await call({
    operation: row.archived ? "restoreRelationship" : "archiveRelationship",
    id: row.id,
    expectedRevision: row.revision,
    fromId: row.fromId,
    toId: row.toId,
    key,
  });
  const updated = readLink(result.relationship, row.toId, !row.archived);
  if (
    result.kind !== "relationship" ||
    updated.id !== row.id ||
    updated.fromId !== row.fromId ||
    updated.predicate !== row.predicate ||
    updated.revision !== row.revision + 1
  ) {
    throw new Error("Unexpected relationship change");
  }
}

/** @param {HTMLElement} panel @param {Link} row @param {Request} call @param {()=>void} refresh */
function review(panel, row, call, refresh) {
  const detail = document.createElement("p");
  const verb = row.archived ? "Restore" : "Archive";
  detail.textContent =
    verb +
    " “" +
    row.predicate +
    "” across this project? From " +
    row.fromId +
    " to " +
    row.toId +
    ". Relationship " +
    row.id +
    " · Revision " +
    row.revision +
    ". All canvas lines stay in place.";
  detail.id = "relationship-review";
  const state = document.createElement("p");
  state.role = "status";
  const key = crypto.randomUUID();
  let attempted = false;
  const confirm = action("Confirm " + verb.toLowerCase(), () => {
    attempted = true;
    confirm.disabled = cancel.disabled = true;
    state.textContent = "Saving…";
    change(call, row, key)
      .then(() => {
        if (confirm.isConnected) {
          refresh();
        }
      })
      .catch((error) => {
        if (!confirm.isConnected) {
          return;
        }
        cancel.disabled = false;
        cancel.textContent = "Refresh backlinks";
        if (error instanceof CanvasRejection) {
          state.textContent =
            error instanceof CanvasConflict
              ? "This relationship changed. Refresh and review it again."
              : "Change rejected. Check the relationship and its endpoints.";
          return;
        }
        state.textContent =
          "Change not confirmed. Retry or refresh to check the current state.";
        confirm.disabled = false;
        confirm.textContent = "Retry " + verb.toLowerCase();
      });
  });
  const previous = Array.from(panel.childNodes);
  const trigger = document.activeElement;
  const cancel = action("Cancel", () => {
    if (!attempted) {
      panel.replaceChildren(...previous);
      if (trigger instanceof HTMLElement) {
        trigger.focus();
      }
    } else {
      refresh();
    }
  });
  cancel.setAttribute("aria-describedby", detail.id);
  confirm.setAttribute("aria-describedby", detail.id);
  panel.replaceChildren(detail, cancel, confirm, state);
  cancel.focus();
}

/** @param {Record<string,unknown>} data @param {string} id @param {boolean} archived @param {string} after */
function readPage(data, id, archived, after) {
  if (
    data.kind !== "backlinks" ||
    data.id !== id ||
    data.archived !== archived
  ) {
    throw new Error("Wrong record");
  }
  const values = array(data.items);
  if (values.length > 100) {
    throw new Error("Oversized backlink page");
  }
  const rows = values.map((value) => readLink(value, id, archived));
  let previous = after;
  for (const row of rows) {
    if (row.id <= previous) {
      throw new Error("Invalid page");
    }
    previous = row.id;
  }
  return rows;
}

/** @param {Link} row @param {(()=>void)|undefined} inspect */
function listItem(row, inspect) {
  const item = document.createElement("li");
  const label = document.createElement("div");
  label.id = "backlink-" + row.id;
  label.textContent = row.predicate + " · From " + row.fromId;
  item.append(label);
  if (inspect) {
    const button = action(row.archived ? "Restore" : "Archive", inspect);
    button.setAttribute("aria-describedby", label.id);
    item.append(button);
  }
  return item;
}

/** @param {HTMLElement} panel @param {string} id @param {Request} call @param {boolean} manage */
export function incoming(panel, id, call, manage) {
  const view = document.createElement("div");
  const state = document.createElement("p");
  state.role = "status";
  state.tabIndex = -1;
  panel.append(state, view);
  const active = action("Show backlinks", () => load(false));
  const history = action("Show archived", () => load(true));
  history.hidden = !manage;
  view.append(active, history);

  /** @param {boolean} archived @param {string[]} [cursors] */
  function load(archived, cursors = []) {
    const after = cursors.at(-1) ?? "";
    view.replaceChildren();
    state.textContent = "Loading backlinks…";
    state.focus();
    const operation = archived ? "archivedBacklinks" : "backlinks";
    call({ operation, id, after })
      .then((data) => {
        if (!view.isConnected) {
          return;
        }
        const rows = readPage(data, id, archived, after);
        const list = document.createElement("ul");
        for (const row of rows) {
          const inspect = manage
            ? () => review(view, row, call, () => load(archived))
            : undefined;
          list.append(listItem(row, inspect));
        }
        state.textContent =
          (archived ? "Archived" : "Active") +
          " backlinks · " +
          (rows.length === 0 && after
            ? "End of list"
            : rows.length + " on this page");
        view.append(
          archived ? active : history,
          action("Refresh list", () => load(archived)),
          list,
        );
        const last = rows.at(-1);
        if (last && rows.length === 100) {
          view.append(
            action("Next backlinks", () =>
              load(archived, [...cursors, last.id]),
            ),
          );
        }
        if (after) {
          view.append(
            action("Previous backlinks", () =>
              load(archived, cursors.slice(0, -1)),
            ),
          );
        }
      })
      .catch(() => {
        state.textContent = "Could not read backlinks.";
        view.replaceChildren(
          action("Retry backlinks", () => load(archived, cursors)),
          active,
          history,
        );
      });
  }
}
