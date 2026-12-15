import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { chromium } from "playwright-core";
import { executablePath } from "./browser.mjs";
import { workspace } from "./workspace.mjs";

async function install(t) {
  const opts = await workspace(t);
  const binary = join(opts.cwd, "doodle");
  await copyFile("bin/doodle", binary);
  const command = (...args) =>
    execFileSync(binary, args, {
      ...opts,
      timeout: 5000,
      encoding: "utf8",
    }).trim();
  const version = command("version");
  assert.match(version, /^doodle .+/);
  return { binary, opts, command, version: version.slice("doodle ".length) };
}

async function start(resources, app, create) {
  const { binary, opts, command } = app;
  const args = ["serve", "--project", "case"];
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

async function checkPage(browser, app, service) {
  const { url, owner, status } = service;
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
    const connected = page.getByText("Connected to Doodle · " + app.version, {
      exact: true,
    });
    await connected.waitFor();
    const refresh = page.getByRole("button", { name: "Check again" });
    await refresh.focus();
    const [response] = await Promise.all([
      page.waitForResponse(origin + "/api/version"),
      page.keyboard.press("Enter"),
    ]);
    assert.equal(
      await response.text().then((value) => value.trim()),
      app.version,
    );
    await page.locator('#check[aria-disabled="false"]').waitFor();
    assert.ok(
      await refresh.evaluate((node) => document.activeElement === node),
    );
    await connected.waitFor();

    await page
      .getByRole("button", { name: "Request code", exact: true })
      .click();
    await page.getByText(/doodle approve OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    app.command("approve", owner, code);
    await page.getByRole("button", { name: "Check approval" }).click();
    await page
      .getByText(status.title + " · Revision " + status.revision, {
        exact: true,
      })
      .waitFor();
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
}

test(
  "fresh installations serve the keyboard handshake and reopen the same project",
  { timeout: 30000 },
  async (t) => {
    assert.ok(executablePath);
    const resources = new AsyncDisposableStack();
    t.after(() => resources.disposeAsync());
    const left = await install(t);
    const right = await install(t);
    const first = await start(resources, left, "Port watch");
    const second = await start(resources, right, "Engine room");
    assert.notEqual(first.url, second.url);
    assert.notEqual(first.status.id, second.status.id);
    const browser = await chromium.launch({ executablePath });
    resources.defer(() => browser.close());
    await checkPage(browser, left, first);
    await first.stop();
    await checkPage(browser, right, second);
    const reopened = await start(resources, left);
    assert.equal(reopened.status.id, first.status.id);
    assert.equal(reopened.status.title, "Port watch");
    await checkPage(browser, left, reopened);
    await reopened.stop();
    await second.stop();
  },
);
