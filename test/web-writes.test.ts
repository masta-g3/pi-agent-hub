import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SessionsController } from "../src/app/controller.js";
import { createRegistryMutator } from "../src/app/refresh-loop.js";
import { deleteManagedSession } from "../src/app/delete-session.js";
import { forkManagedSession, restartManagedSession, restartManagedSessionFresh, startFork, type HistoricalForkInput, type HistoricalForkResult } from "../src/app/session-lifecycle.js";
import { heartbeatPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";
import { webWrites, type WebApps } from "../src/web/run-web.js";
import { createWebServer } from "../src/web/server.js";
import { managedSession, overrideEnv, fakeBin, loggingTmux, pathWith } from "./helpers.js";

const row = (overrides: Partial<ManagedSession> = {}) => managedSession("s1", { title: "Notes", cwd: "/tmp/project", status: "waiting", piSessionId: "pi-1", ...overrides });

/** Another Hub process replacing the conversation, as a restart-new does. */
const replace = () => updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => item.id === "s1" ? { ...item, piSessionId: "pi-2", updatedAt: item.updatedAt + 1 } : item) }));

interface World {
  post(path: string, body: unknown): Promise<{ status: number; body: any }>;
  /** Runs once at the start of the next queued web operation: the gap between the HTTP check and the queue. */
  beforeQueued?: () => Promise<unknown>;
  /** Runs once inside the next app call, before it: the gap between the web's own check and the app's last check. */
  beforeApp?: () => Promise<unknown>;
  log(): Promise<string>;
  /** What reached the message fork engine, and what it does with it. */
  edits: HistoricalForkInput[];
  refresh(): Promise<unknown>;
  /** The ids the page's list is built from. */
  listed(): string[];
  /** The exact ending of a listed subagent. */
  ending(id: string): { id: string; at: number };
  outcome?: (input: HistoricalForkInput) => Promise<HistoricalForkResult>;
  /** Fails the refresh that follows the next queued write. */
  refreshFails?: boolean;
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
  const log = join(root, "tmux.log");
  const history = join(root, "saved.jsonl");
  const staticDir = join(root, "static");
  await mkdir(staticDir);
  await writeFile(history, "{}\n", "utf8");
  const listed = sessions.map((item) => `${item.tmuxSession}\\t\\t\\n`).join("");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, `[ "$1" = "list-sessions" ] && printf '${listed}'\n`) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  const world = { log: () => readFile(log, "utf8").catch(() => ""), clock: 1_000_000, presence, edits: [] as HistoricalForkInput[] } as World;
  const once = async (key: "beforeQueued" | "beforeApp") => { const hook = world[key]; world[key] = undefined; await hook?.(); };
  const gated = <A extends unknown[], R>(app: (...args: A) => Promise<R>) => async (...args: A) => { await once("beforeApp"); return app(...args); };
  const apps: WebApps = {
    restart: gated(restartManagedSession),
    restartFresh: gated(restartManagedSessionFresh),
    fork: gated(forkManagedSession),
    delete: gated((id: string, expected: { piSessionId?: string }) => deleteManagedSession(id, { expected })),
    rename: async () => { throw new Error("rename is not under test"); },
    forkFromMessage: gated(async (input: HistoricalForkInput) => { world.edits.push(input); return world.outcome ? world.outcome(input) : { status: "refused" as const, reason: "no outcome" }; }),
  };
  try {
    await updateRegistry(() => ({ version: 1, sessions: sessions.map((item) => ({ ...item, sessionFile: history })) }));
    const controller = new SessionsController(undefined, async () => world.presence);
    await controller.refresh();
    const mutate = createRegistryMutator({
      pause: () => once("beforeQueued"), resume() {}, render() {},
      async refresh() { if (world.refreshFails) throw new Error("refresh failed"); await controller.refresh(); },
    });
    const writes = webWrites({ controller, mutate, apps, now: () => world.clock });
    const web = createWebServer({
      staticDir, sessions: () => controller.snapshot().sessions,
      loadState: async () => { throw new Error("no bridge"); }, loadConversation: async () => { throw new Error("no bridge"); },
      submitAnswer: async () => {}, sendMessage: async () => {}, touch: async () => {}, ...writes,
    });
    await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
    world.refresh = () => controller.refresh();
    world.listed = () => controller.snapshot().sessions.map((item) => item.id);
    world.ending = (id) => ({ id, at: controller.snapshot().sessions.find((item) => item.id === id)!.ended!.at });
    const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
    world.post = async (path, body) => {
      const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    try { await fn(world); } finally { await web.close(); }
  } finally {
    restore();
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

/** The nth compact fork once it is launched; `end` publishes its result as its Pi would. */
async function compactLaunch(world: World, nth = 0): Promise<{ id: string; end(phase: "complete" | "error", message?: string): Promise<void> }> {
  for (let poll = 0; poll < 500; poll += 1) {
    const launch = [...(await world.log()).matchAll(/new-session .*?-s pi-agent-hub-(\S+) .*?PI_AGENT_HUB_FORK_COMPACT='([^']+)'/gu)][nth];
    const fork = launch && (await loadRegistry()).sessions.find((item) => item.tmuxSession === `pi-agent-hub-${launch[1]}`);
    if (fork) return {
      id: fork.id,
      async end(phase, message) {
        await mkdir(dirname(heartbeatPath(fork.id)), { recursive: true });
        await writeFile(heartbeatPath(fork.id), JSON.stringify({ managedSessionId: fork.id, cwd: "/tmp/project", piSessionId: `pi-${fork.id}`, state: phase === "error" ? "error" : "waiting", stateSince: 1, updatedAt: Date.now(), message, operation: { kind: "fork-compact", phase, id: launch[2] } }), "utf8");
      },
    };
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("no compact fork was launched");
}

test("fork answers with the new id; a failure after the launch is accepted with a note, one before it is rejected", async () => {
  await withWeb([row()], async (world) => {
    const created = await world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", group: "ui" });
    assert.equal(created.body.status, "accepted");
    const fork = (await loadRegistry()).sessions.find((item) => item.id === created.body.id)!;
    assert.equal(fork.group, "ui");
    // The compaction fails once the fork is launched: the fork exists and the answer says which step did not finish.
    const answer = world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true });
    const { id: forkId, end } = await compactLaunch(world);
    await end("error", "Rules reset receipt missing");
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

test("a compacting fork is listed at once and holds no other action, and is reported only when its compaction ends", async () => {
  await withWeb([row(), row({ id: "s2", title: "Other", tmuxSession: "pi-agent-hub-s2", piSessionId: "pi-2" })], async (world) => {
    let answered = 0;
    const fork = () => world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true }).finally(() => { answered += 1; });
    const first = fork();
    const one = await compactLaunch(world);
    // Each of these waits for the queue: another session, the source itself, and a second fork of the same source.
    assert.equal((await world.post("/api/sessions/s2/open", { piSessionId: "pi-2" })).body.status, "accepted");
    assert.equal((await world.post("/api/sessions/s1/group", { piSessionId: "pi-1", group: "moved" })).body.status, "accepted");
    const second = fork();
    const two = await compactLaunch(world, 1);
    assert.equal(answered, 0, "neither fork is reported before its compaction ends");
    assert.ok(world.listed().includes(one.id));

    await two.end("complete");
    assert.deepEqual((await second).body, { status: "accepted", id: two.id });
    assert.equal(answered, 1, "one fork's end does not report the other");
    await one.end("complete");
    assert.deepEqual((await first).body, { status: "accepted", id: one.id });
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.title), ["Notes", "Other", "Fork · Notes", "Fork · Notes · 2"]);
  });
});

test("a compact fork keeps its answer when the refresh after its launch fails, and is not reported as made once deleted", async () => {
  await withWeb([row()], async (world) => {
    world.refreshFails = true;
    const kept = world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true });
    const fork = await compactLaunch(world);
    await fork.end("error", "Model refused");
    assert.deepEqual((await kept).body, { status: "accepted", id: fork.id, note: "Forked; compaction did not finish: Model refused" });

    world.refreshFails = false;
    const lost = world.post("/api/sessions/s1/fork", { piSessionId: "pi-1", compact: true });
    const gone = await compactLaunch(world, 1);
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((item) => item.id !== gone.id) }));
    await gone.end("error", "Pi stopped");
    assert.deepEqual((await lost).body, { status: "rejected", error: "The fork was deleted before its compaction finished" });
  });
});

test("a dashboard's compact fork leaves the queue at its launch, and quitting neither waits for it nor ends it", async () => {
  await withWeb([row()], async (world) => {
    const queue = createRegistryMutator({ async pause() {}, resume() {}, async refresh() {}, render() {} });
    const fork = await startFork(queue, true, (hooks) => forkManagedSession("s1", hooks));
    let ended = false;
    void fork.finished.then(() => { ended = true; });
    await queue(async () => {});
    assert.equal(ended, false);
    const launched = await compactLaunch(world);
    assert.equal(launched.id, fork.id);
    await launched.end("error", "Model refused");
    assert.deepEqual(await fork.finished, { note: "Forked; compaction did not finish: Model refused" });

    // A process with nothing left but the wait exits at once.
    const lifecycle = new URL("../src/app/session-lifecycle.js", import.meta.url).href;
    const script = `const { startFork, forkManagedSession } = await import(${JSON.stringify(lifecycle)}); await startFork((run) => run(), true, (hooks) => forkManagedSession("s1", hooks));`;
    const started = Date.now();
    await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { timeout: 12_000 });
    const left = (await loadRegistry()).sessions.length;
    assert.equal(left, 3, `the fork stays after ${Date.now() - started} ms`);
    assert.doesNotMatch(await world.log(), /kill-session/u);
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
    const kills = (await world.log()).split(/\n| ; /u).filter((line) => line.startsWith("kill-session"));
    assert.deepEqual(kills, ["kill-session -t =pi-agent-hub-err", "kill-session -t =pi-agent-hub-stop"]);
    assert.equal((await world.post("/api/undo", { token: archived.body.undo.token })).body.status, "accepted");
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === "s1")!.bucket, undefined);
  });
});

const SUBMISSION = "11111111-1111-4111-8111-111111111111";
const EDIT = { piSessionId: "pi-1", instanceId: "inst-1", branchId: "b", entryId: "m1", forkToken: "a".repeat(64), submissionId: SUBMISSION, text: "Use DuckDB" };
const ATTEMPT = { piSessionId: "pi-1", entryId: "m1", submissionId: SUBMISSION };
const ORIGIN = { sourceId: "s1", sourcePiSessionId: "pi-1", entryId: "m1", piSessionId: "pi-fork", submissionId: SUBMISSION };
const forkRow = (overrides: Partial<ManagedSession> = {}) => managedSession("fork-1", { title: "Fork · Notes", cwd: "/tmp/project", status: "running", piSessionId: "pi-fork", forkOrigin: ORIGIN, ...overrides });
const addRow = (item: ManagedSession) => updateRegistry((registry) => ({ ...registry, sessions: [...registry.sessions, item] }));
/** The live bridge a heartbeat names; the row itself stores none. */
const beat = (instanceId: string) => writeFile(heartbeatPath("s1"), JSON.stringify({ managedSessionId: "s1", cwd: "/tmp/project", state: "waiting", updatedAt: Date.now(), stateSince: 1, piSessionId: "pi-1", interaction: { version: 1, instanceId } }), "utf8");

test("an edit reaches the engine once and answers with the verified fork, though the refresh after it fails", async () => {
  await withWeb([row()], async (world) => {
    await mkdir(dirname(heartbeatPath("s1")), { recursive: true });
    await beat("inst-1");
    await world.refresh();
    world.outcome = async () => { await addRow(forkRow()); return { status: "accepted", forkId: "fork-1" }; };
    world.refreshFails = true;
    const answer = await world.post("/api/sessions/s1/fork-from-message", EDIT);
    assert.deepEqual(answer, { status: 200, body: { status: "accepted", forkId: "fork-1", forkPiSessionId: "pi-fork" } });
    assert.deepEqual(world.edits, [{ source: { managedId: "s1", piSessionId: "pi-1", instanceId: "inst-1" }, selection: { branchId: "b", entryId: "m1", forkToken: EDIT.forkToken }, submissionId: SUBMISSION, text: "Use DuckDB" }]);
    assert.equal(await world.log(), "");
  });
});

test("an edit whose conversation or bridge is replaced before its turn in the queue never reaches the engine", async () => {
  for (const change of [replace, () => beat("inst-2")]) {
    await withWeb([row()], async (world) => {
      await mkdir(dirname(heartbeatPath("s1")), { recursive: true });
      await beat("inst-1");
      await world.refresh();
      world.beforeQueued = change;
      const answer = await world.post("/api/sessions/s1/fork-from-message", EDIT);
      assert.deepEqual(answer, { status: 409, body: { status: "refused", error: "Conversation changed; choose the message again", stale: true } });
      assert.deepEqual(world.edits, []);
    });
  }
});

test("a lost answer finds only its own fork, still linked to its source, and the lookup changes nothing", async () => {
  const pending = { file: "/tmp/fork.jsonl", piSessionId: "pi-fork", device: "1", inode: "2" };
  for (const [name, rows, status] of [
    ["saved", [forkRow()], "found"],
    ["stopped", [forkRow({ status: "stopped" })], "found"],
    ["reserved", [forkRow({ piSessionId: undefined, pendingFork: pending })], "pending"],
    ["none", [], "not-confirmed"],
    ["deleted source link", [forkRow({ forkOrigin: { ...ORIGIN, sourceId: "other" } })], "not-confirmed"],
    ["another prompt", [forkRow({ forkOrigin: { ...ORIGIN, entryId: "m2" } })], "not-confirmed"],
    ["another attempt", [forkRow({ forkOrigin: { ...ORIGIN, submissionId: SUBMISSION.replace("1", "2") } })], "not-confirmed"],
    ["replaced fork", [forkRow({ piSessionId: "pi-new" })], "not-confirmed"],
    ["ambiguous", [forkRow(), { ...forkRow(), id: "fork-2" }], "not-confirmed"],
  ] as const) {
    await withWeb([row({ status: "stopped" }), ...rows], async (world) => {
      const before = JSON.stringify(await loadRegistry());
      for (let turn = 0; turn < 2; turn += 1) {
        const answer = await world.post("/api/sessions/s1/fork-check", ATTEMPT);
        assert.deepEqual(answer, { status: 200, body: { status, ...(status === "found" ? { forkId: "fork-1", forkPiSessionId: "pi-fork" } : {}) } }, name);
      }
      assert.equal(JSON.stringify(await loadRegistry()), before);
      assert.equal(await world.log(), "");
    }, "missing");
  }
});

test("a reservation is not pending for a source replaced after the last snapshot", async () => {
  const reserved = forkRow({ piSessionId: undefined, pendingFork: { file: "/tmp/fork.jsonl", piSessionId: "pi-fork", device: "1", inode: "2" } });
  await withWeb([row(), reserved], async (world) => {
    await replace();
    assert.deepEqual(await world.post("/api/sessions/s1/fork-check", ATTEMPT), { status: 200, body: { status: "not-confirmed" } });
    assert.equal(await world.log(), "");
  });
});

test("a fork replaced between its lookup and its opening is neither shown nor stamped", async () => {
  await withWeb([row(), forkRow({ unopened: true })], async (world) => {
    assert.equal((await world.post("/api/sessions/s1/fork-check", ATTEMPT)).body.status, "found");
    world.beforeQueued = () => updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((item) => item.id === "fork-1" ? { ...item, piSessionId: "pi-new" } : item) }));
    assert.equal((await world.post("/api/sessions/fork-1/open", { piSessionId: "pi-fork" })).body.status, "rejected");
    assert.equal((await loadRegistry()).sessions[1]!.unopened, true);
    assert.equal((await world.post("/api/sessions/s1/fork-check", ATTEMPT)).body.status, "not-confirmed");
  });
});

test("the web takes ended subagents off its own list and puts them back; the registry and the saved answer stay", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "pi-agent-hub-job-")), "kid");
  await mkdir(dir);
  const resultPath = join(dir, "result.md");
  await writeFile(resultPath, "Two findings.\n");
  const kid = (id: string) => managedSession(id, { kind: "subagent", parentId: "s1", agentName: id, status: "running", resultPath });
  await withWeb([row(), kid("kid"), kid("kid2")], async (world) => {
    const drop = async (...gone: string[]) => { await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((item) => !gone.includes(item.id)) })); await world.refresh(); };
    await drop("kid", "kid2");
    assert.deepEqual(world.listed().sort(), ["kid", "kid2", "s1"]);
    const before = await loadRegistry();
    const remove = (endings: unknown) => world.post("/api/sessions/s1/remove-agents", { endings });
    const both = [world.ending("kid"), world.ending("kid2")];
    const removed = await remove(both);
    assert.equal(removed.body.undo.label, "Removed 2 subagents");
    assert.deepEqual(world.listed(), ["s1"]);
    await world.refresh();
    assert.deepEqual(world.listed(), ["s1"], "a refresh does not bring them back");
    assert.equal((await remove(both)).body.error, "No longer in the list");
    // One runs again before the undo.
    await updateRegistry((registry) => ({ ...registry, sessions: [...registry.sessions, kid("kid")] }));
    await world.refresh();
    assert.deepEqual((await world.post("/api/undo", { token: removed.body.undo.token })).body.note, "Restored 1 of 2; the others run again or are gone");
    assert.deepEqual(world.listed().sort(), ["kid", "kid2", "s1"]);
    await drop("kid");
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.id), before.sessions.map((item) => item.id));
    assert.equal(await readFile(resultPath, "utf8"), "Two findings.\n");
    const last = await remove([world.ending("kid2")]);
    await drop("s1");
    assert.deepEqual((await world.post("/api/undo", { token: last.body.undo.token })).body, { status: "rejected", error: "Not restored \u00b7 its parent is gone" });
    assert.equal(await world.log(), "", "no tmux session is touched");
  });
});
