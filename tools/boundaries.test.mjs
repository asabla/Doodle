import assert from "node:assert/strict";
import test from "node:test";
import { inspect, migrations } from "./boundaries.mjs";

test("features expose only their entry point to other features", () => {
  const file = "web/features/log/view.ts";
  inspect(
    file,
    'export {scan} from "../scan/index.js"; import "./internal.js";',
  );
  inspect(file, 'import type {Note} from "../../../contracts/v1/client.js";');
  for (const text of [
    'import "../scan/private.js";',
    'export * from "./../scan/data.ts";',
    'import("../../features/scan/private.js");',
    "import(path);",
    'type Source = import("../scan/private").Source;',
    'import fs from "node:fs";',
    'import "../../../internal/app";',
  ]) {
    assert.throws(() => inspect(file, text), /view.ts:1 forbidden import/);
  }
});

test("migration order is global across storage packages", () => {
  const a = "notes/migrations/000013_notes.sql";
  const b = "jobs/migrations/000013_jobs.sql";
  migrations([a]);
  migrations([b]);
  assert.throws(() => migrations([a, b]), /Duplicate migration 000013/);
  assert.throws(() => migrations(["13_notes.sql"]), /Expected a migration/);
});
