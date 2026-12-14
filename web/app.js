import { serverStatus } from "./status.js";

const status = document.querySelector('[role="status"]');
const button = document.querySelector("button");
if (!status || !button) {
  throw new Error("Missing connection controls");
}

const refresh = async () => {
  button.disabled = true;
  status.textContent = await serverStatus(fetch);
  button.disabled = false;
};

button.addEventListener("click", refresh);
await refresh();
