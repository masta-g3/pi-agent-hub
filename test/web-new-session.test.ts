import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { SessionsController } from "../src/app/controller.js";
import { createRegistryMutator } from "../src/app/refresh-loop.js";
import { setWorktreeDefault } from "../src/core/config.js";
import { sessionFavoritesPath, worktreesDir } from "../src/core/paths.js";
import { loadRegistry } from "../src/core/registry.js";
import { loadRepoHistory } from "../src/core/repo-history.js";
import { loadSessionFavorites, removeSessionFavorite, renameSessionFavorite, saveSessionFavorite, updateSessionFavorite } from "../src/core/session-favorites.js";
import { webNewSession } from "../src/web/run-web.js";
import { createWebServer } from "../src/web/server.js";
import { createRepo, fakeBin, git, loggingTmux, overrideEnv, pathWith } from "./helpers.js";

interface World {
  root: string;
  alpha: string;
  beta: string;
  options(): Promise<any>;
  post(path: string, body: object): Promise<{ status: number; body: any }>;
  start(body: object): Promise<{ status: number; body: any }>;
  launches(): Promise<string[]>;
}

/** The real routes and the terminal's own create over temporary repositories; `tmux` and `pi` are stubs, and a launch that fails is `FAIL_LAUNCH`. */
async function withForm(fn: (world: World) => Promise<void>, known: string[] = ["alpha", "beta"]): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "pi-agent-hub-web-new-")));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, {
    tmux: loggingTmux(log, `case "$1" in has-session) exit 1;; new-session) [ "$FAIL_LAUNCH" = yes ] && { echo "no space for a pane" >&2; exit 1; };; esac\n`),
    pi: "#!/bin/sh\nexit 0\n",
  });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PI_CODING_AGENT_DIR: join(root, "agent"), PATH: pathWith(bin), FAIL_LAUNCH: undefined });
  try {
    const alpha = await createRepo(root, "alpha");
    const beta = await createRepo(root, "beta");
    const controller = new SessionsController(undefined, async () => "present");
    await controller.refresh();
    const mutate = createRegistryMutator({ async pause() {}, resume() {}, render() {}, async refresh() { await controller.refresh(); } });
    const web = createWebServer({
      staticDir: root, sessions: () => controller.snapshot().sessions, instanceId: "here",
      loadState: async () => { throw new Error("no bridge"); }, loadConversation: async () => { throw new Error("no bridge"); },
      submitAnswer: async () => {}, sendMessage: async () => {}, acknowledge: async () => {}, touch: async () => {}, open: async () => {},
      newSession: webNewSession({ controller, mutate, historyCwds: known.map((name) => join(root, name)) }),
    });
    await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
    const post: World["post"] = async (path, body) => {
      const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    try {
      await fn({
        root, alpha, beta, post,
        options: async () => (await fetch(`${base}/api/new`)).json(),
        start: (body) => post("/api/sessions", { submissionId: randomUUID(), group: "work", ...body }),
        launches: async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter((line) => line.startsWith("new-session")),
      });
    } finally { await web.close(); }
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
}

test("one repository starts as before: no workspace, no worktree", async () => {
  await withForm(async (world) => {
    const { status, body } = await world.start({ cwds: [world.beta] });
    assert.equal(status, 200, JSON.stringify(body));
    const [row, ...others] = (await loadRegistry()).sessions;
    assert.equal(others.length, 0);
    assert.deepEqual([row!.id, row!.cwd, row!.group, row!.title, row!.additionalCwds, row!.workspaceCwd, row!.worktrees], [body.id, world.beta, "work", "New · beta", undefined, undefined, undefined]);
    assert.equal((await world.launches()).length, 1);
    assert.equal((await world.options()).repos[0], world.beta);
  });
});

test("a favorite starts its directories in order with its group and instructions, in directories only it names", async () => {
  await withForm(async (world) => {
    const [favorite] = (await saveSessionFavorite("both", [world.beta, world.alpha], undefined, "Keep both in step.")).favorites;
    const options = await world.options();
    assert.deepEqual(options.repos, []);
    assert.deepEqual(options.favorites, [{ id: favorite!.id, name: "both", cwds: [world.beta, world.alpha], instructions: true }]);
    const { status, body } = await world.start({ cwds: options.favorites[0].cwds, group: "both", favorite: favorite!.id });
    assert.equal(status, 200, JSON.stringify(body));
    const row = (await loadRegistry()).sessions[0]!;
    assert.deepEqual([row.cwd, row.additionalCwds, row.group, row.workspaceInstructions], [world.beta, [world.alpha], "both", "Keep both in step."]);
    assert.match(await readFile(join(row.workspaceCwd!, "AGENTS.md"), "utf8"), /## Workspace instructions\n\nKeep both in step\./);
    assert.match((await world.launches())[0]!, new RegExp(row.workspaceCwd!));
  }, []);
});

test("a worktree branch is made in every chosen repository, and only the source repositories are offered after it", async () => {
  await withForm(async (world) => {
    const { status, body } = await world.start({ cwds: [world.alpha, world.beta], branch: "topic" });
    assert.equal(status, 200, JSON.stringify(body));
    const row = (await loadRegistry()).sessions[0]!;
    assert.deepEqual(row.worktrees?.map((item) => [item.repoRoot, item.branch, item.role]), [[world.alpha, "topic", "primary"], [world.beta, "topic", "additional"]]);
    for (const repo of [world.alpha, world.beta]) assert.match(await git(repo, ["branch", "--list", "topic"]), /topic/);
    assert.deepEqual((await world.options()).repos, [world.alpha, world.beta]);
    assert.deepEqual((await loadRepoHistory()).repos.map((item) => item.cwd).sort(), [world.alpha, world.beta]);

    const single = await world.start({ cwds: [world.beta], branch: "solo" });
    assert.equal(single.status, 200, JSON.stringify(single.body));
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === single.body.id)!.additionalCwds, undefined);
  });
});

test("a branch that cannot be made names the repository and leaves nothing behind", async () => {
  await withForm(async (world) => {
    await git(world.beta, ["branch", "fix-timeout"]);
    const taken = await world.start({ cwds: [world.alpha, world.beta], branch: "fix-timeout" });
    assert.deepEqual([taken.status, taken.body], [409, { status: "rejected", error: `Branch already exists in ${world.beta}: fix-timeout` }]);
    const bad = await world.start({ cwds: [world.alpha], branch: "a..b" });
    assert.deepEqual([bad.status, bad.body.error], [409, "'a..b' is not a valid branch name"]);
    // The launch is the last step: its failure takes the worktrees, their branches and the row back.
    process.env.FAIL_LAUNCH = "yes";
    const failed = await world.start({ cwds: [world.alpha, world.beta], branch: "topic" });
    assert.equal(failed.status, 409);
    assert.match(failed.body.error, /^Pi did not start: no space for a pane/);
    assert.deepEqual((await loadRegistry()).sessions, []);
    assert.equal(await git(world.alpha, ["branch", "--list", "topic", "fix-timeout"]), "");
    assert.equal(await git(world.beta, ["branch", "--list", "topic"]), "");
    assert.equal((await git(world.alpha, ["worktree", "list"])).trim().split("\n").length, 1);
    const left = await readdir(worktreesDir(), { recursive: true }).catch(() => []);
    assert.deepEqual(left.filter((name) => /README/u.test(name)), []);
  });
});

test("a checkout that fails in the second repository takes both worktrees and branches back, and the same branch works after it", async () => {
  await withForm(async (world) => {
    const hook = join(world.beta, ".git", "hooks", "post-checkout");
    await mkdir(join(hook, ".."), { recursive: true });
    await writeFile(hook, "#!/bin/sh\necho hook says no >&2\nexit 1\n", { mode: 0o755 });
    const failed = await world.start({ cwds: [world.alpha, world.beta], branch: "topic" });
    assert.deepEqual([failed.status, failed.body.status], [409, "rejected"]);
    assert.match(failed.body.error, new RegExp(`^Cannot create worktree in ${world.beta}: [\\s\\S]*hook says no$`));
    for (const repo of [world.alpha, world.beta]) {
      assert.equal(await git(repo, ["branch", "--list", "topic"]), "");
      assert.equal((await git(repo, ["worktree", "list"])).trim().split("\n").length, 1);
    }
    assert.deepEqual([(await loadRegistry()).sessions, await world.launches()], [[], []]);
    await rm(hook);
    assert.equal((await world.start({ cwds: [world.alpha, world.beta], branch: "topic" })).status, 200);
  });
});

test("a checkout holds up no other start, a repeat joins it, and creates of one branch never undo each other", async () => {
  await withForm(async (world) => {
    const open = join(world.root, "open");
    // The checkout ends by itself after a while, so a start that waits for it fails here instead of hanging.
    for (const repo of [world.alpha, world.beta]) {
      const hook = join(repo, ".git", "hooks", "post-checkout");
      await mkdir(join(hook, ".."), { recursive: true });
      await writeFile(hook, `#!/bin/sh\ntouch ${JSON.stringify(join(world.root, "held"))}\nn=0\nwhile [ ! -e ${JSON.stringify(open)} ] && [ $n -lt 250 ]; do n=$((n+1)); sleep 0.02; done\n`, { mode: 0o755 });
    }
    const submissionId = randomUUID();
    const form = { submissionId, cwds: [world.alpha, world.beta], branch: "topic" };
    let answered = false;
    const first = world.start(form).finally(() => { answered = true; });
    const repeat = world.start(form);
    while (!(await readdir(world.root)).includes("held")) await new Promise((resolve) => setTimeout(resolve, 10));
    const crossed = world.start({ cwds: [world.beta, world.alpha], branch: "topic" });

    const other = await world.start({ cwds: [world.alpha] });
    assert.equal(other.status, 200, JSON.stringify(other.body));
    assert.equal(answered, false);
    assert.deepEqual((await loadRegistry()).sessions.map((row) => row.id), [other.body.id], "nothing is listed before its checkout ends");

    await writeFile(open, "");
    const created = await first;
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal((await repeat).body.id, created.body.id);
    assert.deepEqual((await crossed).body, { status: "rejected", error: `Branch already exists in ${world.beta}: topic` });
    const rows = (await loadRegistry()).sessions;
    assert.deepEqual(rows.map((row) => row.id), [other.body.id, created.body.id]);
    assert.deepEqual(rows[1]!.worktrees?.map((item) => item.repoRoot), [world.alpha, world.beta]);
    for (const item of rows[1]!.worktrees!) assert.equal((await git(item.path, ["branch", "--show-current"])).trim(), "topic");
    assert.equal((await world.launches()).length, 2);
  });
});

test("a favorite's instructions are the ones stored at the start, and a removed favorite is refused", async () => {
  await withForm(async (world) => {
    const [favorite] = (await saveSessionFavorite("both", [world.beta, world.alpha], undefined, "Old text.")).favorites;
    await updateSessionFavorite(favorite!.id, [world.alpha]);
    await renameSessionFavorite(favorite!.id, "renamed", undefined, "New text.");
    const cwds = [world.beta, world.alpha];
    assert.equal((await world.start({ cwds, favorite: favorite!.id })).status, 200);
    const row = (await loadRegistry()).sessions[0]!;
    assert.deepEqual([row.cwd, row.additionalCwds, row.workspaceInstructions], [world.beta, [world.alpha], "New text."]);
    await removeSessionFavorite(favorite!.id);
    const refused = await world.start({ cwds, favorite: favorite!.id });
    assert.deepEqual([refused.status, refused.body.error], [409, "This favorite no longer exists; choose again"]);
    assert.equal((await loadRegistry()).sessions.length, 1);
  });
});

test("a folder that is gone is listed last, marked missing, and refused", async () => {
  await withForm(async (world) => {
    await saveSessionFavorite("old", [world.alpha, join(world.root, "removed")]);
    const options = await world.options();
    assert.deepEqual(options.repos, [world.alpha, join(world.root, "gone")]);
    assert.deepEqual(options.missing.sort(), [join(world.root, "gone"), join(world.root, "removed")]);
    for (const cwds of [[join(world.root, "gone")], [world.alpha, join(world.root, "removed")]]) {
      const refused = await world.start({ cwds });
      assert.equal(refused.status, 409);
      assert.match(refused.body.error, /^Folder not available: /);
    }
    await writeFile(join(world.root, "file"), "");
    for (const path of ["file", "removed"]) {
      assert.match((await world.start({ cwds: [world.alpha, join(world.root, path)] })).body.error, /^Folder not available: /);
      assert.match((await world.post("/api/favorites", { name: path, cwds: [join(world.root, path)] })).body.error, /^Folder not available: /);
    }
    assert.equal((await loadSessionFavorites()).favorites.length, 1);
    assert.deepEqual(await world.launches(), []);
  }, ["gone", "alpha"]);
});

test("a chosen folder Hub did not know starts, can be saved, and joins the recent list; one in Hub's worktrees stays out of it", async () => {
  await withForm(async (world) => {
    assert.deepEqual((await world.options()).repos, []);
    const plain = join(world.root, "notes");
    await mkdir(plain);
    assert.equal((await world.start({ cwds: [plain] })).status, 200);
    assert.deepEqual((await world.options()).repos, [plain]);
    assert.deepEqual((await loadRepoHistory()).repos.map((item) => item.cwd), [plain]);
    assert.equal((await world.post("/api/favorites", { name: "all", cwds: [plain, world.beta] })).status, 200);
    const owned = join(worktreesDir(), "alpha", "left-over");
    await mkdir(owned, { recursive: true });
    assert.equal((await world.start({ cwds: [owned] })).status, 200);
    assert.deepEqual((await world.options()).repos, [plain]);
  }, []);
});

test("two spellings of one directory make one repository, as in the terminal", async () => {
  await withForm(async (world) => {
    await symlink(world.alpha, join(world.root, "link"));
    await saveSessionFavorite("twice", [world.alpha, join(world.root, "link")]);
    assert.equal((await world.start({ cwds: [world.alpha, join(world.root, "link")] })).status, 200);
    assert.equal((await loadRegistry()).sessions[0]!.additionalCwds, undefined);
  });
});

test("the form saves a favorite the terminal reads, and says why one is refused", async () => {
  await withForm(async (world) => {
    const saved = await world.post("/api/favorites", { name: "pair", cwds: [world.beta, world.alpha] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const stored = (await loadSessionFavorites()).favorites;
    assert.deepEqual(stored, [{ id: saved.body.favorite.id, name: "pair", cwds: [world.beta, world.alpha] }]);
    const again = await world.post("/api/favorites", { name: "pair", cwds: [world.beta] });
    assert.deepEqual([again.status, again.body.error], [409, 'A session favorite named "pair" already exists']);
  });
});

test("an unreadable favorites file is named and stops no start; the worktree switch follows the setting", async () => {
  await withForm(async (world) => {
    assert.equal((await world.options()).worktree, false);
    await setWorktreeDefault(true);
    await mkdir(join(world.root, "hub"), { recursive: true });
    await writeFile(sessionFavoritesPath(), '{"version":9}', "utf8");
    const options = await world.options();
    assert.deepEqual([options.worktree, options.favorites], [true, []]);
    assert.match(options.favoritesError, /Invalid session favorites store/);
    assert.equal((await world.start({ cwds: [world.alpha] })).status, 200);
  });
});
