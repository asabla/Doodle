import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { build } from "./build.mjs";
import expected from "./expected.json" with { type: "json" };

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "north-sound-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function read(dir, name) {
  return readFileSync(join(dir, name), "utf8");
}

function checkTimes(dir) {
  const calibration = JSON.parse(read(dir, "calibration.json"));
  const log = expected.log;
  const lines = read(dir, log.file).trimEnd().split("\n");
  assert.equal(lines[log.line - 1], log.shipTime + " " + log.passage);
  const hits = lines.flatMap((line, i) => line.includes(log.quote) ? [i + 1] : []);
  assert.deepEqual(hits, log.quoteLines);
  assert.match(lines[log.untimedLine - 1], /^--:--:--/);

  const ship = Date.parse(calibration.date + "T" + log.shipTime + "Z");
  const station = new Date(ship + calibration.shipToStationSeconds * 1000);
  assert.equal(station.toISOString().slice(11, 19), log.stationTime, "clock offset");
  assert.equal(log.stationTime, expected.stations["H07.csv"].peak[1]);

  for (const [file, cue] of Object.entries(expected.recordings)) {
    assert.equal(calibration.recordingStarts[file], cue.startUTC);
  }
}

function checkRows(dir) {
  for (const [file, station] of Object.entries(expected.stations)) {
    const lines = read(dir, file).trimEnd().split("\n").slice(1);
    const rows = lines.map((line) => {
      const [id, time, level] = line.split(",");
      return [id, time, Number(level)];
    });
    assert.deepEqual(rows.map(([id]) => id), station.ids, file + " row IDs");
    const peak = rows.reduce((a, b) => a[2] > b[2] ? a : b);
    assert.deepEqual(peak, station.peak);
  }
}

test("two offline builds have the same file hashes and Git history", (t) => {
  const root = workspace(t);
  const first = join(root, "first");
  const second = join(root, "second");
  build(first);
  build(second);
  const manifest = read(first, "manifest.json");
  assert.equal(manifest, read(second, "manifest.json"));
  assert.deepEqual(JSON.parse(manifest), {
    sha256: expected.sha256,
    commits: expected.commits,
  });

  for (const ref of expected.code) {
    const file = execFileSync("git", ["show", ref.commit + ":" + ref.path], {
      cwd: join(first, "monitor"),
      encoding: "utf8",
    });
    assert.equal(file.split("\n")[ref.line - 1], ref.passage);
  }
  assert.equal(read(first, "archive-H07.csv"), read(first, "H07.csv"));
  assert.ok(read(first, "marker.vtt").includes(expected.recordings["marker.webm"].caption));
  assert.throws(() => build(first), { code: "EEXIST" });
});

test("reversing the offset or dropping a non-peak reading breaks the references", (t) => {
  const dir = join(workspace(t), "case");
  build(dir);
  checkTimes(dir);
  checkRows(dir);

  const clock = JSON.parse(read(dir, "calibration.json"));
  clock.shipToStationSeconds = -120;
  writeFileSync(join(dir, "calibration.json"), JSON.stringify(clock));
  assert.throws(() => checkTimes(dir), /clock offset/);

  const station = read(dir, "H07.csv").replace(/^H07-02,.*\n/m, "");
  writeFileSync(join(dir, "H07.csv"), station);
  assert.throws(() => checkRows(dir), /H07\.csv row IDs/);
});

test("seeded questions have distinct IDs and valid recording intervals", (t) => {
  const root = workspace(t);
  const first = join(root, "first");
  const second = join(root, "second");
  build(first, 510, 0);
  build(second, 510, 1);
  const data = read(first, "questions.jsonl");
  assert.notEqual(data, read(second, "questions.jsonl"));

  const questions = data.trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.equal(questions.length, 510);
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
  for (const { source, start, end } of questions) {
    assert.ok(Object.hasOwn(expected.recordings, source));
    assert.ok(0 <= start && start < end && end <= 2000);
  }
});
