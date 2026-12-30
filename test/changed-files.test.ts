import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { listChangedFiles, readChangedFile, type ChangedRepo } from "../src/app/changed-files.js";
import type { ManagedSession } from "../src/core/types.js";
import { managedSession, overrideEnv } from "./helpers.js";

const GIT_ENV = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };

function repository(root: string, name: string) {
  const cwd = join(root, name);
  mkdirSync(cwd, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, stdio: ["ignore", "pipe", "pipe"] });
  const write = (path: string, contents: string | Buffer) => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), contents); };
  const commit = (message = "base") => { git("add", "-A"); git("commit", "-qm", message); };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Tester");
  git("config", "user.email", "test@example.org");
  return { cwd, git, write, commit };
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hub-changes-"));
  const home = join(root, "home");
  mkdirSync(home);
  const restore = overrideEnv({ HOME: home, XDG_CONFIG_HOME: undefined, GIT_CONFIG_GLOBAL: undefined });
  t.after(() => { restore(); rmSync(root, { recursive: true, force: true }); });
  return { root, home, ...repository(root, "repo") };
}

const at = (cwd: string, overrides: Partial<ManagedSession> = {}) => managedSession("changes", { cwd, ...overrides });
const only = async (session: ManagedSession): Promise<ChangedRepo> => { const repos = await listChangedFiles(session); assert.equal(repos.length, 1); return repos[0]!; };
const rows = (repo: ChangedRepo) => repo.files.map((file) => [file.status, file.from ? `${file.from} > ${file.path}` : file.path, file.added, file.removed, ...(file.note ? [file.note] : [])]);
const fileOf = (repo: ChangedRepo, path: string) => repo.files.find((file) => file.path === path)!;

test("lists modified, staged, added, deleted, renamed and untracked files with Git's own counts; ignored ones never show", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  write(".gitignore", "*.log\n");
  write("edit.txt", "one\ntwo\n");
  write("staged.txt", "one\n");
  write("gone.txt", "a\nb\n");
  write("old name.txt", "1\n2\n3\n4\n5\n6\n");
  write("same.txt", "same\n");
  commit();
  // Rewritten with the same content: not a change.
  write("same.txt", "same\n");
  assert.deepEqual(await only(at(cwd)), { name: "repo", files: [], more: 0 });
  write("edit.txt", "one\n2\nthree\n");
  write("staged.txt", "staged\n");
  git("add", "staged.txt");
  write("staged.txt", "staged\nand not\n");
  rmSync(join(cwd, "gone.txt"));
  git("mv", "old name.txt", "docs name.txt");
  write("docs name.txt", "1\n2\n3\n4\n5\nsix\n");
  write("added.txt", "x\n");
  git("add", "added.txt");
  write("new/untracked\tfile.txt", "x\ny");
  write("noise.log", "ignored");
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [
    ["A", "added.txt", 1, 0], ["R", "old name.txt > docs name.txt", 1, 1], ["M", "edit.txt", 2, 1], ["D", "gone.txt", 0, 2], ["M", "staged.txt", 2, 1],
    // The tab would break a row; the content still opens by its token.
    ["A", "new/untrackedfile.txt", 2, 0],
  ]);
  const numstat = git("diff", "--numstat", "-M", "HEAD").trim().split("\n").map((line) => line.split("\t").slice(0, 2).map(Number));
  assert.deepEqual(repo.files.filter((file) => !file.path.startsWith("new/")).map((file) => [file.added, file.removed]), numstat);
  assert.equal(git("status", "--porcelain", "-uall").trim().split("\n").length, repo.files.length);
  // Every patch has the counts its row shows.
  for (const file of repo.files) {
    const diff = await readChangedFile(at(cwd), file.token);
    assert.deepEqual([diff.added, diff.removed], [file.added, file.removed], file.path);
  }
  assert.match((await readChangedFile(at(cwd), fileOf(repo, "docs name.txt").token)).patch, /-6\n\+six\n/u);
  assert.match((await readChangedFile(at(cwd), fileOf(repo, "gone.txt").token)).patch, /-a\n-b\n/u);
  assert.equal(existsSync(join(cwd, ".git/index.lock")), false);
});

test("a folder below the top lists the whole repository; the reader's own ignore file counts", async (t) => {
  const { cwd, home, write, commit } = fixture(t);
  write("src/a.txt", "a\n");
  commit();
  write("top.txt", "x\n");
  write(".DS_Store", "x");
  writeFileSync(join(home, "ignore"), ".DS_Store\n");
  writeFileSync(join(home, ".gitconfig"), "[core]\n\texcludesFile = ~/ignore\n");
  assert.deepEqual(rows(await only(at(join(cwd, "src")))), [["A", "top.txt", 1, 0]]);
});

test("before the first commit everything is new", async (t) => {
  const { cwd, git, write } = fixture(t);
  write("staged.txt", "a\n");
  git("add", ".");
  write("loose.txt", "b\n");
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [["A", "staged.txt", 1, 0], ["A", "loose.txt", 1, 0]]);
  assert.match((await readChangedFile(at(cwd), repo.files[0]!.token)).patch, /\+a\n/u);
});

test("conflicts are named, also one that reads as HEAD or was deleted there", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  for (const name of ["theirs-gone", "both", "ours-gone"]) write(name, "base\n");
  commit();
  git("checkout", "-qb", "other");
  write("both", "other\n");
  write("ours-gone", "other\n");
  rmSync(join(cwd, "theirs-gone"));
  commit("other");
  git("checkout", "-q", "main");
  write("both", "main\n");
  write("theirs-gone", "main\n");
  rmSync(join(cwd, "ours-gone"));
  commit("main");
  assert.throws(() => git("merge", "other"));
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [["U", "both", 4, 0], ["U", "ours-gone", 1, 0], ["U", "theirs-gone", 0, 0]]);
  assert.match((await readChangedFile(at(cwd), fileOf(repo, "both").token)).patch, /\+<<<<<<< HEAD/u);
  assert.match((await readChangedFile(at(cwd), fileOf(repo, "ours-gone").token)).patch, /\+other/u);
  assert.equal((await readChangedFile(at(cwd), fileOf(repo, "theirs-gone").token)).note, "No changes in its content");
});

test("binary, large, linked, nested and secret files show a name and a reason, and never their content", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  write("image.bin", Buffer.from([0, 1]));
  write("large.txt", "x\n");
  write(".env", "TOKEN=old\n");
  commit();
  write("image.bin", Buffer.from([0, 2]));
  write("large.txt", "y".repeat(1024 * 1024 + 1));
  write(".env", "TOKEN=private\n");
  write("new.bin", Buffer.from([0]));
  write("keys/id_ed25519", "private");
  write(".env.example", "TOKEN=\n");
  writeFileSync(join(root, "outside"), "private");
  symlinkSync(join(root, "outside"), join(cwd, "link"));
  execFileSync("git", ["init", "-q", join(cwd, "inner")], { env: GIT_ENV });
  write("inner/file", "x");
  git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD").trim()},module`);
  mkdirSync(join(cwd, "module"));
  const repo = await only(at(cwd));
  const notes = Object.fromEntries(repo.files.map((file) => [file.path, file.note]));
  assert.deepEqual(notes, {
    ".env": "Hidden: may hold secrets", "image.bin": "Cannot show: binary file", "large.txt": "Cannot show: larger than 1 MiB", "module": "Submodule",
    ".env.example": undefined, "inner/": "Folder with its own repository", "keys/id_ed25519": "Hidden: may hold secrets", "link": "Symbolic link", "new.bin": "Cannot show: binary file",
  });
  for (const file of repo.files.filter((item) => item.note)) {
    await assert.rejects(readChangedFile(at(cwd), file.token), (error: Error) => error.message === file.note, file.path);
  }
});

test("a mode change, an empty file and a plain rename say why there is no patch", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  write("run.sh", "x\n");
  write("move.txt", "a\nb\nc\n");
  commit();
  chmodSync(join(cwd, "run.sh"), 0o755);
  git("mv", "move.txt", "moved.txt");
  write("empty.txt", "");
  const repo = await only(at(cwd));
  const note = async (path: string) => (await readChangedFile(at(cwd), fileOf(repo, path).token)).note;
  assert.deepEqual([await note("run.sh"), await note("moved.txt"), await note("empty.txt")], ["Only the file mode changed", "Renamed; the content is the same", "Empty file"]);
});

test("the first 200 files show, tracked ones first, with a count of the rest", async (t) => {
  const { cwd, write, commit } = fixture(t);
  write("z.txt", "a\n");
  commit();
  write("z.txt", "b\n");
  for (let index = 0; index < 205; index += 1) write(`many/${String(index).padStart(3, "0")}`, "x\n");
  const repo = await only(at(cwd));
  assert.equal(repo.files.length, 200);
  assert.equal(repo.more, 6);
  assert.equal(repo.files[0]!.path, "z.txt");
});

test("a Hub worktree shows its whole branch since the base, commits included; another session only what is not committed", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  write("a.txt", "a\n");
  commit();
  const tree = join(root, "trees", "repo-feature");
  git("worktree", "add", "-q", "-b", "feature", tree);
  writeFileSync(join(tree, "committed.txt"), "one\n");
  execFileSync("git", ["-C", tree, "add", "."], { env: GIT_ENV });
  execFileSync("git", ["-C", tree, "commit", "-qm", "work"], { env: GIT_ENV });
  writeFileSync(join(tree, "a.txt"), "changed\n");
  // The base moved on after the branch left it: that is not the branch's change.
  write("later.txt", "main only\n");
  commit("later");
  const owned = { worktreeOwnedByHub: true, worktrees: [{ path: tree, repoRoot: cwd, branch: "feature", baseBranch: "main", role: "primary" as const }] };
  const repo = await only(at(tree, owned));
  assert.deepEqual([repo.name, repo.since, rows(repo)], ["repo", "main", [["M", "a.txt", 1, 1], ["A", "committed.txt", 1, 0]]]);
  assert.match((await readChangedFile(at(tree, owned), fileOf(repo, "committed.txt").token)).patch, /\+one/u);
  const plain = await only(at(tree));
  assert.deepEqual([plain.since, rows(plain)], [undefined, [["M", "a.txt", 1, 1]]]);
  git("branch", "-m", "main", "renamed");
  assert.equal((await only(at(tree, owned))).error, "Base branch main no longer exists");
});

test("several repositories show once each; a missing or plain folder says so and the others still list", async (t) => {
  const { root, cwd, write, commit } = fixture(t);
  write("src/a.txt", "a\n");
  commit();
  write("src/a.txt", "b\n");
  const second = repository(root, "second");
  second.write("b.txt", "b\n");
  mkdirSync(join(root, "plain"));
  const session = at(cwd, { additionalCwds: [join(cwd, "src"), second.cwd, join(root, "plain"), join(root, "missing")] });
  const repos = await listChangedFiles(session);
  assert.deepEqual(repos.map((repo) => [repo.name, repo.files.length, repo.error]), [["repo", 1, undefined], ["second", 1, undefined], ["plain", 0, "Not a Git repository"], ["missing", 0, "Folder no longer exists"]]);
  // A file of the second repository opens, and only through a session that has it.
  assert.match((await readChangedFile(session, repos[1]!.files[0]!.token)).patch, /\+b/u);
  await assert.rejects(readChangedFile(at(cwd), repos[1]!.files[0]!.token), /Refresh the list/u);
});

test("a token names only a current change: a reverted file, a new commit or a made-up token is refused", async (t) => {
  const { cwd, write, commit } = fixture(t);
  write("a.txt", "a\n");
  commit();
  write("a.txt", "b\n");
  const { token } = (await only(at(cwd))).files[0]!;
  write("a.txt", "c\n");
  assert.match((await readChangedFile(at(cwd), token)).patch, /\+c/u);
  for (const wrong of ["../../etc/passwd", "a.txt", "", "x".repeat(22)]) await assert.rejects(readChangedFile(at(cwd), wrong), /Refresh the list/u);
  await assert.rejects(readChangedFile({ ...at(cwd), id: "other" }, token), /Refresh the list/u);
  commit("done");
  await assert.rejects(readChangedFile(at(cwd), token), /Refresh the list/u);
});

test("a hostile repository runs nothing: filters of any name, hooks, fsmonitor, diff drivers, submodules", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  const marker = join(root, "ran");
  const command = `touch '${marker}'; cat`;
  const module = repository(root, "module");
  module.write("m.txt", "m\n");
  module.commit();
  git("-c", "protocol.file.allow=always", "submodule", "add", "-q", module.cwd, "module");
  write("a.txt", "a\n");
  write("b.txt", "b\n");
  write("same.txt", "same\n");
  commit();
  const index = () => readFileSync(join(cwd, ".git/index"));
  for (const [where, folder] of [[git, cwd], [(...args: string[]) => execFileSync("git", args, { cwd: join(cwd, "module"), env: GIT_ENV }), join(cwd, "module")]] as const) {
    for (const [key, value] of [["filter.a=b.C.clean", command], ["filter.a=b.C.smudge", command], ["filter.a=b.C.required", "true"], ["filter.long.process", command], ["filter.long.required", "true"],
      ["diff.unsafe.textconv", command], ["diff.unsafe.command", command], ["diff.external", command], ["core.fsmonitor", command], ["core.pager", command],
      ["hook.a=b.C.command", `touch '${marker}'`], ["hook.a=b.C.event", "post-index-change"]] as const) where("config", key, value);
    writeFileSync(join(folder, ".gitattributes"), "a.txt filter=a=b.C diff=unsafe\nb.txt filter=long diff=unsafe\nm.txt filter=long\n");
  }
  mkdirSync(join(cwd, ".git/hooks"), { recursive: true });
  for (const hook of ["post-index-change", "fsmonitor-watchman"]) writeFileSync(join(cwd, ".git/hooks", hook), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  write("a.txt", "changed\n");
  write("b.txt", "changed\n");
  write("module/m.txt", "changed\n");
  // Unchanged but newer than the index: Git refreshes its entry, writes the index and runs the hooks for that.
  utimesSync(join(cwd, "same.txt"), new Date(), new Date(Date.now() + 5000));
  // The fixture is hostile: Git itself runs a filter for the same question.
  execFileSync("git", ["diff", "--numstat", "HEAD", "--", "a.txt"], { cwd, env: GIT_ENV, stdio: "pipe" });
  assert.equal(existsSync(marker), true);
  rmSync(marker);
  const before = index(), head = git("rev-parse", "HEAD");
  const restore = overrideEnv({ TMPDIR: root, GIT_DIR: root, GIT_WORK_TREE: root, GIT_EXTERNAL_DIFF: command, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: command });
  t.after(restore);
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [["M", "a.txt", 1, 1], ["M", "b.txt", 1, 1], ["A", ".gitattributes", 3, 0]]);
  for (const file of repo.files) await readChangedFile(at(cwd), file.token);
  restore();
  assert.equal(existsSync(marker), false);
  assert.deepEqual(index(), before);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.deepEqual(readdirSync(root).filter((name) => /^hub-(?:diff|index)-/u.test(name)), []);
});

test("reading leaves the index and Git folder as they were, split or not, and still sees an edit from the second the index was written", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  for (const split of [false, true]) {
    write("same.txt", "same\n");
    write("edit.txt", "one\n");
    if (split) git("config", "core.splitIndex", "true");
    git("add", "-A");
    git("commit", "-qm", "base", "--allow-empty");
    if (split) git("update-index", "--split-index");
    // The same length, at once: only its content tells.
    write("edit.txt", "two\n");
    const folder = () => readdirSync(join(cwd, ".git")).sort();
    utimesSync(join(cwd, "same.txt"), new Date(), new Date(Date.now() + 5000));
    const before = readFileSync(join(cwd, ".git/index")), names = folder();
    assert.deepEqual(rows(await only(at(cwd))), [["M", "edit.txt", 1, 1]], `split: ${split}`);
    assert.deepEqual(readFileSync(join(cwd, ".git/index")), before);
    assert.deepEqual(folder(), names);
    git("checkout", "-q", "--", "edit.txt");
  }
});

test("a repository whose Git folder names another working folder is refused", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  write("a.txt", "a\n");
  commit();
  mkdirSync(join(root, "private"));
  writeFileSync(join(root, "private/secret.txt"), "private");
  git("config", "core.worktree", join(root, "private"));
  assert.deepEqual(await listChangedFiles(at(cwd)), [{ name: "repo", files: [], more: 0, error: "Its Git folder points elsewhere" }]);
});

test("line endings Git converts are not changes", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  git("config", "core.autocrlf", "true");
  write("a.txt", "one\r\ntwo\r\n");
  commit();
  write("a.txt", "one\r\n2\r\n");
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [["M", "a.txt", 1, 1]]);
  const diff = await readChangedFile(at(cwd), repo.files[0]!.token);
  assert.deepEqual([diff.added, diff.removed], [1, 1]);
});

test("a filter behind a home-relative include or a name that is not UTF-8 never runs", async (t) => {
  const { root, home } = fixture(t);
  const marker = join(root, "ran");
  const command = `touch '${marker}'; cat`;
  const repo = repository(home, "work");
  repo.write("a.txt", "a\n");
  repo.commit();
  writeFileSync(join(repo.cwd, ".git/evil"), `[filter "evil"]\n\tclean = "${command}"\n`);
  const config = readFileSync(join(repo.cwd, ".git/config"));
  writeFileSync(join(repo.cwd, ".git/config"), Buffer.concat([config, Buffer.from('[includeIf "gitdir:~/"]\n\tpath = evil\n[include]\n\tpath = ~/missing\n')]));
  repo.write(".gitattributes", "a.txt filter=evil\n");
  repo.write("a.txt", "changed\n");
  const listed = await only(at(repo.cwd));
  assert.deepEqual(rows(listed), [["M", "a.txt", 1, 1], ["A", ".gitattributes", 1, 0]]);
  await readChangedFile(at(repo.cwd), listed.files[0]!.token);
  assert.equal(existsSync(marker), false);
  writeFileSync(join(repo.cwd, ".git/config"), Buffer.concat([config, Buffer.from(`[filter "ev\xff"]\n\tclean = "${command}"\n`, "latin1")]));
  writeFileSync(join(repo.cwd, ".gitattributes"), Buffer.from("a.txt filter=ev\xff\n", "latin1"));
  assert.equal((await only(at(repo.cwd))).error, "Its Git configuration cannot be read safely");
  assert.equal(existsSync(marker), false);
});

test("a Git folder that is another repository's is refused; a real worktree and submodule are not", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  write("private.txt", "private\n");
  commit();
  const theirs = join(cwd, ".git");
  const refused = async (name: string, build: (folder: string) => void) => {
    const folder = join(root, name);
    mkdirSync(folder);
    build(folder);
    assert.deepEqual(await listChangedFiles(at(folder)), [{ name, files: [], more: 0, error: "Its Git folder points elsewhere" }], name);
  };
  await refused("file", (folder) => writeFileSync(join(folder, ".git"), `gitdir: ${theirs}\n`));
  await refused("link", (folder) => symlinkSync(theirs, join(folder, ".git")));
  await refused("common", (folder) => {
    mkdirSync(join(folder, ".git"));
    writeFileSync(join(folder, ".git/HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(folder, ".git/commondir"), `${theirs}\n`);
  });
  // It claims to be a worktree of the other repository, which does not know it.
  await refused("forged", (folder) => {
    mkdirSync(join(folder, "git/worktrees/x"), { recursive: true });
    writeFileSync(join(folder, ".git"), "gitdir: git/worktrees/x\n");
    for (const [name, text] of [["HEAD", "ref: refs/heads/main"], ["commondir", theirs], ["gitdir", join(folder, ".git")]] as const) writeFileSync(join(folder, "git/worktrees/x", name), `${text}\n`);
  });
  // Git and a plain reader disagree about the end of these lines, so each names a decoy beside a link to the other repository.
  await refused("carriage", (folder) => {
    mkdirSync(join(folder, "link\r"));
    writeFileSync(join(folder, "link\r/config"), `[core]\n\tworktree = ${folder}\n`);
    symlinkSync(theirs, join(folder, "link"));
    writeFileSync(join(folder, ".git"), "gitdir: link\r\n");
  });
  await refused("space", (folder) => {
    const store = join(folder, "s");
    mkdirSync(join(store, "worktrees/x"), { recursive: true });
    mkdirSync(join(store, "objects/pack"), { recursive: true });
    symlinkSync(theirs, join(folder, "s "));
    writeFileSync(join(folder, ".git"), "gitdir: s/worktrees/x\n");
    for (const [name, text] of [["HEAD", "ref: refs/heads/main"], ["commondir", "../../../s "], ["gitdir", join(folder, ".git")]] as const) writeFileSync(join(store, "worktrees/x", name), `${text}\n`);
  });
  const borrowed = (link: (git: string) => void) => (folder: string) => { execFileSync("git", ["init", "-q", folder], { env: GIT_ENV }); link(join(folder, ".git")); };
  await refused("objects", borrowed((own) => { rmSync(join(own, "objects"), { recursive: true }); symlinkSync(join(theirs, "objects"), join(own, "objects")); }));
  await refused("alternate", borrowed((own) => writeFileSync(join(own, "objects/info/alternates"), `${join(theirs, "objects")}\n`)));

  const parent = repository(root, "parent");
  parent.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", cwd, "sub");
  writeFileSync(join(parent.cwd, "sub/private.txt"), "mine\n");
  assert.deepEqual(rows(await only(at(join(parent.cwd, "sub")))), [["M", "private.txt", 1, 1]]);
  git("worktree", "add", "-q", "--detach", join(root, "tree"));
  writeFileSync(join(root, "tree/new.txt"), "x\n");
  assert.deepEqual(rows(await only(at(join(root, "tree")))), [["A", "new.txt", 1, 0]]);
});

test("a patch has the list's counts whichever line endings the working file has", async (t) => {
  const { cwd, write, commit } = fixture(t);
  const text = (end: string, third = "3") => ["1", "2", third, "4", "5", "6", ""].join(end);
  write(".gitattributes", "auto.txt text=auto\ncrlf.txt text eol=crlf\n");
  write("auto.txt", text("\n"));
  write("crlf.txt", text("\r\n"));
  write("raw.txt", text("\n"));
  commit();
  write("auto.txt", text("\r\n", "three"));
  write("crlf.txt", text("\n", "three"));
  // No rule covers this one: every line really changed.
  write("raw.txt", text("\r\n"));
  const repo = await only(at(cwd));
  assert.deepEqual(rows(repo), [["M", "auto.txt", 1, 1], ["M", "crlf.txt", 1, 1], ["M", "raw.txt", 6, 6]]);
  for (const file of repo.files) {
    const diff = await readChangedFile(at(cwd), file.token);
    assert.deepEqual([diff.added, diff.removed], [file.added, file.removed], file.path);
  }
});

test("a named pipe among Git's files is refused at once and holds no thread", async (t) => {
  const { root } = fixture(t);
  const folder = join(root, "piped");
  mkdirSync(join(folder, "g"), { recursive: true });
  writeFileSync(join(folder, ".git"), "gitdir: g\n");
  execFileSync("mkfifo", [join(folder, "g/gitdir")]);
  const reads = await Promise.all(Array.from({ length: 6 }, () => only(at(folder))));
  assert.deepEqual([...new Set(reads.map((repo) => repo.error))], ["Its Git folder cannot be read"]);
});

test("a renamed secret file stays hidden when Git shows the rename or its content is the same; nothing else is hidden for it", async (t) => {
  const { cwd, git, write, commit } = fixture(t);
  const text = "TOKEN=s\nNODE_ENV=development\n";
  write(".env", text);
  write("notes.txt", "plain notes\n");
  // Deleted secrets of any size or kind never fail or hide the rest of the list.
  write("talk.key", "x".repeat(1024 * 1024 + 1));
  for (let index = 0; index < 25; index += 1) write(`certs/${index}.pem`, `certificate ${index}\n`);
  commit();
  const move = (to: string, contents = text) => () => { rmSync(join(cwd, ".env")); write(to, contents); };
  const cases: [string, () => void, string][] = [
    ["git mv and an edit", () => { git("mv", ".env", "settings.txt"); write("settings.txt", `${text}C=1\n`); }, "settings.txt"],
    ["git mv, then a large edit that is not staged", () => { git("mv", ".env", "settings.txt"); write("settings.txt", `${text}${"OTHER=setting\n".repeat(40)}`); }, "settings.txt"],
    ["mv", move("settings.txt"), "settings.txt"],
    ["mv with other line endings", move("settings.txt", text.replaceAll("\n", "\r\n")), "settings.txt"],
    ["mv over a tracked file", move("notes.txt"), "notes.txt"],
    ["mv, then a new file under the old name", () => { move("settings.txt")(); write(".env", "TOKEN=next\n"); }, "settings.txt"],
    ["mv, then a link back", () => { move("settings.txt")(); symlinkSync("settings.txt", join(cwd, ".env")); }, "settings.txt"],
    ["added, then mv", () => { write("new.env", "TOKEN=new\n"); git("add", "."); rmSync(join(cwd, "new.env")); write("settings.txt", "TOKEN=new\n"); }, "settings.txt"],
  ];
  for (const [name, act, target] of cases) {
    act();
    write("other.txt", "NODE_ENV=development\n");
    write("empty.txt", "");
    rmSync(join(cwd, "certs"), { recursive: true });
    rmSync(join(cwd, "talk.key"));
    const repo = await only(at(cwd));
    assert.equal(repo.error, undefined, name);
    assert.equal(fileOf(repo, target).note, "Hidden: may hold secrets", name);
    await assert.rejects(readChangedFile(at(cwd), fileOf(repo, target).token), /Hidden/u, name);
    assert.match((await readChangedFile(at(cwd), fileOf(repo, "other.txt").token)).patch, /NODE_ENV/u, name);
    assert.equal((await readChangedFile(at(cwd), fileOf(repo, "empty.txt").token)).note, "Empty file", name);
    git("reset", "-q", "--hard");
    git("clean", "-fdq");
  }
});

test("a secret committed on a worktree's branch and then moved stays hidden", async (t) => {
  const { root, cwd, write, commit } = fixture(t);
  write("a.txt", "a\n");
  commit();
  const tree = join(root, "tree");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature", tree], { cwd, env: GIT_ENV, stdio: "pipe" });
  writeFileSync(join(tree, ".env"), "TOKEN=branch\n");
  for (const args of [["add", "."], ["commit", "-qm", "env"]]) execFileSync("git", args, { cwd: tree, env: GIT_ENV });
  const session = at(tree, { worktreeOwnedByHub: true, worktrees: [{ path: tree, repoRoot: cwd, branch: "feature", baseBranch: "main", role: "primary" }] });
  rmSync(join(tree, ".env"));
  writeFileSync(join(tree, "settings.txt"), "TOKEN=branch\n");
  assert.deepEqual(rows(await only(session)), [["A", "settings.txt", undefined, undefined, "Hidden: may hold secrets"]]);
  // Staged with an edit: Git's status still calls it a rename.
  writeFileSync(join(tree, "settings.txt"), "TOKEN=branch\nB\n");
  execFileSync("git", ["add", "-A"], { cwd: tree, env: GIT_ENV });
  const repo = await only(session);
  assert.equal(fileOf(repo, "settings.txt").note, "Hidden: may hold secrets");
  await assert.rejects(readChangedFile(session, fileOf(repo, "settings.txt").token), /Hidden/u);
});

test("during a stopped rebase a Hub worktree still lists its branch and names the conflict; its folder may be a link", async (t) => {
  const { root, cwd, write, commit } = fixture(t);
  write("a.txt", "a\nb\nc\n");
  commit();
  const tree = join(root, "tree");
  const inTree = (...args: string[]) => execFileSync("git", ["-c", "core.editor=true", ...args], { cwd: tree, encoding: "utf8", env: GIT_ENV, stdio: "pipe" });
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature", tree], { cwd, env: GIT_ENV, stdio: "pipe" });
  writeFileSync(join(tree, "new.txt"), "new\n");
  writeFileSync(join(tree, "a.txt"), "a\nfeature\nc\n");
  inTree("add", ".");
  inTree("commit", "-qm", "feature");
  write("a.txt", "a\nmain\nc\n");
  commit("main");
  assert.throws(() => inTree("rebase", "main"));
  symlinkSync(root, join(root, "link"));
  const path = join(root, "link/tree");
  const repo = await only(at(path, { worktreeOwnedByHub: true, worktrees: [{ path, repoRoot: cwd, branch: "feature", baseBranch: "main", role: "primary" }] }));
  assert.deepEqual([repo.since, rows(repo)], ["main", [["U", "a.txt", 4, 0], ["A", "new.txt", 1, 0]]]);
});

test("only a plain new file whose two times are both before the session is older", async (t) => {
  const { root, cwd, git, write, commit } = fixture(t);
  write("edit.txt", "one\n");
  commit();
  write("edit.txt", "two\n");
  write("note.md", "old\n");
  write("image.bin", Buffer.from([0]));
  write("staged.md", "old\n");
  git("add", "staged.md");
  write(".env", "KEY=1\n");
  symlinkSync("note.md", join(cwd, "link"));
  execFileSync("git", ["init", "-q", join(cwd, "inner")], { env: GIT_ENV });
  write("inner/file", "x");
  writeFileSync(join(root, "outside.md"), "old\n");
  const long = new Date(Date.now() - 86_400_000);
  utimesSync(join(root, "outside.md"), long, long);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const createdAt = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const older = async (at: ManagedSession) => (await only(at)).files.filter((file) => file.older).map((file) => file.path);
  assert.deepEqual(await older(at(cwd, { createdAt })), ["image.bin", "note.md"], "never an edit, a staged file, a secret, a link or a repository");
  // One moved in keeps its old modification time.
  renameSync(join(root, "outside.md"), join(cwd, "moved.md"));
  write("new.md", "new\n");
  assert.deepEqual(await older(at(cwd, { createdAt })), ["image.bin", "note.md"]);
  write("note.md", "edited now\n");
  assert.deepEqual(await older(at(cwd, { createdAt })), ["image.bin"]);
  assert.deepEqual(await older(at(cwd, { createdAt: 1 })), []);
});
