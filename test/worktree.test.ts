import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import assert from "node:assert/strict";
import { discardWorktreeSession, finishWorktreeSession } from "../src/app/worktree-session.js";
import { createOwnedWorktrees, finishOwnedWorktrees, branchSlug, PartialWorktreeFailure } from "../src/core/worktree.js";
import { createSessionRecord, loadRegistry, updateRegistry } from "../src/core/registry.js";
import { heartbeatPath, registryPath, worktreesDir } from "../src/core/paths.js";
import type { ManagedSession } from "../src/core/types.js";
import { createRepo as createGitRepo, git, overrideEnv, pathWith, fakeBin } from "./helpers.js";

const execFileAsync = promisify(execFile);

async function tempEnv() {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-worktree-"));
  return { root, env: { PI_CODING_AGENT_DIR: join(root, "agent"), PI_AGENT_HUB_DIR: join(root, "hub") } };
}

async function tempRepo() {
  const { root, env } = await tempEnv();
  return { repo: await createRepo(root, "repo"), env };
}

const createRepo = (root: string, name: string) => createGitRepo(root, name, "base\n");

test("branchSlug keeps readable filesystem-safe names", () => {
  assert.equal(branchSlug("feature/work tree"), "feature-work-tree");
});

test("createOwnedWorktrees creates a hub-owned Git worktree", async () => {
  const { repo, env } = await tempRepo();

  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "1234567890abcdef", branch: "feature/worktree", env })).primary;

  assert.equal(created.worktreeRepoRoot, await realpath(repo));
  assert.equal(created.worktreeBaseBranch, "main");
  assert.equal(created.worktreeBranch, "feature/worktree");
  assert.equal(created.worktreeOwnedByHub, true);
  assert.match(created.worktreePath, new RegExp(`${worktreesDir(env).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.+1234567890ab-feature-worktree`));
  assert.equal((await git(created.worktreePath, ["branch", "--show-current"])).trim(), "feature/worktree");
});

test("createOwnedWorktrees creates hub-owned Git worktrees for multiple repos", async () => {
  const { root, env } = await tempEnv();
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");

  const created = await createOwnedWorktrees({ cwds: [api, web], sessionId: "multi-session", branch: "feature/multi", env });

  assert.equal(created.cwd, created.primary.worktreePath);
  assert.deepEqual(created.additionalCwds, [created.worktrees[1]!.path]);
  assert.deepEqual(created.worktrees.map((worktree) => worktree.role), ["primary", "additional"]);
  assert.deepEqual(created.worktrees.map((worktree) => worktree.repoRoot), [await realpath(api), await realpath(web)]);
  assert.equal((await git(created.worktrees[0]!.path, ["branch", "--show-current"])).trim(), "feature/multi");
  assert.equal((await git(created.worktrees[1]!.path, ["branch", "--show-current"])).trim(), "feature/multi");
});

test("createOwnedWorktrees preflights existing branches before creating any worktree", async () => {
  const { root, env } = await tempEnv();
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");
  await git(web, ["branch", "feature/existing"]);

  await assert.rejects(
    createOwnedWorktrees({ cwds: [api, web], sessionId: "rollback-session", branch: "feature/existing", env }),
    /Branch already exists/,
  );

  await assert.rejects(lstat(worktreesDir(env)), /ENOENT/);
  assert.equal((await git(api, ["branch", "--list", "feature/existing"])).trim(), "");
});

test("createOwnedWorktrees rejects invalid branch names before creating a path", async () => {
  const { repo, env } = await tempRepo();

  await assert.rejects(
    createOwnedWorktrees({ cwds: [repo], sessionId: "bad-branch", branch: "bad branch", env }),
    /is not a valid branch name|invalid|fatal/i,
  );
  await assert.rejects(lstat(worktreesDir(env)), /ENOENT/);
});

test("finishOwnedWorktrees merges a clean worktree and removes it", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "finish-session", branch: "feature/done", env })).primary;
  await writeFile(join(created.worktreePath, "feature.txt"), "done\n", "utf8");
  await git(created.worktreePath, ["add", "feature.txt"]);
  await git(created.worktreePath, ["commit", "-m", "feature"]);
  await mkdir(join(repo, ".pi"));
  await writeFile(join(repo, ".pi", "skills.json"), "{}\n", "utf8");
  const session = worktreeSession(created);

  const finished = await finishOwnedWorktrees({ session, env });

  assert.deepEqual(finished.evidence, [{
    worktree: { path: created.worktreePath, repoRoot: created.worktreeRepoRoot, branch: "feature/done", baseBranch: "main", role: "primary" },
    merged: true,
    removed: true,
    branchDeleted: true,
  }]);
  assert.equal(await readFile(join(repo, "feature.txt"), "utf8"), "done\n");
  await assert.rejects(lstat(created.worktreePath), /ENOENT/);
  assert.equal((await git(repo, ["branch", "--list", "feature/done"])).trim(), "");
});

test("discardWorktreeSession removes a clean worktree branch without merging", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "discard-session", branch: "feature/discard", env })).primary;
  await writeFile(join(created.worktreePath, "discard.txt"), "discard\n", "utf8");
  await git(created.worktreePath, ["add", "discard.txt"]);
  await git(created.worktreePath, ["commit", "-m", "discard"]);
  const session = { ...worktreeSession(created), id: "discard", tmuxSession: "pi-agent-hub-discard" };
  await updateRegistry(() => ({ version: 1, sessions: [session] }), registryPath(env));

  const discarded = await discardWorktreeSession(session.id, { env });

  assert.equal(discarded.id, session.id);
  await assert.rejects(readFile(join(repo, "discard.txt"), "utf8"), /ENOENT/);
  await assert.rejects(lstat(created.worktreePath), /ENOENT/);
  assert.equal((await git(repo, ["branch", "--list", "feature/discard"])).trim(), "");
  const retained = (await loadRegistry(registryPath(env))).sessions[0]!;
  assert.equal(retained.id, session.id);
  assert.equal(retained.bucket, "archived");
  assert.equal(retained.worktreeLifecycle?.repositories?.[0]?.outcome, "discarded");
  assert.equal(retained.worktreeLifecycle?.repositories?.[0]?.state, "cleaned");
});

test("finishWorktreeSession merges and removes all multi-repo worktrees", async () => {
  const { root, env } = await tempEnv();
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");
  const created = await createOwnedWorktrees({ cwds: [api, web], sessionId: "finish-multi-session", branch: "feature/multi-finish", env });
  await writeFile(join(created.worktrees[0]!.path, "api.txt"), "api\n", "utf8");
  await git(created.worktrees[0]!.path, ["add", "api.txt"]);
  await git(created.worktrees[0]!.path, ["commit", "-m", "api"]);
  await writeFile(join(created.worktrees[1]!.path, "web.txt"), "web\n", "utf8");
  await git(created.worktrees[1]!.path, ["add", "web.txt"]);
  await git(created.worktrees[1]!.path, ["commit", "-m", "web"]);
  const session = { ...multiWorktreeSession(created), id: "finish-multi", tmuxSession: "pi-agent-hub-finish-multi" };
  await updateRegistry(() => ({ version: 1, sessions: [session] }), registryPath(env));

  const finished = await finishWorktreeSession(session.id, { env });

  assert.equal(finished.count, 2);
  assert.equal(await readFile(join(api, "api.txt"), "utf8"), "api\n");
  assert.equal(await readFile(join(web, "web.txt"), "utf8"), "web\n");
  await assert.rejects(lstat(created.worktrees[0]!.path), /ENOENT/);
  await assert.rejects(lstat(created.worktrees[1]!.path), /ENOENT/);
  const retained = (await loadRegistry(registryPath(env))).sessions[0]!;
  assert.equal(retained.id, session.id);
  assert.equal(retained.bucket, "archived");
  assert.ok(retained.worktreeLifecycle?.repositories?.every((item) => item.outcome === "merged" && item.state === "cleaned"));
});

test("discardWorktreeSession removes all multi-repo worktrees without merging", async () => {
  const { root, env } = await tempEnv();
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");
  const created = await createOwnedWorktrees({ cwds: [api, web], sessionId: "discard-multi-session", branch: "feature/multi-discard", env });
  await writeFile(join(created.worktrees[0]!.path, "api.txt"), "api\n", "utf8");
  await git(created.worktrees[0]!.path, ["add", "api.txt"]);
  await git(created.worktrees[0]!.path, ["commit", "-m", "api"]);
  await writeFile(join(created.worktrees[1]!.path, "web.txt"), "web\n", "utf8");
  await git(created.worktrees[1]!.path, ["add", "web.txt"]);
  await git(created.worktrees[1]!.path, ["commit", "-m", "web"]);
  const session = { ...multiWorktreeSession(created), id: "discard-multi", tmuxSession: "pi-agent-hub-discard-multi" };
  await updateRegistry(() => ({ version: 1, sessions: [session] }), registryPath(env));

  const discarded = await discardWorktreeSession(session.id, { env });

  assert.equal(discarded.count, 2);
  await assert.rejects(readFile(join(api, "api.txt"), "utf8"), /ENOENT/);
  await assert.rejects(readFile(join(web, "web.txt"), "utf8"), /ENOENT/);
  await assert.rejects(lstat(created.worktrees[0]!.path), /ENOENT/);
  await assert.rejects(lstat(created.worktrees[1]!.path), /ENOENT/);
  const retained = (await loadRegistry(registryPath(env))).sessions[0]!;
  assert.equal(retained.id, session.id);
  assert.equal(retained.bucket, "archived");
  assert.ok(retained.worktreeLifecycle?.repositories?.every((item) => item.outcome === "discarded" && item.state === "cleaned"));
});

test("partial worktree recovery updates the latest surviving registry row", async () => {
  const { root, env } = await tempEnv();
  const api = await createRepo(root, "partial-api");
  const web = await createRepo(root, "partial-web");
  const db = await createRepo(root, "partial-db");
  const created = await createOwnedWorktrees({ cwds: [api, web, db], sessionId: "partial", branch: "feature/partial", env });
  const session = { ...multiWorktreeSession(created), id: "partial", tmuxSession: "pi-agent-hub-partial", title: "captured" };
  const unrelated = createSessionRecord({ cwd: "/tmp/unrelated", now: 1 });
  const path = registryPath(env);
  await updateRegistry(() => ({ version: 1, sessions: [session, unrelated] }), path);

  const updater = join(root, "update-registry.mjs");
  const realGit = (await execFileAsync("which", ["git"], { encoding: "utf8" })).stdout.trim();
  await writeFile(updater, `import { updateRegistry } from ${JSON.stringify(new URL("../src/core/registry.js", import.meta.url).href)};\nconst path = process.argv[2];\nawait updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => item.id === "partial" ? { ...item, title: "latest", status: "running" } : item) }), path);\n`, "utf8");
  const bin = await fakeBin(root, { git: `#!/bin/sh\nif [ "$1" = "worktree" ] && [ "$2" = "remove" ] && [ "$3" = ${JSON.stringify(created.worktrees[2]!.path)} ]; then\n  node ${JSON.stringify(updater)} ${JSON.stringify(path)}\n  exit 1\nfi\nexec ${JSON.stringify(realGit)} "$@"\n` });
  const restore = overrideEnv({ PATH: pathWith(bin) });
  try {
    let caught: unknown;
    try {
      await discardWorktreeSession(session.id, { env });
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof PartialWorktreeFailure);
    assert.match(caught.message, /discard worktree session partial: Remove failed/);
    assert.equal(caught.finished.length, 1);
    assert.equal(caught.remaining.length, 2);
  } finally {
    restore();
  }

  const latest = await loadRegistry(path);
  const recovered = latest.sessions.find((item) => item.id === session.id)!;
  assert.equal(recovered.title, "latest");
  assert.equal(recovered.status, "running");
  assert.equal(recovered.worktrees?.length, 2);
  assert.deepEqual(recovered.worktreeLifecycle?.repositories?.map((item) => item.state), ["active", "cleaned", "cleanup-pending"]);
  assert.deepEqual(latest.sessions.map((item) => item.id), [session.id, unrelated.id]);

  await discardWorktreeSession(session.id, { env });
  const archived = (await loadRegistry(path)).sessions.find((item) => item.id === session.id)!;
  assert.equal(archived.bucket, "archived");
  assert.deepEqual(new Set([archived.cwd, ...(archived.additionalCwds ?? [])]), new Set([await realpath(api), await realpath(web), await realpath(db)]));
  assert.equal(archived.worktreeLifecycle?.repositories?.length, 3);
  assert.ok(archived.worktreeLifecycle?.repositories?.every((item) => item.state === "cleaned" && item.outcome === "discarded"));
});

test("finishWorktreeSession does not kill tmux when base repo is dirty", async () => {
  const { repo, env } = await tempRepo();
  const { root: tmuxRoot } = await tempEnv();
  const log = join(tmuxRoot, "tmux.log");
  const bin = await fakeBin(tmuxRoot, { tmux: `#!/bin/sh\necho "$1 $2 $3" >> ${JSON.stringify(log)}\n[ "$1" = "has-session" ] && exit 0\nexit 0\n` });
  const restore = overrideEnv({ PATH: pathWith(bin) });
  try {
    const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "dirty-base-session", branch: "feature/base-dirty", env })).primary;
    await writeFile(join(repo, "base-dirty.txt"), "dirty\n", "utf8");
    const session = { ...worktreeSession(created), id: "dirty-base", tmuxSession: "pi-agent-hub-dirty-base" };
    await updateRegistry(() => ({ version: 1, sessions: [session] }), registryPath(env));

    await assert.rejects(finishWorktreeSession(session.id, { env }), /Base repo has uncommitted changes/);

    const tmuxLog = await readFile(log, "utf8").catch(() => "");
    assert.doesNotMatch(tmuxLog, /kill-session/);
  } finally {
    restore();
  }
});

test("closeout does not overwrite a concurrent restart with stopped", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "restart-race", branch: "feature/restart-race", env })).primary;
  const session = { ...worktreeSession(created), id: "restart-race", tmuxSession: "pi-agent-hub-restart-race", status: "idle" as const };
  const path = registryPath(env);
  await updateRegistry(() => ({ version: 1, sessions: [session] }), path);

  const { root } = await tempEnv();
  const updater = join(root, "bin", "restart.mjs");
  const count = join(root, "bin", "tmux-count");
  await mkdir(join(root, "bin"));
  await writeFile(updater, `import { updateRegistry } from ${JSON.stringify(new URL("../src/core/registry.js", import.meta.url).href)};\nawait updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => item.id === "restart-race" ? { ...item, status: "starting", updatedAt: item.updatedAt + 1 } : item) }), ${JSON.stringify(path)});\n`, "utf8");
  const bin = await fakeBin(root, { tmux: `#!/bin/sh\nif [ "$1" = "has-session" ]; then\n  echo x >> ${JSON.stringify(count)}\n  if [ "$(wc -l < ${JSON.stringify(count)})" -eq 3 ]; then node ${JSON.stringify(updater)}; fi\n  exit 1\nfi\nexit 0\n` });
  const restore = overrideEnv({ PATH: pathWith(bin) });
  try {
    await assert.rejects(discardWorktreeSession(session.id, { env }), /restarted during closeout/);
  } finally {
    restore();
  }
  const retained = (await loadRegistry(path)).sessions[0]!;
  assert.equal(retained.status, "starting");
  assert.equal(retained.worktreeLifecycle?.repositories?.[0]?.state, "cleaned");
});

test("closeout preserves harmless concurrent title group and version updates", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "metadata-race", branch: "feature/metadata-race", env })).primary;
  const session = { ...worktreeSession(created), id: "metadata-race", tmuxSession: "pi-agent-hub-metadata-race", status: "idle" as const, title: "before", group: "default" };
  const path = registryPath(env);
  await updateRegistry(() => ({ version: 1, sessions: [session] }), path);

  const { root } = await tempEnv();
  const updater = join(root, "bin", "update-metadata.mjs");
  const count = join(root, "bin", "tmux-count");
  await mkdir(join(root, "bin"));
  await writeFile(updater, `import { updateRegistry } from ${JSON.stringify(new URL("../src/core/registry.js", import.meta.url).href)};\nawait updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => item.id === "metadata-race" ? { ...item, title: "latest", group: "agents", updatedAt: item.updatedAt + 10 } : item) }), ${JSON.stringify(path)});\n`, "utf8");
  const bin = await fakeBin(root, { tmux: `#!/bin/sh\nif [ "$1" = "has-session" ]; then\n  echo x >> ${JSON.stringify(count)}\n  if [ "$(wc -l < ${JSON.stringify(count)})" -eq 3 ]; then node ${JSON.stringify(updater)}; fi\n  exit 1\nfi\nexit 0\n` });
  const restore = overrideEnv({ PATH: pathWith(bin) });
  try {
    await discardWorktreeSession(session.id, { env });
  } finally {
    restore();
  }
  const retained = (await loadRegistry(path)).sessions[0]!;
  assert.equal(retained.status, "stopped");
  assert.equal(retained.bucket, "archived");
  assert.equal(retained.title, "latest");
  assert.equal(retained.group, "agents");
});

test("finishWorktreeSession removes parent, subagent rows, and heartbeats after merge", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "app-finish-session", branch: "feature/app", env })).primary;
  await writeFile(join(created.worktreePath, "app.txt"), "app\n", "utf8");
  await git(created.worktreePath, ["add", "app.txt"]);
  await git(created.worktreePath, ["commit", "-m", "app"]);
  const parent = { ...worktreeSession(created), id: "parent", tmuxSession: "pi-agent-hub-parent" };
  const child = {
    ...createSessionRecord({ cwd: created.worktreePath, now: 2 }),
    id: "child",
    tmuxSession: "pi-agent-hub-child",
    kind: "subagent" as const,
    parentId: parent.id,
    agentName: "smoke",
  };
  await updateRegistry(() => ({ version: 1, sessions: [parent, child] }), registryPath(env));
  await mkdir(join(env.PI_AGENT_HUB_DIR, "heartbeats"), { recursive: true });
  await writeFile(heartbeatPath(parent.id, env), JSON.stringify({ ok: true }), "utf8");
  await writeFile(heartbeatPath(child.id, env), JSON.stringify({ ok: true }), "utf8");

  const finished = await finishWorktreeSession(parent.id, { env });

  assert.equal(finished.id, parent.id);
  assert.equal(await readFile(join(repo, "app.txt"), "utf8"), "app\n");
  const retained = (await loadRegistry(registryPath(env))).sessions;
  assert.equal(retained.length, 1);
  assert.equal(retained[0]?.id, parent.id);
  assert.equal(retained[0]?.bucket, "archived");
  assert.equal(await realpath(retained[0]!.cwd), await realpath(repo));
  assert.equal(retained[0]?.worktreeLifecycle?.repositories?.[0]?.outcome, "merged");
  await assert.rejects(readFile(heartbeatPath(parent.id, env), "utf8"), /ENOENT/);
  await assert.rejects(readFile(heartbeatPath(child.id, env), "utf8"), /ENOENT/);
});

test("finishOwnedWorktrees blocks dirty worktrees and keeps files", async () => {
  const { repo, env } = await tempRepo();
  const created = (await createOwnedWorktrees({ cwds: [repo], sessionId: "dirty-session", branch: "feature/dirty", env })).primary;
  await writeFile(join(created.worktreePath, "dirty.txt"), "dirty\n", "utf8");

  await assert.rejects(
    finishOwnedWorktrees({ session: worktreeSession(created), env }),
    /Worktree has uncommitted changes/,
  );
  assert.equal(await readFile(join(created.worktreePath, "dirty.txt"), "utf8"), "dirty\n");
  assert.equal((await git(repo, ["branch", "--show-current"])).trim(), "main");
});

function multiWorktreeSession(created: Awaited<ReturnType<typeof createOwnedWorktrees>>): ManagedSession {
  return {
    id: "session",
    title: "session",
    cwd: created.cwd,
    additionalCwds: created.additionalCwds,
    group: "default",
    tmuxSession: "pi-agent-hub-session",
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
    worktreeOwnedByHub: true,
    worktrees: created.worktrees,
  };
}

function worktreeSession(created: Awaited<ReturnType<typeof createOwnedWorktrees>>["primary"]): ManagedSession {
  return {
    id: "session",
    title: "session",
    cwd: created.worktreePath,
    group: "default",
    tmuxSession: "pi-agent-hub-session",
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
    worktreePath: created.worktreePath,
    worktreeRepoRoot: created.worktreeRepoRoot,
    worktreeBranch: created.worktreeBranch,
    worktreeBaseBranch: created.worktreeBaseBranch,
    worktreeOwnedByHub: true,
  };
}

test("a branch shorthand is refused, and the branch it stands for survives", async () => {
  const { repo, env } = await tempRepo();
  await git(repo, ["checkout", "-qb", "feature"]);
  await git(repo, ["checkout", "-q", "main"]);
  for (const branch of ["@{-1}", " @{-1} "]) await assert.rejects(createOwnedWorktrees({ cwds: [repo], sessionId: "s1", branch, env }), /Not a new branch name: @\{-1\}/);
  assert.match(await git(repo, ["branch"]), /feature/);
});
