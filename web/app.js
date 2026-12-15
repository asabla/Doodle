import { serverStatus } from "./status.js";

const status = document.querySelector('[role="status"]');
const button = document.querySelector("#check");
if (!status || !button) {
  throw new Error("Missing connection controls");
}

const refresh = async () => {
  // Keep the focused button in the tab order while the request is in flight.
  if (button.ariaDisabled === "true") {
    return;
  }

  button.ariaDisabled = "true";
  try {
    status.textContent = await serverStatus(fetch);
  } finally {
    button.ariaDisabled = "false";
  }
};

button.addEventListener("click", () => {
  refresh().catch(() => {
    status.textContent = "Could not check the connection.";
  });
});
await refresh();

if (location.search === "?project") {
  enableAccess();
}

function enableAccess() {
  const section = document.querySelector("#access");
  const request = document.querySelector("#request");
  const links = document.querySelector("#links");
  const editor = document.querySelector("#editor");
  const library = document.querySelector("#library");
  const notes = document.querySelector("#notes");
  const inspect = document.querySelector("#inspect");
  const message = document.querySelector("#message");
  if (
    !(section instanceof HTMLElement) ||
    !(request instanceof HTMLButtonElement) ||
    !(inspect instanceof HTMLButtonElement) ||
    !(links instanceof HTMLInputElement) ||
    !(editor instanceof HTMLButtonElement) ||
    !(library instanceof HTMLButtonElement) ||
    !(notes instanceof HTMLButtonElement) ||
    !message
  ) {
    throw new Error("Missing project controls");
  }

  links.checked = false;
  section.hidden = false;
  let token = "";
  let approval = "approve";
  /** @param {boolean} value */
  const busy = (value) => {
    for (const control of [request, library, notes, editor, links, inspect]) {
      control.disabled = value;
    }
  };
  links.addEventListener("change", () => {
    if (approval === "approve-links" || approval === "approve-canvas") {
      token = "";
      inspect.hidden = true;
      message.textContent = "Request a new code for this access level.";
    }
  });
  editor.addEventListener("click", () =>
    begin(links.checked ? "approve-links" : "approve-canvas"),
  );
  request.addEventListener("click", () => begin("approve"));
  notes.addEventListener("click", () => begin("approve-records"));
  library.addEventListener("click", () => begin("approve-library"));
  /** @param {string} command */
  const begin = (command) => {
    approval = command;
    busy(true);
    inspect.hidden = true;
    message.textContent = "Requesting access…";
    token = "";
    getCode(command)
      .then((pair) => {
        token = pair.token;
        message.textContent = `In a terminal, run doodle ${approval} OWNER_FILE ${pair.code} within one minute. Use the owner file path printed by doodle serve.`;
        inspect.textContent = "Check approval";
        inspect.hidden = false;
      })
      .catch(() => {
        message.textContent =
          "Cannot request access. Check the server address.";
      })
      .finally(() => {
        busy(false);
      });
  };
  inspect.addEventListener("click", () => {
    busy(true);
    readProject(token)
      .then(async (project) => {
        if (approval !== "approve") {
          const { openReader } = await import("./reader.js");
          const canvas =
            approval === "approve-canvas" || approval === "approve-links"
              ? await import("./canvas.js")
              : null;
          const search =
            approval === "approve-library" || canvas
              ? await import("./library.js")
              : null;
          const session = openReader(token, project, (reason) => {
            message.textContent = reason;
            (canvas ? editor : search ? library : notes).focus();
          });
          const selection = search?.enableLibrary(token, project.id, session);
          if (canvas && selection) {
            canvas.enableCanvas(
              token,
              project.id,
              session,
              selection,
              approval === "approve-links",
            );
          }
          links.checked = false;
          token = "";
          inspect.hidden = true;
          message.textContent = "";
          return;
        }
        message.textContent =
          project.title + " · Revision " + String(project.revision);
        inspect.textContent = "Refresh project";
      })
      .catch(() => {
        message.textContent =
          "Access unavailable. Request a new code and approve it in the terminal.";
        token = "";
        inspect.hidden = true;
      })
      .finally(() => {
        busy(false);
      });
  });
}

/** @param {string} command */
async function getCode(command) {
  const path =
    command === "approve-links"
      ? "/api/link-session"
      : command === "approve-canvas"
        ? "/api/canvas-session"
        : "/api/session";
  const response = await fetch(path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error("Session unavailable");
  }

  /** @type {unknown} */
  const pair = await response.json();
  if (
    !pair ||
    typeof pair !== "object" ||
    !("token" in pair) ||
    !("code" in pair) ||
    typeof pair.token !== "string" ||
    typeof pair.code !== "string" ||
    !/^[A-Z2-7]{26,}$/.test(pair.code)
  ) {
    throw new Error("Invalid request code");
  }
  return { code: pair.code, token: pair.token };
}

/** @param {string} token */
async function readProject(token) {
  const response = await fetch("/api/project", {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error("Access denied");
  }

  /** @type {unknown} */
  const project = await response.json();
  if (
    !project ||
    typeof project !== "object" ||
    !("id" in project) ||
    typeof project.id !== "string" ||
    !("title" in project) ||
    !("revision" in project) ||
    typeof project.title !== "string" ||
    typeof project.revision !== "number"
  ) {
    throw new Error("Invalid project");
  }
  return { title: project.title, revision: project.revision, id: project.id };
}
