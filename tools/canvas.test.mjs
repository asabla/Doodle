import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { browserProject } from "./browser-project.mjs";

async function setup(t, links = false) {
  const { browser, owner, url, command } = await browserProject(t, [
    "--canvases",
  ]);
  const cli = (args, input) => JSON.parse(command(args, input));
  const projectId = cli(["status", owner]).id;
  const log = resolve("testdata/north-sound/inputs/vessel-log.txt");
  cli(["add", owner, projectId, "original", log]);
  const noteId = cli(
    ["note", owner, projectId, "note"],
    "Station H07\nPeak at 08:42 UTC. Check the ship clock before comparing the two readings.",
  ).note.id;
  const call = (body) =>
    cli(["canvas", owner], JSON.stringify({ version: 1, projectId, ...body }));
  const load = (id) => call({ operation: "load", id, revision: 0 });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 840 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const saved = (n) =>
    page.getByText("Saved · Revision " + n, { exact: true }).waitFor();
  async function login(includeLinks = links) {
    await page.goto(url);
    if (includeLinks) {
      await page.locator("#links").check();
    }
    if (includeLinks === "manage") {
      await page.locator("#manage-links").check();
    }
    await click("Request canvas access");
    const approval =
      includeLinks === "manage"
        ? "approve-manage-links"
        : includeLinks
          ? "approve-links"
          : "approve-canvas";
    await page.getByText(approval + " OWNER_FILE").waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command([approval, owner, code]);
    await click("Check approval");
    await page.locator("#boards").waitFor();
  }
  await login();
  async function label(value) {
    await page.locator("#board-label").fill(value);
    await click("Save");
  }
  const editNote = (id, value) =>
    cli(["edit", owner, projectId, id, "1", "update"], value);
  return {
    page,
    load,
    call,
    login,
    click,
    label,
    saved,
    errors,
    editNote,
    paste: (value) =>
      cli(["add", owner, projectId, "paste", "-"], value).entries[0].receipt,
    resolvePassage: (locator) =>
      cli(["passage", owner], JSON.stringify(locator)),
    addNote: (value) =>
      cli(["note", owner, projectId, "another"], value).note.id,
    noteId,
  };
}

test(
  "place, move, connect, undo and recover from a stale canvas",
  { timeout: 45000 },
  async (t) => {
    const { page, load, call, login, click, label, saved, errors } =
      await setup(t);
    await click("Place note");
    await click("New canvas");
    await label("å".repeat(129));
    assert.equal(await page.locator("#board-label:invalid").count(), 1);
    await label("Engine start · Clock comparison");
    await saved(1);
    const id = await page.locator("#board-list").inputValue();
    await click("Place here");
    await saved(2);
    await page
      .locator(".note")
      .getByText(/Station H07/)
      .waitFor();
    await page.locator("#pos-x").fill("145");
    await page.locator("#pos-y").fill("-90");
    await click("Apply");
    await saved(3);
    await click("Notes");
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Port engine started.");
    await click("Search");
    await page.getByRole("button", { name: /vessel-log.txt/ }).click();
    await click("Place passage");
    await click("Place here");
    await saved(4);
    await page.locator("#pos-x").fill("-395");
    await page.locator("#pos-y").fill("-90");
    await click("Apply");
    await saved(5);
    await click("Connect");
    await page.locator(".note").click();
    await label("Same minute?");
    await saved(6);
    const first = load(id);
    assert.equal(first.document.edges[0].label, "Same minute?");
    assert.equal(first.document.items[1].locator.startByte, 98);
    await click("Add section");
    await label("Ship clock · 08:40");
    await saved(7);
    for (const [selector, value] of [
      ["pos-x", "-455"],
      ["pos-y", "-170"],
      ["size-w", "360"],
      ["size-h", "275"],
    ]) {
      await page.locator("#" + selector).fill(value);
    }
    await click("Apply");
    await saved(8);
    await page.locator(".passage").click();
    await page.locator("#parent").selectOption({ label: "Ship clock · 08:40" });
    await click("Apply");
    await saved(9);
    const section = page.locator(".section");
    const box = await section.boundingBox();
    const drag = async () => {
      await page.mouse.move(box.x + 34, box.y + 22);
      await page.mouse.down();
      await page.mouse.move(box.x + 64, box.y + 62, { steps: 5 });
    };
    const before = await page.locator(".connector").boundingBox();
    const card = await section.elementHandle();
    await drag();
    assert.ok(await card.evaluate((node) => node.isConnected));
    assert.notDeepEqual(await page.locator(".connector").boundingBox(), before);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(load(id).revision, 9);
    assert.deepEqual(await page.locator(".connector").boundingBox(), before);
    await drag();
    await page.mouse.up();
    await saved(10);
    const moved = load(id);
    assert.deepEqual(
      moved.document.items.map((i) => [i.x, i.y]),
      [
        [-425, -130],
        [145, -90],
        [-365, -50],
      ],
    );
    assert.equal(await page.locator(".connector").count(), 1);
    await click("Undo");
    await saved(11);
    assert.equal(load(id).document.items[2].x, -395);
    await click("Redo");
    await saved(12);
    await click("Zoom in");
    assert.equal(load(id).revision, 12);
    await click("Fit");
    await page.locator(".passage").getByText("Port engine started.").waitFor();
    await login();
    await click("Canvases");
    await saved(12);
    await page.locator(".passage").getByText("Port engine started.").waitFor();
    await page.locator(".note").focus();
    await page.keyboard.press("ArrowRight");
    await saved(13);
    const latest = load(id);
    assert.equal(latest.document.items[1].x, 153);
    call({
      operation: "save",
      id,
      expectedRevision: 13,
      key: "other",
      document: { ...latest.document, title: "Changed by CLI" },
    });
    await click("Rename");
    await label("Browser title");
    await page.getByText(/Conflict at revision 14/).waitFor();
    for (const id of ["back", "explore", "close"]) {
      assert.ok(await page.locator("#" + id).isDisabled());
    }
    await click("Save as new canvas");
    await saved(1);
    assert.equal(load(id).document.title, "Changed by CLI");
    const copy = await page.locator("#board-list").inputValue();
    assert.notEqual(copy, id);
    assert.equal(load(copy).document.title, "Browser title");
    await page.route(
      "**/api/v1/canvas",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await click("Add text");
    await label("Retry once");
    await page.getByText(/Save not confirmed/).waitFor();
    assert.equal(load(copy).revision, 2);
    await click("Retry save");
    await saved(2);
    assert.ok(await page.locator("#explore").isEnabled());
    const retried = load(copy);
    assert.equal(retried.revision, 2);
    assert.equal(
      retried.document.items.filter((i) => i.text === "Retry once").length,
      1,
    );
    assert.deepEqual(errors, []);
  },
);

test(
  "review a whole-source relationship and recover a lost reply after promotion",
  { timeout: 45000 },
  async (t) => {
    const { page, load, click, login, saved, call, label, errors } =
      await setup(t, true);
    await click("Place note");
    await click("New canvas");
    await label("At sea");
    await saved(1);
    const id = await page.locator("#board-list").inputValue();
    await click("Place here");
    await saved(2);
    await click("Notes");
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Port engine started.");
    await click("Search");
    await page.getByRole("button", { name: /vessel-log.txt/ }).click();
    await click("Place passage");
    await click("Place here");
    await saved(3);
    await click("Connect");
    await page.locator(".note").click();
    await label("Check the clock");
    await saved(4);
    const original = load(id);
    const [note, passage] = original.document.items;
    const backlinks = () =>
      call({ operation: "backlinks", id: note.noteId, after: "" }).items;
    await click("Review relationship");
    assert.match(await page.locator("#link-from").innerText(), /Whole source/);
    assert.ok(
      (await page.locator("#link-to").innerText()).includes(note.noteId),
    );
    await click("Cancel");
    assert.deepEqual(backlinks(), []);
    await click("Review relationship");
    const field = page.getByLabel("Relationship name");
    assert.equal(await field.inputValue(), "");
    await field.fill("å".repeat(129));
    await click("Create relationship");
    assert.equal(await page.locator("#predicate:invalid").count(), 1);
    await field.fill("mentions");
    await page.route(
      "**/api/v1/canvas",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await click("Create relationship");
    await click("Retry relationship");
    await page.getByText(/Relationship saved/).waitFor();
    const links = backlinks();
    assert.equal(links.length, 1);
    assert.equal(links[0].fromId, passage.locator.id);
    assert.equal(links[0].predicate, "mentions");
    assert.deepEqual(load(id), original);
    await login(false);
    await click("Canvases");
    await saved(4);
    await page.locator(".edge").click();
    await page
      .getByText(/request canvas access with relationships enabled/)
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Review relationship" }).count(),
      0,
    );
    await login();
    await click("Canvases");
    await saved(4);
    await page.locator(".edge").click();
    await click("Review relationship");
    call({
      operation: "save",
      id,
      key: "newer",
      expectedRevision: 4,
      document: { ...original.document, title: "Newer revision" },
    });
    await field.fill("stale");
    await click("Create relationship");
    await page.getByText(/The board changed/).waitFor();
    await page.locator("#cancel-link").click();
    await click("Reload");
    await saved(5);
    await page.locator(".edge").click();
    await click("Remove line");
    await saved(6);
    await login();
    await click("Canvases");
    await saved(6);
    await page.locator(".note").click();
    await click("Show backlinks");
    await page
      .locator("#relationships li")
      .filter({ hasText: "mentions" })
      .waitFor();
    assert.deepEqual(backlinks(), links);
    assert.equal(
      await page.getByRole("button", { name: /Show archived|Archive/ }).count(),
      0,
    );
    assert.deepEqual(load(id).document.edges, []);
    assert.deepEqual(errors, []);
  },
);

test(
  "read an exact repeated passage and the latest note beside the board",
  { timeout: 45000 },
  async (t) => {
    const { page, load, click, label, saved, errors, editNote, call } =
      await setup(t);
    await click("Place note");
    await click("New canvas");
    await label("Compare");
    await saved(1);
    const id = await page.locator("#board-list").inputValue();
    await click("Place here");
    await saved(2);
    await page
      .locator(".note")
      .getByText(/Station H07/)
      .waitFor();
    const updated = "Clock check\n" + "Shift entry ".repeat(440) + "End of log";
    editNote(load(id).document.items[0].noteId, updated);
    const pane = page.locator("#material-body");
    await click("Open beside");
    await pane.getByText("Shared note · r2").waitFor();
    assert.equal(await pane.locator("p").textContent(), updated);
    await click("Notes");
    assert.equal(await pane.textContent(), "");
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Holding position.");
    await click("Search");
    await page.getByRole("button", { name: /vessel-log.txt/ }).click();
    await click("Next occurrence");
    await click("Place passage");
    await click("Place here");
    await saved(3);
    await page.locator(".passage").getByText("Holding position.").waitFor();
    await page.getByRole("button", { name: "Open beside" }).focus();
    await page.keyboard.press("Enter");
    await pane.locator("mark").waitFor();
    const original = readFileSync(
      "testdata/north-sound/inputs/vessel-log.txt",
      "utf8",
    );
    const prefix = original.slice(0, original.lastIndexOf("Holding position."));
    assert.equal(await pane.locator("p").textContent(), original);
    assert.equal(
      await pane
        .locator("mark")
        .evaluate((node) => node.previousSibling.textContent),
      prefix,
    );
    assert.match(
      await pane.locator("small").innerText(),
      new RegExp("Bytes " + Buffer.byteLength(prefix) + "–"),
    );
    const board = await page.locator("#board-area").boundingBox();
    assert.ok(
      board.width > 500 &&
        board.x + board.width <= (await pane.boundingBox()).x,
    );
    await click("Close material");
    assert.equal(await pane.textContent(), "");
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "read-beside",
    );

    const savedPassage = load(id).document.items.find(
      (item) => item.kind === "passage",
    );
    const startByte = Buffer.byteLength(
      original.slice(0, original.indexOf("Holding position.")),
    );
    const wrong = {
      ...savedPassage,
      id: "earlier",
      locator: {
        ...savedPassage.locator,
        startByte,
        endByte: startByte + Buffer.byteLength("Holding position."),
      },
    };
    call({
      operation: "save",
      id: "other",
      key: "other",
      expectedRevision: 0,
      document: {
        title: "Other log",
        items: [wrong, { ...savedPassage, id: "same" }],
        edges: [],
      },
    });
    await click("Find placements");
    const choices = page.getByLabel("Placement on Other log");
    await choices.waitFor();
    assert.equal(await choices.locator("option").count(), 1);
    assert.equal(await choices.inputValue(), "same");
    await page.keyboard.press("Escape");
    await page.locator("#places").waitFor({ state: "hidden" });

    // A different occurrence can have identical text and the same file hash.
    await page.route(
      "**/api/v1/passage",
      async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const first = original.indexOf(data.quote);
        data.before = original.slice(0, first);
        data.after = original.slice(first + data.quote.length);
        await route.fulfill({ response, json: data });
      },
      { times: 1 },
    );
    await click("Open beside");
    await pane.getByText(/Cannot verify/).waitFor();
    assert.equal(await pane.locator("mark").count(), 0);
    await click("Reload");
    await saved(3);
    await page.locator("#canvas-reader").waitFor({ state: "hidden" });
    assert.equal(load(id).revision, 3);
    assert.deepEqual(errors, []);
  },
);

test(
  "locate a shared note across pages, reject stale results and reveal a folded destination",
  { timeout: 45000 },
  async (t) => {
    const { page, load, click, saved, call, noteId, errors } = await setup(t);
    const note = (id, x) => ({
      id,
      kind: "note",
      noteId,
      x,
      y: 60,
      width: 155,
      height: 90,
    });
    const save = (id, items, expectedRevision = 0) =>
      call({
        operation: "save",
        id,
        key: "save-" + id + "-" + expectedRevision,
        expectedRevision,
        document: { title: "Log", items, edges: [] },
      });
    save("a", [note("original", 0)]);
    for (let i = 1; i <= 7; i++) {
      save("empty-" + i, []);
    }
    const items = [
      card("frame", 0, 0, { kind: "section", width: 550, height: 225 }),
      note("first", 40),
      { ...note("second", 300), parent: "frame" },
    ];
    save("z", items);
    await click("Canvases");
    await saved(1);
    const boards = page.locator("#board-list");
    await boards.selectOption("z");
    const frame = page.locator(".section");
    await frame.click({ position: { x: 12, y: 14 } });
    await click("Collapse");
    await boards.selectOption("a");
    await page.locator('[data-key="original"]').click();
    const next = async () => {
      await click("Find placements");
      await page.getByText(/Page 1 · 1 placement · More/).waitFor();
      await click("Next canvases");
      await page.getByText(/Page 2 · 2 placements/).waitFor();
      await page.locator("#places-list select").selectOption("second");
    };
    await next();
    save("z", items, 1);
    await click("Show on canvas");
    await page.getByText(/The destination changed/).waitFor();
    assert.equal(await boards.inputValue(), "a");
    assert.equal(
      await page.locator(".note").getAttribute("aria-pressed"),
      "true",
    );
    await next();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await saved(2);
    assert.equal(await boards.inputValue(), "z");
    assert.equal(await frame.getAttribute("aria-expanded"), "true");
    const cardNode = page.locator('[data-key="second"]');
    assert.equal(await cardNode.getAttribute("aria-pressed"), "true");
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.key),
      "second",
    );
    const rect = await cardNode.boundingBox();
    const area = await page.locator("#surface").boundingBox();
    assert.ok(Math.abs(rect.x + rect.width / 2 - area.x - area.width / 2) < 2);
    assert.deepEqual(load("z").document.items, items);
    await page.keyboard.press("ArrowRight");
    await saved(3);
    await click("Find placements");
    await page.getByText(/Page 1 · 1 placement/).waitFor();
    await click("Next canvases");
    await page.getByText(/Page 2 · 2 placements/).waitFor();
    await page.locator("#places-list select").selectOption("first");
    await click("Show on canvas");
    await page.locator('[data-key="first"][aria-pressed="true"]').waitFor();
    await click("Undo");
    await saved(4);
    assert.deepEqual(load("z").document.items, items);
    assert.deepEqual(errors, []);
  },
);

async function openBoard(t, items, edges = []) {
  const kit = await setup(t);
  const id = "from-cli";
  kit.call({
    operation: "save",
    id,
    key: "initial",
    expectedRevision: 0,
    document: { title: "Tide and ship clocks", items, edges },
  });
  await kit.click("Canvases");
  await kit.saved(1);
  return { ...kit, read: () => kit.load(id).document };
}

function card(id, x, y, extra = {}) {
  return { id, x, y, kind: "text", width: 160, height: 90, text: id, ...extra };
}

test(
  "a box, Shift and the keyboard move a nested selection once and preserve stack order",
  { timeout: 45000 },
  async (t) => {
    const { page, read, click, saved, errors } = await openBoard(t, [
      card("frame", -300, -140, { kind: "section", width: 300, height: 260 }),
      card("first", -260, -70, { parent: "frame" }),
      card("second", 130, -60),
    ]);
    const frame = page.locator(".section");
    const box = await frame.boundingBox();
    const selected = page.locator('.placement[aria-pressed="true"]');
    await page.keyboard.down("Shift");
    await page.mouse.move(box.x + box.width + 12, box.y + box.height + 12);
    await page.mouse.down();
    await page.mouse.move(box.x - 12, box.y - 12, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    assert.equal(await selected.count(), 2);
    await page.keyboard.press("ArrowRight");
    await saved(2);
    assert.deepEqual(
      read().items.map((i) => i.x),
      [-292, -252, 130],
    );
    const other = page.locator(".text").getByText("second");
    await other.click({ modifiers: ["Shift"] });
    assert.equal(await selected.count(), 3);
    await page.keyboard.press("Shift+Space");
    assert.equal(await selected.count(), 2);
    await click("Bring to front");
    await saved(3);
    assert.deepEqual(
      read().items.map((i) => i.id),
      ["frame", "second", "first"],
    );
    await click("Remove");
    await saved(4);
    assert.deepEqual(
      read().items.map((i) => i.id),
      ["second"],
    );
    await click("Undo");
    await saved(5);
    assert.equal(read().items.length, 3);
    await page.locator("#surface").focus();
    await page.keyboard.press("Control+a");
    assert.equal(await selected.count(), 3);
    await page.keyboard.press("Escape");
    assert.equal(await selected.count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  "keep the connector and its long label in the gap below a neighbouring card",
  { timeout: 30000 },
  async (t) => {
    const label = "Compare UTC with ship time and confirm the clock offset";
    const { page, read, errors } = await openBoard(
      t,
      [
        card("Above", -240, -150),
        card("Log", -240, -45),
        card("Receiver", 80, -45),
      ],
      [{ id: "offset", from: "Log", to: "Receiver", label }],
    );
    const bounds = (id) =>
      page.locator('[data-key="' + id + '"]').boundingBox();
    const log = await bounds("Log");
    const receiver = await bounds("Receiver");
    const edge = await bounds("offset");
    assert.ok(edge.x > log.x + log.width && edge.x + edge.width < receiver.x);
    assert.ok(edge.y > log.y && edge.y + edge.height < log.y + log.height);
    assert.equal(await page.locator(".connector span").count(), 1);
    assert.equal(await page.locator(".edge").getAttribute("title"), label);
    assert.equal(read().edges[0].label, label);
    assert.deepEqual(errors, []);
  },
);

async function dragBetween(page, x, y, dx, dy, cancel = false) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  if (cancel) {
    await page.keyboard.press("Escape");
  }
  await page.mouse.up();
}

test(
  "draw a section then resize over another card without changing its membership",
  { timeout: 45000 },
  async (t) => {
    const { page, read, click, saved, label, errors } = await openBoard(t, [
      card("inside", -220, -45),
      card("outside", 60, -45),
    ]);
    const box = await page.locator(".placement").first().boundingBox();
    await click("Draw section");
    await dragBetween(page, box.x - 40, box.y - 70, 250, 195);
    await page.getByText("Name section · 1 direct member").waitFor();
    await label("Ship time");
    await saved(2);
    assert.equal(await page.locator(".member").count(), 1);
    const first = read();
    assert.equal(first.items[1].parent, first.items[0].id);
    await click("Zoom in");
    const grip = await page.locator("#grip").boundingBox();
    await dragBetween(page, grip.x + 8, grip.y + 8, 324, 48, true);
    assert.deepEqual(read(), first);
    await dragBetween(page, grip.x + 8, grip.y + 8, 324, 48);
    await saved(3);
    const second = read();
    assert.equal(second.items[0].width, 520);
    assert.equal(second.items[0].height, 235);
    assert.deepEqual(second.items.slice(1), first.items.slice(1));
    await click("Group in section");
    await label("Timing");
    await saved(4);
    const nested = read();
    assert.equal(nested.items[1].parent, nested.items[0].id);
    assert.equal(nested.items[2].parent, nested.items[1].id);
    assert.equal(nested.items[3].parent, undefined);
    await click("Undo");
    await saved(5);
    assert.deepEqual(read(), second);
    assert.deepEqual(errors, []);
  },
);

test(
  "drag a connection, replace either end and restore it from history",
  { timeout: 45000 },
  async (t) => {
    const { page, read, click, saved, label, errors } = await openBoard(t, [
      card("Station", -300, -50),
      card("Log", -110, -50),
      card("Timing", 200, -50, { kind: "section" }),
    ]);
    const source = page.locator(".placement").first();
    const target = page.locator(".placement").nth(1);
    await source.click();
    const port = await page.locator("#port").boundingBox();
    const end = await target.boundingBox();
    const x = port.x + port.width / 2;
    const y = port.y + port.height / 2;
    const drop = (cancel) =>
      dragBetween(page, x, y, end.x + 40 - x, end.y + 40 - y, cancel);
    await drop(true);
    assert.equal(await page.locator("#wire").isVisible(), false);
    assert.equal(read().edges.length, 0);
    await drop(false);
    await label("Same clock?");
    await saved(2);
    const edge = read().edges[0];
    assert.deepEqual([edge.from, edge.to], ["Station", "Log"]);
    const rect = await page.locator(".edge").boundingBox();
    assert.ok(rect.y + rect.height < end.y);
    await click("Change end");
    await source.click();
    await page
      .getByText("Choose a different item for the other end.")
      .waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual(read().edges, [edge]);
    await click("Change end");
    await page.locator(".section").focus();
    await page.keyboard.press("Enter");
    await saved(3);
    assert.deepEqual(read().edges, [{ ...edge, to: "Timing" }]);
    await page
      .getByText(/Sections, drawings and text stay on this board/)
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Review relationship" }).count(),
      0,
    );
    assert.equal(
      await page.locator(".edge").getAttribute("aria-description"),
      "From Station to Timing",
    );
    await click("Change start");
    await target.click();
    await saved(4);
    assert.deepEqual(read().edges, [{ ...edge, from: "Log", to: "Timing" }]);
    await click("Reverse");
    await saved(5);
    assert.deepEqual(read().edges, [{ ...edge, from: "Timing", to: "Log" }]);
    await click("Undo");
    await saved(6);
    await click("Reload");
    await page.locator(".edge").waitFor();
    assert.deepEqual(read().edges, [{ ...edge, from: "Log", to: "Timing" }]);
    assert.deepEqual(errors, []);
  },
);

test(
  "select a harness stroke by its path, resize and reopen without changing samples",
  { timeout: 45000 },
  async (t) => {
    const points = [
      { x: 0, y: 0 },
      { x: 5000, y: 10000 },
      { x: 10000, y: 0 },
    ];
    const { page, read, saved, click, errors } = await openBoard(t, [
      {
        id: "ink",
        kind: "stroke",
        x: -225,
        y: -70,
        width: 200,
        height: 140,
        points,
      },
      {
        id: "symbol",
        kind: "shape",
        shape: "diamond",
        x: 90,
        y: -70,
        width: 140,
        height: 140,
      },
    ]);
    const ink = page.getByRole("button", { name: "Freehand stroke" });
    const bounds = await ink.boundingBox();
    await page.mouse.click(bounds.x + 100, bounds.y + 40);
    assert.equal(await ink.getAttribute("aria-pressed"), "false");
    await page.mouse.click(bounds.x + 50, bounds.y + 70);
    assert.equal(await ink.getAttribute("aria-pressed"), "true");
    await page.locator("#size-w").fill("250");
    await click("Apply");
    await saved(2);
    await click("Reload");
    await page.locator(".stroke polyline.hit").waitFor();
    assert.equal(read().items[0].width, 250);
    assert.deepEqual(read().items[0].points, points);
    await page.getByRole("button", { name: "diamond" }).click();
    await page.keyboard.press("ArrowRight");
    await saved(3);
    assert.equal(read().items[1].x, 98);
    assert.deepEqual(errors, []);
  },
);

test(
  "draw with the pointer and keyboard at zoom, cancel and undo entire gestures",
  { timeout: 45000 },
  async (t) => {
    const { page, read, saved, click, errors, login } = await openBoard(t, []);
    const tool = page.getByLabel("Drawing tool");
    const box = await page.locator("#surface").boundingBox();
    await click("Zoom in");
    await tool.selectOption("stroke");
    const x = Math.floor(box.x + box.width / 2) - 240;
    const y = Math.floor(box.y + box.height / 2) - 120;
    await dragBetween(page, x, y, 120, 72, true);
    assert.equal(read().items.length, 0);
    await tool.selectOption("stroke");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 72, y + 96, { steps: 10 });
    await page.mouse.move(x + 168, y, { steps: 10 });
    await page.mouse.up();
    await saved(2);
    const stroke = read().items[0];
    assert.equal(stroke.kind, "stroke");
    assert.equal(stroke.width, 140);
    assert.equal(stroke.height, 80);
    assert.ok(stroke.x < 0 && stroke.y < 0);
    assert.ok(stroke.points.length >= 3);
    await tool.selectOption("ellipse");
    await page.keyboard.press("Space");
    for (const key of [
      "ArrowRight",
      "ArrowRight",
      "ArrowRight",
      "ArrowDown",
      "ArrowDown",
    ]) {
      await page.keyboard.press("Shift+" + key);
    }
    await page.keyboard.press("Enter");
    await saved(3);
    const shape = read().items[1];
    assert.equal(shape.shape, "ellipse");
    assert.equal(shape.width, 100);
    await tool.selectOption("diamond");
    await dragBetween(page, x + 100, y + 240, -144, -84);
    await saved(4);
    assert.equal(read().items[2].shape, "diamond");
    await click("Undo");
    await saved(5);
    assert.deepEqual(read().items, [stroke, shape]);
    await click("Redo");
    await saved(6);
    await login();
    await click("Canvases");
    await saved(6);
    assert.equal(await page.locator(".shape").count(), 2);
    assert.deepEqual(read().items[0], stroke);
    assert.deepEqual(errors, []);
  },
);

test(
  "fold nested sections and move hidden ink without changing the saved endpoints",
  { timeout: 45000 },
  async (t) => {
    const items = [
      card("Outer", -400, -210, { kind: "section", width: 440, height: 380 }),
      card("Inner", -350, -135, {
        parent: "Outer",
        kind: "section",
        width: 300,
        height: 240,
      }),
      {
        id: "ink",
        kind: "stroke",
        x: -310,
        y: -55,
        width: 180,
        height: 80,
        parent: "Inner",
        points: [
          { x: 0, y: 5000 },
          { x: 4000, y: 9000 },
          { x: 10000, y: 0 },
        ],
      },
      card("log", 200, -35),
    ];
    const edges = [
      { id: "internal", from: "Inner", to: "ink", label: "Timing" },
      { id: "outside", from: "ink", to: "log", label: "Check log" },
    ];
    const { page, read, saved, click, errors, login } = await openBoard(
      t,
      items,
      edges,
    );
    const outer = page.locator('.section[data-key="Outer"]');
    const inner = page.locator('.section[data-key="Inner"]');
    await inner.click({ position: { x: 22, y: 15 } });
    await click("Collapse");
    await outer.click({ position: { x: 22, y: 15 } });
    await click("Collapse");
    assert.equal(await page.locator(".placement").count(), 2);
    assert.equal(await page.locator(".edge").count(), 1);
    assert.equal(await page.locator(".redirected").innerText(), "Check log");
    assert.equal(await page.getByText("2 hidden", { exact: true }).count(), 1);
    assert.deepEqual(read().items, items);
    await page.keyboard.press("Control+a");
    assert.equal(
      await page.locator('.placement[aria-pressed="true"]').count(),
      2,
    );
    await page.keyboard.press("Escape");
    await outer.click({ position: { x: 18, y: 15 } });
    await page.keyboard.press("ArrowRight");
    await saved(2);
    assert.deepEqual(
      read().items.map((i) => i.x),
      [-392, -342, -302, 200],
    );
    assert.equal(read().items[0].width, 440);
    assert.deepEqual(read().edges, edges);
    await click("Expand");
    assert.equal(await inner.getAttribute("aria-expanded"), "false");
    await click("Check log");
    assert.equal(await page.locator("#remove").isVisible(), false);
    await click("Show endpoints");
    assert.equal(await page.locator(".placement").count(), 4);
    assert.equal(await page.locator(".edge").count(), 2);
    await click("Undo");
    await saved(3);
    assert.deepEqual(read().items, items);
    assert.deepEqual(read().edges, edges);
    await outer.click({ position: { x: 18, y: 15 } });
    await click("Collapse");
    await click("Reload");
    await page.getByText("2 hidden", { exact: true }).waitFor();
    await login();
    await click("Canvases");
    await saved(3);
    assert.equal(await page.locator(".placement").count(), 4);
    assert.deepEqual(errors, []);
  },
);

test(
  "reclaim idle canvas space and always expose recovery after a failed save",
  { timeout: 30000 },
  async (t) => {
    const { page, click, label, saved, load, errors } = await setup(t);
    await click("Canvases");
    await click("New canvas");
    await label("Interviews");
    await saved(1);
    const panel = page.locator("#properties");
    const width = async () =>
      (await page.locator("#board-area").boundingBox()).width;
    assert.ok(await panel.isHidden());
    const full = await width();
    await click("Add text");
    await label("Call the watch officer");
    await saved(2);
    assert.ok(await panel.isVisible());
    assert.ok((await width()) < full);
    await page.locator("#toggle-details").press("Enter");
    assert.ok(await panel.isHidden());
    assert.equal(await width(), full);
    await page.route(
      "**/api/v1/canvas",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await click("Rename");
    await label("Interviews · June");
    await page.getByText(/Save not confirmed/).waitFor();
    assert.ok(await panel.isVisible());
    assert.ok(await page.locator("#toggle-details").isDisabled());
    await click("Retry save");
    await saved(3);
    assert.ok(await panel.isHidden());
    const id = await page.locator("#board-list").inputValue();
    assert.equal(load(id).revision, 3);
    assert.equal(load(id).document.items.length, 1);
    await click("Details");
    assert.ok(await page.locator("#geometry").isVisible());
    assert.deepEqual(errors, []);
  },
);

test("only remember the centre and zoom of an opted-in canvas", async (t) => {
  const { page, load, click, login, saved, errors } = await openBoard(t, [
    card("sample", 0, 0),
  ]);
  const transform = () =>
    page.locator("#world").evaluate((node) => node.style.transform);
  const entries = () => page.evaluate(() => Object.entries(localStorage));
  const toggle = page.getByLabel("Remember view");
  const initial = await transform();
  await click("Zoom in");
  assert.deepEqual(await entries(), []);
  await toggle.check();
  await click("Zoom in");
  const area = await page.locator("#board-area").boundingBox();
  await page.mouse.move(area.x + 45, area.y + 90);
  await page.mouse.down();
  await page.mouse.move(area.x + 120, area.y + 160);
  await page.mouse.up();
  const moved = await transform();
  const data = await entries();
  assert.equal(data.length, 1);
  assert.match(data[0][0], /^doodle\.view\.v1\.[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(JSON.parse(data[0][1])).sort(), [
    "x",
    "y",
    "zoom",
  ]);
  await login();
  await click("Canvases");
  await saved(1);
  assert.equal(await transform(), moved);
  await toggle.uncheck();
  assert.deepEqual(await entries(), []);
  await login();
  await click("Canvases");
  await saved(1);
  assert.equal(await transform(), initial);
  assert.equal(load("from-cli").revision, 1);
  assert.deepEqual(errors, []);
});

test(
  "archive and restore a reviewed backlink without editing the drawing",
  { timeout: 45000 },
  async (t) => {
    const {
      page,
      click,
      load,
      saved,
      call,
      noteId: toId,
      addNote,
      errors,
    } = await setup(t, "manage");
    const fromId = addNote("Clock");
    const note = (id, x, noteId) =>
      card(id, x, 60, { kind: "note", text: undefined, noteId });
    const id = "board";
    const original = call({
      operation: "save",
      id,
      key: "drawing",
      expectedRevision: 0,
      document: {
        title: "Clocks",
        items: [note("a", 0, fromId), note("b", 300, toId)],
        edges: [{ id: "line", from: "a", to: "b" }],
      },
    });
    const { relationship } = call({
      operation: "promote",
      key: "use",
      id,
      expectedRevision: 1,
      edgeId: "line",
      fromId,
      toId,
      predicate: "uses",
    });
    const links = (operation) => call({ operation, id: toId, after: "" }).items;
    await click("Canvases");
    await saved(1);
    await page.locator(".note").filter({ hasText: "Station H07" }).click();
    await click("Show backlinks");
    await click("Archive");
    const panel = page.locator("#relationships");
    const preview = await panel.innerText();
    for (const field of [fromId, toId, relationship.id, "uses", "Revision 1"]) {
      assert.ok(preview.includes(field));
    }
    await panel.getByRole("button", { name: "Cancel" }).click();
    assert.deepEqual(links("backlinks"), [relationship]);
    await click("Archive");
    const attempts = [];
    await page.route(
      "**/api/v1/canvas",
      async (route) => {
        attempts.push(route.request().postDataJSON());
        if (attempts.length === 1) {
          await route.fetch();
          await route.abort();
          return;
        }
        await route.continue();
      },
      { times: 2 },
    );
    await click("Confirm archive");
    await click("Retry archive");
    await panel.getByText(/Active backlinks · 0/).waitFor();
    assert.deepEqual(attempts[0], attempts[1]);
    assert.deepEqual(links("backlinks"), []);
    assert.deepEqual(links("archivedBacklinks"), [
      { ...relationship, archived: true, revision: 2 },
    ]);
    assert.deepEqual(load(id), original);
    await click("Show archived");
    await click("Restore");
    await click("Confirm restore");
    await panel.getByText(/Archived backlinks · 0/).waitFor();
    assert.deepEqual(links("backlinks"), [{ ...relationship, revision: 3 }]);
    await click("Show backlinks");
    await click("Archive");
    call({
      operation: "archiveRelationship",
      id: relationship.id,
      fromId,
      toId,
      key: "other",
      expectedRevision: 3,
    });
    await click("Confirm archive");
    await panel.getByText(/This relationship changed/).waitFor();
    await click("Refresh backlinks");
    await panel.getByText(/Active backlinks · 0/).waitFor();
    assert.deepEqual(load(id), original);
    assert.deepEqual(errors, []);
  },
);

test(
  "a long backlink list keeps one page and separate archive cursors",
  { timeout: 45000 },
  async (t) => {
    const { page, click, saved, noteId, call, errors } = await setup(
      t,
      "manage",
    );
    call({
      operation: "save",
      id: "clock",
      key: "map",
      expectedRevision: 0,
      document: {
        title: "Clock",
        items: [card("a", 0, 60, { kind: "note", text: undefined, noteId })],
        edges: [],
      },
    });
    await click("Canvases");
    await saved(1);
    await page.locator(".note").click();
    const requests = [];
    await page.route("**/api/v1/canvas", async (route) => {
      const { operation, id, after, version, projectId } = route
        .request()
        .postDataJSON();
      const archived = operation === "archivedBacklinks";
      requests.push([operation, after]);
      const items = Array.from({ length: archived ? 1 : 101 }, (_, i) => ({
        id: "l" + String(i).padStart(3, "0"),
        fromId: "log",
        toId: id,
        predicate: "entry " + i,
        revision: 1,
        archived,
      }))
        .filter((row) => row.id > after)
        .slice(0, 100);
      await route.fulfill({
        json: { version, projectId, kind: "backlinks", id, archived, items },
      });
    });
    const rows = page.locator("#relationships li");
    await click("Show backlinks");
    await click("Next backlinks");
    await rows.filter({ hasText: "entry 100" }).waitFor();
    assert.equal(await rows.count(), 1);
    await click("Previous backlinks");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 100);
    await click("Next backlinks");
    await click("Show archived");
    await page.getByRole("button", { name: "Restore", exact: true }).waitFor();
    assert.equal(await rows.count(), 1);
    assert.deepEqual(requests, [
      ["backlinks", ""],
      ["backlinks", "l099"],
      ["backlinks", ""],
      ["backlinks", "l099"],
      ["archivedBacklinks", ""],
    ]);
    assert.deepEqual(errors, []);
  },
);

test(
  "use a multiline selection from a later match on a canvas",
  { timeout: 45000 },
  async (t) => {
    const { page, click, label, saved, load, paste, resolvePassage, errors } =
      await setup(t);
    const prefix = "Åland\r\nReading 1\r\n𝄞\r\n";
    const quote = "Reading 2\r\nÖst";
    const receipt = paste(prefix + quote);
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Reading");
    await click("Search");
    await page.locator("#hits button").click();
    await click("Next occurrence");
    const field = page.getByLabel("Original text", { exact: true });
    await click("Select passage");
    await field.press("ArrowRight");
    await click("Use selection");
    await page.getByText(/Select at least one/).waitFor();
    await field.press("Escape");
    assert.equal(await page.locator("#original mark").textContent(), "Reading");
    await click("Select passage");
    await field.press("Shift+End");
    await click("Use selection");
    assert.equal(
      await page.locator("#original mark").textContent(),
      "Reading 2",
    );
    await click("Reset to match");
    assert.equal(await page.locator("#position").textContent(), "2 of 2");
    await click("Select passage");
    await field.press("Control+Shift+End");
    await click("Use selection");
    assert.equal(await page.locator("#original mark").textContent(), quote);
    assert.equal(await field.inputValue(), "");
    await click("Place passage");
    await click("New canvas");
    await label("Field notes");
    await saved(1);
    await click("Place here");
    await saved(2);
    const { locator } = load(await page.locator("#board-list").inputValue())
      .document.items[0];
    assert.equal(locator.versionId, receipt.versionId);
    assert.equal(locator.startByte, Buffer.byteLength(prefix));
    assert.equal(locator.endByte, Buffer.byteLength(prefix + quote));
    assert.equal(resolvePassage(locator).quote, quote);
    await click("Open beside");
    await page.locator("#material-body mark").waitFor();
    assert.equal(
      await page.locator("#material-body mark").textContent(),
      quote,
    );
    assert.deepEqual(errors, []);
  },
);

test(
  "place two distinct selections in one named section and undo as a unit",
  { timeout: 45000 },
  async (t) => {
    const { page, click, label, saved, load, resolvePassage, errors, login } =
      await setup(t);
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Holding position.");
    await click("Search");
    await page.locator("#hits button").click();
    await click("Pin passage");
    const pair = page.locator("#place-comparison");
    assert.ok(await pair.isHidden());
    await click("Next occurrence");
    await pair.press("Enter");
    await click("New canvas");
    await label("Ship time");
    await saved(1);
    const id = await page.locator("#board-list").inputValue();
    const read = () => load(id).document;
    await click("Place both here");
    await click("Cancel");
    assert.equal(read().items.length, 0);
    await click("Place both here");
    await label("Who said this first?");
    await saved(2);
    const original = read();
    assert.equal(original.items.length, 3);
    assert.deepEqual(original.edges, []);
    const [frame, a, b] = original.items;
    assert.equal(frame.text, "Who said this first?");
    assert.equal(frame.kind, "section");
    assert.ok(a.x + a.width < b.x);
    assert.equal(a.y, b.y);
    const log = readFileSync(
      "testdata/north-sound/inputs/vessel-log.txt",
      "utf8",
    );
    const quote = "Holding position.";
    for (const [item, offset] of [
      [a, log.indexOf(quote)],
      [b, log.lastIndexOf(quote)],
    ]) {
      assert.equal(item.parent, frame.id);
      assert.equal(item.kind, "passage");
      assert.equal(item.text, undefined);
      assert.equal(
        item.locator.startByte,
        Buffer.byteLength(log.slice(0, offset)),
      );
      assert.equal(resolvePassage(item.locator).quote, quote);
    }
    await click("Undo");
    await saved(3);
    assert.equal(read().items.length, 0);
    await click("Redo");
    await saved(4);
    assert.deepEqual(read(), original);
    await click("Search project");
    assert.ok(await pair.isVisible());
    await click("Unpin passage");
    assert.ok(await pair.isHidden());
    await login();
    await click("Canvases");
    await saved(4);
    assert.deepEqual(read(), original);
    assert.deepEqual(errors, []);
  },
);

test(
  "return to the same selection, zoom and undo stack across project views",
  { timeout: 30000 },
  async (t) => {
    const { page, click, label, saved, load, errors } = await setup(t);
    const active = () => page.locator("#views [aria-current=page]").innerText();
    assert.equal(await active(), "Notes");
    await click("Search project");
    await page.getByLabel("Exact phrase").fill("Holding position.");
    await click("Search");
    await page.locator("#hits button").click();
    await click("Next occurrence");
    await click("Place passage");
    await click("New canvas");
    await label("Watch log");
    await saved(1);
    await click("Place here");
    await saved(2);
    const id = await page.locator("#board-list").inputValue();
    await click("Zoom in");
    const zoom = await page.locator("#scale").textContent();
    assert.equal(await active(), "Canvases");
    await page.locator("#explore").press("Enter");
    assert.equal(await active(), "Search project");
    assert.equal(await page.locator("#position").textContent(), "2 of 2");
    await click("Notes");
    await page.locator("#filter").fill("Station");
    await click("Canvases");
    await saved(2);
    assert.equal(await page.locator("#scale").textContent(), zoom);
    assert.ok(await page.locator("#read-beside").isVisible());
    await click("Undo");
    await saved(3);
    assert.equal(load(id).document.items.length, 0);
    await click("Notes");
    assert.equal(await page.locator("#filter").inputValue(), "Station");
    assert.deepEqual(errors, []);
  },
);
