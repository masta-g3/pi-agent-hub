import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AddressInfo } from "node:net";
import { SessionsController } from "../src/app/controller.js";
import { createAttentionDeliveryState, observeAttentionDelivery, type AttentionDeliveryState } from "../src/app/attention-delivery.js";
import { heartbeatPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import { snoozeUntil, wakeTime } from "../src/core/snooze.js";
import { parseDashboardFilter, serializeDashboardFilter } from "../src/core/dashboard-filter.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { createRequestNotifier, type PushMessage } from "../src/web/push.js";
import { createWebServer, type WebServerDeps } from "../src/web/server.js";
import { webActions } from "../src/web/commands.js";
import { managedSession, withTempHubDir } from "./helpers.js";
import { renderFleet, rowLine, viewOf } from "./tui-helpers.js";

const NOW = 10_000_000;
const PI = "pi-1";
const target = { piSessionId: PI, requestId: "req-a" };

async function heartbeat(id: string, requestId: string | undefined, now: number): Promise<void> {
  await mkdir(dirname(heartbeatPath(id)), { recursive: true });
  await writeFile(heartbeatPath(id), `${JSON.stringify({
    managedSessionId: id, cwd: `/tmp/${id}`, piSessionId: PI, state: "waiting", stateSince: 10, updatedAt: now,
    ...(requestId ? { context: { version: 1, updatedAt: now, attention: { requestId, kind: "question", text: `Answer ${requestId}` } } } : {}),
  })}\n`, "utf8");
}

const parent = (overrides: Partial<ManagedSession> = {}) => managedSession("api", { title: "API", status: "waiting", piSessionId: PI, group: "g", lastActivityAt: 5, ...overrides });

async function setup(rows: ManagedSession[] = [parent()]) {
  await updateRegistry(() => ({ version: 1, sessions: rows }));
  await heartbeat("api", "req-a", NOW);
  const reader = () => new SessionsController({ version: 1, sessions: [] }, async () => "present");
  const hub = reader();
  await hub.refresh(NOW);
  return { hub, reader };
}

const sessions = (controller: SessionsController) => controller.snapshot().sessions;

/** Waits for the view's queued registry write to land, so the temp dir is never removed under it. */
async function settled(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail("write did not settle");
}

// ---- presets and host time ----

test("Later presets: 30 minutes, 2 hours, and tomorrow at local 09:00 across a DST change", () => {
  const now = new Date(2026, 2, 7, 22, 15).getTime();
  assert.equal(snoozeUntil("30m", now), now + 30 * 60_000);
  assert.equal(snoozeUntil("2h", now), now + 2 * 3_600_000);
  const tomorrow = new Date(snoozeUntil("tomorrow", now));
  assert.deepEqual([tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()], [2026, 2, 8, 9, 0]);
  // Just after midnight it is still the next calendar day, never the same morning.
  const late = new Date(2026, 10, 1, 0, 30).getTime();
  assert.equal(new Date(snoozeUntil("tomorrow", late)).getDate(), 2);
  assert.equal(wakeTime(new Date(2026, 2, 7, 22, 45).getTime(), now), "22:45");
  assert.match(wakeTime(tomorrow.getTime(), now), /^[A-Z][a-z]{2} 09:00$/u);
});

// ---- catalog, workspace and filter ----

const due = (overrides: Partial<RuntimeSession> = {}): RuntimeSession => managedSession("api", {
  title: "API", status: "waiting", piSessionId: PI,
  context: { version: 1, updatedAt: 2, attention: { requestId: "req-a", kind: "question", text: "Pick one" } }, ...overrides,
});
const deferred = (overrides: Partial<RuntimeSession> = {}) => due({ snooze: { piSessionId: PI, requestId: "req-a", revision: "r1", until: Date.now() + 3_600_000 }, deferred: true, ...overrides });
const commandsFor = (session: RuntimeSession, extra: RuntimeSession[] = []) => buildDashboardCommands({ sessions: [session, ...extra], selectedId: session.id, capabilities: { snooze: true, acknowledge: true } });
const action = (commands: ReturnType<typeof buildDashboardCommands>, name: string) => commands.find((command) => command.action === name);

test("Later… and Wake are keyless catalog actions bound to the exact request and revision", () => {
  const later = action(commandsFor(due()), "later")!;
  assert.equal(later.enabled, true);
  assert.deepEqual(later.bindings, []);
  assert.equal(later.id, "action:api:later:pi-1:req-a:");
  assert.equal(action(commandsFor(due()), "wake")!.enabled, false);

  const asleep = commandsFor(deferred());
  assert.equal(action(asleep, "wake")!.id, "action:api:wake:pi-1:req-a:r1");
  assert.equal(action(asleep, "wake")!.enabled, true);
  assert.equal(action(asleep, "later")!.enabled, true, "a deferred request can be deferred again");

  // No ID, subagent, closed: unavailable.
  const noId = due({ context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "x" } } });
  assert.equal(action(commandsFor(noId), "later")!.enabled, false);
  assert.equal(action(commandsFor(due({ kind: "subagent", parentId: "p" })), "later")!.enabled, false);
  assert.equal(action(commandsFor(due({ closure: "done", bucket: "archived" })), "later")!.enabled, false);
});

test("the card lists Later beside Mark read and Wake while deferred; web actions follow the catalog", () => {
  const dueWorkspace = selectWorkspaceCommands(due(), commandsFor(due()), 9).actions.map((command) => command.action);
  assert.ok(dueWorkspace.includes("later"));
  assert.ok(dueWorkspace.indexOf("later") > dueWorkspace.indexOf("mark-read"));
  const asleep = deferred();
  const sleeping = selectWorkspaceCommands(asleep, commandsFor(asleep), 9).actions.map((command) => command.action);
  assert.equal(sleeping[0], "wake", "Wake leads while deferred (Open needs a transport here)");
  assert.equal(sleeping.includes("later"), false);

  const web = webActions({ sessions: [asleep], session: asleep, shortcuts: [] });
  assert.equal(web.find((item) => item.name === "wake")?.enabled, true);
  assert.equal(web.find((item) => item.name === "later")?.key, undefined, "no direct key");
});

test("Later · N filter appears only while something is deferred and round-trips", () => {
  assert.equal(commandsFor(due()).some((command) => command.id === "filter:later"), false);
  const filter = commandsFor(deferred(), [due({ id: "web", title: "Web" })]).find((command) => command.id === "filter:later")!;
  assert.match(filter.label, /^Later . 1$/u);
  const parsed = parseDashboardFilter("is:later lifecycle:active");
  assert.equal(parsed.later, true);
  assert.equal(serializeDashboardFilter(parsed), "lifecycle:active is:later");
});

test("a deferred row shows its muted wake time in the age slot, keeping its title", () => {
  const until = new Date(Date.now() + 3_600_000);
  const row = deferred({ status: "idle", snooze: { piSessionId: PI, requestId: "req-a", revision: "r1", until: until.getTime() } });
  const line = rowLine(renderFleet([row, due({ id: "b", title: "Other" })], { now: Date.now() }), "api");
  assert.match(line, /API/u);
  assert.match(line, new RegExp(`Later ${wakeTime(until.getTime(), Date.now())}`, "u"));
});

// ---- TUI flow over the real controller ----

test("TUI Later chooser defers the exact request; Esc and a stale request cancel; Wake brings it back", async () => {
  await withTempHubDir("hub-later-", async () => {
    const { hub } = await setup();
    const { SessionsView } = await import("../src/tui/sessions-view.js");
    const view = new SessionsView(hub, () => {}, { now: () => NOW + 1 });
    view.render(120);
    // Through the `:` palette, as a user would: type the label, then Enter.
    const run = (label: string) => {
      view.handleInput(":");
      for (const char of label) view.handleInput(char);
      view.handleInput("\r");
    };

    run("Later");
    assert.match(view.render(120).join("\n"), /30 minutes[\s\S]*2 hours[\s\S]*Tomorrow at 9 AM/u);
    view.handleInput("\x1b");
    assert.equal((await loadRegistry()).sessions[0]!.snooze, undefined, "Esc writes nothing");

    run("Later");
    // The producer replaced the request before the choice: cancelled, nothing written.
    await heartbeat("api", "req-b", NOW + 1);
    await hub.refresh(NOW + 1);
    view.handleInput("2");
    assert.equal((await loadRegistry()).sessions[0]!.snooze, undefined);

    await heartbeat("api", "req-a", NOW + 2);
    await hub.refresh(NOW + 2);
    run("Later");
    view.handleInput("1");
    await settled(async () => (await loadRegistry()).sessions[0]!.snooze !== undefined);
    const snooze = (await loadRegistry()).sessions[0]!.snooze!;
    assert.equal(snooze.until, NOW + 1 + 30 * 60_000);
    assert.equal(snooze.requestId, "req-a");
    await hub.refresh(NOW + 3);
    assert.equal(sessions(hub)[0]!.deferred, true);
    assert.equal(sessions(hub)[0]!.dismissedRequestId, undefined, "no read side effect");

    run("Wake");
    await settled(async () => (await loadRegistry()).sessions[0]!.snooze === undefined);
    // The view's own post-write work finishes before the temp dir goes.
    await new Promise((done) => setTimeout(done, 50));
  });
});

// ---- web routes ----

async function withWeb(sessionsOf: () => RuntimeSession[], snooze: WebServerDeps["snooze"], fn: (post: (path: string, body: unknown) => Promise<Response>) => Promise<void>, now = () => NOW) {
  const web = createWebServer({
    staticDir: "/nonexistent", sessions: sessionsOf, now,
    loadState: async () => ({ answerChannel: "rpiv-events", questionProtocol: true, messageDelivery: "idle", pending: [] }),
    loadConversation: async () => ({ branchId: "b", revision: "r", items: [] }),
    submitAnswer: async () => {}, sendMessage: async () => {}, acknowledge: async () => {}, touch: async () => {}, open: async () => {},
    snooze,
  });
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
  try {
    await fn((path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) }));
  } finally { await web.close(); }
}

test("web later/wake routes check the shown request and revision, compute the deadline on the host, and refuse bad input", async () => {
  const calls: string[] = [];
  let rows: RuntimeSession[] = [due()];
  const snooze = {
    async later(id: string, until: number, expected: { requestId: string; revision?: string }) { calls.push(`later:${id}:${until}:${expected.requestId}:${expected.revision ?? ""}`); },
    async wake(id: string, expected: { requestId: string; revision: string }) { calls.push(`wake:${id}:${expected.requestId}:${expected.revision}`); },
  };
  await withWeb(() => rows, snooze, async (post) => {
    const ok = await post("/api/sessions/api/later", { piSessionId: PI, requestId: "req-a", preset: "2h" });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { until: number }).until, NOW + 2 * 3_600_000);
    assert.equal((await post("/api/sessions/api/later", { piSessionId: PI, requestId: "req-a", preset: "1y" })).status, 400);
    assert.equal((await post("/api/sessions/api/later", { piSessionId: PI, requestId: "req-a", preset: "30m", until: 1 })).status, 200, "a client deadline is ignored");
    assert.equal((await post("/api/sessions/api/later", { piSessionId: PI, requestId: "req-old", preset: "30m" })).status, 409);
    assert.equal((await post("/api/sessions/api/later", { piSessionId: "pi-2", requestId: "req-a", preset: "30m" })).status, 409);
    assert.equal((await post("/api/sessions/api/wake", { piSessionId: PI, requestId: "req-a", revision: "r1" })).status, 409, "nothing deferred");

    rows = [deferred()];
    assert.equal((await post("/api/sessions/api/later", { piSessionId: PI, requestId: "req-a", preset: "30m" })).status, 409, "unseen revision");
    assert.equal((await post("/api/sessions/api/wake", { piSessionId: PI, requestId: "req-a", revision: "r0" })).status, 409, "stale revision");
    assert.equal((await post("/api/sessions/api/wake", { piSessionId: PI, requestId: "req-a", revision: "r1" })).status, 200);
    rows = [due({ context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "no id" } } })];
    assert.equal((await post("/api/sessions/api/later", { piSessionId: PI, preset: "30m" })).status, 409, "no-ID request");
  });
  assert.deepEqual(calls, [`later:api:${NOW + 2 * 3_600_000}:req-a:`, `later:api:${NOW + 30 * 60_000}:req-a:`, "wake:api:req-a:r1"]);
});

test("two surfaces: the second snooze from an older view is refused; a wake from the other reader shows at once", async () => {
  await withTempHubDir("hub-later-", async () => {
    const { hub, reader } = await setup();
    const phone = reader();
    await phone.refresh(NOW);
    const first = await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    await assert.rejects(phone.snoozeRequest("api", NOW + 90_000, target, NOW + 2), /Request changed/);
    await phone.refresh(NOW + 2);
    await phone.wakeRequest("api", { ...target, revision: first.revision }, NOW + 3);
    await hub.refresh(NOW + 4);
    assert.equal(sessions(hub)[0]!.deferred, undefined);
    assert.equal(sessions(hub)[0]!.dismissedRequestId, undefined);
  });
});

// ---- reminders (phase 2) ----

const ask = (id: string, requestId: string | undefined, extra: Partial<RuntimeSession> = {}): RuntimeSession => managedSession(id, {
  title: id.toUpperCase(), status: "waiting", piSessionId: PI, interaction: { version: 1, instanceId: `inst-${id}` },
  ...(requestId ? { context: { version: 1, updatedAt: 1, attention: { requestId, kind: "question", text: `Question ${requestId}?` } } } : {}), ...extra,
});
const evidence = (observedAt: number, freshness: "fresh" | "stale" | "missing" = "fresh"): RuntimeSession["statusEvidence"] => ({
  observedAt, reason: "heartbeat-unread", tmux: { state: "present" }, heartbeat: { freshness }, acknowledgement: { state: "unread" }, workflow: { source: "absent" },
});
const snoozed = (revision: string, until: number, now: number, extra: Partial<RuntimeSession> = {}) => ask("api", "req-a", {
  snooze: { piSessionId: PI, requestId: "req-a", revision, until }, ...(now < until ? { deferred: true as const } : {}), statusEvidence: evidence(now), ...extra,
});

test("an observed expiry reminds once; repeated refreshes and a restart after expiry stay silent", () => {
  let state = createAttentionDeliveryState([ask("api", "req-a")], 0);
  state = observeAttentionDelivery(state, [snoozed("r1", 1_000, 500)], 500).state;
  let result = observeAttentionDelivery(state, [snoozed("r1", 1_000, 900)], 900);
  assert.deepEqual(result.fresh, []);
  result = observeAttentionDelivery(result.state, [snoozed("r1", 1_000, 1_000)], 1_000);
  assert.deepEqual(result.fresh.map((entry) => [entry.key, entry.reminder]), [["api\0req-a", true]]);
  for (const at of [1_100, 5_000, 60_000]) {
    result = observeAttentionDelivery(result.state, [snoozed("r1", 1_000, at)], at);
    assert.deepEqual(result.fresh, [], `no repeat at ${at}`);
  }
  // Restart after expiry: the new observer never saw it deferred.
  const restarted = createAttentionDeliveryState([snoozed("r1", 1_000, 2_000)], 2_000);
  assert.deepEqual(observeAttentionDelivery(restarted, [snoozed("r1", 1_000, 2_100)], 2_100).fresh, []);
  // Restart before expiry: this observer sees the crossing itself.
  let early = createAttentionDeliveryState([snoozed("r1", 1_000, 400)], 400);
  early = observeAttentionDelivery(early, [snoozed("r1", 1_000, 600)], 600).state;
  assert.equal(observeAttentionDelivery(early, [snoozed("r1", 1_000, 1_200)], 1_200).fresh.length, 1);
});

test("early wake, read, replacement, re-snooze and uncertain evidence are silent; a new request breaks through", () => {
  const start = () => observeAttentionDelivery(createAttentionDeliveryState([ask("api", "req-a")], 0), [snoozed("r1", 1_000, 500)], 500).state;
  // Early wake: no snooze any more.
  assert.deepEqual(observeAttentionDelivery(start(), [ask("api", "req-a", { statusEvidence: evidence(600) })], 600).fresh, []);
  // Read at expiry.
  assert.deepEqual(observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000, { status: "idle", dismissedRequestId: "req-a" })], 1_000).fresh, []);
  // Re-snoozed (new revision) before the old deadline.
  assert.deepEqual(observeAttentionDelivery(start(), [snoozed("r2", 5_000, 1_000)], 1_000).fresh, []);
  // The crossing's heartbeat is stale or missing (refresh failure, delayed first heartbeat): consumed silently.
  let state = observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000, { statusEvidence: evidence(1_000, "stale") })], 1_000).state;
  assert.deepEqual(observeAttentionDelivery(state, [snoozed("r1", 1_000, 1_100)], 1_100).fresh, []);
  state = observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000, { statusEvidence: undefined })], 1_000).state;
  assert.deepEqual(observeAttentionDelivery(state, [snoozed("r1", 1_000, 2_000)], 2_000).fresh, []);
  // Evidence older than the deadline is not proof of the request at expiry.
  assert.deepEqual(observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000, { statusEvidence: evidence(900) })], 1_000).fresh, []);
  // Replacement: the new request is announced as news, not as a reminder.
  const replaced = observeAttentionDelivery(start(), [ask("api", "req-b", { statusEvidence: evidence(800) })], 800);
  assert.deepEqual(replaced.fresh.map((entry) => [entry.requestId, entry.reminder]), [["req-b", undefined]]);
  // A request first seen already snoozed (another surface snoozed it before this one saw it) is not news.
  const late = observeAttentionDelivery(createAttentionDeliveryState([], 0), [snoozed("r1", 1_000, 500)], 500);
  assert.deepEqual(late.fresh, []);
  // ... nor after its deadline when the first heartbeat arrived late.
  const overdue = observeAttentionDelivery(createAttentionDeliveryState([], 0), [snoozed("r1", 1_000, 3_000)], 3_000);
  assert.deepEqual(overdue.fresh, []);
});

test("at expiry a thrown refresh, a failed tmux query or a row skipped by this refresh consumes the crossing silently", () => {
  const start = () => observeAttentionDelivery(createAttentionDeliveryState([ask("api", "req-a")], 0), [snoozed("r1", 1_000, 500)], 500).state;
  // A refresh threw just before this one (one second later the loop recovers): the crossing itself is silent.
  let crossing = observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000)], 1_000, 1);
  assert.deepEqual(crossing.fresh, []);
  assert.deepEqual(observeAttentionDelivery(crossing.state, [snoozed("r1", 1_000, 1_100)], 1_100, 1).fresh, [], "and not on the next good tick");
  // The tmux query failed, or a concurrent write made this refresh skip the row: it kept evidence from an earlier
  // tick, even one dated after the deadline (a web preflight refresh), so it is not this refresh's observation.
  crossing = observeAttentionDelivery(start(), [snoozed("r1", 1_000, 1_000, { statusEvidence: evidence(1_050) })], 1_100);
  assert.deepEqual(crossing.fresh, []);
  assert.deepEqual(observeAttentionDelivery(crossing.state, [snoozed("r1", 1_000, 1_200)], 1_200).fresh, []);
});

test("multiple snoozes remind independently, each once", () => {
  const two = (at: number) => [
    snoozed("r1", 1_000, at),
    ask("web", "req-w", { snooze: { piSessionId: PI, requestId: "req-w", revision: "w1", until: 2_000 }, ...(at < 2_000 ? { deferred: true as const } : {}), statusEvidence: evidence(at) }),
  ];
  let state: AttentionDeliveryState = createAttentionDeliveryState(two(100), 100);
  const keys: string[] = [];
  for (const at of [500, 1_000, 1_500, 2_000, 2_500]) {
    const result = observeAttentionDelivery(state, two(at), at);
    state = result.state;
    keys.push(...result.fresh.map((entry) => `${at}:${entry.requestId}`));
  }
  assert.deepEqual(keys, ["1000:req-a", "2000:req-w"]);
});

test("a deferred request leaves the active terminal announcement", () => {
  const announced = observeAttentionDelivery(createAttentionDeliveryState([], 0), [ask("api", "req-a")], 100);
  assert.equal(announced.active.length, 1);
  const later = observeAttentionDelivery(announced.state, [snoozed("r1", 10_000, 200)], 200);
  assert.deepEqual(later.active, []);
});

test("push reminders follow device choices, keep the request's tag and exact link, and only for the inbox's request", () => {
  const sent: { message: PushMessage; kind: string }[] = [];
  const notifier = createRequestNotifier([ask("api", "req-a")], (message, kind) => sent.push({ message, kind }), 0);
  notifier.observe([snoozed("r1", 1_000, 500)], 500);
  notifier.observe([snoozed("r1", 1_000, 1_000)], 1_000);
  notifier.observe([snoozed("r1", 1_000, 1_100)], 1_100);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { kind: "question", message: { title: "API", body: "Reminder · Question · Question req-a?", tag: "api:req-a", url: "/#/alert/api?c=pi-1&r=req-a" } });
  // A replacement at the crossing is announced as itself, never as a reminder for the old request.
  const other: PushMessage[] = [];
  const next = createRequestNotifier([ask("api", "req-a")], (message) => other.push(message), 0);
  next.observe([snoozed("r1", 1_000, 500)], 500);
  next.observe([ask("api", "req-b", { statusEvidence: evidence(1_000) })], 1_000);
  assert.deepEqual(other.map((message) => message.tag), ["api:req-b"]);
});

test("controller-driven expiry: a running observer reminds once after a real refresh crosses the deadline", async () => {
  await withTempHubDir("hub-later-", async () => {
    const { hub } = await setup();
    let state = createAttentionDeliveryState(sessions(hub), NOW);
    await hub.snoozeRequest("api", NOW + 60_000, target, NOW + 1);
    const fresh: string[] = [];
    for (const at of [NOW + 2, NOW + 55_000, NOW + 60_000, NOW + 61_000]) {
      await heartbeat("api", "req-a", at);
      await hub.refresh(at);
      const result = observeAttentionDelivery(state, sessions(hub), at);
      state = result.state;
      fresh.push(...result.fresh.map((entry) => `${at - NOW}:${entry.requestId}:${entry.reminder ?? false}`));
    }
    assert.deepEqual(fresh, ["60000:req-a:true"]);
    // Missing heartbeat at a later expiry: silent.
    const again = await hub.snoozeRequest("api", NOW + 120_000, { ...target, revision: (await loadRegistry()).sessions[0]!.snooze!.revision }, NOW + 61_001);
    assert.ok(again);
    await hub.refresh(NOW + 61_002);
    state = observeAttentionDelivery(state, sessions(hub), NOW + 61_002).state;
    await rm(heartbeatPath("api"));
    await hub.refresh(NOW + 120_000);
    assert.deepEqual(observeAttentionDelivery(state, sessions(hub), NOW + 120_000).fresh, []);
  });
});

test("view helper: an in-memory deferred row keeps Next request off it", () => {
  const { controller, view } = viewOf([deferred() as ManagedSession, due({ id: "b", title: "B" }) as ManagedSession]);
  view.render(120);
  controller.selectSession("api");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "b");
});

test("the controller counts thrown refreshes, so an observer that missed one stays silent even after a later good refresh", async () => {
  await withTempHubDir("hub-later-", async () => {
    let fail = false;
    const hub = new SessionsController({ version: 1, sessions: [] }, async () => { if (fail) throw new Error("tmux gone"); return "present"; });
    await updateRegistry(() => ({ version: 1, sessions: [parent()] }));
    await heartbeat("api", "req-a", NOW);
    await hub.refresh(NOW);
    let state = createAttentionDeliveryState(sessions(hub), NOW, hub.lastRefresh.failures);
    await hub.snoozeRequest("api", NOW + 1_000, target, NOW + 1);
    await hub.refresh(NOW + 2);
    state = observeAttentionDelivery(state, sessions(hub), hub.lastRefresh.at, hub.lastRefresh.failures).state;
    assert.deepEqual(hub.lastRefresh, { at: NOW + 2, failures: 0 });
    // The crossing tick throws; a web preflight refresh then succeeds without notifying the observer.
    fail = true;
    await assert.rejects(hub.refresh(NOW + 1_000));
    fail = false;
    await heartbeat("api", "req-a", NOW + 1_100);
    await hub.refresh(NOW + 1_100);
    await heartbeat("api", "req-a", NOW + 1_200);
    await hub.refresh(NOW + 1_200);
    assert.equal(hub.lastRefresh.failures, 1);
    const seen = observeAttentionDelivery(state, sessions(hub), hub.lastRefresh.at, hub.lastRefresh.failures);
    assert.deepEqual(seen.fresh, []);
    assert.deepEqual(observeAttentionDelivery(seen.state, sessions(hub), NOW + 1_300, 1).fresh, []);
  });
});
