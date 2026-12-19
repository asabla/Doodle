import assert from "node:assert/strict";
import test from "node:test";
import { browserProject } from "./browser-project.mjs";

test(
  "review questions across pages and reconcile a competing edit",
  { timeout: 45000 },
  async (t) => {
    const { browser, command, url, owner } = await browserProject(t, []);
    const projectId = JSON.parse(command(["status", owner])).id;
    const request = (fields) =>
      JSON.parse(
        command(
          ["questions", owner],
          JSON.stringify({ version: 1, projectId, ...fields }),
        ),
      );
    const create = (n) =>
      request({
        operation: "create",
        key: "case-" + n,
        text: "Which log recorded signal " + n + "?",
      }).question;
    const first = create(1);
    for (let i = 2; i <= 26; i++) {
      create(i);
    }
    const page = await browser.newPage({
      viewport: { width: 1440, height: 840 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const desk = page.locator("#question-desk");
    const rows = page.locator("#q-items button");
    const field = page.locator("#q-text");
    const count = (label) => page.getByText(label, { exact: true }).waitFor();
    await page.goto(url);
    await click("Request question access");
    await page.getByText(/approve-questions OWNER_FILE/).waitFor();
    const code = (await page.locator("#message").innerText()).match(
      /OWNER_FILE (\w+)/,
    )[1];
    command(["approve-questions", owner, code]);
    await click("Check approval");
    await count("1–25 of 26");
    assert.equal(await rows.count(), 25);
    await click("Next page");
    await count("26–26 of 26");
    await rows.first().press("Enter");
    await click("Defer");
    await field.fill("Awaiting the bridge log");
    assert.equal(await desk.evaluate((node) => node.tagName), "MAIN");
    assert.ok(await page.locator("#close").isDisabled());
    await click("Notes");
    assert.ok(await desk.isHidden());
    await page.keyboard.press("Control+k");
    await page.locator("#find").fill("Questions");
    await page.locator("#find").press("Enter");
    assert.equal(await field.inputValue(), "Awaiting the bridge log");
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "q-text",
    );
    await field.press("Escape");
    assert.ok(await desk.isVisible());
    await click("Confirm · Defer");
    await count("Saved · deferred · Revision 2");
    assert.ok(await page.locator("#close").isEnabled());
    const state = page.getByLabel("Question status");
    await state.selectOption("deferred");
    await count("1–1 of 1");
    await rows.first().click();
    await count("Reason · Awaiting the bridge log");
    await click("Resolve");
    await click("Cancel");
    await rows.first().click();
    assert.equal(
      request({ operation: "read", id: first.id }).question.state,
      "deferred",
    );
    await click("Resolve");
    await field.fill("Time verified");
    const attempts = [];
    await page.route(
      "**/api/v1/questions",
      async (route) => {
        const body = route.request().postDataJSON();
        attempts.push(body);
        if (attempts.length === 1) {
          await route.fetch();
          await route.abort();
          return;
        }
        await route.continue();
      },
      { times: 2 },
    );
    await click("Confirm · Resolve");
    await click("Retry save");
    await count("Saved · resolved · Revision 3");
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal(await rows.count(), 0);
    await state.selectOption("resolved");
    await rows.first().click();
    assert.equal(
      await page.getByRole("button", { name: "Edit question" }).count(),
      0,
    );
    await click("Reopen");
    await click("Confirm · Reopen");
    await count("Saved · reopened · Revision 4");
    await state.selectOption("reopened");
    await rows.first().click();
    await click("Edit question");
    await field.fill("Draft wording");
    request({
      operation: "edit",
      key: "other",
      id: first.id,
      expectedRevision: 4,
      text: "Revised in CLI",
    });
    await click("Save question");
    await page.getByText(/Current revision 5/).waitFor();
    assert.equal(await field.inputValue(), "Draft wording");
    assert.ok(
      (await page.locator("#q-conflict").textContent()).includes(
        "Revised in CLI",
      ),
    );
    await click("Discard draft");
    await rows.first().click();
    await click("New question");
    await field.fill("Who signed the log?");
    await click("Save question");
    await count("Saved · open · Revision 1");
    await state.selectOption("");
    await count("1–25 of 27");
    create(28);
    await click("Next page");
    await count("1–25 of 28");
    await page.getByText(/Records changed/).waitFor();
    await page.getByLabel("Question order").selectOption("oldest");
    await rows.filter({ hasText: "signal 2?" }).waitFor();
    await page.getByLabel("Filter question text").fill("Who signed");
    await click("Search");
    await count("1–1 of 1");
    await rows.first().click();
    await count("Who signed the log?");
    await click("Notes");
    await click("Questions");
    await rows.first().click();
    await rows.filter({ hasText: "Who signed" }).first().click();
    await click("View history");
    await count("Revisions 1–1 of 1");
    await click("Hide history");
    await page.getByLabel("Filter question text").fill("Revised in CLI");
    await click("Search");
    await rows.first().click();
    await click("View history");
    await count("Revisions 5–1 of 5");
    await click("Notes");
    await click("Questions");
    await count("Revisions 5–1 of 5");
    await page.locator("#q-meta summary").click();
    assert.match(
      await page.locator("#q-meta").textContent(),
      new RegExp(first.id),
    );
    const log = page.locator("#q-revisions li");
    assert.match(await log.nth(1).innerText(), /reopened/);
    assert.match(await log.nth(2).innerText(), /Time verified/);
    assert.match(await log.nth(3).innerText(), /Awaiting the bridge log/);
    for (let n = 5; n < 13; n++) {
      request({
        operation: "edit",
        key: "change-" + n,
        id: first.id,
        expectedRevision: n,
        text: "Revised in CLI " + n,
      });
    }
    await click("Refresh queue");
    await rows.first().click();
    await click("View history");
    await count("Revisions 13–4 of 13");
    assert.equal(await log.count(), 10);
    await click("Older revisions");
    await count("Revisions 3–1 of 13");
    assert.match(await log.last().innerText(), /Which log recorded signal 1/);
    await click("Newer revisions");
    await count("Revisions 13–4 of 13");
    await click("Hide history");
    assert.equal(await log.count(), 0);
    await page.route(
      "**/api/v1/questions",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.items[1].question.id = "unrelated";
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await click("View history");
    await count("Could not verify these revisions.");
    assert.equal(await log.count(), 0);
    await click("Retry history");
    await count("Revisions 13–4 of 13");
    command(["revoke", owner]);
    await click("Search");
    await desk.waitFor({ state: "hidden" });
    assert.equal(await rows.count(), 0);
    assert.equal(await log.count(), 0);
    assert.equal(await field.inputValue(), "");
    assert.equal(await page.locator("#q-filter").inputValue(), "");
    assert.deepEqual(errors, []);
  },
);

test(
  "remember only explicit filters and rerun them after approval",
  { timeout: 30000 },
  async (t) => {
    const { browser, command, url, owner } = await browserProject(t, []);
    const projectId = JSON.parse(command(["status", owner])).id;
    function create(key, text) {
      command(
        ["questions", owner],
        JSON.stringify({
          version: 1,
          projectId,
          operation: "create",
          key,
          text,
        }),
      );
    }
    create("first", "Harbour gates?");
    create("second", "Which officer?");
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    async function enter() {
      await page.goto(url);
      await click("Request question access");
      await page.getByText(/approve-questions OWNER_FILE/).waitFor();
      const code = (await page.locator("#message").innerText()).match(
        /OWNER_FILE (\w+)/,
      )[1];
      command(["approve-questions", owner, code]);
      await click("Check approval");
      await page.locator("#q-saved-title").click();
    }
    await enter();
    const store = () => page.evaluate(() => Object.entries(localStorage));
    const query = page.getByLabel("Filter question text");
    await query.fill("Harbour");
    await page.getByLabel("Question status").selectOption("open");
    await page.getByLabel("Question order").selectOption("oldest");
    await page.getByLabel("Filter name").fill("Port");
    assert.deepEqual(await store(), []);
    await click("Save filter");
    const [key, value] = (await store())[0];
    assert.ok(!key.includes(projectId));
    assert.deepEqual(JSON.parse(value), [
      { name: "Port", filter: "Harbour", state: "open", order: "oldest" },
    ]);
    await page.getByLabel("Filter name").fill("Port");
    await click("Save filter");
    await page.getByText("Choose a different name.").waitFor();
    command(["revoke", owner]);
    await click("Search");
    await page.locator("#question-desk").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#q-choices").textContent(), "");
    assert.equal(await query.inputValue(), "");
    create("third", "Harbour clock?");
    await enter();
    assert.equal(await query.inputValue(), "");
    await click("Port");
    await page.getByText("1–2 of 2").waitFor();
    assert.equal(await query.inputValue(), "Harbour");
    assert.equal(await page.getByLabel("Question status").inputValue(), "open");
    assert.equal(
      await page.getByLabel("Question order").inputValue(),
      "oldest",
    );
    assert.match(
      await page.locator("#q-items button").first().innerText(),
      /Harbour gates/,
    );
    await page.locator("#q-saved-title").click();
    await click("Remove filter Port");
    assert.deepEqual(await store(), []);
    await page.evaluate((key) => localStorage.setItem(key, "broken"), key);
    command(["revoke", owner]);
    await enter();
    await page.getByText(/Saved filters unavailable/).waitFor();
    await page.getByText("1–3 of 3").waitFor();
    assert.deepEqual(errors, []);
  },
);
