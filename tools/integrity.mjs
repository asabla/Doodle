import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const licenses = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "Python-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "CC0-1.0",
]);

function licenseFor(path, pkg) {
  // This exact tarball omits SPDX metadata. Its packaged LICENSE is MIT.
  if (
    path === "node_modules/svg-tags" &&
    pkg.version === "1.0.0" &&
    pkg.integrity ===
      "sha512-ovssysQTa+luh7A5Weu3Rta6FJlFBBbInjOh722LIt6klpU2/HtdUbszju/G4devcvk8PGt7FCLv5wftu3THUA=="
  ) {
    return "MIT";
  }

  assert.ok(licenses.has(pkg.license), path + " needs license review");
  return pkg.license;
}

export function inventory(packages) {
  const direct = packages[""].devDependencies;
  const rows = ["scope\tpackage path\tversion\tlicense"];
  for (const path of Object.keys(packages).sort()) {
    if (!path) {
      continue;
    }

    const pkg = packages[path];
    assert.equal(pkg.dev, true, path + " introduces a runtime dependency");
    assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\//, path);
    assert.match(pkg.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, path);
    const name = path.slice("node_modules/".length);
    const scope = pkg.optional
      ? "optional"
      : Object.hasOwn(direct, name)
        ? "direct"
        : "transitive";
    rows.push([scope, name, pkg.version, licenseFor(path, pkg)].join("\t"));
  }
  return rows.join("\n") + "\n";
}

export function checkWorkflow(source) {
  assert.match(
    source,
    /^permissions:\n  contents: read$/m,
    "expected read-only token",
  );
  assert.doesNotMatch(
    source,
    /pull_request_target|write-all|:\s*write\b|secrets\./,
    "privileged workflow",
  );
  for (const line of source.split("\n")) {
    if (/\buses:/.test(line)) {
      assert.match(
        line,
        /uses: actions\/[\w-]+@[0-9a-f]{40}(?:\s|$)/,
        "pin action revision",
      );
    }
  }
}

function checkInputs() {
  const files = [
    "go.mod",
    "go.sum",
    "package.json",
    "package-lock.json",
    ".node-version",
    "tools/install-lint.sh",
    "tools/install-gitleaks.sh",
  ];
  for (const name of readdirSync(".github/workflows").sort()) {
    const path = ".github/workflows/" + name;
    checkWorkflow(readFileSync(path, "utf8"));
    files.push(path);
  }

  // The byte baseline also catches YAML forms outside the diagnostic checks.
  const actual =
    files
      .map((path) => {
        const hash = createHash("sha256")
          .update(readFileSync(path))
          .digest("hex");
        return hash + "  " + path;
      })
      .join("\n") + "\n";
  assert.equal(
    actual,
    readFileSync("security/inputs.sha256", "utf8"),
    "Build inputs changed. Review each diff and update security/inputs.sha256.",
  );
}

if (import.meta.main) {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const actual = inventory(lock.packages);
  if (process.argv[2] === "--inventory") {
    process.stdout.write(actual);
  } else {
    assert.equal(
      actual,
      readFileSync("security/npm.tsv", "utf8"),
      "Dependency inventory drift",
    );
    checkInputs();
  }
}
