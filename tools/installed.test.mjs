import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { executablePath } from "./browser.mjs";
import { install, start, visit } from "./installed.mjs";

async function checkPage(browser, app, service) {
  const { url, owner, status } = service;
  const origin = new URL(url).origin;
  await visit(browser, url, async (page) => {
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
  });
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
