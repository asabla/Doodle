import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Supply the entire child environment so tests cannot inherit a project or token.
export async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "doodle-test-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = join(root, "North Sound");
  await mkdir(join(cwd, "queue"), { recursive: true });
  return { cwd, env: { HOME: root, TMPDIR: root, PATH: "" } };
}
