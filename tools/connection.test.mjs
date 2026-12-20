import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";

import { executablePath } from "./browser.mjs";

test(
  "keyboard refresh keeps focus and admits only one request",
  { timeout: 20000 },
  async (t) => {
    assert.ok(
      executablePath,
      "Set CHROME_BIN to a local Chrome or Chromium executable.",
    );
    const started = performance.now();
    const timeline = [];
    const mark = (event) => {
      timeline.push(
        event + " at " + Math.round(performance.now() - started) + "ms",
      );
    };
    let phase = "launch browser";
    let version = "unavailable";
    let requests = 0;
    t.after(() => {
      if (phase !== "complete") {
        mark("test stopped");
        t.diagnostic(timeline.join(", "));
        t.diagnostic(
          `Stopped during ${phase}. Chromium ${version}, version requests ${requests}.`,
        );
      }
    });

    const browser = await chromium.launch({ executablePath });
    version = browser.version();
    mark("browser launched");
    browser.once("disconnected", () => mark("browser disconnected"));
    t.after(() => browser.close());

    // browser.newPage() also creates a context. Distinguish that step
    // from waiting for the first page without logging URLs or profiles.
    phase = "create context";
    const context = await browser.newContext();
    mark("context created");
    context.once("close", () => mark("context closed"));
    context.once("page", () => mark("page event"));

    phase = "create page";
    const page = await context.newPage();
    mark("page created");
    page.once("crash", () => mark("page crashed"));
    phase = "register routes";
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

      const files = [
        "/index.html",
        "/app.js",
        "/status.js",
        "/canvas.css",
        "/style.css",
      ];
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

test(
  "compare notes across pages and clear both panes on access loss",
  { timeout: 20000 },
  async (t) => {
    assert.ok(executablePath);
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const project = {
      id: "north",
      title: "North Sound ".repeat(50),
      revision: 1,
    };
    const notes = Array.from({ length: 150 }, (_, i) => ({
      id: "n" + i,
      projectId: project.id,
      revision: 1,
      text: "Station " + i + "\n<img src=x> from the log",
    }));
    notes[0].text += "\nEntry".repeat(100);
    notes[149].text += "\nEntry".repeat(100);
    let revoked = false;
    await page.route("**/*", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/version") {
        return route.fulfill({ body: "test" });
      }
      if (path === "/api/session") {
        return route.fulfill({
          json: { code: "A".repeat(26), token: "test-tab" },
        });
      }
      if (path === "/api/project") {
        return route.fulfill({ json: project });
      }
      if (path === "/api/v1") {
        const body = request.postDataJSON();
        const offset = body.cursor === null ? 0 : 100;
        if (
          revoked ||
          request.headers().authorization !== "Bearer test-tab" ||
          body.operation !== "listNotes" ||
          body.projectId !== project.id ||
          body.limit !== 100 ||
          (offset && body.cursor !== "next")
        ) {
          return route.fulfill({ status: 403 });
        }
        return route.fulfill({
          json: {
            kind: "notes",
            version: 1,
            items: notes.slice(offset, offset + 100),
            next: offset ? null : "next",
          },
        });
      }
      if (
        [
          "/app.js",
          "/status.js",
          "/reader.js",
          "/canvas.css",
          "/style.css",
          "/index.html",
        ].includes(path)
      ) {
        return route.fulfill({ path: "web" + path });
      }
      return route.abort();
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const press = (key) => page.keyboard.press(key);
    const focus = (selector) =>
      page
        .locator(selector)
        .evaluate((node) => node === document.activeElement);
    await page.goto("http://127.0.0.1/index.html?project");
    await click("Request note access");
    await click("Check approval");
    await page.getByText("100 loaded · More available").waitFor();
    await click("Load more notes");
    await page.getByText("150 loaded").waitFor();
    const list = page.getByRole("grid");
    assert.equal(await list.getAttribute("aria-rowcount"), "150");
    assert.ok((await list.getByRole("row").count()) < 40);

    await list.focus();
    const first = list.getByRole("row", { name: "Station 0", selected: true });
    const firstID = await first.getAttribute("id");
    await list.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await list.getByRole("row", { name: "Station 149" }).waitFor();
    assert.equal(await list.getAttribute("aria-activedescendant"), firstID);
    assert.ok(await first.isVisible());
    assert.ok((await list.getByRole("row").count()) < 40);

    await press("Home");
    // A scroll event can replace all virtual rows between locator calls.
    // Read both rectangles in the same browser task, using the active ID.
    const metrics = await list.evaluate((grid) => {
      const row = grid.querySelector('[aria-selected="true"]');
      if (!row) {
        throw new Error("Missing selected row after Home");
      }
      return {
        id: row.id,
        viewport: grid.getBoundingClientRect().height,
        row: row.getBoundingClientRect().height,
      };
    });
    assert.equal(metrics.id, firstID);
    assert.ok(metrics.row > 0 && metrics.viewport >= metrics.row);
    const pageSize = Math.floor(metrics.viewport / metrics.row);
    await press("PageDown");
    const target = list.getByRole("row", {
      name: "Station " + pageSize,
      exact: true,
      selected: true,
    });
    await target.waitFor();
    assert.equal(
      await page.locator("#current h2").textContent(),
      "Station " + pageSize,
    );
    await press("PageUp");
    await first.waitFor();
    await press("PageUp");
    await first.waitFor();
    await press("End");
    await press("PageDown");
    await page
      .getByRole("row", { name: "Station 149", selected: true })
      .waitFor();
    await click("Pin for comparison");
    await press("Home");
    assert.equal(await page.locator("#fixed h2").textContent(), "Station 149");
    assert.equal(await page.locator("#current h2").textContent(), "Station 0");
    assert.equal(await page.locator("article img").count(), 0);
    assert.match(
      await page.locator("#selected-text p").textContent(),
      /<img src=x>/,
    );
    const split = page.getByRole("separator", { name: "Pinned pane width" });
    const pinned = page.locator("#fixed");
    const start = await pinned.boundingBox();
    await split.press("ArrowRight");
    assert.ok((await pinned.boundingBox()).width > start.width);
    assert.equal(await split.getAttribute("aria-valuenow"), "55");
    await split.press("Home");
    assert.equal(
      await split.getAttribute("aria-valuenow"),
      await split.getAttribute("aria-valuemin"),
    );
    await split.press("End");
    assert.equal(
      await split.getAttribute("aria-valuenow"),
      await split.getAttribute("aria-valuemax"),
    );
    await split.press("Enter");
    assert.equal((await pinned.boundingBox()).width, start.width);

    const divider = page.getByRole("separator", { name: "Note list width" });
    await divider.focus();
    await press("ArrowRight");
    assert.equal(await divider.getAttribute("aria-valuenow"), "344");
    await checkReadingPositions(page, notes);
    await divider.focus();
    await press("Control+k");
    await press("Escape");
    assert.ok(await focus("#divider"));
    await press("Control+k");
    await page.locator("#find").fill("filter");
    await press("Enter");
    assert.ok(await focus("#filter"));
    await page.locator("#filter").fill("station 148");
    await page.locator("#filter").fill("");
    await page
      .getByRole("row", { name: "Station 148", selected: true })
      .waitFor();
    await page.setViewportSize({ width: 680, height: 400 });
    await page.emulateMedia({ colorScheme: "dark" });
    assert.ok(await split.isHidden());
    await press("ArrowDown");
    await press("Enter");
    assert.ok(await focus("#selected-text"));
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.ok(await page.locator("#inspection").isHidden());
    assert.equal(
      await page.locator("#fixed article, #current article").count(),
      2,
    );
    assert.ok(
      await page
        .locator("#fixed article, #current article")
        .evaluateAll((nodes) =>
          nodes.every((node) => node.clientHeight >= 200),
        ),
    );
    assert.ok(
      await page
        .locator("#selected-text")
        .evaluate(
          (node) => node.getBoundingClientRect().bottom <= innerHeight + 1,
        ),
    );

    revoked = true;
    await click("Refresh notes");
    await page.getByText(/Could not read notes/).waitFor();
    assert.ok(await focus("#notes"));
    assert.equal(
      await page
        .locator("article")
        .allTextContents()
        .then((values) => values.join("")),
      "",
    );
    assert.equal(await list.count(), 0);
    assert.doesNotMatch(await page.content(), /Station 149|North Sound/);
    assert.deepEqual(errors, []);
  },
);

async function checkReadingPositions(page, notes) {
  const panes = page.locator("#fixed article, #current article");
  const positions = () =>
    panes.evaluateAll((nodes) => nodes.map((node) => node.scrollTop));
  await panes.evaluateAll((nodes) => {
    nodes[0].scrollTop = 320;
    nodes[1].scrollTop = 640;
  });
  assert.deepEqual(await positions(), [320, 640]);

  const refresh = async () => {
    await page.getByRole("button", { name: "Refresh notes" }).click();
    await page.getByText("150 loaded").waitFor();
  };
  await refresh();
  assert.deepEqual(await positions(), [320, 640]);

  notes[0].revision++;
  notes[0].text = "Revised log\n" + notes[0].text;
  await refresh();
  assert.equal(await page.locator("#current h2").textContent(), "Revised log");
  assert.deepEqual(await positions(), [320, 0]);

  await page.locator("#current article").evaluate((node) => {
    node.scrollTop = 480;
  });
  notes[149].revision++;
  await refresh();
  assert.match(await page.locator("#fixed small").textContent(), /Revision 2/);
  assert.deepEqual(await positions(), [0, 480]);
}
