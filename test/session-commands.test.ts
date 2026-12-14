import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import { heartbeatPath } from "../src/core/paths.js";
import { nameCommandPath } from "../src/core/name-command.js";
import { PRIMARY_CWD_ENV, SUBAGENT_PROMPT_APPEND_ENV, WORKTREE_GUIDANCE_ENV } from "../src/core/names.js";
import {
  addManagedSession,
  forkManagedSession,
  managedPiCommand,
  restartManagedSession,
  restartManagedSessionFresh,
  startManagedSession,
  stopManagedSession,
} from "../src/app/session-lifecycle.js";
import { renameManagedSession, syncManagedSessionStatusBars } from "../src/app/session-commands.js";
import { configureManagedSessionStatusBar, type TmuxExec } from "../src/core/tmux.js";
import { loadManagedSessionTheme } from "../src/tui/theme.js";
import type { ManagedSession } from "../src/core/types.js";
import piAgentHubExtension from "../src/extension/index.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync("git", args, { cwd, encoding: "utf8" });
  return result.stdout;
}

async function createRepo(root: string, name: string): Promise<string> {
  const repo = join(root, name);
  await git(root, ["init", repo]);
  await git(repo, ["config", "user.email", "test@example.com"]);
  await git(repo, ["config", "user.name", "Test User"]);
  await writeFile(join(repo, "README.md"), `${name}\n`, "utf8");
  await git(repo, ["add", "README.md"]);
  await git(repo, ["commit", "-m", "initial"]);
  await git(repo, ["branch", "-M", "main"]);
  return repo;
}

/**
 * Runs a managed launch command under `sh` with stub `pi` and `tmux` on PATH. With `input`, the wrapper's key prompt
 * must appear while the process still runs; only then is `input` written, so the test proves the wrapper waited.
 */
async function runManagedCommand(command: string, options: { pi?: string; input?: string; env?: Record<string, string> } = {}): Promise<{ code: number | null; stdout: string; stderr: string; tmux: string[]; piRan: string[]; waitedForKey: boolean }> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-command-"));
  const bin = join(root, "bin");
  const piLog = join(root, "pi.log");
  const tmuxLog = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "pi"), `#!/bin/sh\nprintf '%s\\n' "$MARK" "$@" > ${JSON.stringify(piLog)}\n${options.pi ?? "exit 0"}\n`, "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(tmuxLog)}\n`, "utf8");
  await chmod(join(bin, "pi"), 0o755);
  await chmod(join(bin, "tmux"), 0o755);
  try {
    const child = spawn("/bin/sh", ["-c", command], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, TMUX_PANE: "%7", ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let exited = false;
    let waitedForKey = false;
    const closed = new Promise<number | null>((resolve, reject) => {
      // Only a hang reaches this timeout.
      const timer = setTimeout(() => { child.kill(); reject(new Error("managed command did not exit")); }, 5_000);
      child.on("close", (value) => { exited = true; clearTimeout(timer); resolve(value); });
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      if (options.input !== undefined && !waitedForKey && /Press Enter to close\./.test(Buffer.concat(stdout).toString("utf8"))) {
        // The prompt is printed right before `read`; a wrapper that did not wait would already be exiting.
        setTimeout(() => { waitedForKey = !exited; child.stdin.end(options.input); }, 100);
      }
    });
    if (options.input === undefined) child.stdin.end();
    const code = await closed;
    const read = async (path: string) => (await readFile(path, "utf8").catch(() => "")).split("\n").filter(Boolean);
    return { code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8"), tmux: await read(tmuxLog), piRan: await read(piLog), waitedForKey };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("managedPiCommand runs Pi under a POSIX sh wrapper and closes at once on a clean exit", async () => {
  const command = managedPiCommand({ piArgs: ["--extension", "/tmp/ext path/index.js"] });
  assert.match(command, /^\/bin\/sh -c '/);
  const result = await runManagedCommand(command);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.piRan, ["--extension", "/tmp/ext path/index.js"]);
  assert.deepEqual(result.tmux, []);
  assert.equal(result.stdout, "");
});

test("managedPiCommand keeps the pane and records the status when Pi exits non-zero", async () => {
  for (const prelude of [undefined, "export MARK=ok"]) {
    const command = managedPiCommand({ shell: "/bin/sh", prelude, piArgs: ["--help"] });
    const result = await runManagedCommand(command, { pi: "exit 3", input: "\n" });
    assert.equal(result.waitedForKey, true, "the wrapper waits for a key");
    assert.equal(result.code, 3, result.stderr);
    assert.deepEqual(result.tmux, ["set-option -t %7 @pi_hub_exit 3"]);
    if (!prelude) assert.doesNotMatch(command, /\n/, "without a prelude the launch is one line");
    assert.match(result.stdout, /Pi exited with status 3\. Press Enter to close\./);
    assert.deepEqual(result.piRan, prelude ? ["ok", "--help"] : ["--help"]);
  }
});

test("managedPiCommand runs the prelude in the login shell and gates Pi on its status", async () => {
  const command = managedPiCommand({ shell: "/bin/zsh", prelude: "echo setup", piArgs: ["--help"] });
  assert.match(command, / '\/bin\/zsh' -lc '/);
  const quoted = await runManagedCommand(managedPiCommand({ shell: "/bin/sh", prelude: "export MARK='setup ok'", piArgs: ["--resume", "/tmp/it's saved.jsonl"] }));
  assert.equal(quoted.code, 0, quoted.stderr);
  assert.deepEqual(quoted.piRan, ["setup ok", "--resume", "/tmp/it's saved.jsonl"]);

  const failed = await runManagedCommand(managedPiCommand({ shell: "/bin/sh", prelude: "echo broken prelude; exit 5", piArgs: ["--help"] }), { input: "\n" });
  assert.equal(failed.code, 5, failed.stderr);
  assert.deepEqual(failed.piRan, [], "Pi does not start after a failing prelude");
  assert.deepEqual(failed.tmux, ["set-option -t %7 @pi_hub_exit 5"]);
  assert.match(failed.stdout, /broken prelude[\s\S]*Pi exited with status 5/);
});

test("managedPiCommand treats whitespace-only prelude as unset", () => {
  assert.equal(managedPiCommand({ prelude: "   ", piArgs: ["--help"] }), managedPiCommand({ piArgs: ["--help"] }));
  assert.doesNotMatch(managedPiCommand({ prelude: "   ", piArgs: ["--help"] }), / -lc /);
});

test("renameManagedSession sets the native name without typing into Pi or mutating the cached title", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-rename-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const oldSessionId = process.env.PI_AGENT_HUB_SESSION_ID;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PI_AGENT_HUB_SESSION_ID = "api";
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  let nativeName = "api";
  const ctx = { cwd: root, hasUI: false, sessionManager: { getSessionId: () => "conversation-api" } };
  try {
    const managed: ManagedSession = { id: "api", title: "api", cwd: "/tmp/api", group: "default", tmuxSession: "pi-agent-hub-api", status: "waiting", createdAt: 1, updatedAt: 1 };
    await updateRegistry(() => ({ version: 1, sessions: [managed] }));
    await assert.rejects(renameManagedSession("api", "Canonical Name"), /Pi is not responding/);
    piAgentHubExtension({
      on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => { handlers.set(event, handler); },
      registerTool() {},
      getSessionName: () => nativeName,
      setSessionName: (name: string) => { nativeName = name; },
    } as unknown as Parameters<typeof piAgentHubExtension>[0]);
    await handlers.get("session_start")?.({}, ctx);
    await renameManagedSession("api", "Canonical Name");
    assert.equal(nativeName, "Canonical Name");
    assert.equal((await loadRegistry()).sessions[0]?.title, "api");
    await assert.rejects(readFile(log, "utf8"), /ENOENT/);
    await assert.rejects(renameManagedSession("api", "bad\nname"), /one nonblank line/);
  } finally {
    await handlers.get("session_shutdown")?.({}, ctx);
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldSessionId === undefined) delete process.env.PI_AGENT_HUB_SESSION_ID; else process.env.PI_AGENT_HUB_SESSION_ID = oldSessionId;
    process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("renameManagedSession rejects linked tickets before publish and when a ticket links during confirmation", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-ticket-rename-"));
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  const managed: ManagedSession = {
    id: "api", title: "api", cwd: "/tmp/api", group: "default", tmuxSession: "pi-agent-hub-api",
    status: "waiting", createdAt: 1, updatedAt: 1,
  };
  const writeHeartbeat = async (linked: boolean) => {
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("api"), JSON.stringify({
      managedSessionId: "api", piSessionId: "conversation-api", piSessionName: "api", cwd: "/tmp/api",
      state: "waiting", stateSince: 1, updatedAt: Date.now(),
      ...(linked ? { context: { version: 1, updatedAt: Date.now(), ticket: { id: "naming-001" } } } : {}),
    }), "utf8");
  };
  try {
    await updateRegistry(() => ({ version: 1, sessions: [managed] }));
    await writeHeartbeat(true);
    await renameManagedSession("api", "api");
    await assert.rejects(renameManagedSession("api", "Manual Name"), /linked ticket owns the session name/);
    await assert.rejects(readFile(nameCommandPath("api"), "utf8"), /ENOENT/, "linked rename must reject before publish");

    await writeHeartbeat(false);
    const rename = renameManagedSession("api", "Race Name");
    let published = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        await readFile(nameCommandPath("api"), "utf8");
        published = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    assert.equal(published, true, "unlinked rename must publish before the race update");
    await writeHeartbeat(true);
    await assert.rejects(rename, /linked ticket owns the session name/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    await rm(root, { recursive: true, force: true });
  }
});

test("addManagedSession creates multi-repo worktree sessions in a source-pi workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-add-wt-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n[ "$1" = "has-session" ] && exit 1\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const created = await addManagedSession({ cwd: api, additionalCwds: [web], group: "test", worktree: { branch: "feature/multi" } });
    const registry = await loadRegistry();
    const saved = registry.sessions[0]!;

    assert.equal(saved.id, created.id);
    assert.equal(saved.title, "New · api");
    assert.equal(saved.worktreeOwnedByHub, true);
    assert.equal(saved.worktrees?.length, 2);
    assert.equal(saved.cwd, saved.worktrees![0]!.path);
    assert.deepEqual(saved.additionalCwds, [saved.worktrees![1]!.path]);
    assert.equal(resolve(await readlink(join(saved.workspaceCwd!, ".pi"))), join(await realpath(api), ".pi"));
    assert.equal((await git(saved.worktrees![0]!.path, ["branch", "--show-current"])).trim(), "feature/multi");
    assert.equal((await git(saved.worktrees![1]!.path, ["branch", "--show-current"])).trim(), "feature/multi");
    const commands = await readFile(log, "utf8");
    assert.match(commands, new RegExp(`new-session.*-c ${saved.workspaceCwd!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(commands, new RegExp(`${WORKTREE_GUIDANCE_ENV}=`));
    assert.match(commands, new RegExp(`${SUBAGENT_PROMPT_APPEND_ENV}=`));
    assert.match(commands, new RegExp(`${PRIMARY_CWD_ENV}='${saved.cwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.doesNotMatch(commands, new RegExp(`${PRIMARY_CWD_ENV}='${saved.workspaceCwd!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.doesNotMatch(commands, new RegExp(`${PRIMARY_CWD_ENV}='${saved.additionalCwds![0]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.match(commands, new RegExp(saved.worktrees![0]!.repoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(commands, new RegExp(saved.worktrees![1]!.repoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("addManagedSession injects worktree guidance for a single-repo worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-add-single-wt-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n[ "$1" = "has-session" ] && exit 1\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  const repo = await createRepo(root, "api");
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const created = await addManagedSession({ cwd: repo, worktree: { branch: "feature/single" } });
    const commands = await readFile(log, "utf8");

    assert.equal(created.additionalCwds, undefined);
    assert.equal(created.title, "New · api");
    assert.doesNotMatch(commands, /--name/);
    const more = await Promise.all([addManagedSession({ cwd: repo }), addManagedSession({ cwd: repo })]);
    assert.deepEqual(new Set(more.map((item) => item.title)), new Set(["New · api · 2", "New · api · 3"]));
    assert.match(commands, new RegExp(`${WORKTREE_GUIDANCE_ENV}=`));
    assert.match(commands, new RegExp(`${SUBAGENT_PROMPT_APPEND_ENV}=`));
    assert.match(commands, new RegExp((created.worktreeRepoRoot ?? "missing").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

function seedRegistry(registry: import("../src/core/types.js").SessionsRegistry, path?: string): Promise<import("../src/core/types.js").SessionsRegistry> {
  return updateRegistry(() => registry, path);
}

function session(overrides: Partial<ManagedSession> = {}): ManagedSession {
  return {
    id: "source-session",
    title: "source",
    cwd: "/tmp/project",
    group: "default",
    tmuxSession: "pi-agent-hub-source",
    status: "waiting",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

async function waitForCompactLaunch(root: string, log: string): Promise<{ child: ManagedSession; attemptId: string }> {
  for (let poll = 0; poll < 200; poll += 1) {
    const child = (await loadRegistry()).sessions.find((item) => item.id !== "source-session");
    const commands = await readFile(log, "utf8").catch(() => "");
    const attemptId = commands.match(/PI_AGENT_HUB_FORK_COMPACT='([^']+)'/)?.[1];
    if (child && attemptId) return { child, attemptId };
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`compact fork did not launch from ${root}`);
}

async function writeForkHeartbeat(root: string, child: ManagedSession, operation: { phase: "running" | "complete" | "error"; id: string }, message?: string, managedSessionId = child.id): Promise<void> {
  await writeFile(heartbeatPath(child.id, { PI_AGENT_HUB_DIR: join(root, "hub") }), JSON.stringify({
    managedSessionId,
    cwd: child.cwd,
    state: operation.phase === "running" ? "running" : operation.phase === "error" ? "error" : "waiting",
    stateSince: 1,
    updatedAt: Date.now(),
    operation: { kind: "fork-compact", ...operation },
    ...(message ? { message } : {}),
  }), "utf8");
}

test("startManagedSession merges prepared workspace outputs into the latest row", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-start-fresh-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nif [ "$1" = "has-session" ]; then exit 1; fi\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = root;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const original = session({ cwd: "/tmp/input", additionalCwds: ["/tmp/extra"] });
    await seedRegistry({ version: 1, sessions: [original] });

    await startManagedSession("source-session", async (prepared) => {
      await updateRegistry((latest) => ({
        ...latest,
        sessions: latest.sessions.map((item) => item.id === prepared.id ? { ...item, title: "latest title", group: "latest group", status: "running" as const } : item),
      }));
      return { ...prepared, cwd: "/tmp/canonical", additionalCwds: ["/tmp/canonical-extra"], workspaceCwd: join(root, "workspace") };
    });

    const committed = (await loadRegistry()).sessions[0]!;
    assert.equal(committed.title, "latest title");
    assert.equal(committed.group, "latest group");
    assert.equal(committed.status, "running");
    assert.equal(committed.cwd, "/tmp/canonical");
    assert.deepEqual(committed.additionalCwds, ["/tmp/canonical-extra"]);
    const commands = await readFile(log, "utf8");
    assert.match(commands, /new-session/);
    assert.doesNotMatch(commands, /--name/);
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, sessionFile: "/tmp/saved.jsonl" })) }));
    await writeFile(log, "");
    await startManagedSession("source-session", async (prepared) => prepared);
    const resumeCommands = await readFile(log, "utf8");
    assert.match(resumeCommands, /'--session' '\/tmp\/saved.jsonl'/);
    assert.doesNotMatch(resumeCommands, /--name/);
    assert.match(commands, new RegExp(`${PRIMARY_CWD_ENV}='\/tmp\/canonical'`));
    assert.doesNotMatch(commands, new RegExp(`${PRIMARY_CWD_ENV}='${join(root, "workspace").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.doesNotMatch(commands, new RegExp(`${PRIMARY_CWD_ENV}='\/tmp\/canonical-extra'`));
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("startManagedSession aborts when workspace identity changes during preparation", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-start-conflict-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  await mkdir(bin);
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nif [ "$1" = "has-session" ]; then exit 1; fi\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = root;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const original = session({ cwd: "/tmp/input", additionalCwds: ["/tmp/extra"] });
    await seedRegistry({ version: 1, sessions: [original] });

    await assert.rejects(
      () => startManagedSession("source-session", async (prepared) => {
        await updateRegistry((latest) => ({
          ...latest,
          sessions: latest.sessions.map((item) => item.id === prepared.id ? { ...item, cwd: "/tmp/reconfigured" } : item),
        }));
        return { ...prepared, workspaceCwd: join(root, "workspace") };
      }),
      /Session changed while starting; retry/,
    );

    assert.equal((await loadRegistry()).sessions[0]?.cwd, "/tmp/reconfigured");

    for (const mutate of [
      (latest: import("../src/core/types.js").SessionsRegistry) => ({ ...latest, sessions: [] }),
      (latest: import("../src/core/types.js").SessionsRegistry) => ({
        ...latest,
        sessions: latest.sessions.map((item) => ({ ...item, kind: "subagent" as const, parentId: "parent" })),
      }),
    ]) {
      await seedRegistry({ version: 1, sessions: [original] });
      await assert.rejects(
        () => startManagedSession("source-session", async (prepared) => {
          await updateRegistry(mutate);
          return prepared;
        }),
        /Session changed while starting; retry/,
      );
    }

    assert.doesNotMatch(await readFile(log, "utf8"), /new-session/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("Restart kills a kept exited pane before it launches the same conversation", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-restart-exited-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const alive = join(root, "alive");
  await mkdir(bin);
  await writeFile(alive, "yes", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nif [ "$1" = "has-session" ]; then [ -f ${JSON.stringify(alive)} ] && exit 0 || exit 1; fi\nif [ "$1" = "kill-session" ]; then rm -f ${JSON.stringify(alive)}; exit 0; fi\nif [ "$1" = "new-session" ]; then touch ${JSON.stringify(alive)}; exit 0; fi\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = root;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({ version: 1, sessions: [session({ status: "error", error: "Pi exited with status 3", sessionFile: join(root, "saved.jsonl") })] });
    await writeFile(join(root, "saved.jsonl"), "", "utf8");

    await restartManagedSession("source-session");

    const commands = (await readFile(log, "utf8")).split("\n").filter(Boolean).map((line) => line.split(" ")[0]);
    assert.ok(commands.indexOf("kill-session") >= 0 && commands.indexOf("kill-session") < commands.indexOf("new-session"), commands.join(","));
    assert.match(await readFile(log, "utf8"), /new-session .*--session.*saved\.jsonl/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("restartManagedSessionFresh clears saved Pi state and starts a new tmux session", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-restart-fresh-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const alive = join(root, "alive");
  await mkdir(bin);
  await writeFile(alive, "yes", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nif [ "$1" = "has-session" ]; then [ -f ${JSON.stringify(alive)} ] && exit 0 || exit 1; fi\nif [ "$1" = "kill-session" ]; then rm -f ${JSON.stringify(alive)}; exit 0; fi\nif [ "$1" = "new-session" ]; then touch ${JSON.stringify(alive)}; exit 0; fi\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = root;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({
      version: 1,
      sessions: [session({
        status: "waiting",
        sessionFile: join(root, "saved.jsonl"),
        piSessionId: "pi-session",
        acknowledgedAt: 123,
        dismissedRequestId: "req-old",
        error: "previous error",
        activeTheme: { name: "custom", tokens: { accent: "#ff00ff" } },
        closure: "done",
        bucket: "archived",
        bucketChangedAt: 7,
      })],
    });
    await mkdir(join(root, "heartbeats"));
    await writeFile(heartbeatPath("source-session"), "{}", "utf8");

    await restartManagedSession("source-session");
    assert.equal((await loadRegistry()).sessions[0]!.closure, "done");

    await restartManagedSessionFresh("source-session");

    const registry = await loadRegistry();
    const restarted = registry.sessions[0]!;
    assert.equal(restarted.status, "starting");
    assert.equal(restarted.title, "New · project");
    assert.equal(restarted.sessionFile, undefined);
    assert.equal(restarted.piSessionId, undefined);
    assert.equal(restarted.acknowledgedAt, undefined);
    assert.equal(restarted.dismissedRequestId, undefined, "a new conversation starts with no read request");
    assert.equal(restarted.error, undefined);
    assert.equal(restarted.activeTheme, undefined);
    assert.equal(restarted.closure, undefined);
    assert.equal(restarted.bucket, "archived");
    assert.equal(restarted.bucketChangedAt, 7);
    await assert.rejects(() => readFile(heartbeatPath("source-session"), "utf8"), /ENOENT/);
    const commands = await readFile(log, "utf8");
    assert.match(commands, /kill-session -t pi-agent-hub-source/);
    assert.match(commands, /new-session .*PI_AGENT_HUB_SESSION_ID='source-session'/);
    assert.doesNotMatch(commands, /--name/);
    assert.doesNotMatch(commands, new RegExp(`${WORKTREE_GUIDANCE_ENV}=`));
    assert.doesNotMatch(commands, new RegExp(`${SUBAGENT_PROMPT_APPEND_ENV}=`));
    assert.match(commands, /set-option -t pi-agent-hub-source status on/);
    assert.match(commands, /status-right .*project/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("lifecycle commands reject subagent registry rows", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-subagent-lifecycle-"));
  process.env.PI_AGENT_HUB_DIR = dir;
  try {
    await seedRegistry({ version: 1, sessions: [session({ kind: "subagent", parentId: "parent", agentName: "worker" })] });

    await assert.rejects(() => startManagedSession("source-session"), /start managed session source-session: Cannot start subagent row: source/);
    await assert.rejects(() => stopManagedSession("source-session"), /stop managed session source-session: Cannot stop subagent row: source/);
    await assert.rejects(() => forkManagedSession("source-session"), /fork managed session source-session: Cannot fork subagent row: source/);
    await assert.rejects(() => startManagedSession("missing"), /start managed session missing: Unknown session: missing/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
  }
});

test("forkManagedSession exports the fork record primary cwd without changing conversation fork behavior", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-primary-cwd-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  const additional = join(root, "additional");
  await mkdir(bin);
  await mkdir(primary);
  await mkdir(additional);
  await writeFile(history, "{}\n", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({ version: 1, sessions: [session({ cwd: primary, additionalCwds: [additional], sessionFile: history })] });
    const fork = await forkManagedSession("source-session");
    const commands = await readFile(log, "utf8");
    assert.equal(fork.cwd, primary);
    assert.equal(fork.title, "Fork · source");
    assert.match(commands, /'--name' 'Fork · source'/);
    const second = await forkManagedSession("source-session");
    assert.equal(second.title, "Fork · source · 2");
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === "source-session")?.title, "source");
    assert.match(commands, new RegExp(`${PRIMARY_CWD_ENV}='${primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.doesNotMatch(commands, new RegExp(`${PRIMARY_CWD_ENV}='${additional.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
    assert.match(commands, /--fork/);
    assert.doesNotMatch(commands, /PI_AGENT_HUB_FORK_COMPACT/);
    assert.equal(fork.worktreeOwnedByHub, undefined);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
  }
});

test("forkManagedSession uses one compact attempt token and ignores wrong child and attempt outcomes", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-compact-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  await mkdir(bin);
  await mkdir(primary);
  await writeFile(history, "{}\n", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({ version: 1, sessions: [session({ cwd: primary, sessionFile: history })] });
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    let settled = false;
    const forkTask = forkManagedSession("source-session", { compact: true }).finally(() => { settled = true; });
    const { child, attemptId } = await waitForCompactLaunch(root, log);
    assert.match(attemptId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    await writeForkHeartbeat(root, child, { phase: "complete", id: attemptId }, undefined, "another-child");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(settled, false, "another child's completion must be ignored");
    await writeForkHeartbeat(root, child, { phase: "error", id: "wrong-attempt" }, "wrong attempt failed");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(settled, false, "another attempt's error must be ignored");
    await writeForkHeartbeat(root, child, { phase: "complete", id: "wrong-attempt" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(settled, false, "another attempt's completion must be ignored");
    await writeForkHeartbeat(root, child, { phase: "complete", id: attemptId });

    const fork = await forkTask;
    const registry = await loadRegistry();
    assert.equal(registry.sessions.length, 2);
    assert.equal(registry.sessions.find((item) => item.id === "source-session")?.group, "default");
    assert.equal(fork.group, "default");
    const commands = await readFile(log, "utf8");
    assert.equal(commands.match(/PI_AGENT_HUB_FORK_COMPACT=/g)?.length, 1);
    assert.equal(fork.title, "Fork · source");
    assert.match(commands, /'--name' 'Fork · source'/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession surfaces the matching compact failure and leaves the child inspectable", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-compact-error-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  await mkdir(bin);
  await writeFile(history, "{}\n", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({ version: 1, sessions: [session({ sessionFile: history })] });
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    const forkTask = forkManagedSession("source-session", { compact: true });
    const { child, attemptId } = await waitForCompactLaunch(root, log);
    await writeForkHeartbeat(root, child, { phase: "error", id: attemptId }, "Rules reset receipt missing; enable or update Rules and retry");

    await assert.rejects(forkTask, /Rules reset receipt missing; enable or update Rules and retry/);
    assert.equal((await loadRegistry()).sessions.some((item) => item.id === child.id), true);
    assert.doesNotMatch(await readFile(log, "utf8"), /kill-session/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession rolls back a fork whose tmux launch fails: no row, no workspace", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-launch-fail-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  const additional = join(root, "additional");
  await mkdir(bin);
  await mkdir(primary);
  await mkdir(additional);
  await writeFile(history, "{}\n", "utf8");
  // new-session fails because a session by that name already exists.
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\ncase "$1" in new-session) echo "duplicate session" >&2; exit 1;; esac\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    await seedRegistry({ version: 1, sessions: [session({ cwd: primary, additionalCwds: [additional], sessionFile: history })] });
    await assert.rejects(() => forkManagedSession("source-session"), /duplicate session/);
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.id), ["source-session"]);
    assert.deepEqual(await readdir(join(root, "hub", "workspaces")).catch(() => []), []);
    // A session by that name is someone else's: the rollback never kills it.
    assert.doesNotMatch(await readFile(log, "utf8"), /kill-session/);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession keeps worktree-session forks blocked", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-worktree-"));
  process.env.PI_AGENT_HUB_DIR = dir;
  try {
    await seedRegistry({ version: 1, sessions: [session({ worktreeOwnedByHub: true, worktreePath: "/tmp/worktree", worktreeRepoRoot: "/tmp/source", worktreeBranch: "feature/test", worktreeBaseBranch: "main", sessionFile: join(dir, "saved.jsonl") })] });
    await assert.rejects(() => forkManagedSession("source-session"), /Cannot fork worktree sessions in v1/);
    assert.equal((await loadRegistry()).sessions.length, 1);
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
  }
});

test("forkManagedSession does not register a fork when source history is not saved", async () => {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-"));
  process.env.PI_AGENT_HUB_DIR = dir;
  try {
    await seedRegistry({ version: 1, sessions: [session({ sessionFile: join(dir, "missing.jsonl") })] });

    await assert.rejects(
      () => forkManagedSession("source-session", { group: "default" }),
      /history is not saved yet/,
    );

    const registry = JSON.parse(await readFile(join(dir, "registry.json"), "utf8"));
    assert.equal(registry.sessions.length, 1);
    assert.equal(registry.sessions[0].id, "source-session");
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
  }
});

test("syncManagedSessionStatusBars reads presence once and configures exactly the listed sessions", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-sync-bars-"));
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  try {
    const rows = ["api", "docs", "gone", "child"].map((id) => session({ id, title: id.toUpperCase(), tmuxSession: `pi-agent-hub-${id}`, ...(id === "child" ? { kind: "subagent" as const, parentId: "api" } : {}) }));
    await seedRegistry({ version: 1, sessions: rows });
    const calls: string[][] = [];
    const exec: TmuxExec = { async exec(_command, args) {
      calls.push(args);
      // `gone` vanished; `pi-agent-hub-gone-later` must not stand in for it by prefix.
      if (args[0] === "list-sessions") return { stdout: "pi-agent-hub-api\t\t\npi-agent-hub-docs\t\t2\npi-agent-hub-child\t\t\npi-agent-hub-gone-later\t\t\n", stderr: "" };
      return { stdout: "", stderr: "" };
    } };

    await syncManagedSessionStatusBars(new Set(["pi-agent-hub-docs"]), exec);

    assert.equal(calls.filter((args) => args[0] === "list-sessions").length, 1);
    assert.equal(calls.filter((args) => args[0] === "has-session").length, 0);
    const expected: string[][] = [];
    for (const row of rows.filter((item) => item.id !== "gone")) {
      await configureManagedSessionStatusBar({ name: `=${row.tmuxSession}:`, title: row.title, cwd: row.cwd, theme: await loadManagedSessionTheme(row), visible: row.id !== "docs" },
        { exec: async (_command, args) => { expected.push(args); return { stdout: "", stderr: "" }; } });
    }
    const configured = calls.filter((args) => args[0] === "set-option");
    assert.deepEqual(configured.sort(), expected.sort());
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    await rm(root, { recursive: true, force: true });
  }
});

test("syncManagedSessionStatusBars waits for every started write before it reports a failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-sync-drain-"));
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  try {
    const rows = ["api", "docs"].map((id) => session({ id, tmuxSession: `pi-agent-hub-${id}` }));
    await seedRegistry({ version: 1, sessions: rows });
    let slowDone = false;
    const exec: TmuxExec = { async exec(_command, args) {
      if (args[0] === "list-sessions") return { stdout: "pi-agent-hub-api\t\t\npi-agent-hub-docs\t\t\n", stderr: "" };
      if (args.includes("=pi-agent-hub-api:")) throw new Error("tmux set-option failed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      slowDone = true;
      return { stdout: "", stderr: "" };
    } };

    await assert.rejects(syncManagedSessionStatusBars(new Set(), exec), /tmux set-option failed/);
    assert.equal(slowDone, true, "the other session's write finished before the sync settled");
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    await rm(root, { recursive: true, force: true });
  }
});
