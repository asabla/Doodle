import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import schema from "./v1/schema.json" with { type: "json" };
import steps from "./testdata/session.json" with { type: "json" };
import { checkReply } from "./v1/consumer.ts";

// Test only the schema vocabulary used by v1. Never accept an unknown shape.
function matches(field, value) {
  if (field.$ref) {
    return matches(schema.$defs[field.$ref.split("/").at(-1)], value);
  }
  if (field.oneOf) {
    return field.oneOf.filter((choice) => matches(choice, value)).length === 1;
  }
  if (field.enum) {
    return field.enum.includes(value);
  }
  if (Object.hasOwn(field, "const")) {
    return value === field.const;
  }
  switch (field.type) {
    case "object":
      return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        field.required.every((key) => Object.hasOwn(value, key)) &&
        Object.keys(value).every(
          (key) =>
            Object.hasOwn(field.properties, key) &&
            matches(field.properties[key], value[key]),
        )
      );
    case "array":
      return (
        Array.isArray(value) &&
        value.every((item) => matches(field.items, item))
      );
    case "string":
      return (
        typeof value === "string" &&
        value.length >= (field.minLength ?? 0) &&
        (!field.pattern || new RegExp(field.pattern).test(value)) &&
        (!field.format ||
          (field.format === "date-time" && Number.isFinite(Date.parse(value))))
      );
    case "integer":
      return (
        Number.isSafeInteger(value) &&
        value >= field.minimum &&
        value <= field.maximum
      );
    case "number":
      return Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      throw new Error("Unknown field " + JSON.stringify(field));
  }
}

function validRequest(request) {
  if (!matches(schema.$defs.Request, request)) {
    return false;
  }
  const s = request.selector;
  if (s?.kind === "text") {
    return s.endByte > s.startByte;
  }
  if (s?.kind === "media") {
    return s.endMs > s.startMs;
  }
  if (s?.kind === "code") {
    return s.lastLine >= s.firstLine;
  }
  return true;
}

test("TypeScript consumes the Go session against the same expected replies", () => {
  const input = steps.map((s) => JSON.stringify(s.request)).join("\n") + "\n";
  const output = execFileSync("go", ["run", "./contracts/cmd/replay"], {
    input,
    encoding: "utf8",
  });
  const replies = output
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(replies.length, steps.length);
  for (const [i, { name, request, response, valid }] of steps.entries()) {
    assert.equal(validRequest(request), valid, name);
    assert.ok(matches(schema.$defs.Response, replies[i]), name);
    assert.deepEqual(replies[i], response, name);
    if (valid) {
      checkReply(request, replies[i]);
    } else {
      assert.equal(replies[i].kind, "error", name);
    }
  }
});

test("North Sound selectors count UTF-8 bytes from the original log", () => {
  const log = readFileSync("testdata/north-sound/inputs/vessel-log.txt");
  const { startByte, endByte } = steps.find((s) => s.name === "resolve passage")
    .request.selector;
  assert.equal(
    log.subarray(startByte, endByte).toString(),
    "Port engine started.",
  );
});

test("note operations extend v1 without changing edit or discovery fixtures", () => {
  const request = { version: 1, projectId: "north" };
  const note = {
    projectId: "north",
    id: "n1",
    revision: 1,
    text: "Mooring log",
    referenceIds: [],
  };
  const page = { version: 1, kind: "notes", items: [note], next: null };
  for (const [command, response] of [
    [
      { ...request, operation: "createNote", key: "k", text: note.text },
      { version: 1, kind: "saved", note },
    ],
    [
      { ...request, operation: "readNote", id: note.id },
      { version: 1, kind: "note", note },
    ],
    [{ ...request, operation: "listNotes", cursor: null, limit: 1 }, page],
  ]) {
    assert.ok(validRequest(command));
    assert.ok(matches(schema.$defs.Response, response));
    checkReply(command, response);
  }
  assert.equal(
    validRequest({ ...request, operation: "createNote", text: note.text }),
    false,
  );
  assert.equal(
    validRequest({ ...request, operation: "listNotes", limit: 1 }),
    false,
  );
  assert.equal(
    matches(schema.$defs.Response, {
      ...page,
      items: [{ ...note, privatePath: "x" }],
    }),
    false,
  );
});
