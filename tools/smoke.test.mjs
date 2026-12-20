import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { workspace } from "./workspace.mjs";

async function start(t, binary, options) {
  const child = spawn(binary, ["serve"], {
    ...options,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  t.after(() => {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
  });

  const lines = createInterface({ input: child.stdout });
  const [url] = await Promise.race([
    once(lines, "line", { signal: t.signal }),
    exit.then(([code]) => {
      throw new Error(`Doodle exited before startup with code ${code}`);
    }),
  ]);

  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  return { url, child, exit };
}

test(
  "two isolated processes serve embedded assets without a toolchain",
  {
    timeout: 15000,
  },
  async (t) => {
    const left = await workspace(t);
    const right = await workspace(t);
    const binary = join(left.cwd, "doodle");
    await copyFile("bin/doodle", binary);

    const version = execFileSync(binary, ["version"], left).toString().trim();
    const first = await start(t, binary, left);
    const second = await start(t, binary, right);
    assert.notEqual(first.url, second.url);

    for (const path of [
      "",
      "app.js",
      "questions.js",
      "question-filters.js",
      "canvas.js",
      "board.js",
      "ink.js",
      "canvas-reader.js",
      "places.js",
      "connections.js",
      "relationships.js",
      "backlinks.js",
      "canvas.css",
      "reader.js",
      "library.js",
      "source-list.js",
      "image-view.js",
      "search-file.js",
      "passage-picker.js",
      "status.js",
      "style.css",
    ]) {
      const response = await fetch(first.url + path, { signal: t.signal });
      assert.equal(response.status, 200, path);
      assert.ok((await response.text()).length > 0);
    }

    first.child.kill("SIGINT");
    assert.deepEqual(await first.exit, [0, null]);

    const response = await fetch(second.url + "api/version", {
      signal: t.signal,
    });
    assert.equal(response.status, 200);
    assert.equal(`doodle ${await response.text()}`, version);

    second.child.kill("SIGINT");
    assert.deepEqual(await second.exit, [0, null]);
  },
);
