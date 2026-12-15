import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { chromium } from "playwright-core";
import { executablePath } from "./browser.mjs";
import { workspace } from "./workspace.mjs";

test(
  "the browser and CLI resolve the same repeated passage",
  { timeout: 45000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = resolve("bin/doodle");
    const cli = (args, input) =>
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
      ],
      { ...opts, stdio: ["ignore", "pipe", "inherit"] },
    );
    const stopped = once(server, "exit");
    t.after(async () => {
      if (server.exitCode === null) {
        server.kill("SIGINT");
      }
      await stopped;
    });
    const lines = createInterface({ input: server.stdout })[
      Symbol.asyncIterator
    ]();
    const url = (await lines.next()).value;
    const owner = (await lines.next()).value;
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
    assert.ok(executablePath);
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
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
    assert.equal(await page.locator("#fixed h2").textContent(), "Station H07");
    await click("Back to notes");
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
    await click("Next");
    await page.getByText("21–21", { exact: true }).waitFor();
    assert.equal(await page.locator("#hits button").count(), 1);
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
