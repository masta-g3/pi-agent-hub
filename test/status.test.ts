import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heartbeatPath } from "../src/core/paths.js";
import { applyComputedStatus, computeStatus, HEARTBEAT_STALE_MS, markAcknowledged, readHeartbeat } from "../src/core/status.js";
import type { ManagedSession, Heartbeat } from "../src/core/types.js";

const now = 1_000_000;

function session(overrides: Partial<ManagedSession> = {}): ManagedSession {
  return {
    id: "s1",
    title: "api",
    cwd: "/tmp/api",
    group: "default",
    tmuxSession: "pi-agent-hub-s1",
    status: "running",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function heartbeat(overrides: Partial<Heartbeat> = {}): Heartbeat {
  return {
    managedSessionId: "s1",
    cwd: "/tmp/api",
    state: "waiting",
    stateSince: now - 1_000,
    updatedAt: now,
    ...overrides,
  };
}

test("malformed heartbeat is treated as missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-heartbeat-"));
  const previous = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = root;
  try {
    const path = heartbeatPath("broken");
    await mkdir(join(root, "heartbeats"));
    await writeFile(path, "", "utf8");
    assert.equal(await readHeartbeat("broken"), undefined);
  } finally {
    if (previous === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("status evidence covers every reducer branch", () => {
  const stale = now - HEARTBEAT_STALE_MS - 1;
  const cases = [
    { name: "stopped tmux", input: { session: session({ status: "stopped" }), tmux: { presence: "missing" }, now }, status: "stopped", reason: "tmux-missing" },
    { name: "missing tmux", input: { session: session(), tmux: { presence: "missing" }, now }, status: "stopped", reason: "tmux-missing" },
    { name: "missing tmux after shutdown", input: { session: session(), tmux: { presence: "missing" }, heartbeat: heartbeat({ state: "shutdown" }), now }, status: "stopped", reason: "tmux-missing" },
    { name: "unknown tmux", input: { session: session(), tmux: { presence: "unknown", error: "tmux did not answer" }, now }, status: "running", reason: "tmux-unknown" },
    { name: "Pi exited", input: { session: session(), tmux: { presence: "present", exitStatus: 3 }, heartbeat: heartbeat({ state: "running" }), now }, status: "error", reason: "pi-exited" },
    { name: "missing heartbeat starting", input: { session: session({ status: "starting" }), tmux: { presence: "present" }, now }, status: "starting", reason: "heartbeat-missing" },
    { name: "missing heartbeat running", input: { session: session({ status: "running" }), tmux: { presence: "present" }, now }, status: "running", reason: "heartbeat-missing" },
    { name: "missing heartbeat after stop", input: { session: session({ status: "stopped" }), tmux: { presence: "present" }, now }, status: "starting", reason: "heartbeat-missing" },
    { name: "stale heartbeat running", input: { session: session({ status: "running" }), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "running", updatedAt: stale }), now }, status: "running", reason: "heartbeat-stale" },
    { name: "stale heartbeat idle", input: { session: session({ status: "idle", acknowledgedAt: now - 1 }), tmux: { presence: "present" }, heartbeat: heartbeat({ updatedAt: stale }), now }, status: "idle", reason: "heartbeat-stale" },
    { name: "heartbeat error", input: { session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "error", message: "Pi failed" }), now }, status: "error", reason: "heartbeat-error" },
    { name: "heartbeat shutdown", input: { session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "shutdown" }), now }, status: "stopped", reason: "heartbeat-shutdown" },
    { name: "heartbeat running", input: { session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "running" }), now }, status: "running", reason: "heartbeat-active" },
    { name: "heartbeat unread", input: { session: session(), tmux: { presence: "present" }, heartbeat: heartbeat(), now }, status: "waiting", reason: "heartbeat-unread" },
    { name: "heartbeat read", input: { session: session({ acknowledgedAt: now }), tmux: { presence: "present" }, heartbeat: heartbeat(), now }, status: "idle", reason: "heartbeat-read" },
  ] as const;

  for (const item of cases) {
    const result = computeStatus(item.input);
    assert.equal(result.status, item.status, item.name);
    assert.equal(result.evidence.reason, item.reason, item.name);
    assert.equal(result.evidence.observedAt, now, item.name);
  }
});

test("heartbeat running maps to running", () => {
  const result = computeStatus({ session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "running" }), now });
  assert.equal(result.status, "running");
  assert.deepEqual(result.evidence.tmux, { state: "present" });
  assert.equal(result.evidence.heartbeat.freshness, "fresh");
});

test("heartbeat waiting with no acknowledgement maps to waiting", () => {
  assert.equal(computeStatus({ session: session(), tmux: { presence: "present" }, heartbeat: heartbeat(), now }).status, "waiting");
});

test("heartbeat waiting after acknowledgement maps to idle", () => {
  const acknowledged = session({ acknowledgedAt: now });
  assert.equal(computeStatus({ session: acknowledged, tmux: { presence: "present" }, heartbeat: heartbeat({ stateSince: now - 1_000 }), now }).status, "idle");
});

test("periodic heartbeat updates liveness without changing acknowledgement semantics", () => {
  const acknowledged = session({ acknowledgedAt: now - 500 });
  const beat = heartbeat({ stateSince: now - 1_000, updatedAt: now });
  assert.equal(computeStatus({ session: acknowledged, tmux: { presence: "present" }, heartbeat: beat, now }).status, "idle");
});

test("a gone tmux session is stopped, not an error, whatever the row said before", () => {
  for (const status of ["running", "waiting", "idle", "error", "starting", "stopped"] as const) {
    const result = computeStatus({ session: session({ status, error: status === "error" ? "old fault" : undefined }), tmux: { presence: "missing" }, now });
    assert.equal(result.status, "stopped", status);
    assert.equal(result.error, undefined, status);
    assert.deepEqual(result.evidence.tmux, { state: "missing" }, status);
  }
});

test("a failed tmux query keeps the previous status and error", () => {
  const failed = computeStatus({ session: session({ status: "error", error: "Pi exited with status 3" }), tmux: { presence: "unknown", error: "timed out" }, now });
  assert.equal(failed.status, "error");
  assert.equal(failed.error, "Pi exited with status 3");
  assert.deepEqual(failed.evidence.tmux, { state: "unknown", error: "timed out" });
  assert.equal(computeStatus({ session: session({ status: "waiting" }), tmux: { presence: "unknown" }, now }).status, "waiting");
});

test("a kept pane with an exit status reads as the exit, ahead of any heartbeat", () => {
  const result = computeStatus({ session: session(), tmux: { presence: "present", exitStatus: 127 }, heartbeat: heartbeat({ state: "shutdown" }), now });
  assert.equal(result.status, "error");
  assert.equal(result.error, "Pi exited with status 127");
  assert.deepEqual(result.evidence.tmux, { state: "present", exitStatus: 127 });
});

test("a stale heartbeat with a live pane keeps the last state and never invents waiting", () => {
  const old = heartbeat({ state: "running", updatedAt: now - 120_000 });
  const result = computeStatus({ session: session({ status: "running" }), tmux: { presence: "present" }, heartbeat: old, now });
  assert.equal(result.status, "running");
  assert.equal(result.evidence.reason, "heartbeat-stale");
  assert.equal(result.evidence.heartbeat.freshness, "stale");
  assert.equal(result.evidence.heartbeat.updatedAt, now - 120_000);
  const unread = computeStatus({ session: session({ status: "idle", acknowledgedAt: 1 }), tmux: { presence: "present" }, heartbeat: heartbeat({ updatedAt: now - 120_000, stateSince: now - 1_000 }), now });
  assert.equal(unread.status, "idle");
  const restarted = computeStatus({ session: session({ status: "starting" }), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "error", message: "old failure", updatedAt: now - 120_000 }), now });
  assert.deepEqual([restarted.status, restarted.error, restarted.evidence.reason], ["starting", undefined, "heartbeat-stale"]);
  const failed = computeStatus({ session: session({ status: "error", error: "provider down" }), tmux: { presence: "present" }, heartbeat: heartbeat({ state: "error", updatedAt: now - 120_000 }), now });
  assert.equal(failed.status, "error");
  assert.equal(failed.error, "provider down");
});

test("heartbeat freshness and acknowledgement boundaries are exact", () => {
  const fresh = computeStatus({ session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ updatedAt: now - HEARTBEAT_STALE_MS }), now });
  const stale = computeStatus({ session: session(), tmux: { presence: "present" }, heartbeat: heartbeat({ updatedAt: now - HEARTBEAT_STALE_MS - 1 }), now });
  const equalRead = computeStatus({ session: session({ acknowledgedAt: now - 1_000 }), tmux: { presence: "present" }, heartbeat: heartbeat({ stateSince: now - 1_000 }), now });
  const beforeUnread = computeStatus({ session: session({ acknowledgedAt: now - 1_001 }), tmux: { presence: "present" }, heartbeat: heartbeat({ stateSince: now - 1_000 }), now });

  assert.equal(fresh.evidence.heartbeat.freshness, "fresh");
  assert.equal(stale.evidence.heartbeat.freshness, "stale");
  assert.equal(equalRead.evidence.acknowledgement.state, "read");
  assert.equal(beforeUnread.evidence.acknowledgement.state, "unread");
});

test("a missing heartbeat keeps the last state while tmux is alive", () => {
  const result = computeStatus({ session: session({ status: "running" }), tmux: { presence: "present" }, now });
  assert.equal(result.status, "running");
  assert.equal(result.evidence.reason, "heartbeat-missing");
  assert.equal(result.evidence.heartbeat.freshness, "missing");
});

test("workflow evidence stays independent from status", () => {
  const workflow = { steps: [{ id: "execute", short: "EX", label: "Execute" }], activeIndex: 0, updatedAt: now };
  const fresh = computeStatus({ session: session({ workflow }), tmux: { presence: "present" }, heartbeat: heartbeat({ workflow }), now });
  const retained = computeStatus({ session: session({ workflow }), tmux: { presence: "present" }, now });
  const absent = computeStatus({ session: session(), tmux: { presence: "present" }, heartbeat: heartbeat(), now });

  assert.deepEqual(fresh.evidence.workflow, { source: "fresh", activeIndex: 0, stepCount: 1, stepLabel: "Execute" });
  assert.deepEqual(retained.evidence.workflow, { source: "retained", activeIndex: 0, stepCount: 1, stepLabel: "Execute" });
  assert.deepEqual(absent.evidence.workflow, { source: "absent" });
  assert.equal(fresh.status, absent.status);
});

test("apply computed status persists Pi session metadata from heartbeat", () => {
  const updated = applyComputedStatus(
    session(),
    { status: "waiting" },
    now,
    heartbeat({ piSessionFile: "/tmp/session.jsonl", piSessionId: "abc123" }),
  );
  assert.equal(updated.sessionFile, "/tmp/session.jsonl");
  assert.equal(updated.piSessionId, "abc123");
});

test("unchanged computed status keeps the existing row timestamp", () => {
  const existing = session({ status: "waiting", updatedAt: now });
  const updated = applyComputedStatus(existing, { status: "waiting" }, now);

  assert.equal(updated, existing);
});

test("transient compaction running heartbeat does not advance activity recency", () => {
  const existing = now - 500;
  const transient = applyComputedStatus(
    session({ lastActivityAt: existing }),
    { status: "running" },
    now,
    heartbeat({ state: "running", stateSince: now - 5_000 }),
  );
  assert.equal(transient.lastActivityAt, existing);
});

test("apply computed status preserves the latest heartbeat activity time", () => {
  const fresh = applyComputedStatus(session({ lastActivityAt: now - 2_000 }), { status: "waiting" }, now, heartbeat({ stateSince: now - 1_000 }));
  assert.equal(fresh.lastActivityAt, now - 1_000);

  const older = applyComputedStatus(session({ lastActivityAt: now - 500 }), { status: "waiting" }, now, heartbeat({ stateSince: now - 1_000 }));
  assert.equal(older.lastActivityAt, now - 500);
});

test("a shutdown heartbeat does not count as activity", () => {
  const stopped = applyComputedStatus(session({ lastActivityAt: now - 5_000 }), { status: "stopped" }, now, heartbeat({ state: "shutdown", stateSince: now - 1_000 }));
  assert.equal(stopped.lastActivityAt, now - 5_000);
});

test("apply computed status keeps fresh active theme and drops stale theme", () => {
  const activeTheme = { name: "solarized-dark", sourcePath: "/themes/solarized-dark.json" };
  const fresh = applyComputedStatus(session(), { status: "waiting" }, now, heartbeat({ activeTheme }));
  const stale = applyComputedStatus(session(), { status: "waiting" }, now, heartbeat({ activeTheme, updatedAt: now - HEARTBEAT_STALE_MS - 1 }));

  assert.deepEqual(fresh.activeTheme, activeTheme);
  assert.equal(stale.activeTheme, undefined);
});

test("apply computed status retains base workflow without transient active mode", () => {
  const workflow = { steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }], activeIndex: 1, currentStepComplete: true, ticketId: "auth-001", updatedAt: now };
  const runtimeWorkflow = {
    ...workflow,
    activeMode: { id: "focus", short: "FOC", label: "Focus", detail: "turn 4" },
  };
  const fresh = applyComputedStatus(session(), { status: "waiting" }, now, heartbeat({ workflow: runtimeWorkflow }));
  assert.deepEqual(fresh.workflow, workflow);

  const cleared = applyComputedStatus(session({ workflow }), { status: "waiting" }, now, heartbeat());
  assert.equal(cleared.workflow, undefined);

  const stale = applyComputedStatus(session({ workflow }), { status: "waiting" }, now, heartbeat({ workflow: runtimeWorkflow, updatedAt: now - HEARTBEAT_STALE_MS - 1 }));
  assert.deepEqual(stale.workflow, workflow);

  const shutdown = applyComputedStatus(session({ workflow }), { status: "stopped" }, now, heartbeat({ state: "shutdown", workflow: runtimeWorkflow }));
  assert.deepEqual(shutdown.workflow, workflow);

  const missing = applyComputedStatus(session({ workflow }), { status: "waiting" }, now);
  assert.deepEqual(missing.workflow, workflow);
});

test("apply computed status retains producer activity and lens while dropping transient mode", () => {
  const managed = session({ status: "waiting" });
  const runtime = {
    steps: [{ id: "build", short: "BLD" }], activeIndex: 0, updatedAt: 10,
    activeMode: { id: "focus", short: "FOC" },
    activity: { id: "review", label: "Reviewing implementation", pass: 2 },
    lens: { doing: "Reviewing implementation", stages: [{ label: "review", state: "active" as const }], pass: 2 },
  };
  const updated = applyComputedStatus(managed, { status: "waiting" }, now, heartbeat({ workflow: runtime }));
  const retained = {
    steps: [{ id: "build", short: "BLD" }], activeIndex: 0, updatedAt: 10,
    activity: { id: "review", label: "Reviewing implementation", pass: 2 },
    lens: { doing: "Reviewing implementation", stages: [{ label: "review", state: "active" }], pass: 2 },
  };
  assert.deepEqual(updated.workflow, retained);
  const stale = applyComputedStatus(updated, { status: "waiting" }, now, heartbeat({ workflow: { ...runtime, lens: { doing: "Newer" } }, updatedAt: now - HEARTBEAT_STALE_MS - 1 }));
  assert.deepEqual(stale.workflow, retained);
});

test("mark acknowledged turns waiting into idle", () => {
  assert.equal(markAcknowledged(session({ status: "waiting" }), now).status, "idle");
});

test("mark acknowledged does not touch an ordinary idle row but advances an exact idle request", () => {
  const existing = session({ status: "idle", acknowledgedAt: now - 1, updatedAt: now - 1 });
  assert.equal(markAcknowledged(existing, now), existing);
  const request = markAcknowledged(existing, now, true);
  assert.equal(request.status, "idle");
  assert.equal(request.acknowledgedAt, now);
  assert.equal(request.updatedAt, now);
});
