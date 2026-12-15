import test from "node:test";
import assert from "node:assert/strict";
import { lstat, mkdir, readFile, readlink, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtemp } from "node:fs/promises";
import {
  allProjectCwds,
  dedupeBasenames,
  effectiveSessionCwd,
  ensureMultiRepoWorkspace,
  isMultiRepo,
  normalizeAdditionalCwds,
  projectStateCwd,
  removeMultiRepoWorkspace,
} from "../src/core/multi-repo.js";
import type { ManagedSession } from "../src/core/types.js";
import { managedSession } from "./helpers.js";

const session = (root: string, overrides: Partial<ManagedSession> = {}) =>
  managedSession("session-one", { title: "api", cwd: join(root, "api"), tmuxSession: "pi-agent-hub-session", status: "starting", ...overrides });

test("dedupeBasenames appends stable numeric suffixes", () => {
  assert.deepEqual(dedupeBasenames(["/a/src", "/b/src", "/c/api", "/d/src"]), ["src", "src-1", "api", "src-2"]);
});

test("normalizeAdditionalCwds removes blanks, duplicates, and primary", () => {
  const primary = "/repo/api";
  assert.deepEqual(normalizeAdditionalCwds(primary, ["", " /repo/api ", "/repo/web", "'/repo/web'", '"/repo/shared"']), [
    resolve("/repo/web"),
    resolve("/repo/shared"),
  ]);
});

test("effective cwd separates runtime workspace from primary project state", () => {
  const single = session("/tmp/root");
  assert.equal(isMultiRepo(single), false);
  assert.equal(effectiveSessionCwd(single), single.cwd);
  assert.equal(projectStateCwd(single), single.cwd);

  const multi = { ...single, additionalCwds: ["/tmp/web"], workspaceCwd: "/tmp/workspace" };
  assert.equal(isMultiRepo(multi), true);
  assert.equal(effectiveSessionCwd(multi), "/tmp/workspace");
  assert.equal(projectStateCwd(multi), single.cwd);
  assert.deepEqual(allProjectCwds(multi), [single.cwd, "/tmp/web"]);
});

test("ensureMultiRepoWorkspace creates repo symlinks and primary .pi link", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  const web = join(root, "web");
  const duplicateName = join(root, "nested", "web");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });
  await mkdir(duplicateName, { recursive: true });
  const original = session(root, { additionalCwds: [web, duplicateName] });

  const ensured = await ensureMultiRepoWorkspace(original, { PI_AGENT_HUB_DIR: state });

  assert.equal(ensured.workspaceCwd, join(state, "workspaces", original.id));
  assert.equal(effectiveSessionCwd(ensured), ensured.workspaceCwd);
  for (const name of ["api", "web", "web-1", ".pi"]) {
    assert.equal((await lstat(join(ensured.workspaceCwd!, name))).isSymbolicLink(), true, name);
  }
  assert.equal(resolve(await readlink(join(ensured.workspaceCwd!, "api"))), api);
  assert.equal(resolve(await readlink(join(ensured.workspaceCwd!, "web"))), web);
  assert.equal(resolve(await readlink(join(ensured.workspaceCwd!, "web-1"))), duplicateName);
  assert.equal(resolve(await readlink(join(ensured.workspaceCwd!, ".pi"))), join(api, ".pi"));

  await writeFile(join(ensured.workspaceCwd!, "stale"), "remove me", "utf8");
  await ensureMultiRepoWorkspace(ensured, { PI_AGENT_HUB_DIR: state });
  await assert.rejects(lstat(join(ensured.workspaceCwd!, "stale")), /ENOENT/);
});

test("ensureMultiRepoWorkspace creates workspace AGENTS.md from each repo context file", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  const web = join(root, "web");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });
  await writeFile(join(api, "AGENTS.md"), "API instructions\n", "utf8");
  await writeFile(join(web, "CLAUDE.md"), "WEB instructions\n", "utf8");

  const ensured = await ensureMultiRepoWorkspace(session(root, { additionalCwds: [web] }), { PI_AGENT_HUB_DIR: state });

  const context = await readFile(join(ensured.workspaceCwd!, "AGENTS.md"), "utf8");
  assert.match(context, /Multi-repo workspace instructions/);
  assert.match(
    context,
    /Store repository-specific state, including `agent-work\/`, inside that repository's workspace link—not at this workspace root\./,
  );
  assert.match(context, /Repository: api/);
  assert.match(context, new RegExp(escapeRegExp(join(api, "AGENTS.md"))));
  assert.match(context, /API instructions/);
  assert.match(context, /Repository: web/);
  assert.match(context, new RegExp(escapeRegExp(join(web, "CLAUDE.md"))));
  assert.match(context, /WEB instructions/);
});

test("ensureMultiRepoWorkspace prefers AGENTS.md over CLAUDE.md when both exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  const web = join(root, "web");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });
  await writeFile(join(api, "AGENTS.md"), "API agents instructions\n", "utf8");
  await writeFile(join(api, "CLAUDE.md"), "API claude instructions\n", "utf8");

  const ensured = await ensureMultiRepoWorkspace(session(root, { additionalCwds: [web] }), { PI_AGENT_HUB_DIR: state });

  const context = await readFile(join(ensured.workspaceCwd!, "AGENTS.md"), "utf8");
  assert.match(context, new RegExp(escapeRegExp(join(api, "AGENTS.md"))));
  assert.match(context, /API agents instructions/);
  assert.doesNotMatch(context, /API claude instructions/);
});

test("ensureMultiRepoWorkspace skips generated AGENTS.md when no repo context files exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  const web = join(root, "web");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });

  const ensured = await ensureMultiRepoWorkspace(session(root, { additionalCwds: [web] }), { PI_AGENT_HUB_DIR: state });

  await assert.rejects(readFile(join(ensured.workspaceCwd!, "AGENTS.md"), "utf8"), /ENOENT/);
});

test("ensureMultiRepoWorkspace links worktree sessions to source repo .pi", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "worktrees", "api");
  const web = join(root, "worktrees", "web");
  const apiRoot = join(root, "source", "api");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });
  await mkdir(apiRoot, { recursive: true });
  await writeFile(join(api, "AGENTS.md"), "API worktree instructions\n", "utf8");
  await writeFile(join(web, "AGENTS.md"), "WEB worktree instructions\n", "utf8");
  const original = session(root, {
    cwd: api,
    additionalCwds: [web],
    worktreeOwnedByHub: true,
    worktrees: [
      { path: api, repoRoot: apiRoot, branch: "feature/multi", baseBranch: "main", role: "primary" },
      { path: web, repoRoot: join(root, "source", "web"), branch: "feature/multi", baseBranch: "main", role: "additional" },
    ],
  });

  const ensured = await ensureMultiRepoWorkspace(original, { PI_AGENT_HUB_DIR: state });

  assert.equal(resolve(await readlink(join(ensured.workspaceCwd!, ".pi"))), join(apiRoot, ".pi"));
  await assert.rejects(lstat(join(api, ".pi")), /ENOENT/);
  const context = await readFile(join(ensured.workspaceCwd!, "AGENTS.md"), "utf8");
  assert.match(context, /Hub-owned Git worktree/);
  assert.match(context, new RegExp(`Primary worktree: ${escapeRegExp(api)}`));
  assert.match(context, new RegExp(`Original repository: ${escapeRegExp(apiRoot)}`));
  assert.match(context, new RegExp(`Additional worktree: ${escapeRegExp(web)}`));
  assert.match(context, new RegExp(`Original repository: ${escapeRegExp(join(root, "source", "web"))}`));
  assert.match(context, /API worktree instructions/);
  assert.match(context, /WEB worktree instructions/);
});

test("ensureMultiRepoWorkspace dedupes canonical paths and degrades duplicate-only extras to single repo", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  await mkdir(api, { recursive: true });
  const ensured = await ensureMultiRepoWorkspace(session(root, { additionalCwds: [api] }), { PI_AGENT_HUB_DIR: state });

  assert.equal(ensured.additionalCwds, undefined);
  assert.equal(ensured.workspaceCwd, undefined);
  assert.equal(effectiveSessionCwd(ensured), api);
  assert.equal(await realpath(api), await realpath(ensured.cwd));
});

test("ensureMultiRepoWorkspace fails missing or non-directory paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  await mkdir(api, { recursive: true });

  await assert.rejects(
    () => ensureMultiRepoWorkspace(session(root, { additionalCwds: [join(root, "missing")] }), { PI_AGENT_HUB_DIR: state }),
    /Project path does not exist/,
  );

  const file = join(root, "file.txt");
  await writeFile(file, "not a dir", "utf8");
  await assert.rejects(
    () => ensureMultiRepoWorkspace(session(root, { additionalCwds: [file] }), { PI_AGENT_HUB_DIR: state }),
    /Project path is not a directory/,
  );
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("removeMultiRepoWorkspace removes only the owned workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-multi-"));
  const state = join(root, "state");
  const api = join(root, "api");
  const web = join(root, "web");
  await mkdir(api, { recursive: true });
  await mkdir(web, { recursive: true });
  const ensured = await ensureMultiRepoWorkspace(session(root, { additionalCwds: [web] }), { PI_AGENT_HUB_DIR: state });

  await removeMultiRepoWorkspace({ ...ensured, workspaceCwd: undefined }, { PI_AGENT_HUB_DIR: state });

  await assert.rejects(lstat(ensured.workspaceCwd!), /ENOENT/);
  assert.equal((await lstat(api)).isDirectory(), true);
  await assert.rejects(
    () => removeMultiRepoWorkspace({ ...ensured, workspaceCwd: api }, { PI_AGENT_HUB_DIR: state }),
    /Refusing to remove non-owned workspace/,
  );
});
