import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeSessions, type HeartbeatCache } from "../src/app/session-observation.js";
import { writeJsonAtomic } from "../src/core/atomic-json.js";
import { heartbeatPath } from "../src/core/paths.js";
import { createSessionRecord } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";

test("a stalled heartbeat does not block observation of other sessions", async () => {
  const first = createSessionRecord({ cwd: "/tmp/first" });
  const second = createSessionRecord({ cwd: "/tmp/second" });
  let aborted = false;
  const observations = await observeSessions([first, second], {
    presenceSnapshot: async () => new Map([
      [first.tmuxSession, { presence: "present" as const }],
      [second.tmuxSession, { presence: "present" as const }],
    ]),
    heartbeatTimeoutMs: 20,
    heartbeat: (id, signal) => id === first.id
      ? new Promise(() => { signal?.addEventListener("abort", () => { aborted = true; }); })
      : Promise.resolve(undefined),
  });
  assert.equal(aborted, true);
  assert.equal(observations.size, 2);
  assert.equal(observations.get(first.id)?.heartbeat, undefined);
  assert.equal(observations.get(second.id)?.presence, "present");
});

test("all heartbeat reads start before stalled reads time out and retain input order", async () => {
  const sessions = [createSessionRecord({ cwd: "/tmp/first" }), createSessionRecord({ cwd: "/tmp/second" })];
  const started: string[] = [];
  const startedAtTimeout: number[] = [];
  const observations = await observeSessions(sessions, {
    presenceSnapshot: async () => new Map(sessions.map((session) => [session.tmuxSession, { presence: "present" as const }])),
    heartbeatTimeoutMs: 20,
    heartbeat: (id, signal) => {
      started.push(id);
      signal?.addEventListener("abort", () => { startedAtTimeout.push(started.length); });
      return new Promise(() => {});
    },
  });
  assert.deepEqual(startedAtTimeout, [2, 2]);
  assert.deepEqual([...observations.keys()], sessions.map((session) => session.id));
});

async function withHeartbeatDir(fn: (write: (id: string, body: unknown) => Promise<void>) => Promise<void>): Promise<void> {
  const oldDir = process.env.PI_AGENT_HUB_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-observation-"));
  process.env.PI_AGENT_HUB_DIR = dir;
  try {
    await mkdir(join(dir, "heartbeats"), { recursive: true });
    // Atomic like the extension's heartbeat writes: a new file renamed over the old one.
    await fn((id, body) => writeJsonAtomic(heartbeatPath(id), body));
  } finally {
    if (oldDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = oldDir;
    await rm(dir, { recursive: true, force: true });
  }
}

const presentAll = (sessions: readonly ManagedSession[]) => async () => new Map(sessions.map((session) => [session.tmuxSession, { presence: "present" as const }]));
const beat = (id: string, overrides: Record<string, unknown> = {}) => ({ managedSessionId: id, cwd: "/tmp/api", state: "waiting", stateSince: 1, updatedAt: 1_000, ...overrides });

test("a cached heartbeat is parsed once while the file is unchanged and again after an atomic rewrite", async () => {
  await withHeartbeatDir(async (write) => {
    const session = createSessionRecord({ cwd: "/tmp/api" });
    const cache: HeartbeatCache = new Map();
    const observe = () => observeSessions([session], { presenceSnapshot: presentAll([session]), heartbeatCache: cache });
    await write(session.id, beat(session.id));
    const first = (await observe()).get(session.id)?.heartbeat;
    assert.equal(first?.state, "waiting");
    for (let tick = 0; tick < 5; tick += 1) assert.equal((await observe()).get(session.id)?.heartbeat, first);

    await write(session.id, beat(session.id, { state: "running", updatedAt: 2_000 }));
    const rewritten = (await observe()).get(session.id)?.heartbeat;
    assert.notEqual(rewritten, first);
    assert.equal(rewritten?.state, "running");
    assert.equal(rewritten?.updatedAt, 2_000);
  });
});

test("cached and uncached observation agree on present, invalid, foreign and deleted heartbeats", async () => {
  await withHeartbeatDir(async (write) => {
    const sessions = [createSessionRecord({ cwd: "/tmp/a" }), createSessionRecord({ cwd: "/tmp/b" })];
    const [a, b] = sessions as [ManagedSession, ManagedSession];
    const cache: HeartbeatCache = new Map();
    const both = async () => {
      const cached = await observeSessions(sessions, { presenceSnapshot: presentAll(sessions), heartbeatCache: cache });
      const plain = await observeSessions(sessions, { presenceSnapshot: presentAll(sessions) });
      assert.deepEqual(cached, plain);
      return cached;
    };
    await write(a.id, beat(a.id, { interaction: { version: 1, instanceId: "bridge-1" }, model: { provider: "p", id: "m" } }));
    await write(b.id, beat(b.id));
    assert.equal((await both()).get(a.id)?.heartbeat?.interaction?.instanceId, "bridge-1");

    await writeFile(heartbeatPath(b.id), "{ not json", "utf8");
    assert.equal((await both()).get(b.id)?.heartbeat, undefined);
    await write(b.id, beat(a.id));
    assert.equal((await both()).get(b.id)?.heartbeat, undefined);
    await write(b.id, beat(b.id, { state: "error", message: "boom" }));
    assert.equal((await both()).get(b.id)?.heartbeat?.state, "error");

    await rm(heartbeatPath(a.id));
    assert.equal((await both()).get(a.id)?.heartbeat, undefined);
    assert.equal(cache.has(a.id), false);
  });
});

test("the heartbeat cache drops ids that are no longer observed", async () => {
  await withHeartbeatDir(async (write) => {
    const sessions = [createSessionRecord({ cwd: "/tmp/a" }), createSessionRecord({ cwd: "/tmp/b" })];
    const cache: HeartbeatCache = new Map();
    for (const session of sessions) await write(session.id, beat(session.id));
    await observeSessions(sessions, { presenceSnapshot: presentAll(sessions), heartbeatCache: cache });
    assert.deepEqual([...cache.keys()].sort(), sessions.map((session) => session.id).sort());
    await observeSessions(sessions.slice(1), { presenceSnapshot: presentAll(sessions), heartbeatCache: cache });
    assert.deepEqual([...cache.keys()], [sessions[1]!.id]);
  });
});
