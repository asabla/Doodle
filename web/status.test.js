import assert from "node:assert/strict";
import test from "node:test";
import { serverStatus } from "./status.js";

test("reports the running build from the local service", async () => {
  const request = async (path) => {
    assert.equal(path, "/api/version");
    return new Response("test-1\n");
  };

  assert.equal(await serverStatus(request), "Connected to Doodle · test-1");
});

test("distinguishes an empty reply, a server error and a lost connection", async () => {
  const empty = await serverStatus(async () => new Response(""));
  const failed = await serverStatus(
    async () => new Response(null, { status: 500 }),
  );
  const offline = await serverStatus(async () => {
    throw new Error("offline");
  });

  assert.match(empty, /empty version/);
  assert.match(failed, /server returned an error/);
  assert.match(offline, /Connection lost/);
});

test("rejects a multiline version before displaying it", async () => {
  const message = await serverStatus(async () => new Response("dev\nextra"));
  assert.match(message, /invalid version/);
});
