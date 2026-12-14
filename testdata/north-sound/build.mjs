import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";

const originals = join(import.meta.dirname, "inputs");

function makeHistory(dir) {
  // Host signing, hooks, identity and line ending settings must not affect IDs.
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "North Sound",
    GIT_AUTHOR_EMAIL: "station@example.invalid",
    GIT_AUTHOR_DATE: "2026-06-18T07:00:00Z",
  };
  env.GIT_COMMITTER_NAME = env.GIT_AUTHOR_NAME;
  env.GIT_COMMITTER_EMAIL = env.GIT_AUTHOR_EMAIL;
  env.GIT_COMMITTER_DATE = env.GIT_AUTHOR_DATE;
  const git = (...args) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8" }).trim();

  mkdirSync(dir);
  git("init", "-q", "--initial-branch=main", "--object-format=sha1", "--template=");
  copyFileSync(join(originals, "align.py"), join(dir, "align.py"));
  git("add", "align.py");
  git("commit", "-qm", "feat: convert ship seconds to station seconds");
  const first = git("rev-parse", "HEAD");

  git("mv", "align.py", "timing.py");
  git("commit", "-qm", "refactor: rename the clock module");
  return [first, git("rev-parse", "HEAD")];
}

function makeQuestions(count, seed) {
  // Each question has a unique start time. The seed varies the selection length.
  const questions = [];
  for (let start = 0; start < count; start++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const end = start + 1 + (seed % (2000 - start));
    const source = seed % 2 ? "H07.wav" : "marker.webm";
    const cue = source === "H07.wav" ? "tone" : "white marker";
    const text = `Does the ${cue} overlap [${start}, ${end}) ms in ${source}?`;
    questions.push(JSON.stringify({ id: `Q-${start + 1}`, source, start, end, text }));
  }
  return questions.join("\n") + "\n";
}

export function build(dir, count = 512, seed = 42) {
  if (!Number.isInteger(count) || count < 1 || count > 2000 || seed !== (seed >>> 0)) {
    throw new Error("Use 1–2000 questions and an unsigned 32-bit seed.");
  }
  mkdirSync(dir);
  for (const file of readdirSync(originals)) {
    if (file !== "align.py") {
      copyFileSync(join(originals, file), join(dir, file));
    }
  }
  copyFileSync(join(dir, "H07.csv"), join(dir, "archive-H07.csv"));
  writeFileSync(join(dir, "questions.jsonl"), makeQuestions(count, seed));

  const commits = makeHistory(join(dir, "monitor"));
  const sha256 = {};
  for (const file of readdirSync(dir).sort()) {
    if (file !== "monitor") {
      sha256[file] = createHash("sha256").update(readFileSync(join(dir, file))).digest("hex");
    }
  }
  const manifest = { sha256, commits };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

if (import.meta.main) {
  const [, , dir, count, seed] = process.argv;
  if (!dir || process.argv.length > 5) {
    throw new Error("Usage: node build.mjs NEW_DIRECTORY [COUNT] [SEED]");
  }
  build(dir, count === undefined ? undefined : Number(count), seed === undefined ? undefined : Number(seed));
}
