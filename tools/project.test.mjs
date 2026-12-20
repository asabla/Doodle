import { gridPNG } from "./image-fixture.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { workspace } from "./workspace.mjs";

async function start(t, binary, options, ...args) {
  const child = spawn(binary, ["serve", "--project", "scope", ...args], {
    ...options,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const url = new URL((await lines.next()).value);
  const owner = (await lines.next()).value;
  assert.equal((await stat(owner)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(owner))).mode & 0o777, 0o700);
  async function stop() {
    child.kill("SIGTERM");
    assert.deepEqual(await exit, [0, null]);
    await assert.rejects(stat(owner), { code: "ENOENT" });
  }
  return { url, owner, stop };
}

test(
  "the packaged server limits access to one owner and one approved browser",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    opts.env.DOODLE_WORKERS = "3";
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const cli = (...args) =>
      execFileSync(binary, args, { ...opts, encoding: "utf8", timeout: 4000 });
    const refused = (...args) => {
      const result = spawnSync(binary, args, {
        ...opts,
        encoding: "utf8",
        timeout: 4000,
      });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      return result.stderr;
    };

    assert.match(
      cli("licenses"),
      /modernc.org\/sqlite v1.64.0 LICENSE-3RD-PARTY/,
    );
    const first = await start(t, binary, opts, "--create", "private-title");
    const { url, owner } = first;
    assert.match(refused("serve", "--project", "scope"), /in use/);
    assert.match(
      refused(
        "serve",
        "--port",
        url.port,
        "--project",
        "other",
        "--create",
        "other",
      ),
      /listen/,
    );
    await assert.rejects(stat(join(opts.cwd, "other")), { code: "ENOENT" });

    const status = JSON.parse(cli("status", owner));
    assert.equal(status.workers, 3);
    assert.equal(status.restricted, true);
    assert.equal(status.offline, true);
    assert.equal(status.title, "private-title");
    assert.ok(!("dataDir" in status));
    const read = (address, token) =>
      fetch(new URL("/api/project", address), {
        headers: { Authorization: "Bearer " + token },
        signal: t.signal,
      });
    const pair = await fetch(new URL("/api/session", url), {
      method: "POST",
      headers: { Origin: url.origin },
      signal: t.signal,
    });
    const { code, token } = await pair.json();
    assert.equal((await read(url, token)).status, 401);
    cli("approve", owner, code);
    assert.deepEqual(await (await read(url, token)).json(), status);
    const stale = join(opts.cwd, "stale.json");
    await copyFile(owner, stale);
    cli("revoke", owner);
    assert.match(refused("status", stale), /refused/);
    assert.deepEqual(JSON.parse(cli("status", owner)), status);
    assert.equal((await read(url, token)).status, 401);
    await first.stop();
    assert.match(refused("status", owner), /cannot reach/);

    const second = await start(t, binary, opts, "--headless");
    assert.notEqual(second.owner, owner);
    assert.equal(JSON.parse(cli("status", second.owner)).id, status.id);
    assert.equal((await read(second.url, token)).status, 404);
    await second.stop();
  },
);

test(
  "harness retries retain note IDs and browser clients resume changes",
  { timeout: 30000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    function cli(args, input = "", status = 0) {
      const child = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(child.status, status, child.stderr);
      assert.ok(!child.stderr.includes("private note"));
      if (status === 0) assert.equal(child.stderr, "");
      if (status === 1) return child.stderr;
      return child.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    }
    const [{ projectId }] = cli(["init", "scope", "North Sound"]);
    const server = await start(t, binary, opts, "--records");
    const { owner, url } = server;
    const create = (key, text) =>
      JSON.stringify({
        version: 1,
        projectId,
        operation: "createNote",
        key,
        text,
      });
    const discover = JSON.stringify({ version: 1, operation: "discover" });
    assert.ok(
      cli(["call", owner], discover)[0].operations.includes("createNote"),
    );
    const rows = [
      create("one", "private note α"),
      "{broken",
      create("two", "private note β"),
    ].join("\r\n");
    const first = cli(["batch", owner], rows, 2);
    assert.deepEqual(
      first.map((r) => [r.version, r.itemId, r.response.kind]),
      [
        [1, 1, "saved"],
        [1, 2, "error"],
        [1, 3, "saved"],
      ],
    );
    assert.equal(first[1].response.code, "invalidRequest");
    assert.deepEqual(cli(["batch", owner], rows, 2), first);
    const id = first[0].response.note.id;
    const notes = () => cli(["list", owner, projectId])[0].items;
    assert.equal(notes().length, 2);
    assert.equal(cli(["show", owner, "wrong", id], "", 2)[0].code, "notFound");
    const { code, token } = await (
      await fetch(new URL("/api/session", url), {
        method: "POST",
        headers: { Origin: url.origin },
        signal: t.signal,
      })
    ).json();
    const read = async (request, status = 200) => {
      const response = await fetch(new URL("/api/v1", url), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: url.origin,
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ version: 1, projectId, ...request }),
        signal: t.signal,
      });
      assert.equal(response.status, status);
      if (status === 200) return response.json();
    };
    await read({ operation: "readNote", id }, 403);
    execFileSync(binary, ["approve-records", owner, code], opts);
    const feed = { operation: "changes", limit: 1, cursor: null };
    const page = await read(feed);
    assert.equal(page.items[0].sequence, 1);
    assert.equal(page.next, page.items[0].id);
    const saved = cli(
      ["edit", owner, projectId, id, "1", "edit-1"],
      "private note γ",
    )[0].note;
    assert.equal(saved.revision, 2);
    assert.equal(
      cli(["edit", owner, projectId, id, "1", "conflict"], "other", 2)[0].code,
      "conflict",
    );
    assert.deepEqual((await read({ operation: "readNote", id })).note, saved);
    assert.deepEqual(
      (await read({ operation: "listNotes", cursor: null, limit: 10 })).items,
      notes(),
    );
    const resume = await read({ ...feed, limit: 10, cursor: page.next });
    assert.deepEqual(
      resume.items.map((e) => e.sequence),
      [2, 3],
    );
    assert.deepEqual(cli(["changes", owner, projectId, page.next])[0], resume);
    assert.equal(
      (await read({ operation: "createNote", text: "denied", key: "denied" }))
        .code,
      "unsupportedOperation",
    );
    await server.stop();

    const reopened = await start(t, binary, opts, "--headless", "--records");
    assert.deepEqual(cli(["batch", reopened.owner], rows, 2), first);
    assert.equal(
      cli(["changes", reopened.owner, projectId, page.next], "", 2)[0].code,
      "cursorExpired",
    );
    const text = "private note 漢字\n";
    const note = cli(["note", reopened.owner, projectId, "three"], text)[0]
      .note;
    assert.equal(note.text, text);
    const oversized =
      "x".repeat(70000) + create("suffix", "never") + "\n" + discover;
    const errors = cli(["batch", reopened.owner], oversized, 2);
    assert.deepEqual(
      errors.map((r) => r.response.kind),
      ["error", "capabilities"],
    );
    assert.equal(cli(["list", reopened.owner, projectId])[0].items.length, 3);
    await reopened.stop();

    const closed = await start(t, binary, opts, "--headless");
    assert.match(cli(["call", closed.owner], discover, 1), /--records/);
    await closed.stop();
  },
);

test(
  "mixed folder receipts reconcile across restart and replay",
  { timeout: 30000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const { mkdir, symlink, writeFile } = await import("node:fs/promises");
    const input = join(opts.cwd, "samples");
    await mkdir(join(input, "sub"), { recursive: true });
    await writeFile(join(input, "a.txt"), "log");
    await writeFile(join(input, "sub", "b.txt"), "log");
    await writeFile(join(input, ".hidden"), "excluded");
    await symlink("missing", join(input, "broken"));
    await symlink(binary, join(input, "outside"));
    function run(args, status = 0, data = "") {
      const child = spawnSync(binary, args, {
        ...opts,
        input: data,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(child.status, status, child.stderr);
      return JSON.parse(child.stdout);
    }
    const preview = run(["preview", input]);
    assert.deepEqual(
      [preview.ready, preview.skipped, preview.failed],
      [2, 3, 0],
    );
    assert.equal(preview.entries.filter((e) => e.duplicateOf).length, 1);
    const first = await start(
      t,
      binary,
      opts,
      "--create",
      "Imports",
      "--imports",
      "--headless",
    );
    const project = run(["status", first.owner]).id;
    const add = (owner, key) => ["add", owner, project, key, input];
    const report = run(add(first.owner, "k1"));
    assert.equal(report.entries.length, 5);
    assert.deepEqual(
      [report.accepted, report.skipped, report.failed],
      [2, 3, 0],
    );
    const accepted = report.entries.filter((e) => e.receipt);
    assert.notEqual(
      accepted[0].receipt.acquisitionId,
      accepted[1].receipt.acquisitionId,
    );
    assert.equal(accepted[1].receipt.duplicate, true);
    await first.stop();
    const second = await start(t, binary, opts, "--imports", "--headless");
    assert.deepEqual(run(add(second.owner, "k1")), report);
    assert.notEqual(
      run(add(second.owner, "k2")).entries.find((e) => e.receipt).receipt
        .sourceId,
      accepted[0].receipt.sourceId,
    );
    await writeFile(join(input, "a.txt"), "changed");
    const failure = run(add(second.owner, "k1"), 2);
    assert.equal(failure.failed, 1);
    assert.equal(
      failure.entries.find((e) => e.status === "failed").reason,
      "keyReuse",
    );
    assert.equal(
      run(["add", second.owner, project, "piped", "-"], 0, "pasted").entries[0]
        .receipt.method,
      "stdin",
    );
    assert.equal(
      run(["add", second.owner, "wrong", "no", "-"], 2, "private").failed,
      1,
    );
    await second.stop();
  },
);

test(
  "owner search identifies the original version and reports missing coverage",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const service = await start(
      t,
      binary,
      opts,
      "--create",
      "Search",
      "--imports",
      "--search",
      "--records",
      "--headless",
    );
    const { owner } = service;
    const id = JSON.parse(execFileSync(binary, ["status", owner], opts)).id;
    function run(args, input, code = 0) {
      const child = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(child.status, code, child.stderr);
      return JSON.parse(child.stdout);
    }
    const receipt = run(["add", owner, id, "a", "-"], "Åsa · 08:42 UTC")
      .entries[0].receipt;
    run(["note", owner, id, "n1"], "08:42 UTC");
    const full = run(["search", owner, id, "--kind", "source"], "08:42");
    assert.equal(full.matches[0].versionId, receipt.versionId);
    assert.equal(full.matches[0].startByte, 8);
    assert.equal(full.matches[0].endByte, 13);
    assert.equal(full.total, 1);
    run(["add", owner, id, "b", "-"], "x\u0000y");
    const partial = run(["search", owner, id, "--limit", "1"], "08:42", 2);
    assert.equal(partial.total, 2);
    assert.equal(partial.incomplete, 1);
    assert.equal(partial.gaps[0].reason, "unsupported");
    const next = run(
      ["search", owner, id, "--after", partial.next],
      "08:42",
      2,
    );
    assert.notEqual(next.matches[0].id, partial.matches[0].id);
    const absent = run(["search", owner, id, "--rebuild"], "unknown", 2);
    assert.equal(absent.total, 0);
    assert.equal(absent.incomplete, 1);
    await service.stop();
  },
);

test(
  "passage reopens the exact original after restart and rejects a different source",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const run = (args, input = "", status = 0) => {
      const child = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(child.status, status, child.stderr);
      if (status !== 0) {
        assert.equal(child.stdout, "");
        return;
      }
      return JSON.parse(child.stdout);
    };
    const first = await start(
      t,
      binary,
      opts,
      "--create",
      "Log",
      "--imports",
      "--search",
      "--headless",
    );
    const projectId = run(["status", first.owner]).id;
    const text = "Å sea\r\nsea\n";
    const add = (key) =>
      run(["add", first.owner, projectId, key, "-"], text).entries[0].receipt;
    const original = add("log");
    const copy = add("second");
    const locator = {
      version: 1,
      projectId,
      id: original.sourceId,
      versionId: original.versionId,
      sha256: original.sha256,
      startByte: 8,
      endByte: 11,
    };
    await first.stop();
    const second = await start(t, binary, opts, "--search", "--headless");
    const args = ["passage", second.owner];
    const got = run(args, JSON.stringify(locator));
    assert.deepEqual(got.locator, locator);
    assert.deepEqual(
      [got.before, got.quote, got.after],
      ["Å sea\r\n", "sea", "\n"],
    );
    for (const patch of [
      { id: copy.sourceId },
      { projectId: "outside" },
      { startByte: 1 },
      { startByte: null },
      { extra: true },
    ]) {
      run(args, JSON.stringify({ ...locator, ...patch }), 1);
    }
    run(args, JSON.stringify(locator).replace("{", '{"version":1,'), 1);
    await second.stop();
  },
);

test(
  "only explicit library approval permits browser search and original text",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const service = await start(
      t,
      binary,
      opts,
      "--create",
      "Log",
      "--imports",
      "--search",
      "--records",
    );
    const { owner, url } = service;
    const cli = (args, input) =>
      execFileSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 4000,
      });
    const projectId = JSON.parse(cli(["status", owner])).id;
    const receipt = JSON.parse(
      cli(["add", owner, projectId, "original", "-"], "Harbour log"),
    ).entries[0].receipt;
    const locator = {
      version: 1,
      projectId,
      id: receipt.sourceId,
      versionId: receipt.versionId,
      sha256: receipt.sha256,
      startByte: 0,
      endByte: 7,
    };
    const q = {
      projectId,
      phrase: "Harbour",
      kind: "source",
      limit: 5,
      history: false,
      cursor: "",
      rebuild: false,
    };
    async function approve(command) {
      const response = await fetch(new URL("/api/session", url), {
        method: "POST",
        headers: { Origin: url.origin },
        signal: t.signal,
      });
      const pair = await response.json();
      cli([command, owner, pair.code]);
      return pair.token;
    }
    async function post(path, body, token, status, origin = url.origin) {
      const headers = {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      };
      if (origin) headers.Origin = origin;
      const response = await fetch(new URL("/api/v1" + path, url), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: t.signal,
      });
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get("cache-control"), "no-store");
      if (status === 200) return response.json();
      assert.doesNotMatch(await response.text(), /Harbour/);
    }
    const list = { projectId, name: "", history: false, limit: 20, cursor: "" };
    for (const name of ["approve", "approve-records"]) {
      const limited = await approve(name);
      await post("/sources", list, limited, 403);
      await post("/search", q, limited, 403);
      await post("/passage", locator, limited, 403);
    }
    const token = await approve("approve-library");
    await post("/sources", list, token, 403, "");
    for (const change of [
      { projectId: "unrelated" },
      { limit: 101 },
      { history: null },
      { extra: true },
    ]) {
      await post("/sources", { ...list, ...change }, token, 400);
    }
    await post("/sources", { ...list, cursor: "invalid" }, token, 409);
    const page = await post("/sources", list, token, 200);
    assert.deepEqual(page, {
      version: 1,
      projectId,
      total: 1,
      items: [
        {
          sourceId: receipt.sourceId,
          versionId: receipt.versionId,
          sha256: receipt.sha256,
          origin: "stdin",
          size: receipt.size,
          capturedAt: receipt.capturedAt,
          earlier: false,
        },
      ],
    });
    await post("/passage", locator, token, 403, "");
    await post("/search", { ...q, rebuild: true }, token, 403);
    const result = await post("/search", q, token, 200);
    assert.equal(result.matches[0].versionId, receipt.versionId);
    assert.equal(
      (await post("/passage", locator, token, 200)).quote,
      "Harbour",
    );
    const denied = await post(
      "",
      {
        version: 1,
        projectId,
        operation: "createNote",
        text: "draft",
        key: "test",
      },
      token,
      200,
    );
    assert.equal(denied.kind, "error");
    await post("/import", {}, token, 404);
    const replacement = await approve("approve-records");
    await post("/sources", list, token, 403);
    await post("/search", q, token, 403);
    await post("/passage", locator, replacement, 403);
    await service.stop();
    const notesOnly = await start(t, binary, opts, "--records");
    const pending = await fetch(new URL("/api/session", notesOnly.url), {
      method: "POST",
      headers: { Origin: notesOnly.url.origin },
      signal: t.signal,
    });
    const { code } = await pending.json();
    const res = spawnSync(
      binary,
      ["approve-library", notesOnly.owner, code],
      opts,
    );
    assert.equal(res.status, 1);
    cli(["approve-records", notesOnly.owner, code]);
    const absent = await fetch(new URL("/api/v1/search", notesOnly.url), {
      method: "POST",
      signal: t.signal,
    });
    assert.equal(absent.status, 404);
    await notesOnly.stop();
  },
);

test(
  "canvas grants and owner edits share one revision sequence",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const service = await start(
      t,
      binary,
      opts,
      "--create",
      "Log",
      "--canvases",
      "--records",
      "--search",
    );
    const { owner, url } = service;
    const cli = (args, input, status = 0) => {
      const child = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(child.status, status, child.stderr);
      if (child.stdout) return JSON.parse(child.stdout);
    };
    const projectId = cli(["status", owner]).id;
    const frame = {
      id: "ship",
      kind: "section",
      x: -245,
      y: 0,
      width: 400,
      height: 310,
      text: "Ship",
    };
    const base = { version: 1, projectId, id: "timeline" };
    const create = {
      ...base,
      operation: "save",
      key: "open",
      expectedRevision: 0,
      document: { title: "Timeline", items: [frame], edges: [] },
    };
    const load = { ...base, operation: "load", revision: 0 };
    const request = (body, status = 0) =>
      cli(["canvas", owner], JSON.stringify(body), status);
    const first = request(create);
    assert.equal(first.revision, 1);
    for (const invalid of [
      { ...create, projectId: "outside" },
      {
        ...create,
        document: { ...create.document, items: [{ ...frame, y: undefined }] },
      },
      {
        ...create,
        document: { ...create.document, items: [{ ...frame, X: 90 }] },
      },
      {
        ...create,
        document: {
          ...create.document,
          edges: [{ id: "edge", from: "ship", to: "missing" }],
        },
      },
    ]) {
      assert.equal(request(invalid, 2).code, "invalidRequest");
    }
    assert.equal(
      cli(
        ["canvas", owner],
        JSON.stringify(create).replace('"x":', '"x":10,"x":'),
        2,
      ).code,
      "invalidRequest",
    );
    const post = async (path, token, body, status = 200) => {
      const response = await fetch(new URL(path, url), {
        method: "POST",
        headers: {
          Origin: url.origin,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: t.signal,
      });
      assert.equal(response.status, status);
      if (status === 200) return response.json();
    };
    const ordinary = await post("/api/session", "", null);
    cli(["approve-links", owner, ordinary.code], "", 1);
    cli(["approve-canvas", owner, ordinary.code], "", 1);
    cli(["approve-library", owner, ordinary.code]);
    await post("/api/v1/canvas", ordinary.token, load, 403);
    const { token, code } = await post("/api/canvas-session", "", null);
    cli(["approve-links", owner, code], "", 1);
    cli(["approve-library", owner, code], "", 1);
    cli(["approve-canvas", owner, code]);
    assert.deepEqual(await post("/api/v1/canvas", token, load), first);
    const stroke = {
      id: "mark",
      kind: "stroke",
      x: -200,
      y: 40,
      width: 120,
      height: 90,
      parent: "ship",
      points: [
        { x: 0, y: 5000 },
        { x: 3500, y: 10000 },
        { x: 10000, y: 0 },
      ],
    };
    const shape = {
      id: "outline",
      kind: "shape",
      shape: "ellipse",
      x: -100,
      y: 140,
      width: 80,
      height: 70,
    };
    const drawing = {
      ...create,
      id: "drawing",
      key: "ink",
      document: {
        title: "Mark",
        items: [frame, stroke, shape],
        edges: [{ id: "arrow", from: "mark", to: "outline" }],
      },
    };
    const drawn = request(drawing);
    assert.deepEqual(drawn.document, drawing.document);
    assert.equal(
      request(
        {
          ...drawing,
          key: "retry",
          expectedRevision: 1,
          document: {
            ...drawing.document,
            items: [frame, { ...stroke, points: [{ x: 0, y: 1 }] }, shape],
          },
        },
        2,
      ).code,
      "invalidRequest",
    );
    assert.deepEqual(
      await post("/api/v1/canvas", token, { ...load, id: "drawing" }),
      drawn,
    );
    const move = {
      ...create,
      expectedRevision: 1,
      key: "move",
      document: { ...create.document, items: [{ ...frame, x: 275 }] },
    };
    const changed = await post("/api/v1/canvas", token, move);
    assert.equal(changed.revision, 2);
    assert.deepEqual(request(move), changed);
    assert.deepEqual(request(load), changed);
    assert.deepEqual(request({ ...load, revision: 1 }), first);
    const conflict = request({ ...move, key: "stale" }, 2);
    assert.equal(conflict.code, "conflict");
    assert.equal(conflict.currentRevision, 2);
    assert.equal(
      request({ ...move, document: create.document }, 2).code,
      "keyReuse",
    );
    assert.equal(
      (
        await post("/api/v1", token, {
          version: 1,
          projectId,
          operation: "createNote",
          key: "note",
          text: "draft",
        })
      ).kind,
      "error",
    );
    const fromId = cli(["note", owner, projectId, "first"], "Ship").note.id;
    const toId = cli(["note", owner, projectId, "second"], "Clock").note.id;
    const note = (id, noteId) => ({
      id,
      noteId,
      kind: "note",
      width: 160,
      height: 100,
      x: 0,
      y: 0,
    });
    request({
      ...create,
      id: "map",
      key: "map",
      document: {
        title: "Map",
        items: [note("a", fromId), note("b", toId)],
        edges: [{ id: "edge", from: "a", to: "b" }],
      },
    });
    const lookup = {
      version: 1,
      projectId,
      operation: "placements",
      after: "",
      noteId: fromId,
    };
    const locations = request(lookup);
    assert.deepEqual(locations, {
      version: 1,
      kind: "placements",
      projectId,
      items: [{ id: "map", title: "Map", revision: 1, placementIds: ["a"] }],
      next: "",
    });
    assert.deepEqual(await post("/api/v1/canvas", token, lookup), locations);
    assert.deepEqual(request({ ...lookup, after: "map" }).items, []);
    for (const bad of [
      { after: null },
      { noteId: "" },
      { noteId: undefined },
      { after: "?" },
      { id: "map" },
      { locator: {} },
    ]) {
      assert.equal(request({ ...lookup, ...bad }, 2).code, "invalidRequest");
    }
    const promotion = {
      ...base,
      id: "map",
      operation: "promote",
      key: "link",
      expectedRevision: 1,
      edgeId: "edge",
      fromId,
      toId,
      predicate: "uses",
    };
    const query = { ...base, id: toId, operation: "backlinks", after: "" };
    const path = "/api/v1/canvas";
    await post(path, token, promotion, 403);
    await post(path, token, query, 403);
    for (const bad of [
      { actor: "owner" },
      { predicate: " " },
      { fromId: toId },
      { edgeId: null },
      { expectedRevision: 0 },
      { predicate: "å".repeat(129) },
    ]) {
      assert.equal(request({ ...promotion, ...bad }, 2).code, "invalidRequest");
    }
    const grant = await post("/api/link-session", "", null);
    cli(["approve-canvas", owner, grant.code], "", 1);
    cli(["approve-library", owner, grant.code], "", 1);
    cli(["approve-manage-links", owner, grant.code], "", 1);
    cli(["approve-links", owner, grant.code]);
    const result = await post(path, grant.token, promotion);
    assert.equal(result.kind, "relationship");
    assert.deepEqual(result, await post(path, grant.token, promotion));
    assert.deepEqual(request(query).items, [result.relationship]);
    assert.deepEqual(await post(path, grant.token, query), request(query));
    assert.deepEqual(
      request({ ...query, after: result.relationship.id }).items,
      [],
    );
    const ownerLink = request({
      ...promotion,
      key: "owner-link",
      predicate: "compares with",
    });
    assert.equal(ownerLink.relationship.predicate, "compares with");
    const archive = {
      ...base,
      operation: "archiveRelationship",
      id: result.relationship.id,
      key: "archive",
      expectedRevision: 1,
      fromId,
      toId,
    };
    const restore = {
      ...archive,
      operation: "restoreRelationship",
      key: "restore",
      expectedRevision: 2,
    };
    const archived = { ...query, operation: "archivedBacklinks" };
    for (const action of [archive, restore, archived]) {
      await post(path, grant.token, action, 403);
    }
    const manager = await post("/api/manage-links-session", "", null);
    cli(["approve-links", owner, manager.code], "", 1);
    cli(["approve-canvas", owner, manager.code], "", 1);
    cli(["approve-manage-links", owner, manager.code]);
    for (const bad of [
      { id: fromId },
      { fromId: toId, toId: fromId },
      { fromId: undefined },
      { toId: null },
      { expectedRevision: 0 },
      { expectedRevision: Number.MAX_SAFE_INTEGER },
      { key: "" },
      { predicate: "uses" },
      { actor: "owner" },
    ]) {
      assert.equal(request({ ...archive, ...bad }, 2).code, "invalidRequest");
    }
    const hidden = await post(path, manager.token, archive);
    assert.deepEqual(hidden, {
      ...result,
      relationship: { ...result.relationship, revision: 2, archived: true },
    });
    assert.deepEqual(request(query).items, [ownerLink.relationship]);
    assert.deepEqual(request(archived).items, [hidden.relationship]);
    assert.deepEqual(
      await post(path, manager.token, archived),
      request(archived),
    );
    assert.deepEqual(request({ ...archived, after: archive.id }).items, []);
    assert.equal(request(archive, 2).code, "conflict");
    const active = request(restore);
    assert.deepEqual(active, {
      ...result,
      relationship: { ...result.relationship, revision: 3, archived: false },
    });
    assert.deepEqual(await post(path, manager.token, archive), hidden);
    assert.deepEqual(request(archived).items, []);
    assert.deepEqual(
      request(query).items.find((item) => item.id === archive.id),
      active.relationship,
    );
    const map = request({ ...load, id: "map" });
    assert.equal(map.revision, 1);
    assert.equal(map.document.edges[0].id, "edge");
    cli(["revoke", owner]);
    await post(path, manager.token, archive, 403);
    await post(path, grant.token, promotion, 403);
    await post("/api/v1/canvas", token, move, 403);
    await service.stop();
    const second = await start(t, binary, opts, "--canvases", "--headless");
    assert.deepEqual(
      cli(["canvas", second.owner], JSON.stringify(load)),
      changed,
    );
    assert.deepEqual(
      cli(["canvas", second.owner], JSON.stringify({ ...load, id: "drawing" })),
      drawn,
    );
    assert.deepEqual(
      cli(["canvas", second.owner], JSON.stringify(lookup)),
      locations,
    );
    cli(["canvas", second.owner], JSON.stringify(query), 1);
    cli(["canvas", second.owner], JSON.stringify(promotion), 1);
    cli(["canvas", second.owner], JSON.stringify(archive), 1);
    const missing = await fetch(new URL("/api/canvas-session", second.url), {
      method: "POST",
      headers: { Origin: second.url.origin },
    });
    assert.equal(missing.status, 404);
    await second.stop();
  },
);

test(
  "owner and approved tab share questions without granting note writes",
  { timeout: 30000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const cli = (args, input, status = 0) => {
      const result = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(result.status, status);
      if (result.stdout) return JSON.parse(result.stdout);
    };
    const first = await start(
      t,
      binary,
      opts,
      "--create",
      "Clock",
      "--records",
      "--search",
      "--canvases",
    );
    const { url, owner } = first;
    const projectId = cli(["status", owner]).id;
    const post = async (path, token, body, status = 200) => {
      const response = await fetch(new URL(path, url), {
        method: "POST",
        headers: {
          Origin: url.origin,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: t.signal,
      });
      assert.equal(response.status, status);
      if (status === 200) return response.json();
    };
    const path = "/api/v1/questions";
    const request = (body, status = 0) =>
      cli(["questions", owner], JSON.stringify(body), status);
    const base = { version: 1, projectId };
    const query = {
      ...base,
      operation: "list",
      state: "",
      filter: "",
      order: "newest",
      offset: 0,
      sequence: 0,
    };
    const create = {
      ...base,
      operation: "create",
      key: "one",
      text: "Which clock?",
    };
    const note = cli(["note", owner, projectId, "note"], "Original").note;
    const ordinary = await post("/api/session", "", null);
    cli(["approve-questions", owner, ordinary.code], "", 1);
    cli(["approve-records", owner, ordinary.code]);
    await post(path, ordinary.token, query, 403);
    const grant = await post("/api/question-session", "", null);
    for (const name of [
      "approve",
      "approve-library",
      "approve-records",
      "approve-canvas",
      "approve-manage-links",
    ]) {
      cli([name, owner, grant.code], "", 1);
    }
    cli(["approve-questions", owner, grant.code]);
    await post("/api/v1/canvas", grant.token, query, 403);
    await post("/api/v1/passage", grant.token, query, 403);
    await post("/api/v1/sources", grant.token, query, 403);
    assert.equal(
      (
        await post("/api/v1", grant.token, {
          ...create,
          operation: "createNote",
        })
      ).code,
      "unsupportedOperation",
    );
    for (const bad of [
      { actor: "owner" },
      { text: " " },
      { text: null },
      { text: "å".repeat(2049) },
      { projectId: "other" },
      { key: "" },
      { state: "resolved" },
    ]) {
      assert.equal(request({ ...create, ...bad }, 2).code, "invalidRequest");
    }
    assert.equal(request({ ...query, offset: 1 }, 2).code, "invalidRequest");
    const created = request(create);
    const { id } = created.question;
    assert.deepEqual(created.question, {
      id,
      text: create.text,
      state: "open",
      reason: "",
      revision: 1,
    });
    const edit = {
      ...base,
      operation: "edit",
      key: "wording",
      expectedRevision: 1,
      id,
      text: "Whose clock?",
    };
    assert.equal(request({ ...edit, id: note.id }, 2).code, "notFound");
    const edited = await post(path, grant.token, edit);
    assert.equal(edited.question.revision, 2);
    assert.deepEqual(await post(path, grant.token, query), request(query));
    const review = {
      ...base,
      operation: "review",
      key: "finish",
      expectedRevision: 2,
      id,
      state: "resolved",
      reason: "Log checked",
    };
    const done = request(review);
    assert.deepEqual(done.question, {
      ...edited.question,
      revision: 3,
      state: "resolved",
      reason: "Log checked",
    });
    assert.equal(
      (await post(path, grant.token, { ...review, key: "stale" }))
        .currentRevision,
      3,
    );
    assert.equal(request({ ...review, reason: "changed" }, 2).code, "keyReuse");
    assert.deepEqual(await post(path, grant.token, edit), edited);
    assert.deepEqual(request({ ...query, state: "resolved" }).items, [
      done.question,
    ]);
    assert.equal(request({ ...query, state: "open" }).total, 0);
    assert.deepEqual(cli(["show", owner, projectId, note.id]).note, note);
    const history = { ...base, operation: "history", id, throughRevision: 3 };
    const log = request(history);
    assert.deepEqual(await post(path, grant.token, history), log);
    assert.equal(log.kind, "questionHistory");
    assert.equal(log.nextRevision, 0);
    assert.deepEqual(
      log.items.map((item) => item.question),
      [done.question, edited.question, created.question],
    );
    assert.deepEqual(
      log.items.map((item) => item.actor),
      ["question-owner", "question-browser", "question-owner"],
    );
    assert.deepEqual(
      log.items.map((item) => item.operation),
      ["review", "edit", "create"],
    );
    for (const item of log.items) {
      assert.deepEqual(Object.keys(item).sort(), [
        "actor",
        "archived",
        "at",
        "operation",
        "question",
      ]);
      assert.equal(item.archived, false);
      assert.ok(Number.isFinite(Date.parse(item.at)));
    }
    assert.equal(request({ ...history, id: note.id }, 2).code, "notFound");
    for (const extra of [
      { throughRevision: 0 },
      { throughRevision: 4 },
      { throughRevision: null },
      { key: "other" },
      { projectId: "unrelated" },
    ]) {
      assert.equal(request({ ...history, ...extra }, 2).code, "invalidRequest");
    }
    cli(["revoke", owner]);
    await post(path, grant.token, history, 403);
    await post(path, grant.token, review, 403);
    await first.stop();
    const next = await start(t, binary, opts, "--records", "--headless");
    assert.deepEqual(
      cli(["questions", next.owner], JSON.stringify(history)),
      log,
    );
    assert.deepEqual(
      cli(
        ["questions", next.owner],
        JSON.stringify({ ...base, id, operation: "read" }),
      ),
      done,
    );
    assert.deepEqual(
      cli(["questions", next.owner], JSON.stringify(create)),
      created,
    );
    await next.stop();
  },
);

test(
  "a headless harness lists independent deliveries and resumes a source page",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const service = await start(
      t,
      binary,
      opts,
      "--create",
      "Sources",
      "--imports",
      "--search",
      "--headless",
    );
    const { owner } = service;
    const run = (args, input = "") =>
      JSON.parse(
        execFileSync(binary, args, {
          ...opts,
          input,
          encoding: "utf8",
          timeout: 5000,
        }),
      );
    const id = run(["status", owner]).id;
    const list = ["sources", owner, id, "--limit", "1"];
    const first = run(["add", owner, id, "first", "-"], "Åsa · log").entries[0]
      .receipt;
    const second = run(["add", owner, id, "second", "-"], "Åsa · log")
      .entries[0].receipt;
    const page = run(list);
    assert.equal(page.total, 2);
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].sourceId, second.sourceId);
    assert.notEqual(first.sourceId, second.sourceId);
    const older = run([...list, "--after", page.next]);
    assert.equal(older.items[0].versionId, first.versionId);
    assert.equal(older.next, undefined);
    assert.equal(
      run([...list, "--history", "--name-stdin"], "unmatched").total,
      0,
    );
    const newer = run(["add", owner, id, "audio", "-"], "\u0000binary")
      .entries[0].receipt;
    assert.equal(run(list).items[0].sourceId, newer.sourceId);
    const failed = (args, input = "") => {
      const result = spawnSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.doesNotMatch(result.stderr, /Åsa|binary|secret/);
      return result.stderr;
    };
    assert.match(
      failed([...list, "--after", page.next]),
      /repeat without --after/,
    );
    failed([...list, "--name-stdin"], "secret".repeat(200));
    failed(["sources", owner, "unrelated"]);
    failed(["sources", owner, id, "--limit", "0"]);
    await service.stop();
  },
);

test(
  "only opted-in library clients can read verified stored pixels",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const flags = ["--records", "--search", "--imports"];
    const first = await start(t, binary, opts, "--create", "Images", ...flags);
    const cli = (args, input) =>
      execFileSync(binary, args, {
        ...opts,
        input,
        encoding: "utf8",
        timeout: 5000,
      });
    const projectId = JSON.parse(cli(["status", first.owner])).id;
    const receipt = JSON.parse(
      cli(["add", first.owner, projectId, "original", "-"], gridPNG()),
    ).entries[0].receipt;
    const locator = {
      version: 1,
      projectId,
      id: receipt.sourceId,
      versionId: receipt.versionId,
      sha256: receipt.sha256,
    };
    async function approve({ owner, url }, command) {
      const pair = await (
        await fetch(new URL("/api/session", url), {
          method: "POST",
          headers: { Origin: url.origin },
        })
      ).json();
      cli([command, owner, pair.code]);
      return pair.token;
    }
    async function request({ url }, token, body, status, origin = url.origin) {
      const response = await fetch(new URL("/api/v1/image", url), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status);
      const raw = await response.text();
      assert.doesNotMatch(raw, /private-coordinates/);
      if (status !== 200) {
        assert.doesNotMatch(raw, /rgba/);
        return;
      }
      return JSON.parse(raw);
    }
    await request(first, await approve(first, "approve-library"), locator, 404);
    await first.stop();
    const live = await start(t, binary, opts, ...flags, "--images");
    for (const scope of ["approve", "approve-records"]) {
      await request(live, await approve(live, scope), locator, 403);
    }
    const token = await approve(live, "approve-library");
    await request(live, token, locator, 403, "https://other.invalid");
    await request(live, token, { ...locator, x: 1 }, 400);
    await request(live, token, { ...locator, projectId: "unrelated" }, 400);
    await request(
      live,
      token,
      { ...locator, x: 5, y: 2, width: 2, height: 1 },
      422,
    );
    const crop = { ...locator, x: 2, y: 1, width: 2, height: 1 };
    const result = await request(live, token, crop, 200);
    assert.deepEqual(result.locator, crop);
    assert.equal(result.originalWidth, 6);
    assert.equal(result.originalHeight, 4);
    assert.deepEqual(
      [...Buffer.from(result.rgba, "base64")],
      [2, 1, 81, 255, 3, 1, 81, 255],
    );
    cli(["revoke", live.owner]);
    await request(live, token, locator, 403);
    await live.stop();
  },
);

test(
  "a headless client requests an exact region and a metadata-free PNG",
  { timeout: 20000 },
  async (t) => {
    const opts = await workspace(t);
    const binary = join(opts.cwd, "doodle");
    await copyFile("bin/doodle", binary);
    const service = await start(
      t,
      binary,
      opts,
      "--create",
      "Images",
      "--headless",
      "--search",
      "--images",
      "--imports",
    );
    const { owner } = service;
    const cli = (args, input) =>
      execFileSync(binary, args, { ...opts, input, timeout: 5000 });
    const projectId = JSON.parse(cli(["status", owner])).id;
    const add = (key) =>
      JSON.parse(cli(["add", owner, projectId, key, "-"], gridPNG())).entries[0]
        .receipt;
    const original = add("photo");
    const other = add("copy");
    const list = JSON.parse(cli(["sources", owner, projectId]));
    assert.equal(list.imageReader, true);
    const locator = {
      version: 1,
      projectId,
      id: original.sourceId,
      versionId: original.versionId,
      sha256: original.sha256,
    };
    const image = ["image", owner];
    const whole = JSON.parse(cli(image, JSON.stringify(locator)));
    assert.deepEqual(whole.locator, {
      ...locator,
      x: 0,
      y: 0,
      width: 6,
      height: 4,
    });
    const crop = { ...locator, x: 3, y: 2, width: 2, height: 1 };
    const json = JSON.parse(cli(image, JSON.stringify(crop)));
    assert.deepEqual(json.locator, crop);
    assert.deepEqual(
      [...Buffer.from(json.rgba, "base64")],
      [3, 2, 81, 255, 4, 2, 81, 255],
    );
    const png = cli([...image, "--png"], JSON.stringify(crop));
    assert.deepEqual(
      png.subarray(0, 8),
      Buffer.from("89504e470d0a1a0a", "hex"),
    );
    assert.equal(png.readUInt32BE(16), 2);
    assert.equal(png.readUInt32BE(20), 1);
    assert.ok(!png.includes("private-coordinates"));
    const derived = JSON.parse(cli(["add", owner, projectId, "crop", "-"], png))
      .entries[0].receipt;
    const roundTrip = JSON.parse(
      cli(
        image,
        JSON.stringify({
          ...locator,
          id: derived.sourceId,
          versionId: derived.versionId,
          sha256: derived.sha256,
        }),
      ),
    );
    assert.equal(roundTrip.rgba, json.rgba);
    for (const input of [
      { ...crop, versionId: other.versionId },
      { ...crop, width: 4 },
      { ...locator, x: 0 },
      { ...crop, extra: "private" },
    ]) {
      const failed = spawnSync(binary, [...image, "--png"], {
        ...opts,
        input: JSON.stringify(input),
      });
      assert.equal(failed.status, 1);
      assert.equal(failed.stdout.length, 0);
      assert.doesNotMatch(failed.stderr.toString(), /private|coordinates/);
    }
    await service.stop();
  },
);
