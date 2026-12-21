import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { SessionsController } from "../src/app/controller.js";
import { heartbeatPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import { effectiveSnooze, isUnread, outstandingAttention, visibleAttention } from "../src/core/unread.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import { buildDashboardProjection } from "../src/tui/render-model.js";
import { buildInboxSnapshot } from "../src/web/inbox.js";
import { managedSession, withTempHubDir } from "./helpers.js";
import { viewOf } from "./tui-helpers.js";

const NOW = 10_000_000;
const PI = "pi-1";

async function heartbeat(id: string, requestId: string | undefined, now: number, extra: Record<string, unknown> = {}): Promise<void> {
  await mkdir(dirname(heartbeatPath(id)), { recursive: true });
  await writeFile(heartbeatPath(id), `${JSON.stringify({
    managedSessionId: id, cwd: `/tmp/${id}`, piSessionId: PI, state: "waiting", stateSince: 10, updatedAt: now,
    ...(requestId ? { context: { version: 1, updatedAt: now, attention: { requestId, kind: "question", text: `Answer ${requestId}` } } } : {}),
    ...extra,
  })}\n`, "utf8");
}

const parent = (overrides: Partial<ManagedSession> = {}) => managedSession("api", { status: "waiting", piSessionId: PI, group: "g", lastActivityAt: 5, ...overrides });

async function setup(rows: ManagedSession[], requestId: string | null = "req-a") {
  await updateRegistry(() => ({ version: 1, sessions: rows }));
  await heartbeat("api", requestId ?? undefined, NOW);
  const reader = () => new SessionsController({ version: 1, sessions: [] }, async () => "present");
  const hub = reader();
  await hub.refresh(NOW);
  return { hub, reader };
}

const row = (controller: SessionsController, id = "api") => controller.snapshot().sessions.find((session) => session.id === id)!;
const saved = async (id = "api") => (await loadRegistry()).sessions.find((session) => session.id === id)!;
const tierOf = (controller: SessionsController, id = "api") => buildDashboardProjection({ sessions: controller.snapshot().sessions }).cockpitTierById.get(id);
const target = { piSessionId: PI, requestId: "req-a" };

test("a snooze defers only that request, persists for every reader, and changes nothing else", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub, reader } = await setup([parent({ acknowledgedAt: 3, order: 2 })]);
    assert.equal(tierOf(hub), "needs-you");
    const before = await saved();

    const snooze = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    const after = await saved();
    assert.deepEqual(after.snooze, snooze);
    assert.ok(after.updatedAt > before.updatedAt);
    const { snooze: _s, updatedAt: _a, ...rest } = after;
    const { updatedAt: _b, ...restBefore } = before;
    assert.deepEqual(rest, restBefore, "read state, recency, order, lifecycle unchanged");

    // A second Hub reader (another process) agrees after its own refresh.
    const other = reader();
    await other.refresh(NOW + 2);
    await hub.refresh(NOW + 2);
    for (const controller of [hub, other]) {
      const shown = row(controller);
      assert.equal(shown.deferred, true);
      assert.equal(visibleAttention(shown), undefined);
      assert.equal(outstandingAttention(shown)?.requestId, "req-a");
      assert.equal(isUnread(shown), true, "still unread");
      assert.equal(shown.status, "waiting");
      assert.equal(tierOf(controller), "quiet", "ordinary tier");
    }

    // A refresh with no change does not rewrite the registry.
    const text = await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8");
    await hub.refresh(NOW + 3);
    assert.equal(await readFile(join(process.env.PI_AGENT_HUB_DIR!, "registry.json"), "utf8"), text);
  });
});

test("expiry and restart after the deadline resurface the original; the snooze stays identifiable", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub, reader } = await setup([parent()]);
    const snooze = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await heartbeat("api", "req-a", NOW + 59_999);
    await hub.refresh(NOW + 59_999);
    assert.equal(row(hub).deferred, true, "before the deadline");
    await heartbeat("api", "req-a", NOW + 60_000);
    await hub.refresh(NOW + 60_000);
    assert.equal(row(hub).deferred, undefined, "at the deadline");
    assert.equal(visibleAttention(row(hub))?.requestId, "req-a");
    assert.equal(tierOf(hub), "needs-you");
    assert.deepEqual(effectiveSnooze(row(hub)), snooze, "expiry alone keeps it for 006");

    // Restart after the deadline with no heartbeat yet: the record stays; restart before it stays deferred.
    await rm(heartbeatPath("api"));
    const restarted = reader();
    await restarted.refresh(NOW + 70_000);
    assert.deepEqual((await saved()).snooze, snooze);
    const early = reader();
    await heartbeat("api", "req-a", NOW + 10);
    await early.refresh(NOW + 10);
    assert.equal(row(early).deferred, true);
  });
});

test("wake ends only the exact snooze; a stale wake cannot cancel a later one with the same deadline", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub } = await setup([parent()]);
    const first = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await assert.rejects(hub.snoozeRequest("api", NOW + 90_000, target, NOW + 2), /Request changed/, "unseen snooze is not overwritten");
    await hub.wakeRequest("api", { ...target, revision: first.revision }, NOW + 2);
    assert.equal((await saved()).snooze, undefined);
    await hub.refresh(NOW + 3);
    assert.equal(row(hub).deferred, undefined);
    assert.equal(tierOf(hub), "needs-you");

    const second = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 4);
    assert.notEqual(second.revision, first.revision);
    await assert.rejects(hub.wakeRequest("api", { ...target, revision: first.revision }, NOW + 5), /Request changed/);
    assert.deepEqual((await saved()).snooze, second);
    // Re-snoozing a snooze the caller saw replaces it.
    const third = await hub.snoozeRequest("api", NOW + 120_000, { ...target, revision: second.revision }, NOW + 6);
    assert.deepEqual((await saved()).snooze, third);
  });
});

test("snooze refuses a request without an ID, a subagent, another conversation, another request, and the past", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const child = managedSession("child", { status: "waiting", kind: "subagent", parentId: "api", piSessionId: PI });
    const { hub } = await setup([parent(), child], null);
    await heartbeat("child", "req-c", NOW);
    await hub.refresh(NOW);
    await assert.rejects(hub.snoozeRequest("api", NOW + 1000, target, NOW), /Request changed/, "no producer ID");
    await assert.rejects(hub.snoozeRequest("child", NOW + 1000, { piSessionId: PI, requestId: "req-c" }, NOW), /Request changed/);
    await heartbeat("api", "req-a", NOW + 1);
    await hub.refresh(NOW + 1);
    await assert.rejects(hub.snoozeRequest("api", NOW + 1000, { ...target, piSessionId: "pi-2" }, NOW + 1), /Request changed/);
    await assert.rejects(hub.snoozeRequest("api", NOW + 1000, { ...target, requestId: "req-b" }, NOW + 1), /Request changed/);
    await assert.rejects(hub.snoozeRequest("api", NOW, target, NOW + 1), /future/);
    // The registry changed under the lock since the last refresh: another conversation took the row.
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((session) => session.id === "api" ? { ...session, piSessionId: "pi-2" } : session) }));
    await assert.rejects(hub.snoozeRequest("api", NOW + 1000, target, NOW + 2), /Request changed/);
    assert.equal((await saved()).snooze, undefined);
    assert.equal((await saved("child")).snooze, undefined);
  });
});

test("a replacement shows at once and clears the snooze; a missing heartbeat or stale write does not", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub } = await setup([parent()]);
    const snooze = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await rm(heartbeatPath("api"));
    await hub.refresh(NOW + 2);
    assert.deepEqual((await saved()).snooze, snooze, "temporary absence keeps it");

    await heartbeat("api", "req-b", NOW + 3);
    await hub.refresh(NOW + 3);
    assert.equal(visibleAttention(row(hub))?.requestId, "req-b");
    assert.equal(tierOf(hub), "needs-you");
    assert.equal((await saved()).snooze, undefined);
    // The old request coming back does not reactivate its snooze.
    await heartbeat("api", "req-a", NOW + 4);
    await hub.refresh(NOW + 4);
    assert.equal(row(hub).deferred, undefined);
    await assert.rejects(hub.wakeRequest("api", { ...target, revision: snooze.revision }, NOW + 5), /Request changed/);
  });
});

test("read clears the snooze; an idle deferred parent can still be marked read and closure ends it", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub } = await setup([parent({ status: "idle", acknowledgedAt: 20 })]);
    await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await hub.refresh(NOW + 2);
    assert.equal(row(hub).status, "idle");
    assert.equal(row(hub).deferred, true);
    await hub.acknowledgeSession("api", NOW + 3, "req-a", true, { piSessionId: PI });
    const read = await saved();
    assert.equal(read.dismissedRequestId, "req-a");
    assert.equal(read.snooze, undefined);
    await hub.refresh(NOW + 4);
    assert.equal(isUnread(row(hub)), false);

    await heartbeat("api", "req-b", NOW + 5);
    await hub.refresh(NOW + 5);
    await hub.snoozeRequest("api", NOW + 60_000, { ...target, requestId: "req-b" }, NOW + 6);
    await hub.closeSession("api", "done", { piSessionId: PI }, NOW + 7);
    assert.equal((await saved()).snooze, undefined);
  });
});

test("invalid persisted snooze values are ignored and dropped", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const bad = { piSessionId: PI, requestId: "req-a", revision: "r", until: "later" } as unknown as ManagedSession["snooze"];
    const { hub } = await setup([parent({ snooze: bad })]);
    assert.equal(row(hub).deferred, undefined);
    assert.equal(tierOf(hub), "needs-you");
    assert.equal((await saved()).snooze, undefined);
  });
});

const deferredRow = (id: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession => managedSession(id, {
  status: "waiting", piSessionId: PI, lastActivityAt: 50,
  context: { version: 1, updatedAt: 2, attention: { requestId: `req-${id}`, kind: "blocked", text: "Need input" } },
  snooze: { piSessionId: PI, requestId: `req-${id}`, revision: "r1", until: NOW + 1000 }, deferred: true, ...overrides,
});
const dueRow = (id: string) => managedSession(id, { status: "waiting", lastActivityAt: 40,
  context: { version: 1, updatedAt: 2, attention: { requestId: `req-${id}`, kind: "blocked", text: "Need input" } } });

test("the web snapshot keeps a deferred parent in its runtime tier, out of counts, and still unread", () => {
  const working = deferredRow("working");
  const child = managedSession("kid", { status: "running", kind: "subagent", parentId: "working" });
  const snapshot = buildInboxSnapshot([working, child, deferredRow("idle", { status: "idle" }), dueRow("due")], NOW);
  const tiers = Object.fromEntries(snapshot.tiers.flatMap((tier) => tier.sessions.map((session) => [session.id, { tier: tier.tier, session }])));
  assert.equal(snapshot.requestCount, 1);
  assert.equal(tiers.due!.tier, "needs-you");
  assert.equal(tiers.working!.tier, "active");
  assert.equal(tiers.idle!.tier, "quiet");
  assert.equal(tiers.working!.session.attention, undefined);
  assert.equal(tiers.working!.session.unread, true);
  assert.deepEqual(tiers.idle!.session.snooze, { requestId: "req-idle", revision: "r1", until: NOW + 1000, deferred: true });
  assert.equal(tiers.due!.session.snooze, undefined);
  // After expiry the request is due again and the page still sees the revision to snooze it again.
  const expired = buildInboxSnapshot([deferredRow("late", { deferred: undefined })], NOW).tiers.flatMap((tier) => tier.sessions)[0]!;
  assert.equal(expired.attention?.requestId, "req-late");
  assert.deepEqual(expired.snooze, { requestId: "req-late", revision: "r1", until: NOW + 1000 });
});

test("TUI Next request and its count skip a deferred request", async () => {
  const far = Date.now() + 3_600_000;
  const a = deferredRow("a");
  const sessions = [{ ...a, deferred: undefined, snooze: { ...a.snooze!, until: far } }, dueRow("b")] as ManagedSession[];
  const events: string[] = [];
  const { controller, view } = viewOf(sessions, { acknowledgeSession: (id) => { events.push(`ack:${id}`); } });
  view.render(120);
  controller.selectSession("a");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "b");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "b", "only the due request cycles");
  assert.deepEqual(events, []);
});

test("after expiry the same request can be snoozed again only by naming the expired revision", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub } = await setup([parent()]);
    const snooze = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await heartbeat("api", "req-a", NOW + 60_000);
    await hub.refresh(NOW + 60_000);
    assert.equal(row(hub).deferred, undefined);
    await assert.rejects(hub.snoozeRequest("api", NOW + 120_000, target, NOW + 60_001), /Request changed/, "an unseen expired snooze is not overwritten");
    const again = await hub.snoozeRequest("api", NOW + 120_000, { ...target, revision: snooze.revision }, NOW + 60_001);
    assert.notEqual(again.revision, snooze.revision);
    await hub.refresh(NOW + 60_002);
    assert.equal(row(hub).deferred, true, "same request ID snoozed again");
    await assert.rejects(hub.wakeRequest("api", { ...target, revision: snooze.revision }, NOW + 60_003), /Request changed/);
    await hub.wakeRequest("api", { ...target, revision: again.revision }, NOW + 60_003);
    assert.equal((await saved()).snooze, undefined);
  });
});

test("a stale reader cannot replace another request's snooze or read", async () => {
  await withTempHubDir("hub-snooze-", async () => {
    const { hub, reader } = await setup([parent()]);
    const stale = reader();
    await stale.refresh(NOW);
    // The producer moves on to B and the first Hub snoozes B; the stale reader still shows A.
    await heartbeat("api", "req-b", NOW + 1);
    await hub.refresh(NOW + 1);
    const b = await hub.snoozeRequest("api", NOW + 60_000, { ...target, requestId: "req-b" }, NOW + 2);
    await assert.rejects(stale.snoozeRequest("api", NOW + 90_000, target, NOW + 3), /Request changed/);
    // A fresh heartbeat that cleared the request refuses a snooze from a reader that has not refreshed.
    await heartbeat("api", undefined, NOW + 3);
    await assert.rejects(hub.snoozeRequest("api", NOW + 90_000, { ...target, requestId: "req-b", revision: b.revision }, NOW + 3), /Request changed/);
    assert.deepEqual((await saved()).snooze, b);

    // Exact manual reads: A was read elsewhere, then B arrived and was read too; a stale read of A must not undo B's read.
    await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((session) => ({ ...session, snooze: undefined })) }));
    await hub.acknowledgeSession("api", NOW + 4, "req-b", true, { piSessionId: PI });
    assert.equal((await saved()).dismissedRequestId, "req-b");
    await assert.rejects(stale.acknowledgeSession("api", NOW + 5, "req-a", true, { piSessionId: PI }), /Request changed/);
    await stale.touchSession("api", NOW + 6, { requestId: "req-a" });
    assert.equal((await saved()).dismissedRequestId, "req-b");
  });
});
