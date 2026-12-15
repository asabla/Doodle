import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";

const executablePath =
  process.env.CHROME_BIN ||
  [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);

test(
  "keyboard refresh keeps focus and admits only one request",
  { timeout: 20000 },
  async (t) => {
    assert.ok(
      executablePath,
      "Set CHROME_BIN to a local Chrome or Chromium executable.",
    );
    let phase = "launch browser";
    let version = "unavailable";
    let requests = 0;
    t.after(() => {
      if (phase !== "complete") {
        t.diagnostic(
          `Stopped during ${phase}. Chromium ${version}, version requests ${requests}.`,
        );
      }
    });

    const browser = await chromium.launch({ executablePath });
    version = browser.version();
    t.after(() => browser.close());

    phase = "create page";
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const pending = Promise.withResolvers();
    // Only serve the checked-in component. All responses are local and deterministic.
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/version") {
        requests++;
        if (requests === 2) {
          pending.resolve(route);
          return;
        }

        await route.fulfill({ body: "test-1" });
        return;
      }

      const files = ["/index.html", "/app.js", "/status.js", "/style.css"];
      if (files.includes(path)) {
        await route.fulfill({ path: "web" + path });
        return;
      }

      await route.abort();
    });

    phase = "load connection page";
    await page.goto("http://127.0.0.1/index.html");
    phase = "wait for initial handshake";
    const status = page.getByRole("status");
    await status.filter({ hasText: "test-1" }).waitFor();
    phase = "focus Check again";
    const button = page.getByRole("button", {
      name: "Check again",
      exact: true,
    });
    assert.equal(
      await button.count(),
      1,
      "web/index.html needs a named Check again button",
    );
    await page.keyboard.press("Tab");
    assert.ok(
      await button.evaluate((element) => element === document.activeElement),
    );

    phase = "request refresh with Enter";
    await page.keyboard.press("Enter");
    const timer = setTimeout(() => {
      pending.reject(new Error("Enter did not start a second version request"));
    }, 4000);
    const request = await pending.promise.finally(() => clearTimeout(timer));
    phase = "suppress duplicate refresh";
    await page.keyboard.press("Space");
    assert.equal(await button.getAttribute("aria-disabled"), "true");
    phase = "recover from interrupted request";
    await request.abort();
    await status.filter({ hasText: "Connection lost" }).waitFor();
    assert.equal(requests, 2);
    assert.ok(
      await button.evaluate((element) => element === document.activeElement),
    );

    phase = "retry with Space";
    await page.keyboard.press("Space");
    await status.filter({ hasText: "test-1" }).waitFor();
    assert.equal(requests, 3);
    assert.deepEqual(errors, []);
    phase = "complete";
  },
);
