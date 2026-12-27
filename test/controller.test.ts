import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fsPromises, { access, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createAttentionDeliveryState, observeAttentionDelivery } from "../src/app/attention-delivery.js";
import { SessionsController } from "../src/app/controller.js";
import { heartbeatPath, multiRepoWorkspacePath } from "../src/core/paths.js";
import { loadRegistry, registryLockPath, updateRegistry } from "../src/core/registry.js";
import { HEARTBEAT_STALE_MS } from "../src/core/status.js";
import { sessionUndo, type RegistryChange, type UndoKind } from "../src/core/session-undo.js";
import { createSessionTreeIndex, orderedSessionRows } from "../src/core/session-tree.js";
import type { ManagedSession } from "../src/core/types.js";
import type { TmuxPresence, TmuxPresenceResult } from "../src/core/tmux.js";
import { runTmuxChain } from "./fixtures/tmux-chain.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { buildInboxSnapshot } from "../src/web/inbox.js";
import { createRequestNotifier } from "../src/web/push.js";
import { managedSession, withEnv } from "./helpers.js";

function session(status: ManagedSession["status"], overrides: Partial<ManagedSession> = {}): ManagedSession {
  const title = overrides.title ?? "api";
  return managedSession(overrides.id ?? "s1", { title, cwd: `/tmp/${title}`, status, ...overrides });
}

test("controller snapshots expose bounded session state without raw pane output", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("idle")] });

  assert.equal("preview" in controller.snapshot(), false);
  controller.move(1);
  assert.equal("preview" in controller.snapshot(), false);
});

test("nested subagent status stays inside its stable group", () => {
  const controller = new SessionsController({
    version: 1,
    sessions: [
      session("idle", { id: "default", title: "default", group: "default" }),
      session("idle", { id: "work", title: "work", group: "work" }),
      session("error", { id: "worker", title: "worker", group: "work", kind: "subagent", parentId: "work" }),
    ],
  });

  assert.equal(controller.snapshot().selectedId, "default");
  controller.move(1);
  assert.equal(controller.snapshot().selectedId, "work");
  controller.move(1);
  assert.equal(controller.snapshot().selectedId, "worker");
});

test("filter matches additional repo basenames", () => {
  const controller = new SessionsController({
    version: 1,
    sessions: [
      session("idle", { id: "api", title: "api", cwd: "/repo/api", additionalCwds: ["/repo/web-client"] }),
      session("idle", { id: "docs", title: "docs", cwd: "/repo/docs" }),
    ],
  });

  controller.setFilter("web-client");

  assert.equal(controller.snapshot().selectedId, "api");
});

test("moveSessionToGroup appends only when changing groups", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "a", title: "a", group: "default", order: 0 }),
        session("idle", { id: "b", title: "b", group: "default", order: 1 }),
        session("idle", { id: "work", title: "work", group: "work", order: 0 }),
      ],
    };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);

    await controller.moveSessionToGroup("a", "default");
    assert.deepEqual(controller.snapshot().registry.sessions.find((item) => item.id === "a")?.order, 0);
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "a")?.updatedAt, 1);

    await controller.moveSessionToGroup("a", "work");
    assert.deepEqual(controller.snapshot().registry.sessions.find((item) => item.id === "a")?.order, 1);
  });
});

const withTempSessionsDir = async (fn: () => Promise<void>) => withEnv({ PI_AGENT_HUB_DIR: await mkdtemp(join(tmpdir(), "pi-agent-hub-controller-")) }, fn);

/** Writes a heartbeat file the way the extension does: one JSON line. */
async function seedHeartbeat(id: string, heartbeat: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(heartbeatPath(id)), { recursive: true });
  await writeFile(heartbeatPath(id), `${JSON.stringify(heartbeat)}\n`, "utf8");
}

async function assertPathMissing(path: string): Promise<void> {
  await assert.rejects(() => access(path), (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT");
}

test("removeSession removes child rows with their parent", () => {
  const controller = new SessionsController({
    version: 1,
    sessions: [
      session("idle", { id: "parent", title: "parent", order: 0 }),
      session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent", agentName: "scout" }),
      session("idle", { id: "sibling", title: "sibling", order: 1 }),
    ],
  });

  controller.removeSession("parent");

  assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["sibling"]);
  assert.equal(controller.snapshot().selectedId, "sibling");
});

test("runtime status evidence is transient and follows causal session changes", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api" })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");

    await controller.refresh(100);
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence?.reason, "heartbeat-missing");
    const persisted = await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8");
    assert.doesNotMatch(persisted, /statusEvidence|observedAt/);

    await controller.moveSessionToGroup("api", "work", 101);
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence?.reason, "heartbeat-missing");

    await controller.acknowledgeSession("api", 102);
    assert.equal(controller.snapshot().sessions[0]?.status, "idle");
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence, undefined);

    await controller.refresh(103);
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence?.reason, "heartbeat-missing");
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence?.acknowledgement.state, "read");
  });
});

test("a failed tmux query changes no row field, keeps live metadata and prunes nothing", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const archivedAt = now - 8 * 24 * 60 * 60 * 1000;
    const registry = { version: 1 as const, sessions: [
      session("running", { id: "api" }),
      session("idle", { id: "child", kind: "subagent" as const, parentId: "api", agentName: "scout" }),
      session("stopped", { id: "old", title: "old", bucket: "archived" as const, bucketChangedAt: archivedAt }),
    ] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "running", stateSince: now - 1_000, updatedAt: now,
      interaction: { version: 1, instanceId: "bridge-1" },
      activity: { current: { tool: "bash", detail: "npm test" }, calls: 1 },
      model: { provider: "anthropic", id: "claude" },
    });
    let presence: TmuxPresence = "present";
    const controller = new SessionsController(registry, async () => presence);
    await controller.refresh(now);
    const before = controller.snapshot().sessions.find((row) => row.id === "api")!;
    assert.equal(before.status, "running");
    assert.equal(before.interaction?.instanceId, "bridge-1");
    assert.equal(before.model?.id, "claude");
    assert.equal(before.statusEvidence?.reason, "heartbeat-active");
    const persisted = await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8");

    presence = "unknown";
    await controller.refresh(now + 1);
    const after = controller.snapshot();
    // The registry round-trips through JSON, which drops undefined fields.
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(after.sessions.find((row) => row.id === "api")), plain(before));
    assert.deepEqual(after.registry.sessions.map((row) => row.id), ["api", "child", "old"]);
    assert.equal(await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8"), persisted);
  });
});

test("a conversation replaced by another process drops the old Pi's live metadata even on a failed tmux query", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api", piSessionId: "pi-old" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", piSessionId: "pi-old", cwd: "/tmp/api", state: "waiting", stateSince: now - 1_000, updatedAt: now,
      interaction: { version: 1, instanceId: "bridge-old" },
      context: { version: 1, updatedAt: now, attention: { requestId: "req-old", kind: "question", text: "Old question?" } },
    });
    let presence: TmuxPresence = "present";
    const controller = new SessionsController(registry, async () => presence);
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.interaction?.instanceId, "bridge-old");

    // Another Hub process restarts the row into a new conversation; this dashboard's next tmux query fails.
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((row) => ({ ...row, piSessionId: "pi-new", status: "starting" as const, updatedAt: row.updatedAt + 1 })) }));
    presence = "unknown";
    await controller.refresh(now + 1);
    const row = controller.snapshot().sessions[0]!;
    assert.deepEqual([row.piSessionId, row.status], ["pi-new", "starting"]);
    assert.equal(row.interaction, undefined);
    assert.equal(row.context, undefined);

    // Same again for a row moved to another tmux session before the failed query: the observation names the new target too.
    presence = "present";
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, piSessionId: "pi-old", updatedAt: item.updatedAt + 1 })) }));
    await controller.refresh(now + 2);
    assert.equal(controller.snapshot().sessions[0]?.interaction?.instanceId, "bridge-old");
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, tmuxSession: "pi-agent-hub-moved", updatedAt: item.updatedAt + 1 })) }));
    presence = "unknown";
    await controller.refresh(now + 3);
    assert.equal(controller.snapshot().sessions[0]?.interaction, undefined);

    // A heartbeat from another conversation than the row's (rejected) leaves nothing a later failed query keeps.
    presence = "present";
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, piSessionId: "pi-replacement", updatedAt: item.updatedAt + 1 })) }));
    await controller.refresh(now + 4);
    presence = "unknown";
    await controller.refresh(now + 5);
    assert.equal(controller.snapshot().sessions[0]?.interaction, undefined);
    assert.equal(controller.snapshot().sessions[0]?.context, undefined);
  });
});

test("a gone tmux session reads stopped, outside Health", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "missing");
    await controller.refresh(10);
    const row = controller.snapshot().sessions[0]!;
    assert.equal(row.status, "stopped");
    assert.equal(row.error, undefined);
    assert.equal(row.statusEvidence?.reason, "tmux-missing");
  });
});

test("refresh prunes subagent rows whose tmux sessions are gone", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "parent", title: "parent", order: 0 }),
        session("waiting", { id: "child", title: "child", kind: "subagent" as const, parentId: "parent", agentName: "scout" }),
      ],
    };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);

    await controller.refresh(10);

    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["parent"]);
  });
});

test("stable refreshes do not rewrite the registry", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api" })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");

    await controller.refresh(100);
    const path = join(process.env.PI_AGENT_HUB_DIR!, "registry.json");
    const first = await stat(path, { bigint: true });
    await controller.refresh(100);
    const second = await stat(path, { bigint: true });

    assert.equal(second.ino, first.ino);
    assert.equal(second.mtimeNs, first.mtimeNs);
  });
});

test("a fork that is still compacting neither shows nor announces the request it copied from its source", async () => {
  await withTempSessionsDir(async () => {
    const now = Date.now();
    const attention = { kind: "question", text: "Ship it?", requestId: "req-source" };
    const beat = (extra: object) => ({ managedSessionId: "fork", cwd: "/tmp/fork", piSessionId: "pi-fork", state: "waiting", stateSince: now, updatedAt: now, context: { version: 1, updatedAt: 1, ticket: { id: "old-001" }, attention }, ...extra });
    await updateRegistry(() => ({ version: 1, sessions: [managedSession("fork", { cwd: "/tmp/fork", status: "starting" })] }));
    const controller = new SessionsController(undefined, async () => "present");
    const pushed: string[] = [];
    const web = createRequestNotifier([], (message) => { pushed.push(message.body); });
    let terminal = createAttentionDeliveryState([]);
    const observe = async (extra: object) => {
      await seedHeartbeat("fork", beat(extra));
      await controller.refresh();
      const sessions = controller.snapshot().sessions;
      web.observe(sessions);
      const seen = observeAttentionDelivery(terminal, sessions);
      terminal = seen.state;
      return { context: sessions[0]!.context, asks: buildInboxSnapshot(sessions, now).tiers.some((tier) => tier.sessions.some((row) => row.attention)), pushed: pushed.length, announced: seen.fresh.length };
    };

    const pending = await observe({ stateSince: 7, operation: { kind: "fork-compact", phase: "running", id: "op-1" } });
    assert.deepEqual(pending, { context: { version: 1, updatedAt: 1, ticket: { id: "old-001" } }, asks: false, pushed: 0, announced: 0 });
    // Pi waits idle for the reset before it compacts: both list rows and the card say compacting from the launch.
    const row = controller.snapshot().sessions[0]!;
    assert.deepEqual([row.status, row.activity], ["running", { compaction: { phase: "running", at: 7 } }]);
    assert.equal(buildInboxSnapshot([row], now).tiers.flatMap((tier) => tier.sessions)[0]?.line?.kind, "compacting");
    assert.match(new SessionsView(controller, () => {}).render(120).join("\n"), /Compacting/);
    // A failed compaction leaves its operation on the heartbeat for good: what the reader then does in the fork must show.
    const own = await observe({ operation: { kind: "fork-compact", phase: "error", id: "op-1" }, context: { version: 1, updatedAt: 2, attention: { ...attention, requestId: "req-own" } } });
    assert.deepEqual([own.asks, own.pushed, own.announced], [true, 1, 1]);
  });
});

test("a settled heartbeat from another conversation never rewrites the registry, while a real status change still does", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", piSessionId: "pi-confirmed", sessionFile: "/tmp/confirmed.jsonl", acknowledgedAt: now })] };
    await updateRegistry(() => registry);
    const writeHeartbeat = (state: string) => seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", piSessionId: "pi-other", piSessionFile: "/tmp/other.jsonl", piSessionName: "Other conversation",
      state, stateSince: now - 10, updatedAt: now,
    });
    await writeHeartbeat("waiting");
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(now);
    const path = join(process.env.PI_AGENT_HUB_DIR!, "registry.json");
    const settled = await readFile(path, "utf8");
    const first = await stat(path, { bigint: true });

    await controller.refresh(now + 1_000);
    await controller.refresh(now + 2_000);

    const second = await stat(path, { bigint: true });
    assert.equal(await readFile(path, "utf8"), settled);
    assert.equal(second.ino, first.ino);
    assert.equal(second.mtimeNs, first.mtimeNs);
    const row = controller.snapshot().registry.sessions[0]!;
    assert.equal(row.piSessionId, "pi-confirmed");
    assert.equal(row.sessionFile, "/tmp/confirmed.jsonl");
    assert.equal(row.title, "api");

    await writeHeartbeat("running");
    await controller.refresh(now + 3_000);
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "running");
    assert.notEqual(await readFile(path, "utf8"), settled);
  });
});

test("refresh rejects mismatched heartbeat identity and keeps the last state", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "other", cwd: "/tmp/api", state: "error", stateSince: now, updatedAt: now,
      message: "must not reach status",
    });
    const controller = new SessionsController(registry, async () => "present");

    await controller.refresh(now);

    assert.equal(controller.snapshot().registry.sessions[0]?.status, "running");
    assert.equal(controller.snapshot().registry.sessions[0]?.error, undefined);
  });
});

test("refresh keeps live status while dropping malformed optional metadata", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: now - 10, updatedAt: now,
      piSessionName: 42,
      context: { version: 2, updatedAt: now },
      workflow: { steps: [], activeIndex: 0, updatedAt: now },
      activeTheme: { name: 1, tokens: { unknown: "ignored" } },
    });
    const controller = new SessionsController(registry, async () => "present");

    await controller.refresh(now);

    const snapshot = controller.snapshot();
    assert.equal(snapshot.registry.sessions[0]?.status, "waiting");
    assert.equal(snapshot.registry.sessions[0]?.lastActivityAt, now - 10);
    assert.equal(snapshot.registry.sessions[0]?.activeTheme, undefined);
    assert.equal(snapshot.registry.sessions[0]?.workflow, undefined);
    assert.equal(snapshot.sessions[0]?.context, undefined);
  });
});

test("refresh projects active workflow mode only from a fresh heartbeat with confirmed tmux presence", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const workflow = {
      steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }],
      activeIndex: 1,
      ticketId: "workflow-board-002",
      updatedAt: now,
    };
    const activeMode = { id: "focus", short: "FOC", label: "Focus", detail: "turn 4" };
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    let presence: TmuxPresence = "present";
    const controller = new SessionsController(registry, async () => presence);
    const writeHeartbeat = async (overrides: Record<string, unknown> = {}) => {
      await seedHeartbeat("api", {
        managedSessionId: "api",
        cwd: "/tmp/api",
        state: "waiting",
        stateSince: now - 1_000,
        updatedAt: now,
        workflow: { ...workflow, activeMode },
        ...overrides,
      });
    };

    await writeHeartbeat();
    await controller.refresh(now);
    assert.deepEqual(controller.snapshot().sessions[0]?.workflow?.activeMode, activeMode);
    assert.deepEqual(controller.snapshot().registry.sessions[0]?.workflow, workflow);
    const persisted = JSON.parse(await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8"));
    assert.equal(persisted.sessions[0].workflow.activeMode, undefined);

    await writeHeartbeat({ state: "error", message: "provider paused" });
    await controller.refresh(now);
    assert.deepEqual(controller.snapshot().sessions[0]?.workflow?.activeMode, activeMode);

    await writeHeartbeat({ workflow });
    await controller.refresh(now + 1);
    assert.equal(controller.snapshot().sessions[0]?.workflow?.activeMode, undefined);

    await writeHeartbeat({ updatedAt: now - HEARTBEAT_STALE_MS - 1 });
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.workflow?.activeMode, undefined);

    await writeHeartbeat({ state: "shutdown" });
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.workflow?.activeMode, undefined);

    for (presence of ["missing", "unknown"] as const) {
      await writeHeartbeat();
      await controller.refresh(now);
      assert.equal(controller.snapshot().sessions[0]?.workflow?.activeMode, undefined, presence);
    }
  });
});

test("a registry change another process makes between observation and apply survives an otherwise unchanged tick", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("stopped", { id: "api" }), session("stopped", { id: "web", title: "web" })] };
    await updateRegistry(() => registry);
    let external: (() => Promise<void>) | undefined;
    const controller = new SessionsController(registry, undefined, async (names) => {
      await external?.();
      external = undefined;
      return new Map(names.map((name) => [name, { presence: "missing" as const }]));
    });
    await controller.refresh(1_000);
    const settled = await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8");
    await controller.refresh(1_001);
    assert.equal(await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8"), settled);

    // A rename by another process (atomic replace) after the tick read the registry, before it takes the lock.
    external = async () => { await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((row) => row.id === "api" ? { ...row, title: "renamed", updatedAt: row.updatedAt + 1 } : row) })); };
    await controller.refresh(1_002);
    assert.equal(controller.snapshot().registry.sessions.find((row) => row.id === "api")?.title, "renamed");
    assert.equal((await loadRegistry()).sessions.find((row) => row.id === "api")?.title, "renamed");

    // An in-place edit of the same file, with no rename, is seen the same way.
    external = async () => {
      const path = join(process.env.PI_AGENT_HUB_DIR!, "registry.json");
      const current = JSON.parse(await readFile(path, "utf8"));
      current.sessions[1].group = "moved";
      await writeFile(path, `${JSON.stringify(current, null, 2)}\n`, "utf8");
    };
    await controller.refresh(1_003);
    assert.equal(controller.snapshot().registry.sessions.find((row) => row.id === "web")?.group, "moved");
    assert.equal((await loadRegistry()).sessions.find((row) => row.id === "web")?.group, "moved");
  });
});

test("an unchanged heartbeat file is read once and still goes stale by time, with stale evidence and cleared live fields", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    await mkdir(join(process.env.PI_AGENT_HUB_DIR!, "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("api"), `${JSON.stringify({
      managedSessionId: "api", cwd: "/tmp/api", state: "running", stateSince: now - 1_000, updatedAt: now,
      interaction: { version: 1, instanceId: "bridge-1" },
      activity: { current: { tool: "bash", detail: "npm test", at: now }, calls: 1 },
      model: { provider: "anthropic", id: "claude" },
    })}\n`, "utf8");
    const reads = { count: 0 };
    const controller = new SessionsController(registry, async () => "present");
    const original = fsPromises.readFile;
    // Counts only heartbeat reads; the registry and usage reads go through unchanged.
    const counting = ((...args: Parameters<typeof original>) => {
      if (String(args[0]).endsWith("/heartbeats/api.json")) reads.count += 1;
      return original(...args);
    }) as typeof original;
    fsPromises.readFile = counting;
    syncBuiltinESMExports();
    try {
      for (let tick = 0; tick < 4; tick += 1) await controller.refresh(now + tick);
      assert.equal(reads.count, 1);
      const fresh = controller.snapshot().sessions[0]!;
      assert.equal(fresh.status, "running");
      assert.equal(fresh.statusEvidence?.reason, "heartbeat-active");
      assert.equal(fresh.interaction?.instanceId, "bridge-1");
      assert.equal(fresh.model?.id, "claude");

      await controller.refresh(now + HEARTBEAT_STALE_MS + 1);
      assert.equal(reads.count, 1);
      const stale = controller.snapshot().sessions[0]!;
      assert.equal(stale.statusEvidence?.reason, "heartbeat-stale");
      assert.equal(stale.statusEvidence?.heartbeat.freshness, "stale");
      assert.equal(stale.statusEvidence?.heartbeat.updatedAt, now);
      assert.equal(stale.interaction, undefined);
      assert.equal(stale.model, undefined);
      assert.equal(stale.activity, undefined);
    } finally {
      fsPromises.readFile = original;
      syncBuiltinESMExports();
    }
  });
});

test("refresh caches the native Pi name and projects generic context without persisting it", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "api", title: "api" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: now, updatedAt: now,
      piSessionName: "Canonical Name",
      context: { version: 1, updatedAt: now, ticket: { id: "metadata-redesign-001", subtitle: "Simplify session context" } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.title, "Canonical Name");
    assert.equal(controller.snapshot().sessions[0]?.context?.ticket?.subtitle, "Simplify session context");
    assert.equal("context" in (controller.snapshot().registry.sessions[0] ?? {}), false);

    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, title: "Manual Recovery", updatedAt: now + 1 })) }));
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: now, updatedAt: now - HEARTBEAT_STALE_MS - 1,
      piSessionName: "Stale Name",
    });
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.title, "Manual Recovery");

    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "shutdown", stateSince: now, updatedAt: now,
      piSessionName: "Shutdown Name",
    });
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.title, "Manual Recovery");
  });
});

test("refresh retains only newer matching producer worktree lifecycle and applies resets", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api", piSessionId: "pi-1" })] };
    await updateRegistry(() => registry);
    const writeLifecycle = async (revision: number, state?: string, cleared = false) => seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", piSessionId: "pi-1", state: "waiting", stateSince: now, updatedAt: now,
      context: { version: 1, updatedAt: now, worktree: { version: 1, recordId: "task", producer: "other", revision, updatedAt: now,
        ...(cleared ? { cleared: true } : { repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "b", role: "primary", state }] }) } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await writeLifecycle(2, "awaiting-merge");
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.worktreeLifecycle?.repositories?.[0]?.state, "awaiting-merge");
    await writeLifecycle(1, "active");
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.worktreeLifecycle?.revision, 2);
    await writeLifecycle(3, undefined, true);
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.worktreeLifecycle?.cleared, true);
    await writeLifecycle(2, "active");
    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.worktreeLifecycle?.cleared, true);

    const restartedController = new SessionsController(await loadRegistry(), async () => "present");
    await restartedController.refresh(now);
    assert.equal(restartedController.snapshot().registry.sessions[0]?.worktreeLifecycle?.cleared, true);
  });
});

test("refresh keeps rejected outgoing Pi identity rejected across repeated heartbeats", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("starting", { id: "api", piSessionId: undefined, rejectedWorktreePiSessionId: "pi-old" })] };
    await updateRegistry(() => registry);
    const writeHeartbeat = async (piSessionId: string, revision: number) => seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", piSessionId, state: "waiting", stateSince: now, updatedAt: now,
      context: { version: 1, updatedAt: now, worktree: { version: 1, recordId: "task", producer: "other", revision, updatedAt: now,
        repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "b", role: "primary", state: "active" }] } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await writeHeartbeat("pi-old", 1);
    await controller.refresh(now);
    await controller.refresh(now);
    let retained = controller.snapshot().registry.sessions[0]!;
    assert.equal(retained.piSessionId, undefined);
    assert.equal(retained.rejectedWorktreePiSessionId, "pi-old");
    assert.equal(retained.worktreeLifecycle, undefined);

    await writeHeartbeat("pi-new", 2);
    await controller.refresh(now);
    retained = controller.snapshot().registry.sessions[0]!;
    assert.equal(retained.piSessionId, "pi-new");
    assert.equal(retained.rejectedWorktreePiSessionId, undefined);
    assert.equal(retained.worktreeLifecycle?.revision, 2);
  });
});

test("refresh preserves confirmed Pi identity and rejection guard on a mismatched heartbeat", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api", piSessionId: "pi-confirmed", rejectedWorktreePiSessionId: "pi-old" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", piSessionId: "pi-other", state: "waiting", stateSince: now, updatedAt: now,
      context: { version: 1, updatedAt: now, worktree: { version: 1, recordId: "task", producer: "other", revision: 1, updatedAt: now,
        repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "b", role: "primary", state: "active" }] } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(now);
    const retained = controller.snapshot().registry.sessions[0]!;
    assert.equal(retained.piSessionId, "pi-confirmed");
    assert.equal(retained.rejectedWorktreePiSessionId, "pi-old");
    assert.equal(retained.worktreeLifecycle, undefined);
  });
});

test("exact request acknowledgement advances idle read state only for current producer identity", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", acknowledgedAt: 10 })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: 10, updatedAt: now,
      context: { version: 1, updatedAt: now, attention: { requestId: "req-2", kind: "ready", text: "Review" } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.status, "idle");

    await controller.acknowledgeSession("api", now + 1, "stale-id");
    assert.equal(controller.snapshot().registry.sessions[0]?.acknowledgedAt, 10);

    await controller.acknowledgeSession("api", now + 2, "req-2");
    assert.equal(controller.snapshot().registry.sessions[0]?.acknowledgedAt, now + 2);
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "idle");
  });
});

test("acknowledgement with an expected conversation refuses a replaced conversation or a stale request and changes nothing", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api", piSessionId: "pi-new" })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");

    await assert.rejects(controller.acknowledgeSession("api", 200, undefined, false, { piSessionId: "pi-old" }), /Request changed; reload the page/);
    await assert.rejects(controller.acknowledgeSession("api", 200, "req-gone", true, { piSessionId: "pi-new" }), /Request changed; reload the page/);
    assert.equal(await controller.acknowledgeSession("api", 200, "req-gone", true), undefined, "without expected a stale request stays a no-op");
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "waiting");
    assert.equal(controller.snapshot().registry.sessions[0]?.acknowledgedAt, undefined);

    await controller.acknowledgeSession("api", 201, undefined, false, { piSessionId: "pi-new" });
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "idle");
    assert.equal(controller.snapshot().registry.sessions[0]?.acknowledgedAt, 201);
  });
});

test("touchSession records the user's interaction as activity without moving it backwards", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("running", { id: "api", updatedAt: 100, lastActivityAt: 500 })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(1_000);

    await controller.touchSession("api", 2_000);
    assert.equal(controller.snapshot().registry.sessions[0]?.lastActivityAt, 2_000);

    await controller.touchSession("api", 1_500);
    assert.equal(controller.snapshot().registry.sessions[0]?.lastActivityAt, 2_000);
  });
});

test("touchSession with an expected conversation refuses a row replaced since the page displayed it", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", piSessionId: "pi-old", unopened: true, lastActivityAt: 500 })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");
    // Another process replaces the conversation after the route checked the displayed row.
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((row) => ({ ...row, piSessionId: "pi-new" })) }));

    await assert.rejects(controller.touchSession("api", 2_000, undefined, { piSessionId: "pi-old", strict: true }), /session conversation changed/);
    assert.equal(controller.snapshot().registry.sessions[0]?.unopened, true);
    assert.equal(controller.snapshot().registry.sessions[0]?.lastActivityAt, 500);

    await controller.touchSession("api", 2_000, undefined, { piSessionId: "pi-new", strict: true });
    assert.equal(controller.snapshot().registry.sessions[0]?.unopened, undefined);
    assert.equal(controller.snapshot().registry.sessions[0]?.lastActivityAt, 2_000);
  });
});

test("refresh advances the row version when only the Pi name changes", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000;
    const registry = { version: 1 as const, sessions: [session("waiting", { id: "api", updatedAt: 100, lastActivityAt: 1 })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: 1, updatedAt: now,
      piSessionName: "Canonical Name",
    });
    const controller = new SessionsController(registry, async () => "present");

    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.title, "Canonical Name");
    assert.equal(controller.snapshot().registry.sessions[0]?.updatedAt, 1_000);

    await controller.refresh(now);
    assert.equal(controller.snapshot().registry.sessions[0]?.updatedAt, 1_000);
  });
});

test("refresh preserves runtime metadata on same-target conflicts and clears it on retarget", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const workflow = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: now };
    const firstMode = { id: "focus", short: "FOC" };
    const secondMode = { id: "review", short: "REV" };
    const registry = { version: 1 as const, sessions: [session("running", { id: "api" })] };
    await updateRegistry(() => registry);
    const writeRuntime = async (subtitle: string, activeMode: typeof firstMode) => {
      await seedHeartbeat("api", {
        managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: now, updatedAt: now,
        context: { version: 1, updatedAt: now, ticket: { id: "cleanup-009", subtitle } },
        workflow: { ...workflow, activeMode },
      });
    };
    let duringPresence: (() => Promise<void>) | undefined;
    const controller = new SessionsController(registry, async () => {
      await duringPresence?.();
      duringPresence = undefined;
      return "present";
    });

    await writeRuntime("first", firstMode);
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.context?.ticket?.subtitle, "first");
    assert.deepEqual(controller.snapshot().sessions[0]?.workflow?.activeMode, firstMode);

    await writeRuntime("second", secondMode);
    duringPresence = async () => {
      await updateRegistry((latest) => ({
        ...latest,
        sessions: latest.sessions.map((item) => item.id === "api" ? { ...item, title: "manual", updatedAt: item.updatedAt + 1 } : item),
      }));
    };
    await controller.refresh(now + 1);
    assert.equal(controller.snapshot().sessions[0]?.context?.ticket?.subtitle, "first");
    assert.deepEqual(controller.snapshot().sessions[0]?.workflow?.activeMode, firstMode);

    await controller.refresh(now + 2);
    assert.equal(controller.snapshot().sessions[0]?.context?.ticket?.subtitle, "second");
    assert.deepEqual(controller.snapshot().sessions[0]?.workflow?.activeMode, secondMode);

    duringPresence = async () => {
      await updateRegistry((latest) => ({
        ...latest,
        sessions: latest.sessions.map((item) => item.id === "api" ? { ...item, tmuxSession: "new-target", updatedAt: item.updatedAt + 1 } : item),
      }));
    };
    await controller.refresh(now + 3);
    assert.equal(controller.snapshot().sessions[0]?.context, undefined);
    assert.equal(controller.snapshot().sessions[0]?.workflow?.activeMode, undefined);
  });
});

test("pruning clears cached runtime metadata", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const parent = session("running", { id: "parent" });
    const child = session("running", { id: "child", kind: "subagent", parentId: "parent", tmuxSession: "child-target" });
    const registry = { version: 1 as const, sessions: [parent, child] };
    await updateRegistry(() => registry);
    await seedHeartbeat("child", {
      managedSessionId: "child", cwd: "/tmp/child", state: "waiting", stateSince: now, updatedAt: now,
      context: { version: 1, updatedAt: now, ticket: { id: "cleanup-009" } },
      workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: now, activeMode: { id: "focus", short: "FOC" } },
    });
    let childPresence: TmuxPresence = "present";
    const controller = new SessionsController(registry, async (name) => name === "child-target" ? childPresence : "present");

    await controller.refresh(now);
    childPresence = "missing";
    await controller.refresh(now + 1);

    const caches = controller as unknown as { sessionContexts: Map<string, unknown>; workflowModes: Map<string, unknown> };
    assert.equal(caches.sessionContexts.has("child"), false);
    assert.equal(caches.workflowModes.has("child"), false);
  });
});

test("moving parent bucket moves child rows too", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "parent", title: "parent", order: 0 }),
        session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent", agentName: "scout" }),
      ],
    };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);

    await controller.moveSessionToBucket("parent", "archived", 100);

    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "parent")?.bucket, "archived");
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "parent")?.bucketChangedAt, 100);
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "child")?.bucket, "archived");

    await controller.restoreSessionBucket("parent", 200);

    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "parent")?.bucket, undefined);
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "parent")?.bucketChangedAt, undefined);
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "child")?.bucket, undefined);
  });
});

test("archiving selected row keeps selection in non-archived rows above its old position", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "a", title: "a", order: 0 }),
        session("idle", { id: "b", title: "b", order: 1 }),
        session("idle", { id: "c", title: "c", order: 2 }),
      ],
    };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);
    controller.move(1);

    await controller.moveSessionToBucket("b", "archived", 100);

    assert.equal(controller.snapshot().selectedId, "a");
  });
});

test("archive pruning removes expired archived rows only when tmux is missing", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "active", title: "active" }),
        session("idle", { id: "backlog", title: "backlog", bucket: "backlog", bucketChangedAt: 1 }),
        session("idle", { id: "archived", title: "archived", bucket: "archived", bucketChangedAt: 1, workspaceCwd: multiRepoWorkspacePath("archived") }),
      ],
    };
    await updateRegistry(() => registry);
    await mkdir(multiRepoWorkspacePath("archived"), { recursive: true });
    await seedHeartbeat("archived", { state: "shutdown", updatedAt: 1, stateSince: 1 });
    const controller = new SessionsController(registry);

    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    await controller.refresh(1 + sevenDays - 1);
    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["active", "backlog", "archived"]);

    await controller.refresh(1 + sevenDays);

    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["active", "backlog"]);
    await assertPathMissing(multiRepoWorkspacePath("archived"));
    await assertPathMissing(heartbeatPath("archived"));
  });
});

test("refresh reuses the main presence snapshot for expired archive pruning", async () => {
  await withTempSessionsDir(async () => {
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "active", title: "active" }),
        session("idle", { id: "archived-present", title: "present", bucket: "archived", bucketChangedAt: 1 }),
        session("idle", { id: "child-present", title: "present child", kind: "subagent", parentId: "archived-present", bucket: "archived", bucketChangedAt: 1 }),
        session("idle", { id: "archived-missing", title: "missing", bucket: "archived", bucketChangedAt: 1 }),
        session("idle", { id: "child-missing", title: "missing child", kind: "subagent", parentId: "archived-missing", bucket: "archived", bucketChangedAt: 1 }),
      ],
    };
    await updateRegistry(() => registry);
    let calls = 0;
    const controller = new SessionsController(registry, async (tmuxSession) => {
      calls += 1;
      return tmuxSession.includes("present") ? "present" : "missing";
    });

    await controller.refresh(1 + sevenDays);

    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["active", "archived-present", "child-present"]);
    assert.equal(calls, 5);
  });
});

test("a kept exited pane blocks archive pruning and keeps its row in error", async () => {
  await withTempSessionsDir(async () => {
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "exited", title: "exited", bucket: "archived", bucketChangedAt: 1 })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, undefined, async (names) => new Map(names.map((name) => [name, { presence: "present" as const, exitStatus: 2 }])));

    await controller.refresh(1 + sevenDays);

    const row = controller.snapshot().sessions[0]!;
    assert.deepEqual([row.id, row.status, row.error], ["exited", "error", "Pi exited with status 2"]);
    assert.deepEqual(row.statusEvidence?.tmux, { state: "present", exitStatus: 2 });
  });
});

test("moving parent group moves direct child rows too", async () => {
  await withTempSessionsDir(async () => {
    const registry = {
      version: 1 as const,
      sessions: [
        session("idle", { id: "parent", title: "parent", group: "default", order: 0 }),
        session("running", { id: "child", title: "child", group: "default", kind: "subagent", parentId: "parent", agentName: "scout" }),
      ],
    };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);

    await controller.moveSessionToGroup("parent", "work");

    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "parent")?.group, "work");
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "child")?.group, "work");
  });
});

test("syncPiName renames a session from latest Pi session_info", async () => {
  await withTempSessionsDir(async () => {
    const file = join(process.env.PI_AGENT_HUB_DIR!, "session.jsonl");
    await writeFile(file, `${JSON.stringify({ type: "session_info", name: " Old " })}\n${JSON.stringify({ type: "session_info", name: "Pi Name" })}\n`, "utf8");
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", title: "hub", sessionFile: file })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry);
    await updateRegistry((latest) => ({
      ...latest,
      sessions: latest.sessions.map((item) => ({ ...item, status: "running" as const, group: "latest" })),
    }));

    const result = await controller.syncPiName("api");

    assert.deepEqual(result, { status: "synced", name: "Pi Name" });
    assert.equal(controller.snapshot().registry.sessions[0]?.title, "Pi Name");
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "running");
    assert.equal(controller.snapshot().registry.sessions[0]?.group, "latest");
    const updatedAt = controller.snapshot().registry.sessions[0]?.updatedAt;
    await controller.syncPiName("api");
    assert.equal(controller.snapshot().registry.sessions[0]?.updatedAt, updatedAt);
  });
});

test("acknowledge and group rename transform the latest registry", async () => {
  await withTempSessionsDir(async () => {
    const a = session("waiting", { id: "a", title: "a", group: "default", order: 0 });
    const b = session("idle", { id: "b", title: "b", group: "default", order: 1 });
    await updateRegistry(() => ({ version: 1, sessions: [a, b] }));
    const controller = new SessionsController({ version: 1, sessions: [a, b] });
    const late = session("idle", { id: "late", title: "late", group: "default", order: 2 });
    await updateRegistry((latest) => ({
      ...latest,
      sessions: [...latest.sessions.map((item) => item.id === "a" ? { ...item, title: "latest a" } : item), late],
    }));

    await controller.acknowledgeSession("a", 50);
    await controller.renameGroup("default", "work");

    const latest = controller.snapshot().registry.sessions;
    assert.equal(latest.find((item) => item.id === "a")?.title, "latest a");
    assert.equal(latest.find((item) => item.id === "a")?.status, "idle");
    assert.deepEqual(latest.map((item) => item.group), ["work", "work", "work"]);
  });
});

test("group and bucket mutations derive ordering and cascades from latest rows", async () => {
  await withTempSessionsDir(async () => {
    const parent = session("idle", { id: "parent", title: "parent", group: "default", order: 0 });
    await updateRegistry(() => ({ version: 1, sessions: [parent] }));
    const controller = new SessionsController({ version: 1, sessions: [parent] });
    const existing = session("idle", { id: "existing", title: "existing", group: "work", order: 5 });
    const child = session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent", group: "default" });
    await updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, existing, child] }));

    await controller.moveSessionToGroup("parent", "work", 50);
    await controller.moveSessionToBucket("parent", "backlog", 60);

    const latest = controller.snapshot().registry.sessions;
    assert.equal(latest.find((item) => item.id === "parent")?.order, 6);
    assert.equal(latest.find((item) => item.id === "parent")?.bucket, "backlog");
    assert.equal(latest.find((item) => item.id === "child")?.group, "work");
    assert.equal(latest.find((item) => item.id === "child")?.bucket, "backlog");
    assert.equal(latest.find((item) => item.id === "existing")?.group, "work");

    const grandchild = session("running", { id: "grandchild", title: "grandchild", kind: "subagent", parentId: "child", bucket: "backlog" });
    await updateRegistry((current) => ({ ...current, sessions: [...current.sessions, grandchild] }));
    await controller.restoreSessionBucket("parent", 70);
    assert.deepEqual(controller.snapshot().registry.sessions.filter((item) => ["parent", "child", "grandchild"].includes(item.id)).map((item) => item.bucket), [undefined, undefined, undefined]);
  });
});

test("refresh merges observations into latest rows and leaves new rows untouched", async () => {
  await withTempSessionsDir(async () => {
    const original = session("idle", { id: "api", title: "api", group: "default" });
    await updateRegistry(() => ({ version: 1, sessions: [original] }));
    const external = session("stopped", { id: "external", title: "external" });
    let changed = false;
    const controller = new SessionsController({ version: 1, sessions: [original] }, async () => {
      if (!changed) {
        changed = true;
        await updateRegistry((latest) => ({
          ...latest,
          sessions: [...latest.sessions.map((item) => item.id === "api" ? { ...item, title: "latest", group: "work", acknowledgedAt: 99 } : item), external],
        }));
      }
      return "present";
    });

    await controller.refresh(100);

    const [api, added] = controller.snapshot().registry.sessions;
    assert.equal(api?.title, "latest");
    assert.equal(api?.group, "work");
    assert.equal(api?.status, "idle");
    assert.deepEqual(added, external);
  });
});

test("refresh pruning uses latest bucket and cascade state", async () => {
  await withTempSessionsDir(async () => {
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const archived = session("idle", { id: "archived", title: "archived", bucket: "archived", bucketChangedAt: 1 });
    await updateRegistry(() => ({ version: 1, sessions: [archived] }));
    const lateChild = session("running", { id: "late-child", title: "late-child", kind: "subagent", parentId: "archived", bucket: "archived", bucketChangedAt: 1 });
    let changed = false;
    const controller = new SessionsController({ version: 1, sessions: [archived] }, async () => {
      if (!changed) {
        changed = true;
        await updateRegistry((latest) => ({
          ...latest,
          sessions: [...latest.sessions.map((item) => item.id === "archived" ? { ...item, bucket: undefined, bucketChangedAt: undefined } : item), lateChild],
        }));
      }
      return "missing";
    });

    await controller.refresh(1 + sevenDays);

    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["archived", "late-child"]);
    assert.equal(controller.snapshot().registry.sessions[0]?.bucket, undefined);
  });
});

test("refresh ignores observations when the tmux target changed", async () => {
  await withTempSessionsDir(async () => {
    const original = session("waiting", { id: "child", kind: "subagent", parentId: "parent", tmuxSession: "old-target" });
    await updateRegistry(() => ({ version: 1, sessions: [original] }));
    const controller = new SessionsController({ version: 1, sessions: [original] }, async () => {
      await updateRegistry((latest) => ({
        ...latest,
        sessions: latest.sessions.map((item) => item.id === "child" ? { ...item, tmuxSession: "new-target", status: "running" as const } : item),
      }));
      return "missing";
    });

    await controller.refresh(100);

    assert.equal(controller.snapshot().registry.sessions[0]?.tmuxSession, "new-target");
    assert.equal(controller.snapshot().registry.sessions[0]?.status, "running");
  });
});

test("refresh ignores an observation after the row version changes", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000;
    const registry = { version: 1 as const, sessions: [session("running", { id: "api", sessionFile: "new-session.json" })] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", state: "waiting", stateSince: now, updatedAt: now,
      piSessionFile: "old-session.json",
    });
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const controller = new SessionsController(registry, async () => {
      entered();
      await blocked;
      return "present";
    });

    const refreshing = controller.refresh(now);
    await started;
    await updateRegistry((latest) => ({
      ...latest,
      sessions: latest.sessions.map((item) => item.id === "api" ? { ...item, sessionFile: "newer-session.json", status: "idle", acknowledgedAt: now + 1, updatedAt: now + 1 } : item),
    }));
    release();
    await refreshing;

    assert.equal(controller.snapshot().registry.sessions[0]?.sessionFile, "newer-session.json");
    assert.equal(controller.snapshot().sessions[0]?.status, "idle");
    assert.equal(controller.snapshot().sessions[0]?.statusEvidence, undefined);
  });
});

test("syncPiName reports unavailable and unnamed sessions without renaming", async () => {
  await withTempSessionsDir(async () => {
    const file = join(process.env.PI_AGENT_HUB_DIR!, "session.jsonl");
    await writeFile(file, `${JSON.stringify({ type: "session_info", name: "" })}\n`, "utf8");
    const controller = new SessionsController({
      version: 1,
      sessions: [
        session("idle", { id: "missing", title: "missing" }),
        session("idle", { id: "unnamed", title: "unnamed", sessionFile: file }),
      ],
    });

    assert.deepEqual(await controller.syncPiName("missing"), { status: "unavailable" });
    assert.deepEqual(await controller.syncPiName("unnamed"), { status: "unnamed" });
    assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.title), ["missing", "unnamed"]);
  });
});

test("interaction capability stays runtime-only and clears on stale or shutdown observations", async () => {
  await withTempSessionsDir(async () => {
    const now = 100_000;
    const row = session("waiting", { id: "bridge" });
    await updateRegistry(() => ({ version: 1, sessions: [row] }));
    await mkdir(join(process.env.PI_AGENT_HUB_DIR!, "heartbeats"), { recursive: true });
    const heartbeat = { managedSessionId: row.id, piSessionId: "pi-bridge", cwd: row.cwd, state: "waiting", stateSince: now, updatedAt: now, interaction: { version: 1, instanceId: "instance" } };
    const controller = new SessionsController({ version: 1, sessions: [row] }, async () => "present");
    await writeFile(heartbeatPath(row.id), JSON.stringify(heartbeat));
    await controller.refresh(now);
    assert.deepEqual(controller.snapshot().sessions[0]?.interaction, heartbeat.interaction);
    assert.equal("interaction" in controller.snapshot().registry.sessions[0]!, false);
    await controller.refresh(now + HEARTBEAT_STALE_MS + 1);
    assert.equal(controller.snapshot().sessions[0]?.interaction, undefined);
    await writeFile(heartbeatPath(row.id), JSON.stringify({ ...heartbeat, state: "shutdown" }));
    await controller.refresh(now);
    assert.equal(controller.snapshot().sessions[0]?.interaction, undefined);
  });
});

test("closing a parent records the outcome, archives the cascade and preserves runtime, workflow and identity", async () => {
  await withTempSessionsDir(async () => {
    const workflow = { steps: [{ id: "plan", short: "PL" }, { id: "commit", short: "CM" }], activeIndex: 1, currentStepComplete: true, ticketId: "T-1", updatedAt: 5 };
    const parent = session("running", { id: "parent", title: "parent", piSessionId: "pi-1", workflow, acknowledgedAt: 3, worktreePath: "/tmp/wt" });
    const child = session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent", agentName: "scout" });
    const other = session("idle", { id: "other", title: "other" });
    await updateRegistry(() => ({ version: 1, sessions: [parent, child, other] }));
    const controller = new SessionsController({ version: 1, sessions: [parent, child, other] });

    await controller.closeSession("parent", "done", { piSessionId: "pi-1" }, 100);

    const persisted = (await loadRegistry()).sessions;
    const closed = persisted.find((item) => item.id === "parent")!;
    const closedChild = persisted.find((item) => item.id === "child")!;
    assert.equal(closed.closure, "done");
    assert.equal(closed.bucket, "archived");
    assert.equal(closed.bucketChangedAt, 100);
    assert.ok(closed.updatedAt > parent.updatedAt);
    assert.deepEqual({ ...closed, closure: undefined, bucket: undefined, bucketChangedAt: undefined, updatedAt: parent.updatedAt }, { ...parent, closure: undefined, bucket: undefined, bucketChangedAt: undefined });
    assert.equal(closedChild.bucket, "archived");
    assert.equal(closedChild.closure, undefined);
    assert.equal(closedChild.status, "running");
    assert.deepEqual(persisted.find((item) => item.id === "other"), other);
  });
});

test("closing an already archived open row records the closure time and repeated closes are no-ops", async () => {
  await withTempSessionsDir(async () => {
    const parent = session("stopped", { id: "parent", title: "parent", bucket: "archived", bucketChangedAt: 10 });
    await updateRegistry(() => ({ version: 1, sessions: [parent] }));
    const controller = new SessionsController({ version: 1, sessions: [parent] });

    await controller.closeSession("parent", "abandoned", {}, 500);
    const first = (await loadRegistry()).sessions[0]!;
    assert.equal(first.closure, "abandoned");
    assert.equal(first.bucketChangedAt, 500);

    await controller.closeSession("parent", "abandoned", {}, 900);
    assert.deepEqual((await loadRegistry()).sessions[0], first);
    await assert.rejects(() => controller.closeSession("parent", "done", {}, 900), /reopen/i);
    assert.deepEqual((await loadRegistry()).sessions[0], first);
  });
});

test("closing rejects missing, subagent and replaced Pi conversation targets without touching other rows", async () => {
  await withTempSessionsDir(async () => {
    const parent = session("idle", { id: "parent", title: "parent", piSessionId: "pi-new" });
    const child = session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent" });
    await updateRegistry(() => ({ version: 1, sessions: [parent, child] }));
    const controller = new SessionsController({ version: 1, sessions: [parent, child] });

    await assert.rejects(() => controller.closeSession("parent", "done", { piSessionId: "pi-old" }, 100), /changed/);
    await assert.rejects(() => controller.closeSession("child", "done", {}, 100), /subagent/);
    await assert.rejects(() => controller.closeSession("missing", "done", {}, 100), /no longer/);
    assert.deepEqual((await loadRegistry()).sessions, [parent, child]);
  });
});

test("guarded archive-only rechecks the latest parent and conversation and records no outcome", async () => {
  await withTempSessionsDir(async () => {
    const parent = session("running", { id: "parent", title: "parent", piSessionId: "pi-new" });
    const child = session("running", { id: "child", title: "child", kind: "subagent", parentId: "parent" });
    const closed = session("idle", { id: "closed", title: "closed", closure: "done", bucket: "archived", bucketChangedAt: 10 });
    await updateRegistry(() => ({ version: 1, sessions: [parent, child, closed] }));
    // The local snapshot still shows the old conversation; only latest registry state can catch the replacement.
    const controller = new SessionsController({ version: 1, sessions: [{ ...parent, piSessionId: "pi-old" }, child, closed] });

    await assert.rejects(() => controller.moveSessionToBucket("parent", "archived", 100, { piSessionId: "pi-old" }), /changed/);
    await assert.rejects(() => controller.moveSessionToBucket("missing", "archived", 100, {}), /no longer/);
    await assert.rejects(() => controller.moveSessionToBucket("child", "archived", 100, {}), /subagent/);
    await assert.rejects(() => controller.moveSessionToBucket("closed", "archived", 100, {}), /Reopen/);
    assert.deepEqual((await loadRegistry()).sessions, [parent, child, closed]);

    await controller.moveSessionToBucket("parent", "archived", 100, { piSessionId: "pi-new" });
    const persisted = (await loadRegistry()).sessions;
    assert.deepEqual(persisted.map((item) => [item.id, item.status, item.bucket, item.closure]), [
      ["parent", "running", "archived", undefined],
      ["child", "running", "archived", undefined],
      ["closed", "idle", "archived", "done"],
    ]);
    assert.equal("closure" in persisted[0]!, false);
  });
});

test("reopening clears closure into Active while legacy archives stay outcome-free and Backlog is blocked while closed", async () => {
  await withTempSessionsDir(async () => {
    const closed = session("idle", { id: "closed", title: "closed", closure: "done", bucket: "archived", bucketChangedAt: 10 });
    const child = session("running", { id: "child", title: "child", kind: "subagent", parentId: "closed", bucket: "archived", bucketChangedAt: 10 });
    const legacy = session("stopped", { id: "legacy", title: "legacy", bucket: "archived", bucketChangedAt: 5 });
    await updateRegistry(() => ({ version: 1, sessions: [closed, child, legacy] }));
    const controller = new SessionsController({ version: 1, sessions: [closed, child, legacy] });

    await controller.moveSessionToBucket("closed", "backlog", 50);
    await controller.moveSessionToBucket("closed", "archived", 50);
    assert.deepEqual((await loadRegistry()).sessions, [closed, child, legacy]);

    await controller.restoreSessionBucket("closed", 60);
    const reopened = (await loadRegistry()).sessions;
    assert.equal(reopened[0]!.closure, undefined);
    assert.equal(reopened[0]!.bucket, undefined);
    assert.equal(reopened[0]!.status, "idle");
    assert.equal(reopened[1]!.bucket, undefined);
    assert.equal(reopened[1]!.status, "running");
    assert.deepEqual(reopened[2], legacy);
    assert.equal("closure" in reopened[2]!, false);
  });
});

test("heartbeat refresh preserves registry-owned closure", async () => {
  await withTempSessionsDir(async () => {
    const closed = session("idle", { id: "closed", title: "closed", closure: "abandoned", bucket: "archived", bucketChangedAt: Date.now() });
    await updateRegistry(() => ({ version: 1, sessions: [closed] }));
    const controller = new SessionsController({ version: 1, sessions: [closed] }, async () => "present");
    await mkdir(join(process.env.PI_AGENT_HUB_DIR!, "heartbeats"), { recursive: true });
    const now = Date.now();
    await writeFile(heartbeatPath("closed"), JSON.stringify({ managedSessionId: "closed", cwd: "/tmp/closed", state: "running", stateSince: now, updatedAt: now }), "utf8");

    await controller.refresh(now);

    const refreshed = (await loadRegistry()).sessions[0]!;
    assert.equal(refreshed.status, "running");
    assert.equal(refreshed.closure, "abandoned");
    assert.equal(refreshed.bucket, "archived");
  });
});

test("lifecycle, group, and read changes return registry changes that undo exactly", async () => {
  await withTempSessionsDir(async () => {
    const now = 1_000_000;
    const parent = session("idle", { id: "api", title: "api", group: "a", order: 0, piSessionId: "pi-1" });
    const child = session("running", { id: "child", title: "child", group: "a", kind: "subagent", parentId: "api" });
    const registry = { version: 1 as const, sessions: [parent, child] };
    await updateRegistry(() => registry);
    await seedHeartbeat("api", {
      managedSessionId: "api", cwd: "/tmp/api", piSessionId: "pi-1", state: "waiting", stateSince: 10, updatedAt: now,
      context: { version: 1, updatedAt: now, attention: { requestId: "req-1", kind: "question", text: "Which?" } },
    });
    const controller = new SessionsController(registry, async () => "present");
    await controller.refresh(now);
    const saved = async () => (await loadRegistry()).sessions;
    const fields = (rows: ManagedSession[]) => rows.map(({ id, bucket, bucketChangedAt, closure, group, order, acknowledgedAt, dismissedRequestId, status }) =>
      ({ id, bucket, bucketChangedAt, closure, group, order, acknowledgedAt, dismissedRequestId, status }));
    const roundTrip = async (kind: UndoKind, change: () => Promise<RegistryChange | undefined>) => {
      const start = fields(await saved());
      const undo = sessionUndo(kind, await change(), "api", "api", "label");
      assert.ok(undo, kind);
      assert.notDeepEqual(fields(await saved()), start, kind);
      await controller.undoChange(undo);
      assert.deepEqual(fields(await saved()), start, kind);
    };

    await roundTrip("read", () => controller.acknowledgeSession("api", now + 1, "req-1", true));
    await roundTrip("lifecycle", () => controller.moveSessionToBucket("api", "backlog", now + 2));
    await roundTrip("lifecycle", () => controller.moveSessionToBucket("api", "archived", now + 3));
    await roundTrip("lifecycle", () => controller.closeSession("api", "done", { piSessionId: "pi-1" }, now + 4));
    await roundTrip("group", () => controller.moveSessionToGroup("api", "b", now + 5));
    await controller.closeSession("api", "abandoned", { piSessionId: "pi-1" }, now + 6);
    await roundTrip("lifecycle", () => controller.restoreSessionBucket("api", now + 7));
    assert.equal((await saved()).find((row) => row.id === "child")?.bucket, "archived");
    assert.equal(await controller.acknowledgeSession("api", now + 8, "stale-id", true), undefined);
  });
});

test("undoChange refuses later edits and replaced conversations without writing", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", title: "api", piSessionId: "pi-1", closure: "done", bucket: "archived", bucketChangedAt: 5 })] };
    await updateRegistry(() => registry);
    const controller = new SessionsController(registry, async () => "present");

    const reopen = sessionUndo("lifecycle", await controller.restoreSessionBucket("api", 10), "api", "api", "Reopened → api")!;
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((row) => ({ ...row, piSessionId: "pi-2" })) }));
    await controller.refresh();
    await assert.rejects(() => controller.undoChange(reopen), /api changed since; nothing undone/);
    assert.equal((await loadRegistry()).sessions[0]?.closure, undefined);

    const backlog = sessionUndo("lifecycle", await controller.moveSessionToBucket("api", "backlog", 20), "api", "api", "Backlog → api")!;
    await controller.moveSessionToBucket("api", "archived", 30);
    await assert.rejects(() => controller.undoChange(backlog), /changed since/);
    assert.equal((await loadRegistry()).sessions[0]?.bucket, "archived");
  });
});

test("strict targets compare the Pi id exactly inside the lock, and a guarded Restore keeps a newer outcome", async () => {
  await withTempSessionsDir(async () => {
    const parent = session("idle", { id: "parent", title: "parent", piSessionId: "pi-1" });
    const bare = session("stopped", { id: "bare", title: "bare" });
    await updateRegistry(() => ({ version: 1, sessions: [parent, bare] }));
    const controller = new SessionsController({ version: 1, sessions: [parent, bare] });

    await assert.rejects(() => controller.moveSessionToBucket("parent", "backlog", 100, { piSessionId: undefined, strict: true }), /changed/);
    await assert.rejects(() => controller.closeSession("parent", "done", { piSessionId: undefined, strict: true }, 100), /changed/);
    await assert.rejects(() => controller.moveSessionToBucket("bare", "backlog", 100, { piSessionId: "pi-1", strict: true }), /changed/);
    assert.deepEqual((await loadRegistry()).sessions, [parent, bare]);
    await controller.moveSessionToBucket("bare", "backlog", 100, { piSessionId: undefined, strict: true });
    assert.equal((await loadRegistry()).sessions[1]!.bucket, "backlog");

    // Archived elsewhere since the page read it as Active: a stale Done is refused.
    await controller.moveSessionToBucket("parent", "archived", 150);
    await assert.rejects(() => controller.closeSession("parent", "done", { piSessionId: "pi-1", strict: true, section: "active" }, 160), /lifecycle changed/);
    assert.equal((await loadRegistry()).sessions[0]!.closure, undefined);
    await controller.closeSession("parent", "done", { piSessionId: "pi-1", strict: true, section: "archived" }, 200);
    // The page still shows the row as archived without an outcome: its Restore must not clear Done.
    await assert.rejects(() => controller.restoreSessionBucket("parent", 300, { piSessionId: "pi-1", strict: true, bucket: "archived" }), /lifecycle changed/);
    await assert.rejects(() => controller.restoreSessionBucket("parent", 300, { piSessionId: "pi-2", strict: true, bucket: "archived", closure: "done" }), /changed/);
    assert.equal((await loadRegistry()).sessions[0]!.closure, "done");
    await controller.restoreSessionBucket("parent", 300, { piSessionId: "pi-1", strict: true, bucket: "archived", closure: "done" });
    const restored = (await loadRegistry()).sessions[0]!;
    assert.equal(restored.closure, undefined);
    assert.equal(restored.bucket, undefined);
  });
});

/** A tmux stub: every session in `live` exists; kill-session removes it. `onHas` runs before a presence answer. */
function archiveTmux(live: Set<string>, onHas?: (name: string) => Promise<void>) {
  const presence = async (target: string): Promise<TmuxPresence> => {
    const name = target.replace(/^=/, "");
    await onHas?.(name);
    return live.has(name) ? "present" : "missing";
  };
  const kills: string[] = [];
  const exec = {
    exec: (_command: string, args: string[]) => runTmuxChain(args, (part) => {
      const name = part[part.indexOf("-t") + 1]!.replace(/^=/, "");
      if (part[0] === "kill-session") {
        if (!live.delete(name)) throw new Error(`can't find session: ${name}`);
        kills.push(part[2]!);
      }
      return { stdout: "", stderr: "" };
    }),
  };
  return { exec, kills, presence };
}

function archiveTree(): ManagedSession[] {
  const child = (id: string, status: ManagedSession["status"]) => session(status, { id, title: id, kind: "subagent", parentId: "parent", agentName: "scout" });
  return [session("idle", { id: "parent", title: "parent", piSessionId: "pi-1" }), child("err", "error"), child("stop", "stopped"), child("run", "running"), child("start", "starting")];
}

for (const [name, archive] of [
  ["Archive only", (controller: SessionsController) => controller.moveSessionToBucket("parent", "archived", 100)],
  ["Done", (controller: SessionsController) => controller.closeSession("parent", "done", { piSessionId: "pi-1" }, 100)],
] as const) {
  test(`${name} ends the tmux sessions of failed and stopped subagents and leaves running ones alone`, async () => {
    await withTempSessionsDir(async () => {
      const sessions = archiveTree();
      await updateRegistry(() => ({ version: 1, sessions }));
      const live = new Set(sessions.map((item) => item.tmuxSession));
      const tmux = archiveTmux(live);
      const controller = new SessionsController({ version: 1, sessions }, async () => "present", undefined, tmux.exec);
      const change = await archive(controller);
      assert.deepEqual(tmux.kills, ["=pi-agent-hub-err", "=pi-agent-hub-stop"]);
      // The closed children are left out of the change, so its undo record never names them.
      assert.deepEqual(change!.before.map((item) => item.id), ["parent", "run", "start"]);
    });
  });
}

test("a refused archive kills nothing, and a child that started again before the kill is left alone", async () => {
  await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    const live = new Set(sessions.map((item) => item.tmuxSession));
    const tmux = archiveTmux(live, async (name) => {
      if (name !== "pi-agent-hub-err") return;
      await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => item.id === "err" ? { ...item, status: "running" as const, updatedAt: item.updatedAt + 1 } : item) }));
    });
    const controller = new SessionsController({ version: 1, sessions }, tmux.presence, undefined, tmux.exec);
    await assert.rejects(() => controller.closeSession("parent", "done", { piSessionId: "pi-other" }, 100), /changed/);
    assert.deepEqual(tmux.kills, []);

    const change = await controller.closeSession("parent", "done", { piSessionId: "pi-1" }, 100);
    assert.deepEqual(tmux.kills, ["=pi-agent-hub-stop"]);
    assert.deepEqual(change.before.map((item) => item.id), ["parent", "err", "run", "start"]);
  });
});

test("Archive, refresh, Undo restores the parent after its closed subagents are pruned", async () => {
  await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    const live = new Set(sessions.map((item) => item.tmuxSession));
    const tmux = archiveTmux(live);
    const controller = new SessionsController({ version: 1, sessions }, tmux.presence, undefined, tmux.exec);
    const change = await controller.moveSessionToBucket("parent", "archived", 100);
    await controller.refresh(200);
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.id), ["parent", "run", "start"]);

    await controller.undoChange(sessionUndo("lifecycle", change, "parent", "parent", "Archived")!, 300);
    const restored = await loadRegistry();
    assert.deepEqual(restored.sessions.map((item) => [item.id, item.bucket]), [["parent", undefined], ["run", undefined], ["start", undefined]]);
  });
});

test("Archive leaves a failed child that is working again, and a kill that fails keeps the archive and the child", async () => {
  await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    // The `err` child took another turn: its fresh heartbeat says running while its row still says error.
    await mkdir(join(process.env.PI_AGENT_HUB_DIR!, "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("err"), JSON.stringify({ managedSessionId: "err", cwd: "/tmp", state: "running", stateSince: Date.now(), updatedAt: Date.now() }), "utf8");
    const live = new Set(sessions.map((item) => item.tmuxSession));
    const tmux = archiveTmux(live);
    const exec = { async exec(command: string, args: string[]) {
      if (args.includes("=pi-agent-hub-stop")) throw new Error("tmux kill-session failed: server busy");
      return tmux.exec.exec(command, args);
    } };
    const controller = new SessionsController({ version: 1, sessions }, async () => "present", undefined, exec);
    const change = await controller.moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(tmux.kills, []);
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === "parent")!.bucket, "archived");
    assert.deepEqual(change!.before.map((item) => item.id), ["parent", "err", "stop", "run", "start"]);
  });
});

test("Archive kills its failed subagents in one tmux process, under the registry lock that covers their recheck", async () => {
  await withTempSessionsDir(async () => {
    const [parent, ...rest] = archiveTree();
    const sessions = [parent!, ...rest, ...Array.from({ length: 58 }, (_, index) => ({ ...rest[0]!, id: `err${index}`, tmuxSession: `pi-agent-hub-err${index}` }))];
    await updateRegistry(() => ({ version: 1, sessions }));
    const tmux = archiveTmux(new Set(sessions.map((item) => item.tmuxSession)));
    const locked: boolean[] = [];
    const exec = { exec(command: string, args: string[]) { locked.push(existsSync(registryLockPath())); return tmux.exec.exec(command, args); } };
    const change = await new SessionsController({ version: 1, sessions }, tmux.presence, undefined, exec).moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(locked, [true]);
    assert.equal(tmux.kills.length, 60);
    assert.deepEqual(change!.before.map((item) => item.id), ["parent", "run", "start"]);
  });
});

test("when one kill fails, Archive rechecks each remaining child before killing it alone", async () => {
  await withTempSessionsDir(async () => {
    const base = archiveTree();
    const more = ["again", "unreadable", "last"].map((id) => ({ ...base[1]!, id, title: id, tmuxSession: `pi-agent-hub-${id}` }));
    const sessions = [...base, ...more];
    await updateRegistry(() => ({ version: 1, sessions }));
    // Reading a directory as a heartbeat fails: that child's state is unknown, so it stays and the others still close.
    await mkdir(heartbeatPath("unreadable"), { recursive: true });
    const tmux = archiveTmux(new Set(sessions.map((item) => item.tmuxSession)));
    const exec = { async exec(command: string, args: string[]) {
      if (args.includes("=pi-agent-hub-stop")) {
        // `again` starts working after the batch's recheck and before its own retry.
        await writeFile(heartbeatPath("again"), JSON.stringify({ managedSessionId: "again", cwd: "/tmp", state: "running", stateSince: Date.now(), updatedAt: Date.now() }), "utf8");
        throw new Error("tmux kill-session failed: server busy");
      }
      return tmux.exec.exec(command, args);
    } };
    const change = await new SessionsController({ version: 1, sessions }, tmux.presence, undefined, exec).moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(tmux.kills, ["=pi-agent-hub-err", "=pi-agent-hub-last"]);
    assert.deepEqual(change!.before.map((item) => item.id), ["parent", "stop", "run", "start", "again", "unreadable"]);
  });
});

test("Archive leaves a child whose row was replaced between its presence read and its kill", async () => {
  for (const replaced of [{ tmuxSession: "pi-agent-hub-other" }, { parentId: "run" }]) await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    const tmux = archiveTmux(new Set(sessions.map((item) => item.tmuxSession)), async (name) => {
      if (name === "pi-agent-hub-err") await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => item.id === "err" ? { ...item, ...replaced } : item) }));
    });
    await new SessionsController({ version: 1, sessions }, tmux.presence, undefined, tmux.exec).moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(tmux.kills, ["=pi-agent-hub-stop"]);
  });
});

test("Archive kills no subagent and keeps every row in its undo when tmux presence is unknown", async () => {
  await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    const tmux = archiveTmux(new Set(sessions.map((item) => item.tmuxSession)));
    const unknown = async (names: readonly string[]) => new Map<string, TmuxPresenceResult>(names.map((name) => [name, { presence: "unknown", error: "tmux failed" }]));
    const change = await new SessionsController({ version: 1, sessions }, undefined, unknown, tmux.exec).moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(tmux.kills, []);
    assert.equal(change!.before.length, sessions.length);
  });
});

test("a stopped child that exits on its own before the kill is left out of the undo", async () => {
  await withTempSessionsDir(async () => {
    const sessions = archiveTree();
    await updateRegistry(() => ({ version: 1, sessions }));
    const live = new Set(sessions.map((item) => item.tmuxSession).filter((name) => name !== "pi-agent-hub-stop"));
    const tmux = archiveTmux(live);
    const controller = new SessionsController({ version: 1, sessions }, tmux.presence, undefined, tmux.exec);
    const change = await controller.moveSessionToBucket("parent", "archived", 100);
    assert.deepEqual(tmux.kills, ["=pi-agent-hub-err"]);
    await controller.refresh(200);
    await controller.undoChange(sessionUndo("lifecycle", change, "parent", "parent", "Archived")!, 300);
    assert.equal((await loadRegistry()).sessions.find((item) => item.id === "parent")!.bucket, undefined);
  });
});

test("refresh exposes the observed attention count options only after a tick that reached tmux", async () => {
  await withTempSessionsDir(async () => {
    const registry = { version: 1 as const, sessions: [session("idle", { id: "api", tmuxSession: "pi-agent-hub-api" }), session("idle", { id: "docs", tmuxSession: "pi-agent-hub-docs" })] };
    await updateRegistry(() => registry);
    let answer: Map<string, TmuxPresenceResult> | undefined = new Map([["pi-agent-hub-api", { presence: "present", attentionOption: "2" }], ["pi-agent-hub-docs", { presence: "present" }]]);
    const controller = new SessionsController(registry, undefined, async (names) => answer ?? new Map(names.map((name) => [name, { presence: "unknown", error: "tmux failed" }])));

    await controller.refresh();
    assert.deepEqual(controller.observedAttentionOptions, new Map([["pi-agent-hub-api", "2"]]));
    assert.equal(controller.snapshot().sessions.find((row) => row.id === "api")?.statusEvidence?.tmux.state, "present");
    assert.equal(JSON.stringify(controller.snapshot().sessions.find((row) => row.id === "api")?.statusEvidence).includes("attention"), false, "not status evidence");

    answer = undefined;
    await controller.refresh();
    assert.equal(controller.observedAttentionOptions, undefined);
  });
});

const HELPER_ID = "64469c27-0b10-4d03-9a50-b2a89f9a5a72";
/** A parent with one helper that `pi-tmux-subagents` mirrors; `end` removes row and heartbeat, as its producer does. */
async function withHelper(fn: (h: { controller: SessionsController; beat(state: string, stateSince: number, more?: Record<string, unknown>): Promise<void>; answer(at: number): Promise<void>; end(at: number): Promise<void>; helper(): ReturnType<SessionsController["snapshot"]>["sessions"][number] | undefined; list(rows: ManagedSession[]): Promise<void>; row: ManagedSession }) => Promise<void>) {
  await withTempSessionsDir(async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "pi-agent-hub-job-")), HELPER_ID);
    await mkdir(dir);
    const resultPath = join(dir, "result.md");
    const row = session("running", { id: HELPER_ID, title: "critic-1", kind: "subagent", parentId: "p", agentName: "critic-1", agentType: "code-critic", taskPreview: "Review the diff", resultPath });
    const parent = session("idle", { id: "p", title: "parent" });
    await updateRegistry(() => ({ version: 1, sessions: [parent, row] }));
    const controller = new SessionsController(undefined, async () => "present");
    await fn({
      controller, row,
      async beat(state, stateSince, more = {}) {
        await seedHeartbeat("p", { managedSessionId: "p", cwd: "/tmp/parent", state: "waiting", stateSince: 1, updatedAt: stateSince });
        await seedHeartbeat(HELPER_ID, { managedSessionId: HELPER_ID, cwd: "/tmp/critic-1", state, stateSince, updatedAt: stateSince, kind: "subagent", parentId: "p", agentName: "critic-1", agentType: "code-critic", resultPath, ...more });
        await controller.refresh(stateSince);
      },
      async answer(at) { await writeFile(resultPath, "Two findings.\n"); await fsPromises.utimes(resultPath, at / 1000, at / 1000); },
      async end(at) {
        await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.filter((item) => item.id !== HELPER_ID) }));
        await fsPromises.rm(heartbeatPath(HELPER_ID), { force: true });
        await controller.refresh(at);
      },
      async list(rows) { await updateRegistry(() => ({ version: 1, sessions: rows })); },
      helper: () => controller.snapshot().sessions.find((item) => item.id === HELPER_ID),
    });
  });
}

test("a helper its producer removed stays listed in memory with how it ended, and never in the registry", async () => {
  await withHelper(async ({ controller, beat, answer, end, helper }) => {
    await beat("running", 10_000, { model: { provider: "anthropic", id: "claude-opus-5-6", thinking: "high" }, lifetimeUsage: { totalTokens: 61_000, cost: { total: 0.42 } }, activity: { current: { tool: "read", detail: "a.ts", at: 11_000 } } });
    controller.keepHelperTask(HELPER_ID, "Review the whole diff");
    assert.deepEqual([helper()?.lastRun, helper()?.spend, helper()?.agentType], [{ since: 10_000 }, { cost: 0.42, tokens: 61_000 }, "code-critic"]);
    const before = controller.snapshot().sessions.find((item) => item.id === "p");
    // The producer closes it right after its answer, so Hub never sees it wait.
    await answer(70_000);
    await end(71_000);
    const ended = helper()!;
    assert.deepEqual([ended.status, ended.ended, ended.lastRun, ended.task, ended.model?.id, ended.spend?.cost], ["stopped", { how: "finished", at: 70_000 }, { since: 10_000, until: 70_000 }, "Review the whole diff", "claude-opus-5-6", 0.42]);
    assert.deepEqual(ended.activity, { recent: [{ tool: "read", detail: "a.ts", at: 11_000 }] }, "no call is left running");
    assert.equal(controller.snapshot().registry.sessions.length, 1);
    assert.equal((await loadRegistry()).sessions.length, 1, "nothing is stored");
    const parent = controller.snapshot().sessions.find((item) => item.id === "p");
    assert.deepEqual([parent?.status, parent?.updatedAt], [before?.status, before?.updatedAt]);
    await controller.refresh(90_000);
    assert.deepEqual(helper()?.ended, { how: "finished", at: 70_000 }, "it stays, unchanged");
    assert.equal(new SessionsController(await loadRegistry()).snapshot().sessions.length, 1, "a new Hub does not know it");
  });
});

test("a helper that failed, was closed while it worked, or rested ends with its own word", async () => {
  await withHelper(async ({ beat, end, helper }) => {
    await beat("running", 10_000);
    await beat("error", 20_000, { message: "The usage limit has been reached" });
    await end(30_000);
    assert.deepEqual([helper()?.ended, helper()?.error], [{ how: "failed", at: 20_000 }, "The usage limit has been reached"]);
  });
  await withHelper(async ({ beat, answer, end, helper }) => {
    await answer(5_000);
    await beat("running", 10_000);
    await end(30_000);
    assert.deepEqual(helper()?.ended, { how: "stopped", at: 30_000 }, "an earlier run's answer is not this run's end");
  });
  await withHelper(async ({ beat, answer, end, helper }) => {
    await beat("running", 10_000);
    await answer(19_000);
    await beat("waiting", 20_000);
    await end(400_000);
    assert.deepEqual([helper()?.ended, helper()?.lastRun], [{ how: "finished", at: 20_000 }, { since: 10_000, until: 20_000 }]);
  });
});

test("ended helpers are capped for each parent, newest first, and go with the parent or when they run again", async () => {
  await withHelper(async ({ controller, beat, end, helper, list, row }) => {
    const parent = session("idle", { id: "p", title: "parent" });
    const other = session("idle", { id: "q", title: "other" });
    await beat("running", 10_000);
    await end(20_000);
    await list([parent, other, row]);
    await controller.refresh(21_000);
    assert.equal(helper()?.ended, undefined, "resumed");
    assert.equal(controller.snapshot().sessions.filter((item) => item.id === HELPER_ID).length, 1);
    const many = Array.from({ length: 25 }, (_, index) => session("running", { id: `k${index}`, kind: "subagent", parentId: "p", agentName: `k${index}` }));
    await list([parent, other, session("running", { id: "z", kind: "subagent", parentId: "q" })]);
    await controller.refresh(22_000);
    for (const [index, kid] of many.entries()) {
      await list([parent, other, kid]);
      await controller.refresh(30_000 + index * 1_000);
      await list([parent, other]);
      await controller.refresh(30_500 + index * 1_000);
    }
    const kept = controller.snapshot().sessions.filter((item) => item.ended && item.parentId === "p");
    assert.equal(kept.length, 20);
    assert.equal(kept.some((item) => item.id === "k4"), false, "the oldest go");
    assert.equal(controller.snapshot().sessions.filter((item) => item.parentId === "q").length, 1, "the other parent keeps its own");
    await list([other]);
    await controller.refresh(90_000);
    assert.deepEqual(controller.snapshot().sessions.map((item) => item.id), ["q", "z"]);
    controller.removeSession("q");
    assert.deepEqual(controller.snapshot().sessions, []);
  });
});

test("a helper that comes back and ends within one tick, or that two refreshes find gone, is listed once", async () => {
  await withHelper(async ({ controller, beat, end, helper, list, row }) => {
    const ids = () => controller.snapshot().sessions.map((item) => item.id);
    await beat("running", 10_000);
    controller.keepHelperTask(HELPER_ID, "The whole task");
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.filter((item) => item.id !== HELPER_ID) }));
    await Promise.all([controller.refresh(20_000), controller.refresh(20_001)]);
    assert.deepEqual(ids(), ["p", HELPER_ID]);
    // Resumed, and its tmux session is gone again before Hub looks: seen and pruned by the same refresh.
    const gone = new SessionsController(undefined, async (name) => name.includes(HELPER_ID) ? "missing" : "present");
    for (const at of [30_000, 40_000]) {
      await list([session("idle", { id: "p", title: "parent" }), row]);
      await gone.refresh(at);
      assert.deepEqual(gone.snapshot().sessions.map((item) => item.id), ["p", HELPER_ID], String(at));
    }
    await end(50_000);
    assert.equal(helper()?.task, "The whole task");
    // The parent's new group is its helper's too, so the old one is offered nowhere.
    await controller.renameGroup("default", "shop");
    assert.deepEqual(controller.snapshot().sessions.map((item) => item.group), ["shop", "shop"]);
  });
});

test("a removed helper stays off the list over refreshes and reads on their way, until the same ending is restored", async () => {
  await withHelper(async ({ controller, beat, answer, end, helper, list, row }) => {
    const parent = session("idle", { id: "p", title: "parent" });
    await beat("running", 10_000);
    await answer(19_000);
    await end(20_000);
    const ending = { id: HELPER_ID, at: helper()!.ended!.at };
    assert.deepEqual(controller.removeEnded([{ ...ending, at: 1 }]), [], "another ending of the same helper");
    assert.deepEqual(controller.removeEnded([ending, { id: "nobody", at: 1 }]), [ending]);
    assert.deepEqual(controller.removeEnded([ending]), [], "already gone");
    assert.equal(helper(), undefined);
    await controller.refresh(21_000);
    controller.keepHelperTask(HELPER_ID, "The whole task");
    assert.equal(helper(), undefined);
    // Two refreshes that both still read its old row, one after the other is done with it.
    const stale = controller as unknown as { keepEndedHelpers(rows: ManagedSession[], now: number): Promise<void> };
    await stale.keepEndedHelpers([row], 22_000);
    assert.equal(helper(), undefined, "a late read of the same ending does not bring it back");
    assert.deepEqual(controller.restoreEnded([ending, { id: "nobody", at: 1 }]), [ending]);
    assert.deepEqual([helper()?.ended, helper()?.task], [{ how: "finished", at: ending.at }, "The whole task"]);
    assert.deepEqual(controller.restoreEnded([ending]), [], "nothing left to restore");
    await stale.keepEndedHelpers([row], 23_000);
    assert.equal(helper()?.ended?.at, ending.at, "a late read never replaces a known ending");
    assert.equal(await readFile(row.resultPath!, "utf8"), "Two findings.\n", "nothing on disk goes");

    controller.removeEnded([ending]);
    await list([parent, { ...row, updatedAt: 30_000 }]);
    await controller.refresh(30_000);
    assert.equal(helper()?.status, "running", "one that runs again shows again");
    assert.deepEqual(controller.restoreEnded([ending]), [], "its earlier ending is gone");
    await end(40_000);
    assert.equal(helper()?.ended?.at, 40_000);
    // Resumed and gone again within one tick.
    controller.removeEnded([{ id: HELPER_ID, at: 40_000 }]);
    await stale.keepEndedHelpers([{ ...row, updatedAt: 50_000 }], 51_000);
    assert.ok(helper()?.ended, "its next ending shows");
  });
});

test("a removed helper still links its own helpers to their owner, and goes with its parent", async () => {
  await withHelper(async ({ controller, beat, end, helper, list }) => {
    const parent = session("idle", { id: "p", title: "parent" });
    const nested = session("running", { id: "n", kind: "subagent", parentId: HELPER_ID });
    await beat("running", 10_000);
    await updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, nested] }));
    await controller.refresh(11_000);
    await end(20_000);
    const ending = { id: HELPER_ID, at: helper()!.ended!.at };
    controller.removeEnded([ending]);
    const owner = () => { const { sessions } = controller.snapshot(); const tree = createSessionTreeIndex(sessions); return tree.trace(sessions.find((item) => item.id === "n")!).owner?.id; };
    assert.equal(owner(), "p");
    assert.deepEqual(orderedSessionRows(controller.snapshot().sessions, "worker").map((item) => item.id), []);
    assert.deepEqual(orderedSessionRows(controller.snapshot().sessions).map((item) => item.id), ["p", "n"]);
    assert.equal(controller.snapshot().sessions.find((item) => item.id === "n")!.parentId, HELPER_ID, "whose it is does not change");
    assert.equal(controller.snapshot().registry.sessions.find((item) => item.id === "n")!.parentId, HELPER_ID);
    // The nested one ends while its parent is off the list: put back, it stands under that parent again.
    await controller.refresh(20_500);
    await list([parent]);
    await controller.refresh(21_000);
    assert.equal(controller.restoreEnded([ending]).length, 1);
    const { sessions } = controller.snapshot();
    assert.deepEqual(createSessionTreeIndex(sessions).trace(sessions.find((item) => item.id === "n")!).parents.map((item) => item.id), [HELPER_ID, "p"]);
    controller.removeEnded([ending]);
    controller.removeSession("p");
    assert.deepEqual(controller.restoreEnded([ending]), [], "its parent is gone");
    await list([parent]);
    await controller.refresh(30_000);
    assert.equal(helper(), undefined);
  });
});

test("removed helpers leave their parent's limit first", async () => {
  await withHelper(async ({ controller, list }) => {
    const parent = session("idle", { id: "p", title: "parent" });
    const run = async (from: number, count: number) => {
      for (let index = from; index < from + count; index += 1) {
        await list([parent, session("running", { id: `k${index}`, kind: "subagent", parentId: "p" })]);
        await controller.refresh(30_000 + index * 1_000);
        await list([parent]);
        await controller.refresh(30_500 + index * 1_000);
      }
    };
    const shown = () => controller.snapshot().sessions.filter((item) => item.ended);
    await run(0, 20);
    const newest = shown().sort((a, b) => b.ended!.at - a.ended!.at).slice(0, 5).map((item) => ({ id: item.id, at: item.ended!.at }));
    controller.removeEnded(newest);
    await run(20, 3);
    assert.equal(shown().length, 18, "the older ones still in view stay");
    assert.equal(controller.restoreEnded(newest).length, 2, "three made room");
    // Those a working subagent hangs from stay, at every level, whatever the limit.
    const middle = { id: "k22", at: shown().find((item) => item.id === "k22")!.ended!.at };
    const inner = session("running", { id: "inner", kind: "subagent", parentId: "k22" });
    await list([parent, inner]);
    await controller.refresh(60_000);
    controller.removeEnded([middle]);
    for (let index = 40; index < 62; index += 1) {
      const deep = session("running", { id: "deep", kind: "subagent", parentId: "inner" });
      await list([parent, deep, session("running", { id: `k${index}`, kind: "subagent", parentId: "p" })]);
      await controller.refresh(30_000 + index * 1_000);
      await list([parent, deep]);
      await controller.refresh(30_500 + index * 1_000);
    }
    assert.equal(shown().filter((item) => item.parentId === "p").length, 20);
    assert.equal(controller.restoreEnded([middle]).length, 1);
    await controller.refresh(95_000);
    const { sessions } = controller.snapshot();
    assert.ok(sessions.some((item) => item.id === "k22"), "still there once it is put back");
    assert.equal(createSessionTreeIndex(sessions).trace(sessions.find((item) => item.id === "deep")!).owner?.id, "p");
  });
});
