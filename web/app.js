import { serverStatus } from "./status.js";

const status = document.querySelector('[role="status"]');
const button = document.querySelector("button");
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
