import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readHandoffDiff } from "../src/app/handoff-diff.js";
import { handoffEvidence } from "../src/core/row-lead.js";
import type { RuntimeSession } from "../src/core/types.js";
import { managedSession } from "./helpers.js";

function session(cwd: string, artifact: string): RuntimeSession {
  return managedSession("review", { piSessionId: "conversation", title: "Review", cwd, tmuxSession: "tmux", status: "waiting", updatedAt: 2,
    context: { version: 1, updatedAt: 2, attention: { kind: "ready", requestId: "request", text: "Done", artifact } } });
}

function review(cwd: string, artifact: string) {
  const row = session(cwd, artifact);
  return readHandoffDiff(row, handoffEvidence(row)!.token);
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hub-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(join(cwd, "src"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  }).trim();
  const write = (path: string, contents: string | Buffer) => writeFileSync(join(cwd, path), contents);
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=Tester", "-c", "user.email=test@example.org", "commit", "-qm", "base");
  };
  git("init", "-q");
  write("src/file.txt", "base\n");
  write("other.txt", "other\n");
  commit();
  return { root, cwd, git, write, commit };
}

test("only the exact visible ready file handoff can request a patch, even without a bridge", async (t) => {
  const { cwd } = fixture(t);
  const row = session(cwd, "src/file.txt");
  const token = handoffEvidence(row)!.token;
  assert.equal(await readHandoffDiff(row, token), "");
  for (const stale of [session(cwd, "other.txt"), { ...row, piSessionId: undefined }, { ...row, dismissedRequestId: "request" }]) {
    await assert.rejects(readHandoffDiff(stale, token), /changed/i);
  }
  await assert.rejects(review(cwd, "https://example.org/"), /changed|unavailable/i);
  const pending = readHandoffDiff(row, token);
  row.piSessionId = "replacement";
  await assert.rejects(pending, /changed/i);
});

test("compares raw HEAD with staged plus unstaged bytes from the primary worktree only", async (t) => {
  const { cwd, git, root, write } = fixture(t);
  const tree = join(root, "linked");
  git("worktree", "add", "-q", "--detach", tree);
  write("src/file.txt", "source checkout\n");
  const file = join(tree, "src/file.txt");
  writeFileSync(file, "staged\n");
  git("-C", tree, "add", "src/file.txt");
  writeFileSync(file, "staged\nworking\n");
  writeFileSync(join(tree, "other.txt"), "secret\n");
  const patch = await review(tree, realpathSync(file));
  assert.match(patch, /--- a\/src\/file.txt\n\+\+\+ b\/src\/file.txt\n@@.*\n-base\n\+staged\n\+working\n/);
  assert.doesNotMatch(patch, /secret|source checkout|hub-review-/);
  assert.equal(await review(tree, "./src/file.txt"), patch);
  await assert.rejects(review(tree, join(cwd, "src/file.txt")), /unavailable/i);
});

test("staged additions use an empty baseline; literal paths and text never become commands or terminal controls", async (t) => {
  const { cwd, git, write } = fixture(t);
  for (const name of ["-option.txt", "*.txt", ":(glob)*.txt", "file name.txt"]) {
    write(name, "\x1b[31mne\rw\x1b[0m\u202e\r\n");
    git("--literal-pathspecs", "add", "--", name);
    const patch = await review(cwd, `./${name}`);
    assert.ok(patch.includes(`+++ b/${name}\n`));
    assert.match(patch, /\+new\n/);
    assert.doesNotMatch(patch, /[\x1b\u202e\r]/);
  }
});

test("rejects path escapes, nested repos, missing, untracked, directory, gitlink, symlink hops and non-file modes", async (t) => {
  const { root, cwd, git, write } = fixture(t);
  write("untracked.txt", "secret");
  symlinkSync("src/file.txt", join(cwd, "link.txt"));
  git("add", "link.txt");
  rmSync(join(cwd, "link.txt"));
  write("link.txt", "replacement");
  for (const path of ["src/../other.txt", "../repo/other.txt", ".git/config", "./src", "untracked.txt", "link.txt"]) {
    await assert.rejects(review(cwd, path), /^Error: Diff unavailable/i, path);
  }
  rmSync(join(cwd, "other.txt"));
  await assert.rejects(review(cwd, "other.txt"), /unavailable/i);
  symlinkSync("src/file.txt", join(cwd, "other.txt"));
  await assert.rejects(review(cwd, "other.txt"), /unavailable/i);
  git("init", "-q", "src");
  await assert.rejects(review(cwd, "src/file.txt"), /unavailable/i);
  rmSync(join(cwd, "src"), { recursive: true });
  mkdirSync(join(root, "outside"));
  writeFileSync(join(root, "outside/file.txt"), "secret");
  symlinkSync(join(root, "outside"), join(cwd, "src"));
  await assert.rejects(review(cwd, "src/file.txt"), /unavailable/i);
  git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD")},module.txt`);
  write("module.txt", "replacement");
  await assert.rejects(review(cwd, "module.txt"), /unavailable/i);
});

test("a subdirectory session stays inside its own cwd, never a workspace symlink or sibling", async (t) => {
  const { root, cwd, write } = fixture(t);
  const subdir = join(cwd, "src");
  write("src/file.txt", "changed\n");
  assert.match(await review(subdir, "file.txt"), /\+\+\+ b\/src\/file.txt\n/);
  await assert.rejects(review(subdir, join(cwd, "other.txt")), /unavailable/i);
  const alias = join(root, "workspace-link");
  symlinkSync(cwd, alias);
  await assert.rejects(review(alias, "src/file.txt"), /unavailable/i);
  await assert.rejects(review(cwd, join(alias, "src/file.txt")), /unavailable/i);
});

test("rejects an unmerged index and a HEAD symlink replaced with a staged regular file", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  symlinkSync("other.txt", join(cwd, "old.txt"));
  commit();
  rmSync(join(cwd, "old.txt"));
  write("old.txt", "regular\n");
  git("add", "old.txt");
  await assert.rejects(review(cwd, "old.txt"), /unavailable/i);
  const blob = git("rev-parse", "HEAD:other.txt");
  git("update-index", "--force-remove", "other.txt");
  execFileSync("git", ["update-index", "--index-info"], {
    cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    input: `100644 ${blob} 2\tother.txt\n100644 ${blob} 3\tother.txt\n`,
  });
  await assert.rejects(review(cwd, "other.txt"), /unavailable/i);
});

test("bounds both inputs and patch, rejects binary and invalid UTF-8, and removes temporary inputs", async (t) => {
  const { root, cwd, write, commit } = fixture(t);
  const scratch = join(root, "scratch");
  mkdirSync(scratch);
  const saved = process.env;
  process.env = { ...saved, TMPDIR: scratch };
  t.after(() => { process.env = saved; });
  write("large.txt", "x".repeat(1024 * 1024 + 1));
  write("binary.txt", Buffer.from([0]));
  commit();
  write("large.txt", "small");
  write("binary.txt", "text");
  await assert.rejects(review(cwd, "large.txt"), /too large/i);
  await assert.rejects(review(cwd, "binary.txt"), /unavailable/i);
  for (const contents of [Buffer.from([0xff]), Buffer.from([0])]) {
    write("other.txt", contents);
    await assert.rejects(review(cwd, "other.txt"), /unavailable/i);
  }
  for (const size of [1024 * 1024 + 1, 256 * 1024]) {
    write("other.txt", "x".repeat(size));
    await assert.rejects(review(cwd, "other.txt"), /too large/i);
    assert.deepEqual(readdirSync(scratch), []);
  }
  write("other.txt", "small");
  assert.match(await review(cwd, "other.txt"), /\+small/);
  assert.deepEqual(readdirSync(scratch), []);
});

test("ignores inherited Git overrides and never runs repo filters, fsmonitor, diff drivers or index refresh", async (t) => {
  const { root, cwd, git, write } = fixture(t);
  const marker = join(root, "ran");
  const command = `touch '${marker}'`;
  write(".gitattributes", "* filter=unsafe diff=unsafe\n");
  write("other.txt", "changed\n");
  for (const key of ["filter.unsafe.clean", "filter.unsafe.smudge", "diff.unsafe.textconv", "diff.external", "core.fsmonitor"]) {
    git("config", key, command);
  }
  const index = join(cwd, ".git/index");
  const before = readFileSync(index);
  const saved = process.env;
  process.env = { ...saved, GIT_DIR: root, GIT_WORK_TREE: root, GIT_INDEX_FILE: marker, GIT_EXTERNAL_DIFF: command,
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: command };
  t.after(() => { process.env = saved; });
  assert.match(await review(cwd, "other.txt"), /-other\n\+changed/);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(readFileSync(index), before);
});
