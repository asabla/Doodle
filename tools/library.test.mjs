import { gridPNG } from "./image-fixture.mjs";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { workspace } from "./workspace.mjs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { browserProject } from "./browser-project.mjs";

test(
  "use text selected across the search highlight without losing the match",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const project = JSON.parse(command(["status", owner])).id;
    const source = "head\r\nÅsa 𝄞\r\n\nend";
    const receipt = JSON.parse(
      command(["add", owner, project, "first", "-"], source),
    ).entries[0].receipt;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");

    const query = page.getByLabel("Exact phrase");
    await query.fill("Åsa");
    await query.press("Enter");
    await page.locator("#hits button").first().click();
    const paragraph = page.locator("#original p");
    await page.locator("#original mark").waitFor();
    const action = page.getByRole("button", { name: "Use selected text" });
    await paragraph.evaluate((p) => {
      // End inside the supplementary character, which cannot form a reference.
      getSelection().setBaseAndExtent(p.firstChild, 0, p.lastChild, 2);
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    assert.ok(await action.isHidden());
    await paragraph.evaluate((p) =>
      getSelection().setBaseAndExtent(p.lastChild, 3, p.firstChild, 2),
    );
    await action.waitFor();
    assert.equal(await page.locator("#original mark").textContent(), "Åsa");
    await action.click();
    assert.equal(
      await page.locator("#original mark").textContent(),
      "ad\r\nÅsa 𝄞",
    );
    await click("Copy reference");
    const result = JSON.parse(
      command(
        ["passage", owner],
        await page.locator("#reference").inputValue(),
      ),
    );
    assert.equal(result.quote, "ad\r\nÅsa 𝄞");
    assert.equal(result.before, "he");
    assert.equal(result.locator.versionId, receipt.versionId);
    await click("Reset to match");
    assert.equal(await page.locator("#original mark").textContent(), "Åsa");
    await click("Pin passage");
    await page
      .locator("#pinned-original p")
      .evaluate((p) => getSelection().selectAllChildren(p));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    assert.ok(await action.isHidden());
    await paragraph.evaluate((p) => getSelection().selectAllChildren(p));
    await action.waitFor();
    await query.fill("end");
    await action.waitFor({ state: "hidden" });
    assert.ok(await page.locator("#copy").isHidden());
    await click("Browse sources");
    await page.locator("#hits button").first().click();
    await paragraph.waitFor();
    await paragraph.evaluate((p) =>
      getSelection().setBaseAndExtent(p.firstChild, 6, p.firstChild, 9),
    );
    await action.click();
    assert.equal(await page.locator("#original mark").textContent(), "Åsa");
    assert.ok(await page.locator("#match").isHidden());
    assert.deepEqual(errors, []);
  },
);

test(
  "the browser and CLI resolve the same repeated passage",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command: cli } = await browserProject(t, []);
    const id = JSON.parse(cli(["status", owner])).id;
    const log = resolve("testdata/north-sound/inputs/vessel-log.txt");
    const text = readFileSync(log, "utf8");
    const receipt = JSON.parse(cli(["add", owner, id, "log", log])).entries[0]
      .receipt;
    cli(["add", owner, id, "audio", "-"], "x\u0000y");
    cli(
      ["note", owner, id, "note"],
      "Station H07\nCompare the bridge log with the station clock.\n\nThe hydrophone recorded a peak at 08:42 UTC. Which time did the crew use?",
    );
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    // Keep the copied locator inside this tab, including on developer machines.
    await page.addInitScript(() => {
      let clipboard = "";
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            clipboard = text;
          },
          readText: async () => clipboard,
        },
      });
    });
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    cli(["approve-library", owner, code]);
    await click("Check approval");
    await click("Pin for comparison");
    await click("Search project");
    const query = page.getByLabel("Exact phrase");
    await query.fill("Holding position.");
    await query.press("Enter");
    await page.getByText("1 excluded · 1 listed").waitFor();
    await page.getByText("1 matching document", { exact: true }).waitFor();
    await page.getByRole("button", { name: /vessel-log.txt/ }).click();
    await page.locator("#original mark").waitFor();
    assert.equal(await page.locator("#original p").textContent(), text);
    await click("Next occurrence");
    await click("Copy reference");
    await page.getByText("Copied", { exact: true }).waitFor();
    const ref = await page.evaluate(() => navigator.clipboard.readText());
    const result = JSON.parse(cli(["passage", owner], ref));
    assert.equal(result.locator.versionId, receipt.versionId);
    assert.equal(result.quote, "Holding position.");
    assert.equal(result.before, text.slice(0, text.lastIndexOf(result.quote)));
    assert.equal(result.locator.startByte, Buffer.byteLength(result.before));

    await click("Select passage");
    const find = page.getByLabel("Find in original", { exact: true });
    const field = page.getByLabel("Original text", { exact: true });
    await field.press("Control+f");
    assert.ok(await find.evaluate((node) => node === document.activeElement));
    await find.fill("missing text");
    await find.press("Enter");
    await page.getByText("No matches in this original.").waitFor();
    await find.fill("Holding position.");
    await find.press("Enter");
    const offset = () => field.evaluate((node) => node.selectionStart);
    assert.equal(await offset(), text.indexOf(result.quote));
    await click("Previous in original");
    assert.equal(await offset(), text.lastIndexOf(result.quote));
    await field.press("Escape");
    assert.equal(await page.locator("#position").textContent(), "2 of 2");

    await click("Select passage");
    assert.equal(await find.inputValue(), "");
    await find.fill("Åsa");
    await find.press("Shift+Enter");
    await click("Use selection");
    assert.equal(await page.locator("#original mark").textContent(), "Åsa");
    assert.equal(await query.inputValue(), "Holding position.");
    await click("Copy reference");
    await page.getByText("Copied", { exact: true }).waitFor();
    const found = JSON.parse(
      cli(
        ["passage", owner],
        await page.evaluate(() => navigator.clipboard.readText()),
      ),
    );
    assert.equal(found.quote, "Åsa");
    assert.equal(found.locator.versionId, receipt.versionId);
    assert.equal(
      found.locator.startByte,
      Buffer.byteLength(text.slice(0, text.indexOf("Åsa"))),
    );
    await click("Reset to match");
    assert.equal(await page.locator("#fixed h2").textContent(), "Station H07");
    await click("Notes");
    await click("Search project");
    assert.equal(await page.locator("#position").textContent(), "2 of 2");
    await page.setViewportSize({ width: 640, height: 420 });
    await page.emulateMedia({ colorScheme: "dark" });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.ok(
      await page
        .locator("#original")
        .evaluate((node) => node.clientHeight >= 200),
    );
    // A plausible excerpt from another version must never enable copying.
    await page.route(
      "**/api/v1/passage",
      async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        await route.fulfill({
          response,
          json: { ...data, after: data.after + "altered" },
        });
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: /vessel-log.txt/ }).click();
    await page.getByText(/Cannot verify this original/).waitFor();
    assert.ok(await page.locator("#copy").isHidden());
    assert.equal(await page.locator("#original mark").count(), 0);
    await query.fill("Not in this log");
    await query.press("Enter");
    await page.getByText("0 matching documents").waitFor();
    assert.ok(await page.locator("#gaps").isVisible());
    assert.ok(await page.locator("#citation").isHidden());
    const batch = Array.from({ length: 21 }, (_, n) =>
      JSON.stringify({
        version: 1,
        projectId: id,
        operation: "createNote",
        key: "test-" + n,
        text: "Field sample " + n,
      }),
    ).join("\n");
    cli(["batch", owner], batch);
    await page.getByLabel("Search in", { exact: true }).selectOption("note");
    await query.fill("Field sample");
    await query.press("Enter");
    await page.getByText("21 matching documents").waitFor();
    const rows = page.locator("#hits button");
    const focus = (node) => node === document.activeElement;
    await query.press("ArrowDown");
    assert.ok(await rows.first().evaluate(focus));
    await page.keyboard.press("Tab");
    assert.ok(await page.locator("#next-page").evaluate(focus));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await rows.first().evaluate(focus));
    await page.keyboard.press("End");
    assert.ok(await rows.last().evaluate(focus));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    assert.equal(await rows.nth(18).getAttribute("aria-current"), "true");
    const preview = page.locator("#original");
    const excerpt = await preview.textContent();
    await page.keyboard.press("ArrowDown");
    assert.ok(await rows.last().evaluate(focus));
    assert.equal(await preview.textContent(), excerpt);
    await page.keyboard.press("ArrowRight");
    assert.ok(await preview.evaluate(focus));
    assert.notEqual(await preview.textContent(), excerpt);
    await page.keyboard.press("Escape");
    assert.ok(await rows.last().evaluate(focus));
    await page.keyboard.press("Home");
    assert.ok(await rows.first().evaluate(focus));
    await page.keyboard.press("Escape");
    assert.ok(await query.evaluate(focus));
    await page.keyboard.press("ArrowDown");
    assert.ok(await rows.last().evaluate(focus));
    await click("Next");
    await page.getByText("21–21", { exact: true }).waitFor();
    assert.equal(await page.locator("#hits button").count(), 1);
    assert.ok(await rows.first().evaluate(focus));
    await click("Previous");
    await page.getByText("1–20", { exact: true }).waitFor();
    cli(["note", owner, id, "newest"], "Field sample 22");
    await click("Next");
    await page.getByText(/Project changed/).waitFor();
    assert.equal(await page.locator("#hits button").count(), 0);
    cli(["revoke", owner]);
    await query.press("Enter");
    await page.getByText(/access ended/i).waitFor();
    assert.doesNotMatch(
      await page.content(),
      /Station H07|Holding position|vessel-log.txt/,
    );
    assert.equal(await query.inputValue(), "");
    assert.deepEqual(errors, []);
  },
);

test(
  "compare two originals without losing a selection or the pinned note",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const projectId = JSON.parse(command(["status", owner])).id;
    command(
      ["note", owner, projectId, "note"],
      "Field question\nWhich log records the time?",
    );
    const add = (key, text) =>
      JSON.parse(command(["add", owner, projectId, key, "-"], text)).entries[0]
        .receipt;
    const prefix = "08:10 Clock check\n" + "Bridge watch\n".repeat(75);
    const a = add(
      "ship",
      prefix + "08:41 Clock check\nThe bridge log uses local time.",
    );
    const b = add(
      "station",
      "08:39 Clock check\nStation report\n" + "Receiver online\n".repeat(68),
    );
    const page = await browser.newPage({
      viewport: { width: 1440, height: 840 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Pin for comparison");
    await click("Search project");
    const phrase = page.getByLabel("Exact phrase");
    const search = async (query, result) => {
      await phrase.fill(query);
      await phrase.press("Enter");
      await page.locator("#hits button").filter({ hasText: result }).click();
      await page.locator("#original mark").waitFor();
    };
    await search("Clock check", "2 matches");
    await click("Next occurrence");
    await click("Select passage");
    const original = page.getByLabel("Original text", { exact: true });
    const find = page.getByLabel("Find in original", { exact: true });
    await find.fill("08:10");
    await find.press("Enter");
    assert.equal(await original.evaluate((node) => node.scrollTop), 0);
    await find.fill("Clock check");
    await find.press("Shift+Enter");
    assert.ok(
      await original.evaluate(
        (node) => node.scrollTop + node.clientHeight >= node.scrollHeight - 1,
      ),
    );
    await original.press("Shift+Home");
    await click("Use selection");
    const selected = await page.locator("#original mark").textContent();
    assert.equal(selected, "08:41 ");
    await page.locator("#pin-original").press("Enter");
    const left = page.locator("#pinned-original");
    const right = page.locator("#original");
    assert.ok(await phrase.evaluate((node) => node === document.activeElement));
    assert.ok(await page.locator("#fixed").isHidden());
    await search("Station report", "Station report");
    assert.equal(await left.locator("mark").textContent(), selected);
    assert.equal(await right.locator("mark").textContent(), "Station report");
    assert.ok(
      (await left.locator("small").textContent()).includes(a.versionId),
    );
    assert.ok(
      (await right.locator("small").textContent()).includes(b.versionId),
    );
    assert.ok(await page.locator("#place-comparison").isHidden());
    const rect = await left.boundingBox();
    assert.ok(
      rect.width > 400 && rect.x + rect.width <= (await right.boundingBox()).x,
    );
    for (const [pane, receipt] of [
      ["pinned", a],
      ["current", b],
    ]) {
      const identity = page.locator("#" + pane + "-identity");
      assert.ok(await identity.isVisible());
      assert.equal(await identity.locator("bdi").textContent(), "stdin");
      assert.equal(
        await identity.locator("span").textContent(),
        "Version " + receipt.versionId,
      );
    }
    assert.equal(rect.y, (await right.boundingBox()).y);
    const scroll = (node) => node.scrollTop;
    assert.ok((await left.evaluate(scroll)) > 0);
    await left.evaluate((node) => {
      node.scrollTop = 0;
    });
    await right.evaluate((node) => {
      node.scrollTop = 100;
    });
    assert.equal(await left.evaluate(scroll), 0);
    const details = left.locator("summary");
    assert.ok((await details.textContent()).includes("Captured "));
    assert.ok(await left.locator("small").isHidden());
    await details.press("Enter");
    const metadata = await left.locator("small").innerText();
    assert.ok(metadata.includes("Source " + a.sourceId));
    assert.ok(metadata.includes("SHA-256 " + a.sha256));
    assert.ok(await right.locator("small").isHidden());
    await details.press("Enter");
    assert.ok(await left.locator("small").isHidden());
    await click("Go to pinned passage");
    assert.ok((await left.evaluate(scroll)) > 0);
    assert.equal(await right.evaluate(scroll), 100);
    const split = page.getByRole("separator", { name: "Pinned pane width" });
    const handle = await split.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 40);
    await page.mouse.down();
    await page.mouse.move(handle.x - 100, handle.y + 40);
    await page.mouse.up();
    assert.ok((await left.boundingBox()).width < rect.width - 80);
    assert.ok((await right.boundingBox()).width > rect.width + 80);
    assert.equal(await left.locator("mark").textContent(), selected);
    assert.equal(await right.locator("mark").textContent(), "Station report");
    await split.press("Enter");
    assert.equal((await left.boundingBox()).width, rect.width);
    await click("Copy pinned reference");
    await click("Copy reference");
    const resolveField = async (id) =>
      JSON.parse(
        command(["passage", owner], await page.locator(id).inputValue()),
      );
    const pinned = await resolveField("#pinned-reference");
    assert.equal(pinned.locator.startByte, Buffer.byteLength(prefix));
    assert.equal(pinned.quote, selected);
    assert.equal((await resolveField("#reference")).quote, "Station report");
    await click("Notes");
    await page.locator("#fixed").getByText("Field question").waitFor();
    assert.ok(await left.isHidden());
    await click("Search project");
    assert.equal(await left.locator("mark").textContent(), selected);
    await page.setViewportSize({ width: 640, height: 520 });
    await page.emulateMedia({ colorScheme: "dark" });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.ok((await left.boundingBox()).height >= 160);
    assert.ok((await right.boundingBox()).height >= 160);
    await click("Unpin passage");
    assert.equal(await left.textContent(), "");
    assert.equal(await page.locator("#pinned-identity").textContent(), "");
    assert.equal(await page.locator("#pinned-reference").inputValue(), "");
    assert.ok(await page.locator("#fixed").isVisible());
    await click("Pin passage");
    command(["revoke", owner]);
    await phrase.press("Enter");
    await page.getByText(/access ended/i).waitFor();
    assert.equal(await left.textContent(), "");
    assert.equal(await right.textContent(), "");
    assert.equal(await page.locator("#current-identity").textContent(), "");
    assert.equal(await page.locator("#pinned-identity").textContent(), "");
    assert.equal(await page.locator("#reference").inputValue(), "");
    assert.deepEqual(errors, []);
  },
);

test(
  "open a copied reference beside a pin and refuse a different version",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const project = JSON.parse(command(["status", owner])).id;
    const source = "head\r\nÅsa 𝄞\r\n\nend";
    const receipt = JSON.parse(
      command(["add", owner, project, "first", "-"], source),
    ).entries[0].receipt;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");

    const query = page.getByLabel("Exact phrase");
    await query.fill("Åsa");
    await query.press("Enter");
    await page.locator("#hits button").first().click();
    await click("Copy reference");
    const ref = await page.locator("#reference").inputValue();
    const locator = JSON.parse(ref);
    assert.equal(locator.versionId, receipt.versionId);
    await click("Pin passage");
    await query.fill("end");
    await query.press("Enter");
    await page.locator("#hits button").first().click();
    const current = page.locator("#original mark");
    await current.waitFor();
    assert.equal(await current.textContent(), "end");
    await click("Open reference");
    const field = page.getByLabel("Passage reference");
    await field.fill(JSON.stringify({ ...locator, projectId: "unrelated" }));
    await click("Show passage");
    await page.getByText(/Paste a valid/).waitFor();
    assert.equal(await current.textContent(), "end");
    await field.fill(JSON.stringify({ ...locator, versionId: "another" }));
    await click("Show passage");
    await page.getByText(/Cannot verify/).waitFor();
    assert.equal(await current.textContent(), "end");
    await field.fill(ref);
    await click("Show passage");
    await field.waitFor({ state: "hidden" });
    assert.equal(await field.inputValue(), "");
    assert.equal(await current.textContent(), "Åsa");
    assert.equal(
      await page.locator("#pinned-original mark").textContent(),
      "Åsa",
    );
    assert.equal(await query.inputValue(), "end");
    assert.equal(await page.locator("#hits button").count(), 1);
    assert.equal(await page.locator("#hits [aria-current]").count(), 0);
    await click("Copy reference");
    assert.equal(await page.locator("#reference").inputValue(), ref);

    const waiting = Promise.withResolvers();
    const release = Promise.withResolvers();
    const done = Promise.withResolvers();
    await page.route(
      "**/passage",
      async (route) => {
        const response = await route.fetch();
        waiting.resolve();
        await release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          done.resolve();
        }
      },
      { times: 1 },
    );
    await click("Open reference");
    await field.fill(JSON.stringify({ ...locator, startByte: 0, endByte: 4 }));
    await click("Show passage");
    await waiting.promise;
    await page.keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
    release.resolve();
    await done.promise;
    await click("Open reference");
    assert.equal(await field.inputValue(), "");
    assert.equal(await current.textContent(), "Åsa");
    command(["revoke", owner]);
    await field.fill(ref);
    await click("Show passage");
    await page.getByText(/access ended/i).waitFor();
    assert.ok(await field.isHidden());
    assert.equal(await field.inputValue(), "");
    assert.deepEqual(errors, []);
  },
);

test(
  "save two exact references, then verify both before changing either pane",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const id = JSON.parse(command(["status", owner])).id;
    const add = (key, text) =>
      JSON.parse(command(["add", owner, id, key, "-"], text)).entries[0]
        .receipt;
    const prefix = "Åland · Signal\r\nVessel 𝄞 ";
    const a = add("ship", prefix + "Signal at 08:41");
    const b = add("station", "Receiver at 08:39");
    const page = await browser.newPage({
      viewport: { width: 1440, height: 840 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    async function enter() {
      await page.goto(url);
      await click("Request library access");
      await page.getByText(/approve-library OWNER_FILE/).waitFor();
      const code = (await page.locator("#message").innerText()).match(
        /OWNER_FILE (\w+)/,
      )[1];
      command(["approve-library", owner, code]);
      await click("Check approval");
      await click("Search project");
    }
    const query = page.getByLabel("Exact phrase");
    const left = page.locator("#pinned-original mark");
    const right = page.locator("#original mark");
    async function search(phrase) {
      await query.fill(phrase);
      await query.press("Enter");
      await page.locator("#hits button").click();
      await right.waitFor();
    }
    await enter();
    await search("Signal");
    await click("Next occurrence");
    await click("Pin passage");
    await search("Receiver");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Save comparison"),
    ]);
    const buffer = readFileSync(await download.path());
    const view = JSON.parse(buffer.toString("utf8"));
    assert.doesNotMatch(
      buffer.toString("utf8"),
      /Signal|Receiver|stdin|08:41|08:39/,
    );
    assert.equal(view.pinned.versionId, a.versionId);
    assert.equal(view.current.versionId, b.versionId);
    assert.equal(view.pinned.startByte, Buffer.byteLength(prefix));
    command(["revoke", owner]);
    await enter();
    assert.ok(await page.locator("#save-comparison").isHidden());
    const open = async (data) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        click("Open comparison"),
      ]);
      await chooser.setFiles({
        name: "view.json",
        mimeType: "application/json",
        buffer: data,
      });
    };
    await open(buffer);
    await page.getByText(/Saved comparison opened/).waitFor();
    assert.equal(await left.textContent(), "Signal");
    assert.equal(await right.textContent(), "Receiver");
    assert.equal(
      await page.locator("#pinned-bytes").textContent(),
      "Bytes " +
        Buffer.byteLength(prefix) +
        "–" +
        (Buffer.byteLength(prefix) + 5),
    );
    assert.equal(await page.locator("#comparison-file").inputValue(), "");
    await search("08:39");
    const invalid = {
      ...view,
      pinned: view.current,
      current: { ...view.pinned, sha256: "0".repeat(64) },
    };
    await open(Buffer.from(JSON.stringify(invalid)));
    await page.getByText(/Cannot open comparison/).waitFor();
    assert.equal(await left.textContent(), "Signal");
    assert.equal(await right.textContent(), "08:39");
    assert.equal(await query.inputValue(), "08:39");

    // Hold one of the reads until a new search supersedes the saved pair.
    const held = Promise.withResolvers();
    await page.route("**/api/v1/passage", (route) => held.resolve(route), {
      times: 1,
    });
    await open(buffer);
    const route = await held.promise;
    const cancelled = page.waitForEvent(
      "requestfailed",
      (request) => request === route.request(),
    );
    await search("08:41");
    await cancelled;
    await route.abort();
    assert.equal(await left.textContent(), "Signal");
    assert.equal(await right.textContent(), "08:41");
    assert.equal(await page.locator("#comparison-status").textContent(), "");
    command(["revoke", owner]);
    await open(buffer);
    await page.getByText(/access ended/i).waitFor();
    assert.equal(await left.count(), 0);
    assert.equal(await right.count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  "reopen search criteria, review them and rerun against the current project",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const projectId = JSON.parse(command(["status", owner])).id;
    command(["note", owner, projectId, "first"], "Åland · private log");
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");
    const phrase = page.getByLabel("Exact phrase");
    const kind = page.getByLabel("Search in", { exact: true });
    const history = page.getByLabel("Earlier versions");
    await phrase.fill("Åland");
    await kind.selectOption("note");
    await history.check();
    await phrase.press("Enter");
    await page.getByText("1 matching document", { exact: true }).waitFor();
    await page.getByText("Saved searches", { exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Save search"),
    ]);
    const buffer = readFileSync(await download.path());
    const saved = JSON.parse(buffer.toString("utf8"));
    assert.deepEqual(saved, {
      search: 1,
      projectId,
      phrase: "Åland",
      kind: "note",
      history: true,
    });
    command(["note", owner, projectId, "second"], "Åland · update");
    await phrase.fill("private");
    await kind.selectOption("");
    await history.uncheck();
    await phrase.press("Enter");
    await page.locator("#hits button").click();
    const preview = await page.locator("#original").innerText();
    const open = async (data) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        click("Open search"),
      ]);
      await chooser.setFiles({
        name: "query.json",
        mimeType: "application/json",
        buffer: data,
      });
    };
    await open(
      Buffer.from(JSON.stringify({ ...saved, projectId: "unrelated" })),
    );
    await page.getByText(/Cannot open this search/).waitFor();
    assert.equal(await phrase.inputValue(), "private");
    assert.equal(await page.locator("#original").innerText(), preview);
    await open(buffer);
    await page.getByText(/Review the search/).waitFor();
    assert.equal(await phrase.inputValue(), "Åland");
    assert.equal(await kind.inputValue(), "note");
    assert.ok(await history.isChecked());
    assert.equal(await page.locator("#hits button").count(), 0);
    assert.equal(await page.locator("#search-file").inputValue(), "");
    await phrase.press("Enter");
    await page.getByText("2 matching documents", { exact: true }).waitFor();
    command(["revoke", owner]);
    await phrase.press("Enter");
    await page.getByText(/access ended/i).waitFor();
    assert.equal(await phrase.inputValue(), "");
    assert.deepEqual(errors, []);
  },
);

test(
  "browse deliveries without a phrase and select verified source bytes",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const project = JSON.parse(command(["status", owner])).id;
    const { cwd } = await workspace(t);
    const dir = resolve(cwd, "queue");
    for (let n = 0; n < 20; n++) {
      await writeFile(resolve(dir, "Station-" + n + ".txt"), "Report " + n);
    }
    command(["add", owner, project, "folder", dir]);
    const log = resolve("testdata/north-sound/inputs/vessel-log.txt");
    const receipt = JSON.parse(command(["add", owner, project, "log", log]))
      .entries[0].receipt;
    command(["add", owner, project, "recording", "-"], "x\u0000y");
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("previous query");
    await click("Browse sources");
    const name = page.getByLabel("File name contains");
    const rows = page.locator("#hits button");
    await page.getByText("22 originals", { exact: true }).waitFor();
    assert.equal(await rows.count(), 20);
    assert.ok(await page.locator("#search-files").isHidden());
    await name.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    await page.getByText(/Cannot open this original/).waitFor();
    assert.ok(await page.locator("#copy").isHidden());
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator("#original p").waitFor();
    assert.equal(
      await page.locator("#original p").textContent(),
      readFileSync(log, "utf8"),
    );
    assert.equal(await page.locator("#original mark").count(), 0);
    assert.ok(await page.locator("#copy").isHidden());
    await click("Select passage");
    await page.getByLabel("Find in original").fill("Åsa");
    await page.getByLabel("Find in original").press("Enter");
    await click("Use selection");
    await click("Copy reference");
    const selected = JSON.parse(
      command(
        ["passage", owner],
        await page.locator("#reference").inputValue(),
      ),
    );
    assert.equal(selected.quote, "Åsa");
    assert.equal(selected.locator.versionId, receipt.versionId);
    assert.ok(await page.locator("#match").isHidden());
    await click("Pin passage");
    await click("Next");
    await page.getByText("21–22", { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
    assert.equal(
      await page.locator("#pinned-original mark").textContent(),
      "Åsa",
    );
    await click("Previous");
    await page.getByText("1–20", { exact: true }).waitFor();
    command(["add", owner, project, "more", "-"], "new arrival");
    await click("Next");
    await page.getByText(/Project changed/).waitFor();
    assert.equal(await rows.count(), 0);
    await name.fill("vessel-log");
    await name.press("Enter");
    await page.getByText("1 original", { exact: true }).waitFor();
    await rows.first().click();
    await page.locator("#original p").waitFor();
    assert.ok(await page.locator("#current-identity").isVisible());
    assert.equal(
      await page.locator("#current-identity span").textContent(),
      "Version " + receipt.versionId,
    );
    assert.ok(await page.locator("#save-comparison").isHidden());
    await click("Search text");
    assert.equal(
      await page.getByLabel("Exact phrase").inputValue(),
      "previous query",
    );
    await click("Browse sources");
    await page.getByText("1 original", { exact: true }).waitFor();
    assert.equal(await name.inputValue(), "vessel-log");
    command(["revoke", owner]);
    await name.press("Enter");
    await page.getByText(/access ended/i).waitFor();
    assert.doesNotMatch(await page.content(), /vessel-log|Åsa|previous query/);
    assert.deepEqual(errors, []);
  },
);

test(
  "select original lines across CRLF and a blank line",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, []);
    const project = JSON.parse(command(["status", owner])).id;
    const source = "head\r\nÅsa 𝄞\r\n\nend";
    const receipt = JSON.parse(
      command(["add", owner, project, "first", "-"], source),
    ).entries[0].receipt;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");

    await click("Browse sources");
    await page.locator("#hits button").first().click();
    await click("Select passage");
    const lines = page.getByLabel("Line range");
    await lines.fill("2-3");
    await lines.press("Enter");
    const selected = () =>
      page
        .locator("#pick-text")
        .evaluate((f) => f.value.slice(f.selectionStart, f.selectionEnd));
    assert.equal(await selected(), "Åsa 𝄞\n\n");
    await lines.fill("3-8");
    await click("Select lines");
    await page.getByText(/Enter a line or range/).waitFor();
    assert.equal(await selected(), "Åsa 𝄞\n\n");
    await lines.fill("2-3");
    await click("Select lines");
    await click("Use selection");
    await click("Copy reference");
    const ref = await page.locator("#reference").inputValue();
    const result = JSON.parse(command(["passage", owner], ref));
    assert.equal(result.locator.versionId, receipt.versionId);
    assert.equal(result.before, "head\r\n");
    assert.equal(result.quote, "Åsa 𝄞\r\n\n");
    assert.equal(result.after, "end");
    await click("Select passage");
    assert.equal(await lines.inputValue(), "");
    await lines.fill("4");
    await lines.press("Enter");
    assert.equal(await selected(), "end");
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator("#original mark").textContent(),
      result.quote,
    );
    assert.deepEqual(errors, []);
  },
);

test(
  "inspect a measured image region and reopen it in the full raster",
  { timeout: 45000 },
  async (t) => {
    const { browser, owner, url, command } = await browserProject(t, [
      "--images",
    ]);
    const project = JSON.parse(command(["status", owner])).id;
    const receipt = JSON.parse(
      command(["add", owner, project, "grid", "-"], gridPNG(120, 80)),
    ).entries[0].receipt;
    const page = await browser.newPage({
      viewport: { width: 1360, height: 840 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await click("Request library access");
    await page.getByText(/approve-library OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-library", owner, code]);
    await click("Check approval");
    await click("Search project");
    await click("Browse sources");
    await page.locator("#hits button").first().click();
    const canvas = page.locator("#original canvas");
    await canvas.waitFor();
    assert.deepEqual(
      await canvas.evaluate((c) => [
        ...c.getContext("2d").getImageData(22, 18, 1, 1).data,
      ]),
      [22, 18, 81, 255],
    );
    assert.ok(await page.locator("#copy").isHidden());
    await page.getByLabel("Image zoom").selectOption("4");
    const box = await canvas.boundingBox();
    assert.equal(box.width, 480);
    await page.mouse.move(box.x + 4 * 22 + 2, box.y + 4 * 18 + 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 4 * 12 + 2, box.y + 4 * 8 + 2, { steps: 5 });
    await page.mouse.up();
    await click("Copy region");
    const field = page.getByLabel("Image reference JSON");
    const raw = await field.inputValue();
    const locator = JSON.parse(raw);
    assert.deepEqual(locator, {
      version: 1,
      projectId: project,
      id: receipt.sourceId,
      versionId: receipt.versionId,
      sha256: receipt.sha256,
      x: 12,
      y: 8,
      width: 11,
      height: 11,
    });
    await page.getByLabel("Region width").fill("200");
    assert.ok(
      await page.getByRole("button", { name: "Copy region" }).isDisabled(),
    );
    await page.getByLabel("Region width").fill("6");
    await click("Copy region");
    assert.equal(JSON.parse(await field.inputValue()).width, 6);
    await click("Search text");
    await click("Open reference");
    await page.locator("#reference-text").fill(raw);
    await click("Show region");
    await canvas.waitFor();
    await page.setViewportSize({ width: 1081, height: 740 });
    assert.equal(await page.getByLabel("Region width").inputValue(), "11");
    assert.equal(await page.getByLabel("Region X").inputValue(), "12");
    await click("Copy region");
    assert.deepEqual(JSON.parse(await field.inputValue()), locator);
    await click("Open reference");
    await page
      .locator("#reference-text")
      .fill(JSON.stringify({ ...locator, x: 114 }));
    await click("Show region");
    await page.getByText(/Cannot verify/).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByLabel("Region X").inputValue(), "12");
    await click("Open reference");
    await page.locator("#reference-text").fill(raw);
    command(["revoke", owner]);
    await click("Show region");
    await page.getByText(/access ended/i).waitFor();
    assert.equal(await canvas.count(), 0);
    assert.equal(await page.locator("#reference-text").inputValue(), "");
    assert.deepEqual(errors, []);
  },
);
