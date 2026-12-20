import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyImage } from "./image-view.js";
import { readReference } from "./library.js";

const source = {
  version: 1,
  projectId: "north",
  id: "s",
  versionId: "v1",
  sha256: "a".repeat(64),
};
const locator = { ...source, x: 0, y: 0, width: 2, height: 1 };
const pixels = Buffer.from([1, 2, 3, 255, 4, 5, 6, 255]);
const response = {
  locator,
  originalWidth: 2,
  originalHeight: 1,
  reader: "doodle.rgba8.stored.v1",
  origin: "image",
  capturedAt: "2026-04-04T20:01:02Z",
  format: "png",
  rgba: pixels.toString("base64"),
  pixelSha256: createHash("sha256").update(pixels).digest("hex"),
};

test("a region reopens only against a verified full raster", async () => {
  const right = { ...locator, x: 1, width: 1 };
  const verified = await verifyImage(response, source, right);
  assert.deepEqual([...verified.pixels], [...pixels]);
  assert.deepEqual(verified.selected, right);
  for (const change of [
    { originalWidth: 3 },
    { reader: "rotated" },
    { locator: { ...locator, id: "duplicate" } },
    { locator: { ...locator, versionId: "v2" } },
    { locator: right },
    { rgba: "AA==" },
    { pixelSha256: source.sha256 },
  ]) {
    await assert.rejects(
      verifyImage({ ...response, ...change }, source, right),
    );
  }
  await assert.rejects(verifyImage(response, source, { ...right, x: 2 }));
});
test("reject ambiguous, incomplete and cross-project image references", () => {
  const raw = JSON.stringify(locator);
  assert.deepEqual(readReference(raw, "north"), locator);
  for (const change of [
    { x: -1 },
    { width: 0 },
    { height: 1.2 },
    { y: undefined },
    { startByte: 0, endByte: 1 },
    { projectId: "west" },
  ]) {
    assert.throws(() =>
      readReference(JSON.stringify({ ...locator, ...change }), "north"),
    );
  }
  assert.throws(() =>
    readReference(raw.replace('"x":0', '"x":1,"x":0'), "north"),
  );
});
