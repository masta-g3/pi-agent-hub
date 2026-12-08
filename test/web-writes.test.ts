import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionsController } from "../src/app/controller.js";
import { deleteManagedSession } from "../src/app/delete-session.js";
import { forkManagedSession, restartManagedSession, restartManagedSessionFresh } from "../src/app/session-lifecycle.js";
import { heartbeatPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";
import { webWrites, type WebApps } from "../src/web/run-web.js";
import { createWebServer } from "../src/web/server.js";

function row(overrides: Partial<ManagedSession> = {}): ManagedSession {
  return { id: "s1", title: "Notes", cwd: "/tmp/project", group: "default", tmuxSession: "pi-agent-hub-s1", status: "waiting", createdAt: 1, updatedAt: 1, piSessionId: "pi-1", ...overrides };
}

/** Another Hub process replacing the conversation, as a restart-new does. */
const replace = () => updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => item.id === "s1" ? { ...item, piSessionId: "pi-2", updatedAt: item.updatedAt + 1 } : item) }));

interface World {
  post(path: string, body: unknown): Promise<{ status: number; body: any }>;
  /** Runs once at the start of the next queued web operation: the gap between the HTTP check and the queue. */
  beforeQueued?: () => Promise<unknown>;
  /** Runs once inside the next app call, before it: the gap between the web's own check and the app's last check. */
  beforeApp?: () => Promise<unknown>;
  log(): Promise<string>;
  clock: number;
  /** What a refresh sees in tmux; "missing" keeps a stopped row stopped. */
  presence: "present" | "missing";
}

/**
 * The web's real writes and app functions over a temp Hub dir and a stub tmux that logs every call: no live registry,
 * no tmux server. Presence is always "present", so a refresh never reaches tmux either.
 */
async function withWeb(sessions: ManagedSession[], fn: (world: World) => Promise<void>, presence: World["presence"] = "present"): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-web-writes-"));
  const bin = join(root, "bin");
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const staticDir = join(root, "static");
  await mkdir(bin);
  await mkdir(staticDir);
  await writeFile(history, "{}\n", "utf8");
  await writeFile(join(bin, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\nexit 0\n`, "utf8");
  await chmod(join(bin, "tmux"), 0o755);
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const oldPath = process.env.PATH;
  process.env.PI_AGENT_HUB_DIR = join(root, "hub");
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  const world = { log: () => readFile(log, "utf8").catch(() => ""), clock: 1_000_000, presence } as World;
  const once = async (key: "beforeQueued" | "beforeApp") => { const hook = world[key]; world[key] = undefined; await hook?.(); };
  const gated = <A extends unknown[], R>(app: (...args: A) => Promise<R>) => async (...args: A) => { await once("beforeApp"); return app(...args); };
  const apps: WebApps = {
    restart: gated(restartManagedSession),
    restartFresh: gated(restartManagedSessionFresh),
    fork: gated(forkManagedSession),
    delete: gated((id: string, expected: { piSessionId?: string }) => deleteManagedSession(id, { expected })),
    rename: async () => { throw new Error("rename is not under test"); },
  };
  try {
    await updateRegistry(() => ({ version: 1, sessions: sessions.map((item) => ({ ...item, sessionFile: history })) }));
    const controller = new SessionsController(undefined, async () => world.presence);
    await controller.refresh();
    let queue: Promise<unknown> = Promise.resolve();
    const mutate = <T>(action: () => Promise<T>) => {
      const run = async () => { await once("beforeQueued"); const result = await action(); await controller.refresh(); return result; };
      const result = queue.then(run, run);
      queue = result.catch(() => {});
      return result;
    };
    const writes = webWrites({ controller, mutate, lifecycle: mutate, apps, now: () => world.clock });
    const web = createWebServer({
      staticDir, sessions: () => controller.snapshot().sessions,
      loadState: async () => { throw new Error("no bridge"); }, loadConversation: async () => { throw new Error("no bridge"); },
      submitAnswer: async () => {}, sendMessage: async () => {}, touch: async () => {}, ...writes,
    });
    await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
    world.post = async (path, body) => {
      const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    try { await fn(world); } finally { await web.close(); }
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = oldDir;
    process.env.PATH = oldPath;
    await rm(root, { recursive: true, force: true });
  }
}

const REJECTED = { status: "rejected", error: "Session changed; reload the page" };
const ids = async () => (await loadRegistry()).sessions.map((item) => `${item.id}:${item.piSessionId}`);

for (const [name, path, body] of [
  ["restart", "/api/sessions/s1/restart", { piSessionId: "pi-1", mode: "resume" }],
  ["restart new", "/api/sessions/s1/restart", { piSessionId: "pi-1", mode: "new" }],
  ["fork", "/api/sessions/s1/fork", { piSessionId: "pi-1" }],
  ["delete", "/api/sessions/s1/delete", { piSessionId: "pi-1", title: "Notes" }],
] as const) {
  test(`${name}: a conversation replaced after the HTTP check and before the queued operation stops, launches and removes nothing`, async () => {
    await withWeb([row()], async (world) => {
      world.beforeQueued = replace;
      assert.deepEqual((await world.post(path, body)).body, REJECTED);
      assert.equal(await world.log(), "");
      assert.deepEqual(await ids(), ["s1:pi-2"]);
    });
  });

  test(`${name}: a conversation another process replaces after the web's own check is refused by the app function`, async () => {
    await withWeb([row()], async (world) => {
      world.beforeApp = replace;
      assert.deepEqual((await world.post(path, body)).body, REJECTED);
      assert.equal(await world.log(), "");
      assert.deepEqual(await ids(), ["s1:pi-2"]);
    });
  });
}

test("open clears NEW and stamps activity, and refuses a conversation replaced before the queued stamp", async () => {
  await withWeb([row({ status: "idle", unopened: true, lastActivityAt: 5 })], async (world) => {
    world.beforeQueued = replace;
    assert.deepEqual((await world.post("/api/sessions/s1/open", { piSessionId: "pi-1" })).body, { status: "rejected", error: "session conversation changed; open cancelled" });
    let stored = (await loadRegistry()).sessions[0]!;
    assert.equal(stored.unopened, true);
    assert.equal(stored.lastActivityAt, 5);

    assert.deepEqual((await world.post("/api/sessions/s1/open", { piSessionId: "pi-2" })).body, { status: "accepted" });
    stored = (await loadRegistry()).sessions[0]!;
    assert.equal(stored.unopened, undefined);
    assert.equal(stored.lastActivityAt, world.clock);
    assert.equal(await world.log(), "");
  });
});

test("a second restart or a resume inside the settle window is refused, in either order", async () => {
  for (const [first, second] of [["restart", "resume"], ["resume", "restart"], ["restart", "restart"]] as const) {
    await withWeb([row({ status: "stopped" })], async (world) => {
      const send = (action: string) => world.post(`/api/sessions/s1/${action}`, action === "resume" ? { piSessionId: "pi-1" } : { piSessionId: "pi-1", mode: "resume" });
      assert.equal((await send(first)).status, 200, first);
      // The fake tmux never starts Pi, so the row reads stopped again, as the old Pi's heartbeat would.
      await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => ({ ...item, status: "stopped" as const, updatedAt: item.updatedAt + 1 })) }));
      const kills = (await world.log()).match(/kill-session/gu)?.length ?? 0;
      world.clock += 59_000;
      assert.deepEqual((await send(second)).body, { status: "rejected", error: "Session is starting; try again in a minute" }, `${first} then ${second}`);
      assert.equal((await world.log()).match(/kill-session/gu)?.length ?? 0, kills);
      world.clock += 2_000;
      assert.equal((await send(second)).status, 200);
    }, "missing");
  }
});

test("a restart of a session another process is starting is refused", async () => {
  await withWeb([row({ status: "starting" })], async (world) => {
    assert.deepEqual((await world.post("/api/sessions/s1/restart", { piSessionId: "pi-1", mode: "new" })).body, { status: "rejected", error: "Session is starting; try again in a minute" });
    assert.equal(await world.log(), "");
  });
});

test("fork answers with the new id; a failure after the launch is accepted with a note, one before it is rejected", async () => {
  await withWeb([row()], async (world) => {
    const created = await world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", group: "ui" });
    assert.equal(created.body.status, "accepted");
    const fork = (await loadRegistry()).sessions.find((item) => item.id === created.body.id)!;
    assert.equal(fork.group, "ui");
    // The compaction fails once the fork is launched: the fork exists and the answer says which step did not finish.
    const answer = world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true });
    let attemptId: string | undefined;
    for (let poll = 0; poll < 200 && !attemptId; poll += 1) {
      attemptId = (await world.log()).match(/PI_AGENT_HUB_FORK_COMPACT='([^']+)'/u)?.[1];
      if (!attemptId) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const forkId = (await loadRegistry()).sessions.find((item) => item.id !== "s1" && item.id !== fork.id)!.id;
    await mkdir(join(process.env.PI_AGENT_HUB_DIR!, "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath(forkId), JSON.stringify({ managedSessionId: forkId, cwd: "/tmp/project", state: "error", stateSince: 1, updatedAt: Date.now(), message: "Rules reset receipt missing", operation: { kind: "fork-compact", phase: "error", id: attemptId } }), "utf8");
    const compacted = await answer;
    assert.equal(compacted.body.status, "accepted");
    assert.equal(compacted.body.id, forkId);
    assert.equal(compacted.body.note, "Forked; compaction did not finish: Rules reset receipt missing");
    assert.equal((await loadRegistry()).sessions.some((item) => item.id === compacted.body.id), true);
  });
  await withWeb([row({ sessionFile: undefined })], async (world) => {
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => ({ ...item, sessionFile: "/nonexistent/saved.jsonl" })) }));
    const refused = await world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true });
    assert.equal(refused.body.status, "rejected");
    assert.match(refused.body.error, /history is not saved yet/u);
    assert.equal(await world.log(), "");
  });
});

test("delete removes the confirmed session and its subagents, and refuses a renamed one or a worktree session first", async () => {
  const child = row({ id: "c1", kind: "subagent", parentId: "s1", tmuxSession: "pi-agent-hub-c1", piSessionId: "pi-c" });
  await withWeb([row(), child], async (world) => {
    world.beforeQueued = () => updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => item.id === "s1" ? { ...item, title: "Renamed" } : item) }));
    assert.deepEqual((await world.post("/api/sessions/s1/delete", { piSessionId: "pi-1", title: "Notes" })).body, REJECTED);
    assert.equal(await world.log(), "");
    assert.equal((await world.post("/api/sessions/s1/delete", { piSessionId: "pi-1", title: "Renamed" })).body.status, "accepted");
    assert.deepEqual(await ids(), []);
    const log = await world.log();
    assert.match(log, /kill-session -t =pi-agent-hub-s1/u);
    assert.match(log, /kill-session -t =pi-agent-hub-c1/u);
  });
  await withWeb([row()], async (world) => {
    world.beforeQueued = () => updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => ({ ...item, worktreeOwnedByHub: true, worktreePath: "/tmp/wt", worktreeRepoRoot: "/tmp/src", worktreeBranch: "b", worktreeBaseBranch: "main" })) }));
    assert.deepEqual((await world.post("/api/sessions/s1/delete", { piSessionId: "pi-1", title: "Notes" })).body, { status: "rejected", error: "Finish or discard its worktree in the dashboard first" });
    assert.equal(await world.log(), "");
    assert.deepEqual(await ids(), ["s1:pi-1"]);
  });
});

test("a group move is undone once, and an undo after the recorded fields changed is refused", async () => {
  await withWeb([row()], async (world) => {
    const moved = await world.post("/api/sessions/s1/group", { piSessionId: "pi-1", group: "ui" });
    assert.equal(moved.body.undo.label, "Group ui");
    assert.equal((await world.post("/api/undo", { token: moved.body.undo.token })).body.status, "accepted");
    assert.equal((await loadRegistry()).sessions[0]!.group, "default");
    const again = await world.post("/api/sessions/s1/group", { piSessionId: "pi-1", group: "ui" });
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => ({ ...item, group: "beta" })) }));
    assert.deepEqual((await world.post("/api/undo", { token: again.body.undo.token })).body, { status: "rejected", error: "Notes changed since; nothing undone" });
    assert.equal((await loadRegistry()).sessions[0]!.group, "beta");
  });
});

test("a group move for a conversation replaced after the HTTP check changes nothing", async () => {
  await withWeb([row()], async (world) => {
    world.beforeQueued = replace;
    assert.deepEqual((await world.post("/api/sessions/s1/group", { piSessionId: "pi-1", group: "ui" })).body, { status: "rejected", error: "session conversation changed; move cancelled" });
    assert.equal((await loadRegistry()).sessions[0]!.group, "default");
  });
});

test("a Pi quit outside Hub reads stopped, and the web's Resume accepts it", async () => {
  await withWeb([row({ status: "running" })], async (world) => {
    // The refresh in withWeb saw no tmux session, so the running row reads stopped; Resume accepts only stopped or error.
    assert.equal((await loadRegistry()).sessions[0]!.status, "stopped");
    const resumed = await world.post("/api/sessions/s1/resume", { piSessionId: "pi-1" });
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  }, "missing");
});

test("a long refusal reaches the page bounded", async () => {
  await withWeb([row({ status: "stopped" })], async (world) => {
    world.beforeApp = async () => { throw new Error(`Cannot resume ${"x".repeat(500)}`); };
    const refused = await world.post("/api/sessions/s1/resume", { piSessionId: "pi-1" });
    assert.equal(refused.body.status, "rejected");
    assert.equal([...refused.body.error].length, 240);
    assert.match(refused.body.error, /^Cannot resume x+…$/u);
  }, "missing");
});

test("mark read for a conversation replaced after the HTTP check is refused and changes nothing", async () => {
  await withWeb([row()], async (world) => {
    world.beforeQueued = replace;
    assert.deepEqual((await world.post("/api/sessions/s1/read", { piSessionId: "pi-1" })).body, { status: "rejected", error: "Request changed; reload the page" });
    assert.deepEqual((await loadRegistry()).sessions.map((item) => [item.status, item.acknowledgedAt]), [["waiting", undefined]]);
  });
});

test("a restart that fails after its target check still starts the settle window", async () => {
  await withWeb([row({ status: "stopped" })], async (world) => {
    let calls = 0;
    world.beforeApp = async () => { calls += 1; throw new Error("tmux set-option failed: status bar"); };
    assert.equal((await world.post("/api/sessions/s1/resume", { piSessionId: "pi-1" })).body.status, "rejected");
    world.clock += 1_000;
    assert.deepEqual((await world.post("/api/sessions/s1/restart", { piSessionId: "pi-1", mode: "resume" })).body, { status: "rejected", error: "Session is starting; try again in a minute" });
    assert.equal(calls, 1);
  }, "missing");
});

test("the web's Archive ends failed and stopped subagents only, and its Undo still restores the parent", async () => {
  const child = (id: string, status: ManagedSession["status"]) => row({ id, title: id, tmuxSession: `pi-agent-hub-${id}`, status, kind: "subagent", parentId: "s1", piSessionId: undefined });
  await withWeb([row(), child("err", "error"), child("stop", "stopped"), child("run", "running")], async (world) => {
    // A present pane without a heartbeat refreshes a stopped row to starting; pi-tmux-subagents writes it stopped again.
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => item.id === "stop" ? { ...item, status: "stopped" as const } : item) }));
    const archived = await world.post("/api/sessions/s1/archive", { piSessionId: "pi-1", section: "active" });
    assert.equal(archived.body.status, "accepted");
    const kills = (await world.log()).split("\n").filter((line) => line.startsWith("kill-session"));
    assert.deepEqual(kills, ["kill-session -t =pi-agent-hub-err", "kill-session -t =pi-agent-hub-stop"]);
    assert.equal((await world.post("/api/undo", { token: archived.body.undo.token })).body.status, "accepted");
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === "s1")!.bucket, undefined);
  });
});
