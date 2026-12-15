import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "js-yaml";

const workflow = load(readFileSync(".github/workflows/verify.yml", "utf8"));
const groups = ["go", "web", "integration"];
const gate = workflow.jobs.verify;

test("all pull requests and merge groups run the same checks", () => {
  assert.deepEqual(workflow.on, {
    pull_request: null,
    merge_group: null,
    push: { branches: ["main"] },
  });
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.deepEqual(
    Object.keys(workflow.jobs).sort(),
    [...groups, "verify"].sort(),
  );

  for (const name of groups) {
    const job = workflow.jobs[name];
    assert.equal(job.needs, undefined, name);
    assert.equal(job.permissions, undefined, name);
    for (const part of [job, ...job.steps]) {
      assert.equal(part.if, undefined, name);
      assert.equal(part["continue-on-error"], undefined, name);
    }

    assert.equal(job.steps[0].with["persist-credentials"], false, name);
    assert.deepEqual(
      job.steps.filter((step) => step.run).map((step) => step.run),
      ["make setup-" + name, "make -j4 verify-" + name, "make ci-clean"],
    );
  }
});

test("the required result checks each job even when a prerequisite failed", () => {
  assert.equal(gate.name, "verify");
  assert.equal(gate.if, "always()");
  assert.deepEqual(gate.needs, groups);
  assert.deepEqual(gate.permissions, {});
  assert.equal(gate["continue-on-error"], undefined);
  assert.equal(gate.steps.length, 1);

  const [step] = gate.steps;
  assert.equal(step.if, undefined);
  assert.equal(step["continue-on-error"], undefined);
  assert.equal(step.shell, "bash");
  for (const name of groups) {
    assert.equal(
      step.env[name.toUpperCase() + "_RESULT"],
      "${{ needs." + name + ".result }}",
    );
  }
});

test("only three successes pass the actual aggregation script", () => {
  const results = {
    GO_RESULT: "success",
    WEB_RESULT: "success",
    INTEGRATION_RESULT: "success",
  };
  const run = (env) =>
    spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", gate.steps[0].run],
      { env },
    ).status;
  assert.equal(run(results), 0);
  for (const name of Object.keys(results)) {
    for (const result of ["failure", "skipped", "cancelled", ""]) {
      assert.equal(run({ ...results, [name]: result }), 1, name + "=" + result);
    }
  }
});

test("local verification and the three jobs run identical commands", () => {
  // Dry runs avoid recursively executing this test or installing tools.
  const plan = (target) =>
    execFileSync(
      "make",
      ["--no-print-directory", "-n", target, "PKG=./internal/server"],
      {
        encoding: "utf8",
        env: { ...process.env, MAKEFLAGS: "", MAKELEVEL: "0" },
      },
    )
      .trim()
      .split("\n");
  const local = plan("verify");
  assert.deepEqual(
    local.sort(),
    groups.flatMap((name) => plan("verify-" + name)).sort(),
  );
  for (const command of [
    "go test ./...",
    "go vet ./...",
    "CGO_ENABLED=1 go test -race ./...",
    "node node_modules/typescript-native/bin/tsc --noEmit",
    "node --test 'web/**/*.test.js'",
    "node --test tools/connection.test.mjs",
    "node contracts/generate.mjs",
    "node --test contracts/conformance.test.mjs",
    "node --test testdata/north-sound/build.test.mjs",
    "go test -count=1 ./tools/boundary",
    "node tools/boundaries.mjs",
    "node tools/integrity.mjs",
    "node --test tools/verification.test.mjs",
    "go build -buildvcs=false -o bin/doodle ./cmd/doodle",
    "node --test tools/smoke.test.mjs",
    "node --test tools/installed.test.mjs",
    "node --test tools/offline.test.mjs",
  ]) {
    assert.ok(local.includes(command), command);
  }
  for (const tool of ["prettier", "eslint", "html-validate", "stylelint"]) {
    assert.ok(
      local.some((line) => line.startsWith("node_modules/.bin/" + tool + " ")),
      tool,
    );
  }
  assert.match(
    local.join("\n"),
    /^\.tools\/golangci-lint-\S+ fmt --diff \.\/\.\.\.$/m,
  );
  assert.match(
    local.join("\n"),
    /^\.tools\/golangci-lint-\S+ run \.\/\.\.\.$/m,
  );
  assert.match(local.join("\n"), /^node tools\/secrets\.mjs /m);
});
