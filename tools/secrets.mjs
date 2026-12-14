import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Scan the current contents of tracked files, excluding caches and local projects.
const paths = execFileSync("git", ["ls-files", "-z"], {
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
})
  .split("\0")
  .filter(Boolean);
const root = mkdtempSync(join(tmpdir(), "doodle-scan-"));
try {
  for (const path of paths) {
    if (path === ".gitleaks.toml" || path === ".gitleaksignore") {
      throw new Error("Unreviewed scanner override " + path);
    }
    if (!lstatSync(path).isFile()) {
      throw new Error("Review non-regular file " + path);
    }

    const copy = join(root, path);
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(path, copy);
  }
  const result = spawnSync(
    resolve(process.argv[2]),
    [
      "dir",
      "--redact",
      "--no-banner",
      "--ignore-gitleaks-allow",
      "--report-format=json",
      "--report-path=-",
      "--exit-code=42",
      ".",
    ],
    {
      cwd: root,
      env: { PATH: process.env.PATH },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  if (result.status === 42) {
    for (const match of JSON.parse(result.stdout)) {
      console.error(JSON.stringify(match.File), match.StartLine, match.RuleID);
    }
    process.exitCode = 1;
  } else if (result.status !== 0) {
    throw result.error ?? new Error("Gitleaks did not complete");
  }
} finally {
  rmSync(root, { force: true, recursive: true });
}
