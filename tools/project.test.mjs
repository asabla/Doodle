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
