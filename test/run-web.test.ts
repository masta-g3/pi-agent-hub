import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { distinctDirectories } from "../src/web/run-web.js";

test("two spellings of one directory give one repository, in its first spelling", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-run-web-"));
  try {
    const real = join(root, "real");
    const other = join(root, "other");
    await mkdir(real);
    await mkdir(other);
    await symlink(real, join(root, "link"));
    const gone = join(root, "gone");
    await writeFile(join(root, "file"), "");
    const underFile = join(root, "file", "x");
    assert.deepEqual(distinctDirectories([join(root, "link"), other, real, gone, gone, underFile]), [join(root, "link"), other, gone, underFile]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
