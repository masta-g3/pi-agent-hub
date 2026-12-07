import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanupRetiredSessionMetadata } from "../src/app/state-migration.js";
import { ORPHAN_AGE_MS, SWEEP_INTERVAL_MS, stateSweeper, sweepOrphanState, type SweepDeps } from "../src/app/state-sweep.js";
import { tmuxSessionName, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";

const NOW = Date.now();
const OLD = (NOW - ORPHAN_AGE_MS - 60_000) / 1000;
const YOUNG = (NOW - ORPHAN_AGE_MS + 60 * 60_000) / 1000;

const row = (id: string): ManagedSession => ({ id, title: id, cwd: "/tmp", group: "default", tmuxSession: tmuxSessionName(id), status: "idle", createdAt: 1, updatedAt: 1 });

async function withState(fn: (dir: string) => Promise<void>): Promise<void> {
  // Short: a Unix socket path must stay under 104 bytes.
  const dir = await mkdtemp(join(tmpdir(), "hub-sweep-"));
  const old = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = dir;
  try { await fn(dir); } finally {
    if (old === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = old;
    await rm(dir, { recursive: true, force: true });
  }
}

async function file(path: string, age: number): Promise<string> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, "{}\n", "utf8");
  await utimes(path, age, age);
  return path;
}

/** A Unix socket; unless `listening`, one left behind by a killed process, so a connect is refused. */
async function socket(path: string, age: number, listening = false): Promise<Server | undefined> {
  await mkdir(join(path, ".."), { recursive: true });
  let server: Server | undefined;
  if (listening) {
    server = createServer();
    await new Promise<void>((done) => server!.listen(path, done));
  } else {
    // A killed listener cannot unlink its socket file.
    const child = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${JSON.stringify(path)}, () => process.kill(process.pid, "SIGKILL"))`]);
    await new Promise((done) => child.on("exit", done));
  }
  await utimes(path, age, age);
  return server;
}

const exists = (path: string) => access(path).then(() => true, () => false);
const missingTmux: SweepDeps["presence"] = async (names) => new Map(names.map((name) => [name, { presence: "missing" as const }]));

test("old orphans go; young, registered, live, excluded and unconfirmed files stay", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [row("kept")] }));
    const hb = (id: string) => join(dir, "heartbeats", `${id}.json`);
    const sock = (id: string) => join(dir, "interactions", `${id}.sock`);
    const gone = [
      await file(hb("orphan"), OLD),
      await file(join(dir, "registry.json.999999998.456.tmp"), OLD),
      await file(join(dir, "heartbeats", "x.json.999999999.1.tmp"), OLD),
      await file(join(dir, "heartbeats", "y.json.999999999.00000000-0000-4000-8000-000000000000.tmp"), OLD),
    ];
    await socket(sock("orphan"), OLD);
    gone.push(sock("orphan"));
    const kept = [
      await file(hb("young"), YOUNG),
      await file(hb("kept"), OLD),
      await file(hb("live-child"), OLD),
      await file(join(dir, "young.tmp"), YOUNG),
      await file(join(dir, `ui-state.json.${process.pid}.1.tmp`), OLD),
      await file(join(dir, "heartbeats", `z.json.${process.pid}.00000000-0000-4000-8000-000000000000.tmp`), OLD),
      await file(hb("resumed-child"), OLD),
      await file(join(dir, "registry.json.prev"), OLD),
      await file(join(dir, "registry.json.bak-2026"), OLD),
      await file(join(dir, "backups", "a.tmp"), OLD),
      await file(join(dir, "cleanup-backups", "a.tmp"), OLD),
      await file(join(dir, "workspaces", "s", "a.tmp"), OLD),
      await file(join(dir, "worktrees", "r", "a.tmp"), OLD),
      await file(join(dir, "usage", "a.json.1.1.tmp"), OLD),
      await file(join(dir, "web", "1.json.1.1.tmp"), OLD),
      await file(join(dir, "interactions", "notasocket.sock"), OLD),
    ];
    const answering = await socket(sock("answering"), OLD, true);
    kept.push(sock("answering"));
    // A child resumed by pi-tmux-subagents keeps its own `pi-tmux-subagents-` tmux name.
    const live = new Set([tmuxSessionName("live-child"), `pi-tmux-subagents-${"resumed-child".slice(0, 12)}`]);
    const presence: SweepDeps["presence"] = async (names) => new Map(names.map((name) => [name, { presence: live.has(name) ? "present" as const : "missing" as const }]));
    try {
      const counts = await sweepOrphanState(NOW, { presence });
      assert.deepEqual(counts, { heartbeats: 1, sockets: 1, tmp: 3 });
      for (const path of gone) assert.equal(await exists(path), false, path);
      for (const path of kept) assert.equal(await exists(path), true, path);

      // Unknown tmux presence keeps every heartbeat.
      await file(hb("orphan"), OLD);
      assert.equal((await sweepOrphanState(NOW, { presence: async (names) => new Map(names.map((name) => [name, { presence: "unknown" as const }])) })).heartbeats, 0);
      assert.equal(await exists(hb("orphan")), true);
    } finally {
      answering?.close();
    }
  });
});

test("a row registered or a socket replaced after the listing keeps its file", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [] }));
    const heartbeat = await file(join(dir, "heartbeats", "late.json"), OLD);
    const path = join(dir, "interactions", "swap.sock");
    await socket(path, OLD);
    let replacement: Server | undefined;
    // The probe is the last look before the unlink pass: the child registers and a new Pi takes the socket's path.
    const probe = async () => {
      await updateRegistry((registry) => ({ ...registry, sessions: [row("late")] }));
      await rm(path);
      replacement = (await socket(path, OLD, true))!;
      return "refused" as const;
    };
    try {
      assert.deepEqual(await sweepOrphanState(NOW, { presence: missingTmux, probe }), { heartbeats: 0, sockets: 0, tmp: 0 });
      assert.equal(await exists(heartbeat), true);
      assert.equal(await exists(path), true);
    } finally {
      replacement?.close();
    }
  });
});

test("a socket that does not answer in time is kept", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [] }));
    const path = join(dir, "interactions", "slow.sock");
    await socket(path, OLD);
    assert.equal((await sweepOrphanState(NOW, { probe: async () => "timeout" })).sockets, 0);
    assert.equal(await exists(path), true);
  });
});

test("doctor's count changes nothing", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [] }));
    const path = await file(join(dir, "heartbeats", "orphan.json"), OLD);
    assert.deepEqual(await sweepOrphanState(NOW, { presence: missingTmux, remove: false }), { heartbeats: 1, sockets: 0, tmp: 0 });
    assert.equal(await exists(path), true);
  });
});

test("the sweeper runs at start and then at most once an hour", async () => {
  const runs: number[] = [];
  const sweep = stateSweeper(async (now) => { runs.push(now); });
  await sweep(1_000);
  await sweep(1_000 + SWEEP_INTERVAL_MS - 1);
  await sweep(1_000 + SWEEP_INTERVAL_MS);
  assert.deepEqual(runs, [1_000, 1_000 + SWEEP_INTERVAL_MS]);
});

test("retired session-summary files are removed once, and nothing else", async () => {
  await withState(async (dir) => {
    await file(join(dir, "session-summary", "a.json"), OLD);
    await file(join(dir, "session-metadata", "b.json"), OLD);
    await file(join(dir, "registry.json"), OLD);
    await cleanupRetiredSessionMetadata();
    assert.deepEqual((await readdir(dir)).sort(), ["registry.json"]);
    await cleanupRetiredSessionMetadata();
  });
});

test("a symlinked heartbeats or interactions directory is never followed", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [] }));
    const outside = await mkdtemp(join(tmpdir(), "hub-sweep-outside-"));
    try {
      const victim = await file(join(outside, "orphan.json"), OLD);
      const tmp = await file(join(outside, "a.json.1.1.tmp"), OLD);
      await symlink(outside, join(dir, "heartbeats"));
      await symlink(outside, join(dir, "interactions"));
      assert.deepEqual(await sweepOrphanState(NOW, { presence: missingTmux }), { heartbeats: 0, sockets: 0, tmp: 0 });
      assert.equal(await exists(victim), true);
      assert.equal(await exists(tmp), true);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test("without an answering tmux server no heartbeat is an orphan", async () => {
  await withState(async (dir) => {
    await updateRegistry(() => ({ version: 1, sessions: [] }));
    const path = await file(join(dir, "heartbeats", "orphan.json"), OLD);
    const old = { TMUX: process.env.TMUX, TMUX_TMPDIR: process.env.TMUX_TMPDIR };
    // An empty socket dir: "no server running", which the refresh reads as missing but the sweep must not.
    delete process.env.TMUX;
    process.env.TMUX_TMPDIR = dir;
    try {
      assert.equal((await sweepOrphanState(NOW)).heartbeats, 0);
      assert.equal(await exists(path), true);
    } finally {
      for (const [key, value] of Object.entries(old)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
});
