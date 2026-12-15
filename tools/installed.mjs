import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { workspace } from "./workspace.mjs";

export async function install(t) {
  const opts = await workspace(t);
  const binary = join(opts.cwd, "doodle");
  await copyFile("bin/doodle", binary);
  const run = (args, input) =>
    execFileSync(binary, args, {
      ...opts,
      input,
      timeout: 5000,
      encoding: "utf8",
    }).trim();
  const command = (...args) => run(args);
  const version = command("version");
  assert.match(version, /^doodle .+/);
  return {
    binary,
    opts,
    command,
    run,
    version: version.slice("doodle ".length),
  };
}

export async function start(resources, app, create, flags = []) {
  const { binary, opts, command } = app;
  const args = ["serve", "--project", "case", ...flags];
  if (create) {
    args.push("--create", create);
  }
  const child = spawn(binary, args, {
    ...opts,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = once(child, "exit");
  resources.defer(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGINT");
      await stopped;
    }
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const url = (await lines.next()).value;
  const owner = (await lines.next()).value;
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?project$/);
  const status = JSON.parse(command("status", owner));
  assert.ok(status.id);
  assert.equal(status.offline, true);
  const competing = spawnSync(binary, ["serve", "--project", "case"], {
    ...opts,
    timeout: 5000,
    encoding: "utf8",
  });
  assert.equal(competing.status, 1);
  assert.match(competing.stderr, /in use/);
  const stop = async () => {
    assert.ok(child.kill("SIGINT"));
    assert.deepEqual(await stopped, [0, null]);
    await assert.rejects(stat(owner), { code: "ENOENT" });
  };
  return { url, owner, status, stop };
}

export async function visit(browser, url, use) {
  const origin = new URL(url).origin;
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const failures = [];
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) {
        return route.continue();
      }
      failures.push("unexpected external request");
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => failures.push(error.name));
    page.on("response", (response) => {
      if (!response.ok()) {
        failures.push(
          new URL(response.url()).pathname + " HTTP " + response.status(),
        );
      }
    });
    page.on("requestfailed", (request) =>
      failures.push(new URL(request.url()).pathname + " did not load"),
    );
    await page.goto(url);
    assert.deepEqual(failures, []);
    const result = await use(page);
    assert.deepEqual(failures, []);
    return result;
  } finally {
    await context.close();
  }
}
