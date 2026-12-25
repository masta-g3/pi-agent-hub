import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFolder } from "../src/core/folders.js";
import { withEnv } from "./helpers.js";

async function withHome(fn: (home: string) => Promise<void>): Promise<void> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hub-folders-")));
  try { await withEnv({ HOME: home }, () => fn(home)); }
  finally { await rm(home, { recursive: true, force: true }); }
}

test("a folder lists its visible sub-folders by name, marks repositories, and names no file", async () => {
  await withHome(async (home) => {
    for (const name of ["web/.git", "api", ".config/inner"]) await mkdir(join(home, name), { recursive: true });
    // A linked worktree has a `.git` file.
    await writeFile(join(home, "api", ".git"), "gitdir: elsewhere");
    await writeFile(join(home, "secret.txt"), "");
    await mkdir(join(home, "plain"));
    assert.deepEqual(await listFolder("~"), {
      path: home, shown: "~", name: home.split("/").at(-1), parent: join(home, ".."), repo: false, more: 0,
      folders: [{ name: "api", repo: true }, { name: "plain", repo: false }, { name: "web", repo: true }],
    });
    // A hidden folder opens when its path is typed; spaces around a pasted path and `..` do not matter.
    const hidden = await listFolder(" ~/web/../.config/ ");
    assert.deepEqual([hidden.shown, hidden.folders], ["~/.config", [{ name: "inner", repo: false }]]);
    assert.equal((await listFolder("~/web")).repo, true);
    // Looking inside one of these can raise a macOS permission question, so home never marks them.
    await mkdir(join(home, "Documents", ".git"), { recursive: true });
    assert.equal((await listFolder("~")).folders.find((folder) => folder.name === "Documents")!.repo, false);
    await rm(join(home, "Documents"), { recursive: true });
    const bounded = await listFolder("~", 1);
    assert.deepEqual([bounded.folders.map((folder) => folder.name), bounded.more], [["api"], 2]);
  });
  assert.equal((await listFolder("/")).parent, undefined);
});

test("a folder that cannot be listed says why in plain words", async () => {
  await withHome(async (home) => {
    await writeFile(join(home, "file"), "");
    await mkdir(join(home, "locked"));
    await chmod(join(home, "locked"), 0o000);
    for (const [path, message] of [
      ["", "Type a full path, starting with / or ~"], ["Code", "Type a full path, starting with / or ~"], ["~other/x", "Type a full path, starting with / or ~"], ["/a\0b", "Type a full path, starting with / or ~"],
      ["~/gone", "Folder not found: ~/gone"], ["~/file", "Not a folder: ~/file"], ["~/locked", "No permission to read: ~/locked"],
    ] as const) await assert.rejects(listFolder(path), { message });
  });
});
