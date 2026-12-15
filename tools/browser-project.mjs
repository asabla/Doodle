import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { executablePath } from "./browser.mjs";
import { workspace } from "./workspace.mjs";

export async function browserProject(t, flags) {
  assert.ok(executablePath);
  // Node runs after hooks in registration order. Release browser connections
  // before SIGINT and let the server close the project before workspace removal.
  const resources = new AsyncDisposableStack();
  t.after(() => resources.disposeAsync());
  const opts = await workspace(t);
  const binary = resolve("bin/doodle");
  const command = (args, input) =>
    execFileSync(binary, args, {
      ...opts,
      input,
      encoding: "utf8",
      timeout: 5000,
    });

  const server = spawn(
    binary,
    [
      "serve",
      "--project",
      "case",
      "--create",
      "North Sound",
      "--records",
      "--search",
      "--imports",
      ...flags,
    ],
    { ...opts, stdio: ["ignore", "pipe", "inherit"] },
  );
  const stopped = once(server, "exit");
  resources.defer(async () => {
    assert.ok(
      server.kill("SIGINT"),
      "The project server stopped before cleanup",
    );
    const [code, signal] = await stopped;
    assert.equal(signal, null, "The project server was terminated by a signal");
    assert.equal(code, 0, "The project server did not shut down cleanly");
  });

  const lines = createInterface({ input: server.stdout })[
    Symbol.asyncIterator
  ]();
  const url = (await lines.next()).value;
  const owner = (await lines.next()).value;
  const browser = await chromium.launch({ executablePath });
  resources.defer(() => browser.close());
  return { browser, owner, url, command };
}
