import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { listChangedFiles } from "../src/app/changed-files.js";
import { readHandoffDiff } from "../src/app/handoff-diff.js";
import { handoffEvidence } from "../src/core/row-lead.js";
import type { RuntimeSession } from "../src/core/types.js";
import { managedSession } from "./helpers.js";

function session(cwd: string, artifact: string): RuntimeSession {
  return managedSession("review", { piSessionId: "conversation", title: "Review", cwd, tmuxSession: "tmux", status: "waiting", updatedAt: 2,
    context: { version: 1, updatedAt: 2, attention: { kind: "ready", requestId: "request", text: "Done", artifact } } });
}

function open(cwd: string, artifact: string, more: Partial<RuntimeSession> = {}) {
  const row = { ...session(cwd, artifact), ...more };
  return readHandoffDiff(row, handoffEvidence(row)!.token);
}

/** A patch, or a whole file's text. */
async function review(cwd: string, artifact: string): Promise<string> {
  const file = await open(cwd, artifact);
  return typeof file === "string" ? file : file.text;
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
  await assert.rejects(review(tree, join(cwd, "src/file.txt")), /outside the session/i, "the main checkout is not a worktree");
});

test("a staged new file shows its text; literal paths and text never become commands or terminal controls", async (t) => {
  const { cwd, git, write } = fixture(t);
  for (const name of ["-option.txt", "*.txt", ":(glob)*.txt", "file name.txt"]) {
    write(name, "\x1b[31mne\rw\x1b[0m\u202e\r\n");
    git("--literal-pathspecs", "add", "--", name);
    assert.deepEqual(await open(cwd, `./${name}`), { text: "new\n", path: name, added: true });
  }
});

test("rejects path escapes, nested repos, missing, directory, gitlink, symlink hops and non-file modes", async (t) => {
  const { root, cwd, git, write } = fixture(t);
  symlinkSync("src/file.txt", join(cwd, "link.txt"));
  git("add", "link.txt");
  rmSync(join(cwd, "link.txt"));
  write("link.txt", "replacement");
  for (const path of ["src/../other.txt", "../repo/other.txt", ".git/config", "./src", "link.txt"]) {
    await assert.rejects(review(cwd, path), /^Error: Diff unavailable/i, path);
  }
  rmSync(join(cwd, "other.txt"));
  await assert.rejects(review(cwd, "other.txt"), /no longer exists/i);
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
  await assert.rejects(review(subdir, join(cwd, "other.txt")), /outside the session/i);
  const alias = join(root, "workspace-link");
  symlinkSync(cwd, alias);
  await assert.rejects(review(alias, "src/file.txt"), /unavailable/i);
  await assert.rejects(review(cwd, join(alias, "src/file.txt")), /outside the session/i);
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
  await assert.rejects(review(cwd, "binary.txt"), /not a text file/i);
  for (const contents of [Buffer.from([0xff]), Buffer.from([0])]) {
    write("other.txt", contents);
    await assert.rejects(review(cwd, "other.txt"), /not a text file/i);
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

test("a file that holds secrets by name is refused, as Changed files hides it", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  write(".env", "KEY=old\n");
  write(".env.example", "KEY=\n");
  commit();
  write(".env", "KEY=new\n");
  write(".env.example", "KEY=change-me\n");
  await assert.rejects(review(cwd, "./.env"), /Hidden: may hold secrets\./);
  assert.match(await review(cwd, "./.env.example"), /\+KEY=change-me/);
  // Moved, staged and edited, or only moved: neither name nor content comes out.
  git("mv", ".env", "plain.txt");
  await assert.rejects(review(cwd, "./plain.txt"), /Hidden: may hold secrets\./);
  git("reset", "-q", "--hard");
  renameSync(join(cwd, ".env"), join(cwd, "copy.txt"));
  git("add", "-N", "copy.txt");
  await assert.rejects(review(cwd, "./copy.txt"), /Hidden: may hold secrets\./);
});

test("old lines of a secret stay hidden after its file was moved, copied or cleaned, also in an earlier commit of the branch", async (t) => {
  const { root, git, write, commit } = fixture(t);
  write(".env", "KEY=supersecret\nHOST=a\nPORT=1\nUSER=u\n");
  write("copy.txt", "KEY=supersecret\nHOST=a\nPORT=1\nUSER=u\n");
  write("src/.env", "");
  write("empty.txt", "");
  commit();
  git("branch", "-M", "main");
  const tree = join(root, "tree");
  git("worktree", "add", "-q", "-b", "work", tree);
  const at = (...args: string[]) => git("-C", tree, ...args);
  const row = (artifact: string) => ({ ...session(tree, artifact), worktrees: [{ path: tree, repoRoot: join(root, "repo"), branch: "work", baseBranch: "main", role: "primary" as const }] });
  const read = async (artifact: string) => { const shown = row(artifact); return await readHandoffDiff(shown, handoffEvidence(shown)!.token) as string; };
  // Moved and edited in one commit, then cleaned: neither the old nor the new bytes are the secret's own.
  at("mv", ".env", "config.txt");
  writeFileSync(join(tree, "config.txt"), "KEY=supersecret\nHOST=a\nPORT=1\nUSER=v\n");
  at("-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-qam", "move");
  writeFileSync(join(tree, "config.txt"), "nothing\n");
  writeFileSync(join(tree, "copy.txt"), "nothing\n");
  rmSync(join(tree, "src/.env"));
  writeFileSync(join(tree, "empty.txt"), "words\n");
  for (const file of ["./config.txt", "./copy.txt"]) await assert.rejects(read(file), /Hidden: may hold secrets\./, file);
  assert.match(await read("./empty.txt"), /\+words/, "an empty secret hides no other empty file");
  const [repo] = await listChangedFiles(row("./copy.txt"));
  assert.deepEqual(repo!.files.filter((file) => file.note).map((file) => file.path).sort(), [".env", "config.txt", "copy.txt", "src/.env"]);
  // The edited secret, out of Git's hands again: its bytes are only in the commit.
  at("checkout", "-q", "--", "config.txt");
  at("mv", "config.txt", "c2.txt");
  at("reset", "-q");
  const [moved] = await listChangedFiles(row("./c2.txt"));
  assert.equal(moved!.files.find((file) => file.path === "c2.txt")?.note, "Hidden: may hold secrets");
  // The comparison is with HEAD, so a base branch that is gone does not matter.
  git("checkout", "-q", "--detach");
  git("branch", "-D", "main");
  assert.match(await read("./empty.txt"), /\+words/);
});

test("a Git folder that belongs to another repository is refused, as Changed files refuses it", async (t) => {
  const { root, cwd, write } = fixture(t);
  const other = join(root, "other");
  mkdirSync(join(other, "src"), { recursive: true });
  writeFileSync(join(other, ".git"), `gitdir: ${join(cwd, ".git")}\n`);
  writeFileSync(join(other, "src/file.txt"), "mine\n");
  await assert.rejects(review(other, "src/file.txt"), /Its Git folder points elsewhere/);
  write("src/file.txt", "edited\n");
  assert.match(await review(cwd, "src/file.txt"), /-base\n\+edited/);
});

test("a new file shows its text, a committed document too, and an ignored or secret one is refused with the reason", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  write("plan.md", "# Plan\r\n\x1b[31m- one\u202e\n");
  assert.deepEqual(await open(cwd, "plan.md"), { text: "# Plan\n- one\n", path: "plan.md", added: true });
  write("empty.txt", "");
  assert.deepEqual(await open(cwd, "empty.txt"), { text: "", path: "empty.txt", added: true });
  commit();
  assert.deepEqual(await open(cwd, "plan.md"), { text: "# Plan\n- one\n", path: "plan.md" });
  assert.equal(await open(cwd, "other.txt"), "", "an unchanged file that is no document has no changes");
  write("plan.md", "# Plan\n- two\n");
  assert.match(await review(cwd, "plan.md"), /\+- two/);
  write("large.md", "x".repeat(256 * 1024 + 1));
  await assert.rejects(open(cwd, "large.md"), /too large/i);
  write(".gitignore", "local.md\n");
  write("local.md", "private\n");
  await assert.rejects(open(cwd, "local.md"), /Git ignores this file/);
  write(".env", "KEY=supersecret\n");
  await assert.rejects(open(cwd, "./.env"), /Hidden: may hold secrets/);
  git("add", ".env");
  write("copy.md", "KEY=supersecret\n");
  await assert.rejects(open(cwd, "copy.md"), /Hidden: may hold secrets/);
});

test("a new file opens before the first commit", async (t) => {
  const { root } = fixture(t);
  const cwd = join(root, "fresh");
  mkdirSync(cwd);
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, "plan.md"), "# Plan\n");
  assert.deepEqual(await open(cwd, "plan.md"), { text: "# Plan\n", path: "plan.md", added: true });
});

test("a file in a linked worktree of the session's repositories opens, and nothing else outside them", async (t) => {
  const { root, cwd, git } = fixture(t);
  const tree = join(root, "elsewhere", "tree");
  git("worktree", "add", "-q", "-b", "work", tree);
  mkdirSync(join(tree, "plans"));
  const plan = join(tree, "plans/plan.md");
  writeFileSync(plan, "# Plan\n");
  writeFileSync(join(tree, "src/file.txt"), "edited\n");
  for (const path of [plan, realpathSync(plan)]) assert.deepEqual(await open(cwd, path), { text: "# Plan\n", path: "plans/plan.md", added: true });
  assert.match(await review(cwd, join(tree, "src/file.txt")), /-base\n\+edited/);
  // A session in a folder of its repository reads that folder of the worktree only.
  assert.match(await review(join(cwd, "src"), join(tree, "src/file.txt")), /\+edited/);
  await assert.rejects(open(join(cwd, "src"), plan), /outside the session/);
  // A worktree of an additional repository, and that repository itself.
  const main = join(root, "main");
  mkdirSync(main);
  execFileSync("git", ["init", "-q"], { cwd: main });
  await assert.rejects(open(main, plan), /outside the session/, "another repository's worktree");
  assert.deepEqual(await open(main, plan, { additionalCwds: [cwd] }), { text: "# Plan\n", path: "plans/plan.md", added: true });
  assert.match(await review(cwd, "src/file.txt"), /^$/);
  // Guards hold there too.
  writeFileSync(join(tree, ".env"), "KEY=1\n");
  await assert.rejects(open(cwd, join(tree, ".env")), /Hidden: may hold secrets/);
  symlinkSync(plan, join(tree, "link.md"));
  await assert.rejects(open(cwd, join(tree, "link.md")), /unavailable/i);
  await assert.rejects(open(cwd, join(tree, "gone.md")), /no longer exists/);
  // A folder that only claims to be a worktree: Git's record names another place.
  const fake = join(root, "fake");
  mkdirSync(fake);
  writeFileSync(join(fake, ".git"), readFileSync(join(tree, ".git")));
  writeFileSync(join(fake, "plan.md"), "stolen\n");
  await assert.rejects(open(cwd, join(fake, "plan.md")), /points elsewhere/);
  writeFileSync(join(root, "loose.md"), "loose\n");
  await assert.rejects(open(cwd, join(root, "loose.md")), /outside the session/);
});
