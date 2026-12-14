import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { checkWorkflow, inventory } from "./integrity.mjs";

test("rejects unreviewed licenses, registries and runtime packages", () => {
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const item = packages["node_modules/eslint"];
  for (const [field, value] of [
    ["license", "Unknown"],
    ["dev", false],
    ["resolved", "https://example.invalid/file"],
    ["integrity", ""],
  ]) {
    const original = item[field];
    item[field] = value;
    assert.throws(() => inventory(packages), /eslint/);
    item[field] = original;
  }
});

test("rejects a floating action or publish access on a fork check", () => {
  const source = readFileSync(".github/workflows/verify.yml", "utf8");
  checkWorkflow(source);
  assert.throws(
    () => checkWorkflow(source.replace(/@[a-f0-9]{40}/, "@main")),
    /pin action/,
  );
  assert.throws(
    () => checkWorkflow(source + "  packages: write\n"),
    /privileged/,
  );
});
