import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { executablePath } from "./browser.mjs";
import { install, start, visit } from "./installed.mjs";

const fixture = JSON.parse(
  readFileSync("testdata/north-sound/expected.json", "utf8"),
);
const { file, quote, quoteLines } = fixture.log;
const path = resolve("testdata/north-sound/inputs", file);
const original = readFileSync(path, "utf8");

// Derive the expected range from the manifest line, independently of search.
function selection(projectId, receipt) {
  const line = quoteLines[1] - 1;
  const lines = original.split("\n");
  const column = lines[line].indexOf(quote);
  assert.ok(column >= 0);
  const prefix = [...lines.slice(0, line), lines[line].slice(0, column)].join(
    "\n",
  );
  const startByte = Buffer.byteLength(prefix);
  return {
    version: 1,
    projectId,
    id: receipt.sourceId,
    versionId: receipt.versionId,
    sha256: fixture.sha256[file],
    startByte,
    endByte: startByte + Buffer.byteLength(quote),
  };
}

function harness(app, service) {
  const {
    owner,
    status: { id: projectId },
  } = service;
  const request = (name, body) =>
    JSON.parse(app.run([name, owner], JSON.stringify(body)));
  const canvas = (fields) =>
    request("canvas", { version: 1, projectId, id: "log", ...fields });
  return {
    add: () =>
      JSON.parse(app.command("add", owner, projectId, "original", path))
        .entries[0].receipt,
    load: (revision = 0) => canvas({ operation: "load", revision }),
    save: (document, expectedRevision) =>
      canvas({
        operation: "save",
        document,
        expectedRevision,
        key: "write-" + expectedRevision,
      }),
    show: (id) => JSON.parse(app.command("show", owner, projectId, id)).note,
    passage: (locator) => request("passage", locator),
  };
}

function seed(app, service) {
  const {
    owner,
    status: { id },
  } = service;
  const cli = harness(app, service);
  const receipt = cli.add();
  assert.equal(receipt.sha256, fixture.sha256[file]);
  const note = JSON.parse(
    app.run(["note", owner, id, "clock"], "Which account gives a time?"),
  ).note;
  const section = (id, x, text) => ({
    id,
    x,
    y: -140,
    width: 240,
    height: 280,
    kind: "section",
    text,
  });
  cli.save(
    {
      title: "Field log",
      items: [
        section("bridge", -450, "Bridge"),
        section("radio", 210, "Radio"),
        {
          id: "question",
          kind: "note",
          noteId: note.id,
          x: -430,
          y: -80,
          width: 200,
          height: 140,
          parent: "bridge",
        },
      ],
      edges: [],
    },
    0,
  );
  return { receipt, note, locator: selection(id, receipt) };
}

async function editor(page, app, owner) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Request canvas access");
  await page.getByText(/approve-canvas OWNER_FILE/).waitFor();
  const code = (await page.locator("#message").innerText()).match(
    /OWNER_FILE (\w+)/,
  )[1];
  app.command("approve-canvas", owner, code);
  await click("Check approval");
  await page.locator("#boards").waitFor();
  return {
    click,
    saved: (n) =>
      page.getByText("Saved · Revision " + n, { exact: true }).waitFor(),
  };
}

async function mapPassage(page, app, service, locator) {
  const { click, saved } = await editor(page, app, service.owner);
  const cli = harness(app, service);
  await click("Search project");
  await page.getByLabel("Exact phrase").fill(quote);
  await click("Search");
  await page.getByRole("button", { name: /vessel-log.txt/ }).click();
  await click("Next occurrence");
  await click("Place passage");
  await saved(1);
  await click("Place here");
  await saved(2);
  await click("Open beside");
  const mark = page.locator("#material-body mark");
  await mark.waitFor();
  assert.equal(await mark.textContent(), quote);
  assert.equal(
    Buffer.byteLength(
      await mark.evaluate((node) => node.previousSibling.textContent),
    ),
    locator.startByte,
  );
  await click("Close material");
  await click("Connect");
  await page.locator(".section").filter({ hasText: "Radio" }).click();
  await page.locator("#board-label").fill("Reported by radio");
  await click("Save");
  await saved(3);
  await page.locator(".passage").click();
  await click("Connect");
  await page.locator(".note").click();
  await page.locator("#board-label").fill("Check this account");
  await click("Save");
  await saved(4);
  const { document } = cli.load();
  const item = document.items.find((i) => i.kind === "passage");
  assert.deepEqual(item.locator, locator);
  assert.deepEqual(
    document.edges.map(({ from, to, label }) => [from, to, label]),
    [
      [item.id, "radio", "Reported by radio"],
      [item.id, "question", "Check this account"],
    ],
  );
  const latest = cli.save({ ...document, title: "Harness revision" }, 4);
  await click("Rename");
  await page.locator("#board-label").fill("Obsolete title");
  await click("Save");
  await page.getByText(/Conflict at revision 5/).waitFor();
  assert.deepEqual(cli.load(), latest);
  assert.ok(await page.locator("#reload-board").isDisabled());
  await click("Discard changes");
  await saved(5);
  return latest;
}

test(
  "a second occurrence survives a stale edit, restart and placement removal",
  { timeout: 45000 },
  async (t) => {
    assert.ok(executablePath);
    const resources = new AsyncDisposableStack();
    t.after(() => resources.disposeAsync());
    const app = await install(t);
    const flags = ["--records", "--canvases", "--imports", "--search"];
    const first = await start(resources, app, "North Sound", flags);
    const { note, receipt, locator } = seed(app, first);
    const browser = await chromium.launch({ executablePath });
    resources.defer(() => browser.close());
    const latest = await visit(browser, first.url, (page) =>
      mapPassage(page, app, first, locator),
    );
    await first.stop();
    const second = await start(resources, app, undefined, flags);
    assert.equal(second.status.id, first.status.id);
    const cli = harness(app, second);
    assert.deepEqual(cli.load(), latest);
    const retained = cli
      .load()
      .document.items.find((i) => i.kind === "passage");
    assert.deepEqual(cli.passage(retained.locator).locator, locator);
    assert.deepEqual(cli.add(), receipt);
    await visit(browser, second.url, async (page) => {
      const { click, saved } = await editor(page, app, second.owner);
      await click("Canvases");
      await saved(5);
      await page.locator(".passage").click();
      await click("Remove");
      await saved(6);
    });
    const after = cli.load();
    assert.deepEqual(after.document, {
      ...latest.document,
      items: latest.document.items.filter((i) => i.kind !== "passage"),
      edges: [],
    });
    assert.deepEqual(cli.load(5), latest);
    assert.deepEqual(cli.show(note.id), note);
    const result = cli.passage(locator);
    assert.deepEqual(result.locator, locator);
    assert.equal(result.quote, quote);
    assert.equal(Buffer.byteLength(result.before), locator.startByte);
    assert.equal(result.before + result.quote + result.after, original);
    await second.stop();
  },
);
