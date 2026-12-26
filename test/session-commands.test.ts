import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
  restartManagedSessions,
  startManagedSession,
  stopManagedSession,
} from "../src/app/session-lifecycle.js";
import { renameManagedSession, syncManagedSessionStatusBars } from "../src/app/session-commands.js";
import { configureManagedSessionStatusBar, type TmuxExec } from "../src/core/tmux.js";
import { loadManagedSessionTheme } from "../src/tui/theme.js";
import type { ManagedSession } from "../src/core/types.js";
import piAgentHubExtension from "../src/extension/index.js";
import { managedSession, overrideEnv, fakeBin, loggingTmux, pathWith, git, createRepo } from "./helpers.js";

/**
 * Runs a managed launch command under `sh` with stub `pi` and `tmux` on PATH. With `input`, the wrapper's key prompt
 * must appear while the process still runs; only then is `input` written, so the test proves the wrapper waited.
 */
async function runManagedCommand(command: string, options: { pi?: string; input?: string; env?: Record<string, string> } = {}): Promise<{ code: number | null; stdout: string; stderr: string; tmux: string[]; piRan: string[]; waitedForKey: boolean }> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-command-"));
  const piLog = join(root, "pi.log");
  const tmuxLog = join(root, "tmux.log");
  const bin = await fakeBin(root, {
    pi: `#!/bin/sh\nprintf '%s\\n' "$MARK" "$@" > ${JSON.stringify(piLog)}\n${options.pi ?? "exit 0"}\n`,
    tmux: `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(tmuxLog)}\n`,
  });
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
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PI_AGENT_HUB_SESSION_ID: "api", PATH: pathWith(bin) });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  let nativeName = "api";
  const ctx = { cwd: root, hasUI: false, sessionManager: { getSessionId: () => "conversation-api" } };
  try {
    const managed = managedSession("api", { status: "waiting" });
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
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("renameManagedSession rejects linked tickets before publish and when a ticket links during confirmation", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-ticket-rename-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub") });
  const managed = managedSession("api", { status: "waiting" });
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
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("addManagedSession creates multi-repo worktree sessions in a source-pi workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-add-wt-"));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `[ "$1" = "has-session" ] && exit 1\n`) });
  const api = await createRepo(root, "api");
  const web = await createRepo(root, "web");
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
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
    restore();
  }
});

test("addManagedSession injects worktree guidance for a single-repo worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-add-single-wt-"));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `[ "$1" = "has-session" ] && exit 1\n`) });
  const repo = await createRepo(root, "api");
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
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
    restore();
  }
});

const session = (overrides: Partial<ManagedSession> = {}) =>
  managedSession("source-session", { title: "source", cwd: "/tmp/project", tmuxSession: "pi-agent-hub-source", status: "waiting", ...overrides });

/** A stub tmux whose session exists while the `alive` file does. */
const aliveTmux = (log: string, alive: string) => loggingTmux(log, `if [ "$1" = "has-session" ]; then [ -f ${JSON.stringify(alive)} ] && exit 0 || exit 1; fi\nif [ "$1" = "kill-session" ]; then rm -f ${JSON.stringify(alive)}; exit 0; fi\nif [ "$1" = "new-session" ]; then touch ${JSON.stringify(alive)}; exit 0; fi\n`);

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
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-start-fresh-"));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `if [ "$1" = "has-session" ]; then exit 1; fi\n`) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PATH: pathWith(bin) });
  try {
    const original = session({ cwd: "/tmp/input", additionalCwds: ["/tmp/extra"] });
    await updateRegistry(() => ({ version: 1, sessions: [original] }));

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
    restore();
  }
});

test("startManagedSession aborts when workspace identity changes during preparation", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-start-conflict-"));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `if [ "$1" = "has-session" ]; then exit 1; fi\n`) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PATH: pathWith(bin) });
  try {
    const original = session({ cwd: "/tmp/input", additionalCwds: ["/tmp/extra"] });
    await updateRegistry(() => ({ version: 1, sessions: [original] }));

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
      await updateRegistry(() => ({ version: 1, sessions: [original] }));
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
    restore();
  }
});

test("Restart kills a kept exited pane before it launches the same conversation", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-restart-exited-"));
  const log = join(root, "tmux.log");
  const alive = join(root, "alive");
  await writeFile(alive, "yes", "utf8");
  const bin = await fakeBin(root, { tmux: aliveTmux(log, alive) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ status: "error", error: "Pi exited with status 3", sessionFile: join(root, "saved.jsonl") })] }));
    await writeFile(join(root, "saved.jsonl"), "", "utf8");

    await restartManagedSession("source-session");

    const commands = (await readFile(log, "utf8")).split("\n").filter(Boolean).map((line) => line.split(" ")[0]);
    assert.ok(commands.indexOf("kill-session") >= 0 && commands.indexOf("kill-session") < commands.indexOf("new-session"), commands.join(","));
    assert.match(await readFile(log, "utf8"), /new-session .*--session.*saved\.jsonl/);
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

/** A stub `tmux` with one file per live session; `failStart` names the session whose launch fails. */
async function restartFleet(count: number, failStart: string, run: (fleet: { ids: string[]; root: string; live: () => Promise<string[]>; commands: () => Promise<string[]> }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-restart-all-"));
  const log = join(root, "tmux.log");
  const alive = join(root, "alive");
  await mkdir(alive);
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `case "$1" in
has-session) [ -f "${alive}/$3" ] && exit 0; echo "can't find session: $3" >&2; exit 1;;
kill-session) while [ -f "${root}/hold" ]; do sleep 0.01; done; rm "${alive}/$3"; exit 0;;
new-session) sleep 0.05; [ "$4" = "${failStart}" ] && { echo "launch refused" >&2; exit 1; }; touch "${alive}/$4"; exit 0;;
esac
`) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PATH: pathWith(bin) });
  try {
    const ids = Array.from({ length: count }, (_, index) => `s${index}`);
    await updateRegistry(() => ({ version: 1, sessions: ids.map((id) => session({ id, title: id, tmuxSession: id })) }));
    for (const id of ids) await writeFile(join(alive, id), "", "utf8");
    await run({ ids, root, live: async () => (await readdir(alive)).sort(), commands: async () => (await readFile(log, "utf8")).split("\n") });
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
}

test("Restart all replaces every session and stops at most its limit before their starts", async () => {
  await restartFleet(12, "", async ({ ids, live, commands }) => {
    await restartManagedSessions(ids, 3);
    assert.deepEqual(await live(), [...ids].sort());
    assert.deepEqual((await loadRegistry()).sessions.map((row) => row.status), ids.map(() => "starting"));
    let down = 0, most = 0;
    for (const line of await commands()) {
      if (line.startsWith("kill-session")) most = Math.max(most, ++down);
      // The launch is logged as it begins, so this counts sessions stopped and not yet being started.
      if (line.startsWith("new-session")) down -= 1;
    }
    assert.equal(down, 0);
    assert.ok(most > 1 && most <= 3, `${most} sessions were down at once`);
  });
});

test("Restart all stops at a failure: later sessions keep running and the error names the session", async () => {
  await restartFleet(12, "s2", async ({ ids, live, commands }) => {
    await assert.rejects(restartManagedSessions(ids, 3), /restart managed session s2: .*launch refused/s);
    assert.deepEqual(await live(), ids.filter((id) => id !== "s2").sort(), "only the failed session is down");
    const killed = (await commands()).filter((line) => line.startsWith("kill-session")).length;
    assert.ok(killed <= 6, `${killed} sessions were stopped after a failure in the first three`);
  });
});

test("Restart all shares registry writes, and a session deleted before it fails alone", async () => {
  await restartFleet(12, "", async ({ ids, root, live }) => {
    // A row deleted by another process: its own restart fails and nothing else is lost.
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((row) => row.id !== "s11") }));
    const versions = new Set<string>();
    let watching = true;
    const watcher = (async () => { while (watching) { versions.add(await readFile(join(root, "registry.json"), "utf8")); await new Promise((resolve) => setTimeout(resolve, 1)); } })();
    await assert.rejects(restartManagedSessions(ids, 12), /restart managed session s11: /);
    watching = false;
    await watcher;
    assert.deepEqual(await live(), [...ids].sort());
    assert.deepEqual((await loadRegistry()).sessions.map((row) => row.status), ids.slice(0, 11).map(() => "starting"));
    assert.ok(versions.size < 12, `${versions.size} registry versions for 11 restarts of two changes each`);
  });
});

test("A change refused inside a shared registry write leaves the other sessions' changes in it", async () => {
  await restartFleet(12, "", async ({ ids, root, live, commands }) => {
    await writeFile(join(root, "hold"), "", "utf8");
    const restart = assert.rejects(restartManagedSessions(ids, 12), /restart managed session s11: /);
    // Every stop waits, so the row goes after its own check and the twelve changes then arrive together.
    while ((await commands().catch(() => [])).filter((line) => line.startsWith("kill-session")).length < 12) await new Promise((resolve) => setTimeout(resolve, 5));
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((row) => row.id !== "s11") }));
    await rm(join(root, "hold"));
    await restart;
    assert.deepEqual(await live(), ids.slice(0, 11).sort());
    assert.deepEqual((await loadRegistry()).sessions.map((row) => row.status), ids.slice(0, 11).map(() => "starting"));
  });
});

test("restartManagedSessionFresh clears saved Pi state and starts a new tmux session", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-restart-fresh-"));
  const log = join(root, "tmux.log");
  const alive = join(root, "alive");
  await writeFile(alive, "yes", "utf8");
  const bin = await fakeBin(root, { tmux: aliveTmux(log, alive) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({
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
    }));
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
    restore();
  }
});

test("lifecycle commands reject subagent registry rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-subagent-lifecycle-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: dir });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ kind: "subagent", parentId: "parent", agentName: "worker" })] }));

    await assert.rejects(() => startManagedSession("source-session"), /start managed session source-session: Cannot start subagent row: source/);
    await assert.rejects(() => stopManagedSession("source-session"), /stop managed session source-session: Cannot stop subagent row: source/);
    await assert.rejects(() => forkManagedSession("source-session"), /fork managed session source-session: Cannot fork subagent row: source/);
    await assert.rejects(() => startManagedSession("missing"), /start managed session missing: Unknown session: missing/);
  } finally {
    restore();
  }
});

test("forkManagedSession exports the fork record primary cwd without changing conversation fork behavior", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-primary-cwd-"));
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  const additional = join(root, "additional");
  await mkdir(primary);
  await mkdir(additional);
  await writeFile(history, "{}\n", "utf8");
  const bin = await fakeBin(root, { tmux: loggingTmux(log) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ cwd: primary, additionalCwds: [additional], sessionFile: history })] }));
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
    restore();
  }
});

test("forkManagedSession uses one compact attempt token and ignores wrong child and attempt outcomes", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-compact-"));
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  await mkdir(primary);
  await writeFile(history, "{}\n", "utf8");
  const bin = await fakeBin(root, { tmux: loggingTmux(log) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ cwd: primary, sessionFile: history })] }));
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
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession surfaces the matching compact failure and leaves the child inspectable", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-compact-error-"));
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  await writeFile(history, "{}\n", "utf8");
  const bin = await fakeBin(root, { tmux: loggingTmux(log) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ sessionFile: history })] }));
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    const forkTask = forkManagedSession("source-session", { compact: true });
    const { child, attemptId } = await waitForCompactLaunch(root, log);
    await writeForkHeartbeat(root, child, { phase: "error", id: attemptId }, "Rules reset receipt missing; enable or update Rules and retry");

    await assert.rejects(forkTask, /Rules reset receipt missing; enable or update Rules and retry/);
    assert.equal((await loadRegistry()).sessions.some((item) => item.id === child.id), true);
    assert.doesNotMatch(await readFile(log, "utf8"), /kill-session/);
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession rolls back a fork whose tmux launch fails: no row, no workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-launch-fail-"));
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const primary = join(root, "primary");
  const additional = join(root, "additional");
  await mkdir(primary);
  await mkdir(additional);
  await writeFile(history, "{}\n", "utf8");
  // new-session fails because a session by that name already exists.
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `case "$1" in new-session) echo "duplicate session" >&2; exit 1;; esac\n`) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ cwd: primary, additionalCwds: [additional], sessionFile: history })] }));
    await assert.rejects(() => forkManagedSession("source-session"), /duplicate session/);
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.id), ["source-session"]);
    assert.deepEqual(await readdir(join(root, "hub", "workspaces")).catch(() => []), []);
    // A session by that name is someone else's: the rollback never kills it.
    assert.doesNotMatch(await readFile(log, "utf8"), /kill-session/);
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("forkManagedSession keeps worktree-session forks blocked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-worktree-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: dir });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ worktreeOwnedByHub: true, worktreePath: "/tmp/worktree", worktreeRepoRoot: "/tmp/source", worktreeBranch: "feature/test", worktreeBaseBranch: "main", sessionFile: join(dir, "saved.jsonl") })] }));
    await assert.rejects(() => forkManagedSession("source-session"), /Cannot fork worktree sessions in v1/);
    assert.equal((await loadRegistry()).sessions.length, 1);
  } finally {
    restore();
  }
});

test("forkManagedSession does not register a fork when source history is not saved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-fork-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: dir });
  try {
    await updateRegistry(() => ({ version: 1, sessions: [session({ sessionFile: join(dir, "missing.jsonl") })] }));

    await assert.rejects(
      () => forkManagedSession("source-session", { group: "default" }),
      /history is not saved yet/,
    );

    const registry = JSON.parse(await readFile(join(dir, "registry.json"), "utf8"));
    assert.equal(registry.sessions.length, 1);
    assert.equal(registry.sessions[0].id, "source-session");
  } finally {
    restore();
  }
});

test("syncManagedSessionStatusBars reads presence once and configures exactly the listed sessions", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-sync-bars-"));
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  try {
    const rows = ["api", "docs", "gone", "child"].map((id) => session({ id, title: id.toUpperCase(), tmuxSession: `pi-agent-hub-${id}`, ...(id === "child" ? { kind: "subagent" as const, parentId: "api" } : {}) }));
    await updateRegistry(() => ({ version: 1, sessions: rows }));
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
    await updateRegistry(() => ({ version: 1, sessions: rows }));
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
