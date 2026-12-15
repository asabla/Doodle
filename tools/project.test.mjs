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
