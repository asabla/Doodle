import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const cwd = mkdtempSync(join(tmpdir(), "doodle-bench-"));
const env = { ...process.env, GOCACHE: join(cwd, ".cache"), GOPROXY: "off" };

function build(label) {
  const start = performance.now();
  execFileSync("make", ["build"], { cwd, env });
  console.log(`${label}: ${Math.round(performance.now() - start)} ms`);
}

try {
  for (const path of ["Makefile", "go.mod", "go.sum", "cmd", "internal", "web"]) {
    cpSync(path, join(cwd, path), { recursive: true });
  }

  build("Empty Go cache");
  for (let i = 0; i < 3; i++) {
    build("No changes");
    appendFileSync(join(cwd, "cmd/doodle/main.go"), `\nfunc init() { version = "bench-${i}" }\n`);
    build("Changed Go command");
    appendFileSync(join(cwd, "web/style.css"), "\n/* changed */\n");
    build("Changed embedded CSS");
  }
} finally {
  rmSync(cwd, { force: true, recursive: true });
}
