import test from "node:test";
import assert from "node:assert/strict";
import { buildInboxSnapshot, inboxChild, inboxDetail } from "../src/web/inbox.js";
import { buildDashboardProjection } from "../src/tui/render-model.js";
import type { RuntimeSession, SessionAttention } from "../src/core/types.js";
import { parseWorkflowEntry } from "../src/core/heartbeat.js";
import { ORCHESTRATION_RUN_ENTRY } from "./fixtures/orchestration.js";
import { nerd } from "../src/core/glyph-sets.js";
import { managedSession } from "./helpers.js";

// The page draws the Nerd Font set: the two step marks that differ from the Unicode set, by name.
const { ready: DONE, activeStep: ACTIVE } = nerd;

const NOW = 10_000_000;

const session = (id: string, overrides: Partial<RuntimeSession> = {}) => managedSession(id, { title: id.toUpperCase(), acknowledgedAt: 5, ...overrides });

function asking(id: string, attention: Partial<SessionAttention> = {}, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return session(id, {
    status: "waiting",
    acknowledgedAt: undefined,
    piSessionId: `pi-${id}`,
    interaction: { version: 1, instanceId: `inst-${id}` },
    context: { version: 1, updatedAt: 10, attention: { requestId: `req-${id}`, kind: "question", text: `Question from ${id}?`, ...attention } },
    ...overrides,
  });
}

function fleet(): RuntimeSession[] {
  return [
    session("quiet", { lastActivityAt: NOW - 3 * 3_600_000 }),
    session("running", { status: "running", lastActivityAt: NOW - 5_000, activity: { current: { tool: "bash", detail: "npm run typecheck", at: NOW } },
      workflow: { steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX" }], activeIndex: 1, updatedAt: 1 } }),
    session("child", { kind: "subagent", parentId: "running", status: "running", agentName: "scout" }),
    session("broken", { status: "error", error: "tmux session is missing" }),
    asking("ask", {}, { lastActivityAt: NOW - 4 * 60_000, group: "ui" }),
    asking("handoff", { kind: "ready", text: "Plan ready", recommendation: "Run execute", reply: "Yes, build it.", artifact: "/tmp/plan.md" }),
    session("archived", { bucket: "archived", bucketChangedAt: NOW - 1000 }),
  ];
}

test("a working session carries its call in flight in words with its start, and nothing between calls", () => {
  const evidence = (state: "running" | "waiting") => ({ observedAt: NOW, reason: "heartbeat-active" as const, tmux: { state: "present" as const }, heartbeat: { freshness: "fresh" as const, state, stateSince: NOW - 120_000 },
    acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const } });
  const rows = buildInboxSnapshot([
    session("tool", { status: "running", activity: { current: { tool: "bash", detail: "npm test", at: NOW }, calls: 14 }, statusEvidence: evidence("running") }),
    session("think", { status: "running", activity: { recent: [{ tool: "read", at: NOW }] } }),
    session("idle", { activity: { recent: [{ tool: "read", at: NOW }], calls: 3 }, statusEvidence: evidence("waiting") }),
  ], NOW).tiers.flatMap((tier) => tier.sessions);
  const byId = new Map(rows.map((row) => [row.id, row.work]));
  assert.deepEqual(byId.get("tool"), { call: { text: "npm test", at: NOW } });
  // A finished call is never shown as the live one.
  assert.deepEqual(byId.get("think"), {});
  assert.deepEqual(buildInboxSnapshot([session("fresh", { status: "running" })], NOW).tiers.flatMap((tier) => tier.sessions)[0]!.work, {});
  assert.equal(byId.get("idle"), undefined);
});

test("tiers and order follow the dashboard projection, with parents only and no archive", () => {
  const sessions = fleet();
  const snapshot = buildInboxSnapshot(sessions, NOW);
  const projection = buildDashboardProjection({ sessions });
  const expected = projection.visible
    .filter((row) => projection.cockpitOwnerById.get(row.id) === row.id && projection.cockpitTierById.get(row.id) !== "archived")
    .map((row) => `${projection.cockpitTierById.get(row.id)}:${row.id}`);
  const actual = snapshot.tiers.flatMap((tier) => tier.sessions.map((row) => `${tier.tier}:${row.id}`));
  assert.deepEqual(actual, expected);
  assert.deepEqual(snapshot.tiers.map((tier) => tier.tier), ["needs-you", "health", "active", "quiet"]);
  assert.equal(actual.some((entry) => entry.endsWith(":child") || entry.endsWith(":archived")), false);
  assert.equal(snapshot.requestCount, 2);
  assert.equal(snapshot.now, NOW);
});

test("the web's Needs you lists questions and blockers before ready handoffs", () => {
  const snapshot = buildInboxSnapshot([
    asking("ready-new", { kind: "ready" }, { lastActivityAt: NOW - 1_000 }),
    asking("ask", {}, { lastActivityAt: NOW - 2_000 }),
    asking("ready-old", { kind: "ready" }, { lastActivityAt: NOW - 3_000 }),
    asking("stuck", { kind: "blocked" }, { lastActivityAt: NOW - 4_000 }),
  ], NOW);
  assert.deepEqual(snapshot.tiers[0]!.sessions.map((row) => row.id), ["ask", "stuck", "ready-new", "ready-old"]);
});

test("handoff facts keep identity separate from outcome and evidence", () => {
  const ready = asking("site", { kind: "ready", title: "Owned chart now matches wanted chart", text: "Full handoff", artifact: "https://www.mg3.dev/records" });
  const read = { ...ready, status: "idle" as const, acknowledgedAt: 20, dismissedRequestId: "req-site" };
  const visible = buildInboxSnapshot([ready], NOW).tiers[0]!.sessions[0]!;
  const detail = inboxDetail([read], "site", NOW)!;
  assert.equal(visible.title, "SITE");
  assert.equal(visible.attention?.title, "Owned chart now matches wanted chart");
  assert.deepEqual(visible.evidence && { kind: visible.evidence.kind, label: visible.evidence.label }, { kind: "site", label: "www.mg3.dev" });
  assert.equal(detail.session.attention, undefined);
  assert.equal(detail.session.evidence, undefined);
  assert.equal(detail.card.lastOutcome, "Owned chart now matches wanted chart");
  assert.equal(typeof detail.card.lastOutcomeAt, "number");
  const artifact = "config/two  spaces.py";
  const file = asking("file", { kind: "ready", text: "Review", artifact });
  assert.equal(inboxDetail([file], "file", NOW)?.session.attention?.artifact, artifact);
});

test("rows carry the exact write target, request, step, status line and subagent count", () => {
  const rows = new Map(buildInboxSnapshot(fleet(), NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row]));
  const ask = rows.get("ask")!;
  assert.deepEqual({ piSessionId: ask.piSessionId, instanceId: ask.instanceId, canInteract: ask.canInteract }, { piSessionId: "pi-ask", instanceId: "inst-ask", canInteract: true });
  assert.deepEqual(ask.attention, { requestId: "req-ask", kind: "question", text: "Question from ask?" });
  assert.equal(ask.age, "4m");
  assert.equal(ask.group, "ui");
  assert.deepEqual(rows.get("handoff")!.attention, { requestId: "req-handoff", kind: "ready", text: "Plan ready", recommendation: "Run execute", reply: "Yes, build it.", artifact: "/tmp/plan.md" });
  const running = rows.get("running")!;
  assert.equal(running.step, undefined, "no label: the short names the step");
  assert.deepEqual(running.steps, [{ short: "PL", label: "Plan", state: "done" }, { short: "EX", state: "active" }]);
  assert.deepEqual(running.line, { kind: "now", text: "bash npm run typecheck", tone: "live" });
  assert.equal(running.runningSubagents, 1);
  assert.equal(running.canInteract, false);
  assert.deepEqual(rows.get("broken")!.line, { kind: "error", text: "tmux session is missing", tone: "fault" });
  assert.equal("statusLine" in running, false);
});

test("a Pi that stopped reporting shows \"not reporting\" after a request or fault, like the dashboard", () => {
  const evidence = (updatedAt: number): RuntimeSession["statusEvidence"] => ({
    observedAt: NOW, reason: "heartbeat-stale", tmux: { state: "present" },
    heartbeat: { freshness: "stale", state: "running", updatedAt }, acknowledgement: { state: "not-applicable" }, workflow: { source: "absent" },
  });
  const rows = new Map(buildInboxSnapshot([
    session("hung", { status: "running", statusEvidence: evidence(NOW - 180_000), activity: { current: { tool: "bash", detail: "npm test", at: NOW - 200_000 }, calls: 1 } }),
    session("failing", { status: "error", error: "provider down", statusEvidence: evidence(NOW - 180_000) }),
  ], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row]));
  assert.deepEqual(rows.get("hung")!.line, { kind: "stale", text: "not reporting 3m" });
  assert.equal(rows.get("hung")!.status, "running");
  assert.deepEqual(rows.get("failing")!.line, { kind: "error", text: "provider down", tone: "fault" });
});

test("a dismissed request is not shown and a stopped row cannot be written to", () => {
  const dismissed = asking("ask", {}, { status: "idle", acknowledgedAt: 20, dismissedRequestId: "req-ask" });
  const stopped = session("stopped", { status: "stopped", piSessionId: "pi", interaction: { version: 1, instanceId: "inst" } });
  const snapshot = buildInboxSnapshot([dismissed, stopped], NOW);
  const rows = snapshot.tiers.flatMap((tier) => tier.sessions);
  assert.equal(rows.find((row) => row.id === "ask")!.attention, undefined);
  assert.equal(rows.find((row) => row.id === "stopped")!.canInteract, false);
  assert.equal(snapshot.requestCount, 0);
});

test("list and detail rows carry the dashboard's unread value", () => {
  const sessions = [
    asking("blocker", { kind: "blocked" }, { status: "idle", acknowledgedAt: 50 }),
    session("read", { status: "idle", acknowledgedAt: 50 }),
    asking("dismissed", { kind: "ready" }, { status: "idle", acknowledgedAt: 50, dismissedRequestId: "req-dismissed" }),
    session("ended", { status: "waiting", acknowledgedAt: 50 }),
  ];
  const rows = buildInboxSnapshot(sessions, NOW).tiers.flatMap((tier) => tier.sessions);
  const unread = (id: string) => rows.find((row) => row.id === id)!.unread;
  assert.deepEqual(["blocker", "read", "dismissed", "ended"].map(unread), [true, false, false, true]);
  assert.equal(inboxDetail(sessions, "blocker", NOW)!.session.unread, true);
  assert.equal(inboxDetail(sessions, "read", NOW)!.session.unread, false);
});

test("a subagent request is counted on its owner, not listed", () => {
  const parent = session("parent", { status: "running" });
  const child = asking("kid", {}, { kind: "subagent", parentId: "parent" });
  const rows = buildInboxSnapshot([parent, child], NOW).tiers.flatMap((tier) => tier.sessions);
  assert.deepEqual(rows.map((row) => row.id), ["parent"]);
  assert.equal(rows[0]!.hiddenChildRequests, 1);
});

test("a subagent whose parent is gone is not listed and sends no request", () => {
  const orphan = asking("orphan", {}, { kind: "subagent", parentId: "missing" });
  const snapshot = buildInboxSnapshot([orphan, session("parent")], NOW);
  assert.deepEqual(snapshot.tiers.flatMap((tier) => tier.sessions).map((row) => row.id), ["parent"]);
  assert.equal(snapshot.requestCount, 0);
});

test("producer text is stripped of control sequences and bounded", () => {
  const row = buildInboxSnapshot([asking("ask", { text: `\x1b[31mred\x1b[0m\x07 ${"x".repeat(5000)}` }, { title: `T\x1b]0;evil\x07itle ${"y".repeat(500)}` })], NOW)
    .tiers[0]!.sessions[0]!;
  assert.equal(row.attention!.text.startsWith("red x"), true);
  assert.equal([...row.attention!.text].length, 2000);
  assert.equal(row.title.startsWith("Title y"), true);
  assert.equal([...row.title].length, 120);
});

test("archived parents are listed apart from the tiers, newest first and capped", () => {
  const archived = Array.from({ length: 25 }, (_, index) => session(`arc${index}`, { bucket: "archived", bucketChangedAt: NOW - 5_000 - index * 1000 }));
  const snapshot = buildInboxSnapshot([...fleet(), ...archived], NOW);
  assert.equal(snapshot.tiers.flatMap((tier) => tier.sessions).some((row) => row.id.startsWith("arc") || row.id === "archived"), false);
  assert.equal(snapshot.archived.length, 20);
  assert.deepEqual(snapshot.archived.slice(0, 3).map((row) => row.id), ["archived", "arc0", "arc1"]);
});

test("a backlogged parent leaves the tiers for its own uncounted list, newest first", () => {
  const snapshot = buildInboxSnapshot([
    asking("parked", {}, { bucket: "backlog", bucketChangedAt: NOW - 5_000 }),
    session("later", { bucket: "backlog", bucketChangedAt: NOW - 1_000 }),
    session("child", { kind: "subagent", parentId: "later", status: "running" }),
    session("work", { status: "running" }),
  ], NOW);
  assert.deepEqual(snapshot.tiers.flatMap((tier) => tier.sessions).map((row) => row.id), ["work"]);
  assert.deepEqual(snapshot.backlog.map((row) => row.id), ["later", "parked"]);
  assert.equal(snapshot.requestCount, 0);
});

test("rows carry the step short, lens progress and an archived outcome", () => {
  const snapshot = buildInboxSnapshot([
    session("lens", { status: "running", workflow: { steps: [{ id: "execute", short: "exe" }], activeIndex: 0, updatedAt: 1, lens: { progress: { completed: 3, total: 8 } } } }),
    session("empty", { lens: { progress: { completed: 0, total: 0 } } }),
    session("done", { bucket: "archived", bucketChangedAt: NOW, closure: "done" }),
  ], NOW);
  const rows = new Map([...snapshot.tiers.flatMap((tier) => tier.sessions), ...snapshot.archived].map((row) => [row.id, row]));
  assert.equal(rows.get("lens")!.stepShort, "exe");
  assert.deepEqual(rows.get("lens")!.progress, { completed: 3, total: 8 });
  assert.equal(rows.get("empty")!.progress, undefined);
  assert.equal(rows.get("done")!.closure, "done");
});

test("rows carry the producer's activity, the live mode, the step's check and place, and the lens unit", () => {
  const steps = [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }];
  const workflow = (extra: Record<string, unknown> = {}) => ({ steps, activeIndex: 1, updatedAt: 1, activeMode: { id: "auto", short: "AUTO", label: "Auto" },
    activity: { id: "write", label: "Writing plan", pass: 2 }, currentStepComplete: true, lens: { progress: { completed: 2, total: 6, unit: "committed\u001b[31m" } }, ...extra });
  const rows = new Map(buildInboxSnapshot([
    session("live", { status: "running", workflow: workflow() }),
    session("stopped", { status: "stopped", workflow: workflow({ activity: { id: "write", label: "Writing plan", pass: 1 }, currentStepComplete: false }) }),
    session("kid", { kind: "subagent", parentId: "live", status: "running", agentName: "scout", workflow: workflow() }),
    session("kidstop", { kind: "subagent", parentId: "live", status: "stopped", agentName: "critic", workflow: workflow({ currentStepComplete: undefined }) }),
  ], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row]));
  const live = rows.get("live")!;
  assert.equal(live.activity, "Writing plan (pass 2)");
  assert.equal(live.mode, "AUTO");
  assert.equal(live.stepDone, true);
  assert.equal(live.stepAt, 2);
  assert.deepEqual(live.progress, { completed: 2, total: 6, unit: "committed" });
  const stopped = rows.get("stopped")!;
  assert.equal(stopped.activity, "Writing plan");
  assert.equal(stopped.mode, undefined);
  assert.equal(stopped.stepDone, undefined);
  assert.equal(stopped.stepAt, 2);
  const kids = new Map(live.children!.map((child) => [child.id, child]));
  assert.deepEqual([kids.get("kid")!.mode, kids.get("kid")!.stepDone], ["AUTO", true]);
  assert.deepEqual([kids.get("kidstop")!.mode, kids.get("kidstop")!.stepDone], [undefined, undefined]);
});

test("rows carry the terminal filter's search terms, each bounded on its own", () => {
  const long = "x".repeat(500);
  const row = buildInboxSnapshot([session("s", { cwd: "/src/hub-repo", additionalCwds: ["/src/side-repo"], context: { version: 1, updatedAt: 1, ticket: { id: "T-1", description: long } },
    workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, activity: { id: "rv", label: "Reviewing changes" },
      lens: { doing: "Fitting rows", stages: [{ label: "Inspect code", state: "done" }, { label: "Write tests", state: "active" }] } } })], NOW).tiers[0]!.sessions[0]!;
  for (const term of ["hub-repo", "side-repo", "Fitting rows", "Inspect code", "Write tests", "Reviewing changes"]) assert.ok(row.search!.includes(term), term);
  assert.ok(row.search!.every((value) => value.length > 0 && [...value].length <= 120));
  assert.ok(row.search!.some((value) => value.startsWith("xxx")));
});

test("the card's DOING falls back to the producer's activity when the lens publishes none", () => {
  const card = (lens: Record<string, unknown>) => inboxDetail([session("s", { workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1,
    activity: { id: "rv", label: "Reviewing changes", pass: 3 }, lens } })], "s", NOW)!.card;
  assert.equal(card({}).doing, "Reviewing changes (pass 3)");
  assert.equal(card({ doing: "Fitting rows" }).doing, "Fitting rows");
});

const NODES = [
  { label: "Types", state: "done" as const, progress: { completed: 4, total: 4 } },
  { label: "Render", state: "active" as const, progress: { completed: 3, total: 7 } },
  { label: "Docs", state: "pending" as const, progress: { completed: 0, total: 2 } },
  { label: "accept", state: "pending" as const, progress: { completed: 0, total: 5 }, gate: true as const },
];
const stepped = (id: string, overrides: Partial<RuntimeSession> = {}, lens: Record<string, unknown> = {}) => session(id, {
  status: "running",
  workflow: { steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }], activeIndex: 1, updatedAt: 1,
    lens: { doing: "Fit the row", stages: NODES, progress: { completed: 7, total: 18 }, ...lens } },
  ...overrides,
});
const stepperText = (stepper: { parts: { text: string }[] } | undefined) => stepper?.parts.map((part) => part.text).join("");

test("a row with a workflow stepper leads with the step's nodes under its name, as the dashboard's list row does", () => {
  const rows = new Map(buildInboxSnapshot([
    stepped("step"),
    stepped("ask", { status: "waiting", acknowledgedAt: undefined, context: { version: 1, updatedAt: 10, attention: { requestId: "r", kind: "question", text: "Ship it?" } } }),
    stepped("err", { status: "error", error: "pi exited 1" }),
    // A lens published without a workflow position names no step, so it has no stepper.
    session("lens", { status: "running", lens: { doing: "Running 2 tickets", stages: NODES } }),
    stepped("review", {}, { stages: [{ label: "review", state: "done" }, { label: "fix", state: "active", progress: { completed: 2, total: 4 } }], pass: 2 }),
  ], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row]));
  const row = rows.get("step")!;
  assert.equal(row.stepper!.label, "Execute", "the producer's spelling, not the terminal's capitals");
  assert.equal(stepperText(row.stepper), `${DONE} ${ACTIVE} Render 3/7 · ◇ 0/5`);
  // The stepper replaces the status line; the row still carries the step short and the count for the readout.
  assert.equal(row.line, undefined);
  assert.deepEqual([row.stepShort, row.progress], ["EX", { completed: 7, total: 18 }]);
  // Each node starts at a marked part, so the page can keep a node whole.
  assert.deepEqual(row.stepper!.parts.filter((part) => part.start).map((part) => part.text.trim()), [DONE, ACTIVE, "·", "◇"]);
  assert.deepEqual(row.stepper!.parts.find((part) => part.text.includes("Render")), { text: " Render", tone: "accent" });
  // A request or a fault takes the line, as on the dashboard.
  assert.deepEqual([rows.get("ask")!.line?.kind, rows.get("ask")!.stepper], ["request-question", undefined]);
  assert.deepEqual([rows.get("err")!.line?.kind, rows.get("err")!.stepper], ["error", undefined]);
  assert.deepEqual([rows.get("lens")!.line, rows.get("lens")!.stepper], [{ kind: "doing", text: "Running 2 tickets" }, undefined]);
  assert.equal(stepperText(rows.get("review")!.stepper), `${DONE} ${ACTIVE} fix 2/4 pass 2`);
});

test("a row's stepper is bounded plain text and fits a phone row for a plan of thirty-one phases", () => {
  const many = Array.from({ length: 31 }, (_, index) => ({ label: `Phase \x1b[31m${index}\x1b[0m <b>`, state: index < 12 ? "done" as const : index === 12 ? "active" as const : "pending" as const, progress: { completed: 1, total: 3 } }));
  const row = buildInboxSnapshot([stepped("many", {}, { stages: [...many, NODES[3]!] })], NOW).tiers[0]!.sessions[0]!;
  const text = stepperText(row.stepper)!;
  assert.equal(text, `${DONE}12 ${ACTIVE} Phase 1… 1/3 ·18 ◇ 0/5`);
  assert.ok([...text].length <= 28, text);
});

test("legacy progress never displaces a tool or goal and stays out of the card API", () => {
  const progress = { goal: "Ship the card", done: "Read it", next: "Compare it", updatedAt: 1 };
  const context = { version: 1 as const, updatedAt: 1, progress };
  const live = session("live", { context, status: "running", activity: { current: { tool: "read", detail: "a.ts", at: NOW } } });
  const idle = session("idle", { context });
  const rows = new Map(buildInboxSnapshot([live, idle], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row.line]));
  assert.deepEqual(rows.get("idle"), { kind: "task", text: "Ship the card" });
  assert.deepEqual(rows.get("live"), { kind: "now", text: "read a.ts", tone: "live" });
  const card = inboxDetail([live], live.id, NOW)!.card;
  assert.equal(card.goal, progress.goal);
  assert.equal(card.now, "read a.ts");
  assert.equal("done" in card || "next" in card, false);
});

test("the card carries the stepper with every label, the list's count, and stages only for a lens without a step", () => {
  const list = { label: "TASKS", items: [{ state: "done" as const, text: "One" }, { state: "active" as const, text: "Two" }, { state: "pending" as const, text: "Three" }], before: 0, after: 0, progress: { completed: 1, total: 3 } };
  const card = inboxDetail([stepped("card", {}, { list, pass: 2 })], "card", NOW)!.card;
  assert.equal(card.stepper!.label, "Execute");
  assert.equal(stepperText(card.stepper), `${DONE} Types  ${ACTIVE} Render 3/7 pass 2  · Docs  ◇ accept 0/5`);
  // The stepper carries the nodes and the pass, so the card does not send them a second time.
  assert.deepEqual([card.stages, card.pass], [undefined, undefined]);
  // A stepper also replaces a lens summary, such as an older producer's phase text.
  assert.equal(inboxDetail([stepped("old", {}, { summary: "phase 2/4 · Render" })], "old", NOW)!.card.summary, undefined);
  assert.equal(inboxDetail([session("run", { status: "running", lens: { doing: "Running", summary: "2 running · 1 parked" } })], "run", NOW)!.card.summary, "2 running · 1 parked");
  assert.deepEqual(card.list!.progress, { completed: 1, total: 3 });
  const plain = inboxDetail([session("lens", { status: "running", lens: { stages: [{ label: "PL", state: "done" }, { label: "EX", state: "active" }], pass: 3, list: { ...list, progress: undefined } } })], "lens", NOW)!.card;
  assert.deepEqual([plain.stepper, plain.stages?.length, plain.pass, plain.list!.progress], [undefined, 2, 3, undefined]);
});

test("a lens run leads its row with the note and fills the summary with every id", () => {
  const lens = (parseWorkflowEntry(ORCHESTRATION_RUN_ENTRY) as { lens: NonNullable<RuntimeSession["lens"]> }).lens;
  const run = session("run", { status: "running", lens });
  const row = buildInboxSnapshot([run], NOW).tiers[0]!.sessions[0]!;
  assert.deepEqual([row.line!.kind, row.stepper], ["doing", undefined]);
  assert.equal(row.boardStepper!.label, "RUN");
  assert.equal(stepperText(row.boardStepper), `${DONE}${DONE} ${ACTIVE} 003 EX ${ACTIVE} 004 RV ! 005 · ◇ PR #41`);
  // The parked mark reads in bold text: the page has no tone for a request on a node.
  assert.deepEqual(row.boardStepper!.parts.find((part) => part.text.includes("!")), { text: " !", tone: "strong", start: true });
  const card = inboxDetail([run], "run", NOW)!.card;
  assert.equal(stepperText(card.stepper), `${DONE} 001  ${DONE} 002  ${ACTIVE} 003 EX  ${ACTIVE} 004 RV  ! 005  · 006  ◇ PR #41`);
  assert.equal(card.stepper!.parts.filter((part) => part.start).length, 7);
  // The nodes say what the summary would; the count stays on the readout.
  assert.deepEqual([card.summary, card.stages, card.pass], [undefined, undefined, undefined]);
  assert.deepEqual(row.progress, { completed: 2, total: 6, unit: "committed" });
  // A dense run keeps its gate on a board card.
  const dense = { label: "RUN", nodes: [...Array.from({ length: 22 }, (_, index) => ({ label: String(index + 1).padStart(3, "0"), state: "active" as const })),
    { label: "023", state: "attention" as const }, { label: "024", state: "pending" as const }, { label: "PR #41", state: "pending" as const, gate: true as const }] };
  const denseRow = buildInboxSnapshot([session("dense", { status: "running", lens: { run: dense } })], NOW).tiers[0]!.sessions[0]!;
  assert.equal(stepperText(denseRow.boardStepper), `${ACTIVE.repeat(22)} ! · ◇`);
  // A request still takes the row.
  const asking = session("ask", { status: "waiting", lens, context: { version: 1, updatedAt: 10, attention: { requestId: "r", kind: "blocked", text: "Which CDN?" } } });
  const blocked = buildInboxSnapshot([asking], NOW).tiers[0]!.sessions[0]!;
  assert.deepEqual([blocked.line?.kind, blocked.stepper], ["request-blocked", undefined]);
});

test("the card carries the dashboard card's fields, bounded, windowed and without empty values", () => {
  const items = Array.from({ length: 20 }, (_, index) => ({ state: index < 9 ? "done" as const : index === 9 ? "active" as const : "pending" as const, text: `task ${index}` }));
  const parent = session("card", {
    status: "running", cwd: "/src/hub",
    model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, contextUsage: { tokens: 84_000, window: 200_000 },
    context: { version: 1, updatedAt: 1, progress: { goal: "Ship the card", updatedAt: 1 } },
    activity: { current: { tool: "edit", detail: "web/app.js", at: NOW }, recent: [1, 2, 3, 4].map((n) => ({ tool: "read", detail: `f${n}`, at: NOW - n })) },
    workflow: { steps: [{ id: "execute", short: "exe" }], activeIndex: 0, updatedAt: 1,
      lens: { doing: `\x1b[1mWiring\x1b[0m <b>card</b> ${"z".repeat(400)}`, stages: [{ label: "build", state: "active" }], progress: { completed: 9, total: 20, unit: "tasks" }, pass: 2,
        list: { label: "Phase 2", head: "3 of 6", items, before: 4, after: 1 } } },
  });
  const kids = [1, 2, 3, 4].map((n) => session(`kid${n}`, { kind: "subagent", parentId: "card", status: "running", agentName: `scout${n}`, taskPreview: "map" }));
  const detail = inboxDetail([parent, ...kids], "card", NOW)!;
  const card = detail.card;
  assert.equal(card.section, "active");
  assert.equal(card.goal, "Ship the card");
  assert.equal(card.doing!.startsWith("Wiring <b>card</b> z"), true);
  assert.equal([...card.doing!].length, 240);
  // The readout owns the task count, from the row: the card does not repeat it.
  assert.equal("progress" in card, false);
  assert.equal(stepperText(card.stepper), `${ACTIVE} build pass 2`);
  assert.equal(card.now, "edit web/app.js");
  // The whole published list: the page shows three under Recent and folds the rest.
  assert.deepEqual(card.log.map((entry) => entry.text), ["read f1", "read f2", "read f3", "read f4"]);
  assert.deepEqual(card.subagents.map((child) => child.name), ["scout1", "scout2", "scout3", "scout4"]);
  // The readout's model key: the short tag and the level; the summary has no model line.
  assert.deepEqual([card.modelTag, card.vendor], ["opus4.5", "anthropic"]);
  assert.equal(card.thinking, "high");
  assert.equal("model" in card, false);
  assert.deepEqual(detail.session.contextUse, { tokens: 84_000, window: 200_000, percent: 42 });
  assert.equal(card.repo, "hub");
  assert.equal(card.list!.items.length, 12);
  assert.equal(card.list!.items[2]!.text, "task 9");
  assert.equal(card.list!.before, 4 + 7);
  assert.equal(card.list!.after, 1 + 1);
  assert.equal(inboxDetail([parent, ...kids], "kid1", NOW), undefined);
});

test("a running compaction leads the row and its work; its end and a context without a size reach the page", () => {
  const row = (values: Partial<RuntimeSession>) => inboxDetail([session("a", values)], "a", 1_000)!.session;
  const live = row({ status: "running", activity: { recent: [{ tool: "read", at: 1 }], compaction: { phase: "running", at: 5 } }, context: { version: 1, updatedAt: 1, progress: { goal: "Ship", updatedAt: 1 } } });
  assert.deepEqual(live.line, { kind: "compacting", text: "the conversation", tone: "live" });
  assert.deepEqual(live.work, { compacting: true });
  assert.deepEqual(live.compaction, { phase: "running", at: 5, text: "Compacting…" });
  const done = row({ status: "idle", activity: { compaction: { phase: "done", at: 6, before: 152_000 } }, contextUsage: { window: 200_000, afterCompaction: true } });
  assert.equal(done.work, undefined);
  assert.deepEqual(done.compaction, { phase: "done", at: 6, text: "Compacted from 152k tokens" });
  assert.deepEqual(done.contextUse, { window: 200_000, afterCompaction: true });
  assert.equal(row({ status: "stopped", activity: { compaction: { phase: "running", at: 5 } } }).compaction, undefined);
});

test("a preview run keeps the dashboard's time in step, stall limits and quiet runners", () => {
  const minutes = (count: number) => NOW - count * 60_000;
  const tickets = [{ id: "w-008", state: "committed" as const, since: minutes(90) }, { id: "w-009", state: "running" as const, step: "CM", since: minutes(47) },
    { id: "w-010", state: "running" as const, step: "CM", since: minutes(5) }, { id: "w-002", state: "queued" as const, since: minutes(90) }];
  const parent = session("s", { orchestration: { ticketIds: tickets.map((ticket) => ticket.id) }, lens: { run: { label: "RUN", nodes: [], tickets, stepOrder: ["CM"] } } });
  const runner = (ticketId: string, status: RuntimeSession["status"]) => session(`run-${ticketId}`, { kind: "subagent", parentId: "s", status,
    workflow: { steps: [{ id: "commit", short: "CM", label: "Commit" }], activeIndex: 0, updatedAt: minutes(60), ticketId } });
  const sessions = [parent, runner("w-009", "running"), runner("w-010", "waiting")];
  const run = inboxDetail(sessions, "s", NOW)!.card.run!;
  assert.deepEqual(run.stepOrder, ["CM"]);
  assert.deepEqual(run.summary.slowIds, ["w-009"]);
  assert.deepEqual(run.tickets.map(ticket => ticket.id), tickets.map(ticket => ticket.id));
  assert.equal(run.tickets[1]!.runnerId, "run-w-009");
  assert.equal(run.tickets[1]!.code, "CM");
  const rows = (limits?: Record<string, number>) => inboxDetail(sessions, "s", NOW, limits)!.card.run!.tickets.map(({ short, step, time, stalled, runner }) => [short, step, time, stalled, runner]);
  assert.deepEqual(rows(), [["008", undefined, undefined, false, undefined], ["009", "Commit", "47m", true, undefined],
    ["010", "Commit", "5m", false, "waiting"], ["002", undefined, undefined, false, undefined]]);
  assert.equal(rows({ CM: 60 })[1]![3], false, "the configured limit applies");
});

test("an orchestrator without a published goal never borrows its last planning ticket or earlier progress", () => {
  const parent = session("s", { orchestration: { ticketIds: ["art-039", "art-040"] },
    context: { version: 1, updatedAt: 1, ticket: { id: "art-039", subtitle: "Make a gallery" },
      progress: { goal: "Old task", updatedAt: 1 } } });
  const detail = inboxDetail([parent], parent.id, 10)!;
  assert.equal(detail.session.ticketCount, 2);
  assert.equal(detail.session.ticketId, undefined);
  assert.equal(detail.session.subtitle, undefined);
  assert.equal(detail.session.line, undefined);
  assert.equal(detail.card.goal, undefined);
});

test("the card names no goal under ticket copy and no live tool for a stopped session", () => {
  const card = inboxDetail([session("s", { status: "stopped", context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "Sub" }, progress: { goal: "Goal", updatedAt: 1 } },
    activity: { current: { tool: "bash", at: NOW } } })], "s", NOW)!.card;
  assert.equal(card.goal, undefined);
  assert.equal(card.now, undefined);
  assert.equal(card.modelTag, undefined);
});

test("detail opens a parent beyond the list caps", () => {
  const archived = Array.from({ length: 25 }, (_, index) => session(`a${index}`, { bucket: "archived", bucketChangedAt: NOW - index }));
  assert.equal(buildInboxSnapshot(archived, NOW).archived.some((row) => row.id === "a24"), false);
  assert.equal(inboxDetail(archived, "a24", NOW)!.card.section, "archived");
});

test("the card lists the children in tree order, running first, bounded, with status, step, task and age; the row counts running only", () => {
  const parent = session("p", { status: "running" });
  const kids = [
    session("done1", { kind: "subagent", parentId: "p", status: "stopped", agentName: "finished", lastActivityAt: NOW - 60_000 }),
    session("run1", { kind: "subagent", parentId: "p", status: "running", agentName: "critic", taskPreview: "review app.css", lastActivityAt: NOW - 5 * 60_000,
      workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1 } }),
    ...Array.from({ length: 30 }, (_, index) => session(`old${index}`, { kind: "subagent", parentId: "p", status: "idle", agentName: `old${index}` })),
    session("grand", { kind: "subagent", parentId: "run1", status: "running", agentName: "nested" }),
  ];
  const detail = inboxDetail([parent, ...kids], "p", NOW)!;
  assert.equal(detail.card.subagents.length, 24);
  assert.deepEqual(detail.card.subagents.slice(0, 3).map((child) => [child.id, child.under]), [["run1", undefined], ["grand", "run1"], ["done1", undefined]], "a nested child follows the one that started it");
  assert.deepEqual(detail.card.subagents[0], { id: "run1", name: "critic", status: "running", task: "review app.css", step: "RV", age: "5m" });
  assert.equal(detail.session.runningSubagents, 2);
});

test("a child's view opens only under its current live parent, and never for a parent that is archived", () => {
  const parent = session("p", { status: "running", piSessionId: "pi-p", interaction: { version: 1, instanceId: "i-p" } });
  const child = session("c", { kind: "subagent", parentId: "p", status: "running", agentName: "critic", taskPreview: "review", piSessionId: "pi-c" });
  const shown = inboxChild([parent, child, session("q")], "p", "c", NOW)!;
  assert.equal(shown.session.id, "c");
  assert.equal(shown.session.title, "critic");
  assert.equal(shown.session.canInteract, false, "a child is never a write target");
  assert.equal(shown.session.instanceId, undefined);
  assert.equal(shown.parent.title, "P");
  assert.equal(inboxChild([parent, child, session("q")], "q", "c", NOW), undefined, "wrong parent");
  assert.equal(inboxChild([parent, child], "p", "nope", NOW), undefined, "unknown child");
  assert.equal(inboxChild([parent, child], "p", "p", NOW), undefined, "a parent is not its own child");
  assert.equal(inboxChild([{ ...parent, bucket: "archived" }, child], "p", "c", NOW), undefined, "archived parent");
  assert.equal(shown.card.helper!.under, undefined, "the main session itself started it");
});

test("the card says what the active node counts: a phase, with the sum only when every phase is counted, or a gate's own", () => {
  const count = (completed: number, total: number) => ({ progress: { completed, total } });
  const read = (stages: NonNullable<NonNullable<RuntimeSession["lens"]>["stages"]>) => inboxDetail([session("p", { workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, lens: { stages } } })], "p", NOW)!.card.nodeCount;
  const done = { label: "A", state: "done" as const, ...count(3, 3) };
  const active = { label: "B", state: "active" as const, ...count(1, 4) };
  assert.deepEqual(read([done, active, { label: "Check", state: "pending", gate: true, ...count(0, 5) }]), { text: "1/4", phase: true, all: { completed: 4, total: 7 } });
  assert.deepEqual(read([{ label: "A", state: "done" }, active]), { text: "1/4", phase: true });
  assert.deepEqual(read([done, { ...active, gate: true }]), { text: "1/4" });
  assert.equal(read([done, { label: "B", state: "active" }]), undefined);
});

test("a nested child opens under the main session its chain leads to, and nowhere else", () => {
  const kid = (id: string, parentId: string, overrides: Partial<RuntimeSession> = {}) => session(id, { kind: "subagent", parentId, status: "running", agentName: `n-${id}`, ...overrides });
  const parent = session("p", { status: "running" });
  const rows = [parent, session("q"), kid("c", "p"), kid("c2", "p"), kid("g", "c"), kid("g2", "c", { createdAt: 9 }), kid("d", "g")];
  const shown = inboxChild(rows, "p", "g", NOW)!;
  assert.deepEqual([shown.row.id, shown.parent.id, shown.session.canInteract, shown.session.instanceId], ["g", "p", false, undefined]);
  assert.deepEqual(shown.card.helper!.under, { id: "c", name: "n-c" });
  assert.deepEqual(shown.card.helper!.place, { at: 1, of: 2, next: { id: "g2", name: "n-g2" } }, "only those of the same one");
  assert.deepEqual(inboxChild(rows, "p", "d", NOW)!.card.helper!.under, { id: "g", name: "n-g" }, "at any depth");
  // Who launched it and when; one a removal moved up a level names nobody, as the row above it did not start it.
  const launch = (list: RuntimeSession[], id: string) => { const { startedAt, startedBy } = inboxChild(list, "p", id, NOW)!.card.helper!; return [startedAt, startedBy]; };
  assert.deepEqual([launch(rows, "g2"), launch(rows, "c2")], [[9, "n-c"], [1, "P"]]);
  assert.deepEqual(launch(rows.filter((row) => row.id !== "c").map((row) => row.parentId === "c" ? { ...row, listedUnder: "p" } : row), "g2"), [9, undefined]);
  assert.equal(inboxChild(rows, "q", "g", NOW), undefined, "another main session");
  assert.equal(inboxChild(rows, "c", "g", NOW), undefined, "the one in between is no owner");
  assert.equal(inboxChild(rows.map((row) => row.id === "p" ? { ...row, bucket: "archived" as const } : row), "p", "g", NOW), undefined, "archived");
  assert.equal(inboxChild(rows.filter((row) => row.id !== "c"), "p", "g", NOW), undefined, "a missing link");
  assert.equal(inboxChild([parent, kid("x", "y"), kid("y", "x")], "p", "x", NOW), undefined, "a cycle");
  // The one in between was removed from the list: its own hang one level up.
  const moved = inboxChild(rows.flatMap((row) => row.id === "c" ? [] : row.parentId === "c" ? [{ ...row, listedUnder: "p" }] : [row]), "p", "g", NOW)!;
  assert.equal(moved.card.helper!.under, undefined);
  assert.equal(moved.card.helper!.place.of, 3);
});

test("another ticket's copy is neither the row subtitle nor hides the card's goal", () => {
  const moved = session("moved", { workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, ticketId: "t-2" },
    context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "Old ticket" }, progress: { goal: "Current goal", updatedAt: 1 } } });
  const detail = inboxDetail([moved], "moved", NOW)!;
  assert.equal(detail.session.ticketId, "t-2");
  assert.equal(detail.session.subtitle, undefined);
  assert.equal(detail.card.goal, "Current goal");
  const same = session("same", { workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, ticketId: "t-1" },
    context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "This ticket" }, progress: { goal: "Hidden goal", updatedAt: 1 } } });
  const shown = inboxDetail([same], "same", NOW)!;
  assert.equal(shown.session.subtitle, "This ticket");
  assert.equal(shown.card.goal, undefined);
});

test("each row leads with the dashboard's status fact, labelled as the dashboard words it", () => {
  const live = { status: "running" as const };
  const rows = new Map(buildInboxSnapshot([
    asking("ask", { title: "Pick", text: "Which format?" }),
    asking("rdy", { kind: "ready", text: "Plan ready" }),
    asking("blk", { kind: "blocked", text: "No access" }),
    session("err", { status: "error", error: "\x1b[31mtmux gone\x1b[0m" }),
    session("doing", { ...live, activity: { current: { tool: "read", at: NOW } }, lens: { doing: "Implementing" } }),
    session("now", { ...live, activity: { current: { tool: "bash", detail: "npm test", at: NOW } } }),
    session("last", { ...live, activity: { recent: [{ tool: "edit", detail: "a.ts", at: NOW }] } }),
    session("stale", { activity: { current: { tool: "bash", at: NOW } } }),
    session("sub", { ...live }),
    session("kid", { kind: "subagent", parentId: "sub", status: "running", agentName: "critic", taskPreview: "review app.css" }),
    session("said", { context: { version: 1, updatedAt: 1, attention: { kind: "ready", text: "Handoff text", title: "Handoff" } } }),
    session("task", { context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "Ship rows" }, progress: { goal: "Goal", updatedAt: 1 } } }),
    session("goal", { context: { version: 1, updatedAt: 1, progress: { goal: "Only a goal", updatedAt: 1 } } }),
    session("moved", { workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, ticketId: "t-2" },
      context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "Old ticket" }, progress: { goal: "Current goal", updatedAt: 1 } } }),
    session("none"),
  ], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row.line]));
  assert.deepEqual(rows.get("ask"), { kind: "request-question", text: "Which format?", tone: "request" });
  assert.deepEqual(rows.get("rdy"), { kind: "request-ready", text: "Plan ready", tone: "request" });
  assert.deepEqual(rows.get("blk"), { kind: "request-blocked", text: "No access", tone: "request" });
  assert.deepEqual(rows.get("err"), { kind: "error", text: "tmux gone", tone: "fault" });
  assert.deepEqual(rows.get("doing"), { kind: "doing", text: "Implementing" });
  assert.deepEqual(rows.get("now"), { kind: "now", text: "bash npm test", tone: "live" });
  assert.deepEqual(rows.get("last"), { kind: "last", text: "edit a.ts" });
  assert.equal(rows.get("stale"), undefined, "a tool call shows only while the agent works");
  assert.deepEqual(rows.get("sub"), { kind: "sub", text: "critic review app.css" });
  assert.deepEqual(rows.get("said"), { kind: "said", text: "Handoff" });
  assert.deepEqual(rows.get("task"), { kind: "task", text: "Ship rows" });
  assert.deepEqual(rows.get("goal"), { kind: "task", text: "Only a goal" });
  assert.deepEqual(rows.get("moved"), { kind: "task", text: "Current goal" }, "another ticket's copy is not shown");
  assert.equal(rows.get("none"), undefined);
});

test("a row's status line is bounded plain text", () => {
  const row = buildInboxSnapshot([session("long", { lens: { doing: `\x1b[1mbold\x1b[0m ${"x".repeat(500)}` } })], NOW).tiers[0]!.sessions[0]!;
  assert.equal(row.line!.text.startsWith("bold x"), true);
  assert.equal([...row.line!.text].length, 240);
});

test("a row carries the model's short tag only while its session is not stopped", () => {
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
  const rows = new Map(buildInboxSnapshot([
    session("on", { status: "waiting", model }), session("off", { status: "stopped", model }), session("bare"),
  ], NOW).tiers.flatMap((tier) => tier.sessions).map((row) => [row.id, row]));
  assert.deepEqual([rows.get("on")!.modelTag, rows.get("on")!.vendor, rows.get("off")!.vendor], ["haiku4.5", "anthropic", undefined]);
  assert.equal(rows.get("off")!.modelTag, undefined);
  assert.equal(rows.get("bare")!.modelTag, undefined);
});

test("a parent row carries its first eight children, running first, with no clock in them", () => {
  const kids = [
    session("idle1", { kind: "subagent", parentId: "p", status: "waiting", agentName: "waiter", taskPreview: "wait here", lastActivityAt: NOW - 1000 }),
    session("run1", { kind: "subagent", parentId: "p", status: "running", agentName: "critic", taskPreview: "review", lastActivityAt: NOW - 2000,
      workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1, lens: { doing: "Reading app.css" } } }),
    ...Array.from({ length: 9 }, (_, index) => session(`old${index}`, { kind: "subagent", parentId: "p", status: "stopped", agentName: `old${index}` })),
    session("grand", { kind: "subagent", parentId: "run1", status: "running", agentName: "nested" }),
  ];
  const fleetRows = (rows: RuntimeSession[]) => buildInboxSnapshot(rows, NOW);
  const snapshot = fleetRows([session("p", { status: "running" }), ...kids]);
  const rows = snapshot.tiers.flatMap((tier) => tier.sessions);
  assert.deepEqual(rows.map((row) => row.id), ["p"], "a child is never a row of its own");
  const parent = rows[0]!;
  assert.equal(parent.children!.length, 8);
  assert.equal(parent.moreChildren, 4);
  assert.deepEqual(parent.children![0], { id: "run1", name: "critic", status: "running", step: "RV", text: "Reading app.css", task: "review" });
  assert.deepEqual(parent.children![1], { id: "grand", name: "nested", status: "running", under: "run1" });
  assert.deepEqual(parent.children![2], { id: "idle1", name: "waiter", status: "waiting", text: "wait here" });
  // A child's clock moving changes nothing the page receives, even when it would reorder the tree.
  const later = fleetRows([session("p", { status: "running" }), ...kids.map((kid) => ({ ...kid, lastActivityAt: (kid.lastActivityAt ?? 0) + 60_000 }))]);
  assert.equal(JSON.stringify(later), JSON.stringify(snapshot));
  const swapped = fleetRows([session("p", { status: "running" }), ...kids.map((kid) => kid.id === "old3" ? { ...kid, lastActivityAt: NOW + 5_000 } : kid)]);
  assert.equal(JSON.stringify(swapped), JSON.stringify(snapshot));
  assert.equal(buildInboxSnapshot([session("solo")], NOW).tiers[0]!.sessions[0]!.children, undefined);
});

test("ended children that did not fail follow the others and are counted by the line they fold under", () => {
  const end = (id: string, how: "finished" | "failed" | "stopped") => session(id, { kind: "subagent", parentId: "p", status: "stopped", agentName: id, ended: { how, at: NOW - 1_000 } });
  const row = (kids: RuntimeSession[]) => buildInboxSnapshot([session("p", { status: "running" }), ...kids], NOW).tiers.flatMap((tier) => tier.sessions)[0]!;
  const many = row([...Array.from({ length: 12 }, (_, index) => end(`done${index}`, "finished")), end("broken", "failed"), session("run", { kind: "subagent", parentId: "p", status: "running" })]);
  assert.deepEqual(many.children!.slice(0, 2).map((child) => child.id), ["run", "broken"]);
  assert.equal(many.children!.length, 10, "two in view and the first eight that fold");
  assert.deepEqual([many.endedFold!.text, many.endedFold!.count], ["12 finished", 12]);
  assert.deepEqual(many.endedFold!.endings.map((ending) => ending.id).sort(), Array.from({ length: 12 }, (_, index) => `done${index}`).sort(), "every one it counts, and no failed one");
  assert.deepEqual(many.children![1], { ...many.children![1], ended: "failed", endedAt: NOW - 1_000 });
  assert.equal(many.moreChildren, undefined);
  assert.deepEqual(row([end("a", "finished"), end("b", "stopped")]).endedFold, { text: "2 ended", count: 2, endings: [{ id: "a", at: NOW - 1_000 }, { id: "b", at: NOW - 1_000 }] });
  assert.equal(row([end("broken", "failed")]).endedFold, undefined);
});

test("nested children: ended ones fold with the others, a working one under them stays, and the caps keep working ones with those they hang under", () => {
  const kid = (id: string, parentId: string, overrides: Partial<RuntimeSession> = {}) => session(id, { kind: "subagent", parentId, status: "running", agentName: id, ...overrides });
  const over = (how: "finished" | "failed" = "finished") => ({ status: "stopped" as const, ended: { how, at: NOW - 1_000 } });
  const lists = (kids: RuntimeSession[]) => {
    const rows = [session("p", { status: "running" }), ...kids];
    return { row: buildInboxSnapshot(rows, NOW).tiers.flatMap((tier) => tier.sessions)[0]!, card: inboxDetail(rows, "p", NOW)!.card };
  };
  const mixed = lists([kid("a", "p"), kid("a1", "a", over()), kid("w", "a1"), kid("b", "p", over()), kid("b1", "b", over("failed"))]);
  assert.deepEqual(mixed.row.children!.map((child) => [child.id, child.under]), [["a", undefined], ["w", "a1"], ["b1", "b"], ["a1", "a"], ["b", undefined]]);
  assert.deepEqual(mixed.row.endedFold!.endings.map((ending) => ending.id), ["a1", "b"], "Remove all takes those the line counts");
  assert.deepEqual(mixed.card.subagents.map((child) => child.id), ["a", "a1", "w", "b", "b1"], "the panel keeps the tree's order");
  // The working one is last in the tree, under a finished one, and past every cap.
  const idle = Array.from({ length: 30 }, (_, index) => kid(`i${index}`, "p", { status: "idle", createdAt: index }));
  const done = Array.from({ length: 12 }, (_, index) => kid(`f${index}`, "p", { ...over(), ended: { how: "finished", at: NOW - index } }));
  const crowded = lists([...idle, ...done, kid("late", "p", { ...over(), ended: { how: "finished", at: 1 } }), kid("mid", "late", { status: "idle" }), kid("deep", "mid")]);
  assert.deepEqual(crowded.row.children!.filter((child) => !child.ended).map((child) => child.id), ["i0", "i1", "i2", "i3", "i4", "i5", "mid", "deep"]);
  assert.deepEqual(crowded.row.children!.filter((child) => child.ended).map((child) => child.id), ["f0", "f1", "f2", "f3", "f4", "f5", "f6", "late"], "what a shown one hangs under is listed too");
  assert.equal(crowded.row.moreChildren, 24);
  assert.equal(crowded.row.endedFold!.count, 13);
  assert.equal(crowded.card.subagents.length, 24);
  assert.deepEqual(crowded.card.subagents.slice(-3).map((child) => child.id), ["late", "mid", "deep"]);
});

test("an archived parent lists no children", () => {
  const snapshot = buildInboxSnapshot([
    session("a", { bucket: "archived", bucketChangedAt: NOW }),
    session("k", { kind: "subagent", parentId: "a", status: "stopped", agentName: "kid" }),
  ], NOW);
  assert.equal(snapshot.archived[0]!.children, undefined);
});

const STEPS = [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }];
const flow = (activeIndex: number, updatedAt = 1) => ({ steps: STEPS, activeIndex, updatedAt });

test("the board puts every card in the lane the dashboard's projection gives it, with an empty lane per idle step and OTHER ACTIVE", () => {
  const sessions = [
    session("plan", { workflow: flow(0), status: "running" }),
    session("exe1", { workflow: flow(1) }),
    asking("exe2", {}, { workflow: flow(1) }),
    session("kid", { kind: "subagent", parentId: "exe1", status: "running", agentName: "scout", workflow: flow(2) }),
    session("plain", { status: "running" }),
    session("parked", { workflow: flow(2), bucket: "backlog", bucketChangedAt: NOW }),
    session("gone", { workflow: flow(2), bucket: "archived", bucketChangedAt: NOW }),
  ];
  const snapshot = buildInboxSnapshot(sessions, NOW);
  const projection = buildDashboardProjection({ sessions, archiveExpanded: true });
  const parentsOf = (key: string) => projection.boardProjection.lanes.find((lane) => lane.key === key)?.rows.filter((row) => row.kind !== "subagent").map((row) => row.id) ?? [];
  assert.deepEqual(snapshot.board!.lanes.map((lane) => [lane.key, lane.short, lane.title, lane.count, lane.sessions]), [
    ["plan-md", "PL", "Plan", 1, parentsOf("plan-md")],
    ["execute", "EX", "execute", 2, parentsOf("execute")],
    ["review", "RV", "review", 0, []],
    ["other-active", undefined, "OTHER ACTIVE", 1, ["plain"]],
  ]);
  const listed = new Set(snapshot.tiers.flatMap((tier) => tier.sessions.map((row) => row.id)));
  const cards = snapshot.board!.lanes.flatMap((lane) => lane.sessions);
  assert.ok(cards.every((id) => listed.has(id)), "every card is a row of the snapshot");
  assert.equal(cards.includes("kid") || cards.includes("parked") || cards.includes("gone"), false, "parents in Active only");
});

test("a producer step called other-active keeps its own lane beside the synthetic one", () => {
  const workflow = { steps: [{ id: "other-active", short: "OA", label: "Odd step" }], activeIndex: 0, updatedAt: 1 };
  const snapshot = buildInboxSnapshot([session("step", { workflow }), session("plain")], NOW);
  assert.deepEqual(snapshot.board!.lanes.map((lane) => [lane.title, lane.other, lane.sessions]), [
    ["Odd step", undefined, ["step"]],
    ["OTHER ACTIVE", true, ["plain"]],
  ]);
});

test("without an Active workflow the board is OTHER ACTIVE alone, even when a Backlog session has one; no Active session, no board", () => {
  const parked = session("parked", { workflow: flow(1), bucket: "backlog", bucketChangedAt: NOW });
  assert.deepEqual(buildInboxSnapshot([session("plain"), parked], NOW).board!.lanes.map((lane) => [lane.key, lane.sessions]), [["other-active", ["plain"]]]);
  assert.equal(buildInboxSnapshot([parked], NOW).board, undefined);
});

test("the board's headings are bounded producer text", () => {
  const long = "x".repeat(400);
  const snapshot = buildInboxSnapshot([session("a", { workflow: { steps: [{ id: "s", short: `\u001b[31m${long}`, label: long }], activeIndex: 0, updatedAt: 1 } })], NOW);
  const lane = snapshot.board!.lanes[0]!;
  assert.ok([...lane.short!].length <= 16 && [...lane.title].length <= 60);
  assert.equal(lane.short!.includes("\u001b"), false);
});

test("each row names its repository with the projection's label and a key that is not a path", () => {
  const sessions = [session("a", { cwd: "/src/one/hub" }), session("b", { cwd: "/src/two/hub" }), session("c", { cwd: "/src/web" }),
    session("old", { cwd: "/src/web", bucket: "archived", bucketChangedAt: NOW })];
  const snapshot = buildInboxSnapshot(sessions, NOW);
  const projection = buildDashboardProjection({ sessions, archiveExpanded: true });
  const rows = [...snapshot.tiers.flatMap((tier) => tier.sessions), ...snapshot.archived];
  for (const row of rows) {
    const identity = projection.repoIdentityByOwnerId.get(row.id)!;
    assert.equal(row.repo!.label, identity.label);
    assert.equal(row.repo!.key.includes("/"), false);
    assert.ok(row.repo!.key.length <= 16);
  }
  const keys = new Map(rows.map((row) => [row.id, row.repo!.key]));
  assert.notEqual(keys.get("a"), keys.get("b"));
  assert.equal(keys.get("c"), keys.get("old"));
});

const EVIDENCE = (overrides: Partial<NonNullable<RuntimeSession["statusEvidence"]>> = {}): NonNullable<RuntimeSession["statusEvidence"]> => ({
  observedAt: NOW, reason: "heartbeat-read", tmux: { state: "present" }, heartbeat: { freshness: "fresh", state: "waiting", updatedAt: NOW - 9_000 },
  acknowledgement: { state: "read" }, workflow: { source: "absent" }, ...overrides,
});

test("detail carries the dashboard's live details: tmux, heartbeat, read state and placement", () => {
  const details = (row: RuntimeSession, others: RuntimeSession[] = []) => inboxDetail([row, ...others], row.id, NOW)!.details;
  assert.deepEqual(details(session("a", { statusEvidence: EVIDENCE() })), {
    tmux: "tmux session present", heartbeat: "heartbeat fresh · 9s old · Pi state waiting", read: "latest agent result was read", placement: "quiet",
  });
  const stale = details(session("b", { status: "waiting", statusEvidence: EVIDENCE({ reason: "tmux-missing", tmux: { state: "missing" }, heartbeat: { freshness: "stale", updatedAt: NOW - 600_000 }, acknowledgement: { state: "unread" } }) }));
  assert.equal(stale!.tmux, "tmux session missing");
  assert.equal(stale!.heartbeat, "heartbeat stale · 10m old");
  assert.equal(stale!.read, "agent result is newer than your last read");
  assert.equal(details(session("c", { statusEvidence: EVIDENCE({ heartbeat: { freshness: "missing" }, acknowledgement: { state: "not-applicable" } }) }))!.read, undefined);
  assert.equal(details(asking("d", {}, { statusEvidence: EVIDENCE() }))!.placement, "needs you · producer asked a question");
  assert.equal(details(session("e", { status: "error", statusEvidence: EVIDENCE() }))!.placement, "health · owner reported an error");
  assert.equal(details(session("f"))?.tmux, undefined, "no evidence, no details");
});

test("a child's view carries its own details only when its evidence is present", () => {
  const parent = session("p", { status: "running" });
  const kid = session("k", { kind: "subagent", parentId: "p", status: "running", agentName: "scout" });
  assert.equal(inboxChild([parent, kid], "p", "k", NOW)!.details, undefined);
  assert.equal(inboxChild([parent, { ...kid, statusEvidence: EVIDENCE() }], "p", "k", NOW)!.details!.tmux, "tmux session present");
});

test("the snapshot carries no live details", () => {
  const snapshot = buildInboxSnapshot([session("a", { statusEvidence: EVIDENCE() })], NOW);
  assert.equal(JSON.stringify(snapshot).includes("heartbeat"), false);
});

test("the board's empty headings stop after twelve steps, while a step with cards always shows", () => {
  const steps = Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, short: `S${index}` }));
  const snapshot = buildInboxSnapshot([session("a", { workflow: { steps, activeIndex: 30, updatedAt: 1 } })], NOW);
  assert.deepEqual(snapshot.board!.lanes.map((lane) => lane.key), [...steps.slice(0, 12).map((step) => step.id), "s30"]);
});

test("a parent row carries its worktree state, orchestrator mark, repo count and unopened flag as the dashboard's title markers", () => {
  const lifecycle = (state: "active" | "awaiting-merge" | "check-needed" | "cleaned") => ({ version: 1 as const, recordId: "r", producer: "rules", revision: 1, updatedAt: 1,
    repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "feat", role: "primary" as const, state, ...(state === "cleaned" ? { verifiedAt: 1 } : {}) }] });
  const rows = buildInboxSnapshot([
    session("active", { worktreeLifecycle: lifecycle("active") }),
    session("merge", { worktreeLifecycle: lifecycle("awaiting-merge") }),
    session("check", { worktreeLifecycle: lifecycle("check-needed") }),
    session("cleaned", { worktreeLifecycle: lifecycle("cleaned") }),
    session("legacy", { worktreeBranch: "old" }),
    session("orch", { orchestration: { ticketIds: ["web-001"] } }),
    session("multi", { additionalCwds: ["/tmp/docs", "/tmp/api"] }),
    session("single", { additionalCwds: [] }),
    session("fresh", { unopened: true }),
    session("parked", { unopened: true, bucket: "backlog", bucketChangedAt: NOW }),
  ], NOW);
  const byId = new Map([...rows.tiers.flatMap((tier) => tier.sessions), ...rows.backlog].map((row) => [row.id, row]));
  assert.deepEqual(["active", "merge", "check", "cleaned", "legacy", "orch"].map((id) => byId.get(id)!.worktree), ["active", "merge", "check", undefined, "active", undefined]);
  assert.equal(byId.get("orch")!.orchestrator, true);
  assert.equal("orchestrator" in byId.get("active")!, false);
  assert.equal(byId.get("multi")!.repoCount, 3);
  assert.equal("repoCount" in byId.get("single")!, false);
  assert.equal(byId.get("fresh")!.unopened, true);
  // As the dashboard: only an Active parent is new.
  assert.equal("unopened" in byId.get("parked")!, false);
  const card = inboxDetail([session("m", { worktreeLifecycle: lifecycle("awaiting-merge"), additionalCwds: ["/tmp/docs"] })], "m", NOW)!.card;
  assert.deepEqual([card.worktree, card.branch, card.repoCount], ["merge", "feat", 2]);
  assert.deepEqual([inboxDetail([session("p")], "p", NOW)!.card.worktree, inboxDetail([session("p")], "p", NOW)!.card.repoCount], [undefined, undefined]);
});

test("a micro row names a runner by its ticket and carries the child's own request", () => {
  const runner = (id: string, ticketId: string, overrides: Partial<RuntimeSession> = {}) => session(id, { kind: "subagent", parentId: "orch", agentName: "ticket-runner", status: "running",
    workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1, ticketId }, ...overrides });
  const rows = buildInboxSnapshot([
    session("orch", { status: "running", orchestration: { ticketIds: ["audit-003"] } }),
    runner("r1", "AUDIT-003"),
    runner("r2", "other-009"),
    asking("asker", { kind: "blocked" }, { kind: "subagent", parentId: "orch", agentName: "helper" }),
    runner("nested", "audit-003", { parentId: "r1" }),
  ], NOW);
  const children = rows.tiers.flatMap((tier) => tier.sessions)[0]!.children!;
  const byId = new Map(children.map((child) => [child.id, child]));
  assert.equal(byId.get("r1")!.ticket, "audit-003");
  assert.equal("ticket" in byId.get("r2")!, false, "a ticket outside the parent's run is a plain helper");
  assert.equal("ticket" in byId.get("nested")!, false, "nor is a runner's own helper");
  assert.equal(byId.get("asker")!.attention, "blocked");
  assert.equal("attention" in byId.get("r1")!, false);
});

test("a board card carries the full-form stepper only for rows in board lanes, and every stepper names its kind", () => {
  const lens = (parseWorkflowEntry(ORCHESTRATION_RUN_ENTRY) as { lens: NonNullable<RuntimeSession["lens"]> }).lens;
  const snapshot = buildInboxSnapshot([
    stepped("board"),
    session("run", { status: "running", workflow: { ...flow(1), lens: { ...lens } } }),
    session("plain", { status: "running", lens: { stages: NODES, run: lens.run } }),
    stepped("parked", { bucket: "backlog", bucketChangedAt: NOW }),
  ], NOW);
  const rows = new Map([...snapshot.tiers.flatMap((tier) => tier.sessions), ...snapshot.backlog].map((row) => [row.id, row]));
  const board = rows.get("board")!;
  assert.equal(board.stepper!.kind, "step");
  assert.equal(board.boardStepper!.kind, "step");
  assert.equal(board.boardStepper!.label, "Execute");
  // The board's own width: every node keeps its label, unlike the 28-cell row form.
  assert.equal(stepperText(board.boardStepper), `${DONE} Types  ${ACTIVE} Render 3/7  · Docs  ◇ accept 0/5`);
  // A run on a card in a step lane keeps its kind, so the page labels it.
  assert.equal(rows.get("run")!.boardStepper!.kind, "run");
  assert.equal(rows.get("run")!.stepper, undefined, "a list row never draws a run");
  // Only a row the board shows carries it.
  assert.ok(snapshot.board!.lanes.some((lane) => lane.sessions.includes("plain")));
  assert.equal(rows.get("parked")!.boardStepper, undefined);
  // A request takes the card's line, so no stepper is sent for it.
  const asked = buildInboxSnapshot([stepped("ask", { status: "waiting", acknowledgedAt: undefined, context: { version: 1, updatedAt: 10, attention: { requestId: "r", kind: "question", text: "Ship?" } } })], NOW);
  assert.equal(asked.tiers[0]!.sessions[0]!.boardStepper, undefined);
});

test("detail carries the whole fault beyond the row's bound; the row line stays at 240", () => {
  const error = `boom ${"x".repeat(600)}`;
  const detail = inboxDetail([session("err", { status: "error", error })], "err", NOW)!;
  assert.equal(detail.card.error, error);
  assert.equal([...detail.session.line!.text].length, 240);
  assert.equal(inboxDetail([session("ok", { error: "old" })], "ok", NOW)!.card.error, undefined);
});

test("an archived row's age is the time since it was archived", () => {
  const snapshot = buildInboxSnapshot([session("gone", { bucket: "archived", bucketChangedAt: NOW - 2 * 3_600_000, lastActivityAt: NOW - 5 * 86_400_000 })], NOW);
  assert.equal(snapshot.archived[0]!.age, "2h");
  assert.equal(inboxDetail([session("gone", { bucket: "archived", bucketChangedAt: NOW - 2 * 3_600_000, lastActivityAt: NOW - 5 * 86_400_000 })], "gone", NOW)!.session.age, "2h");
});

test("a parent's card names its exact original and every exact fork, and nothing else carries them", () => {
  const fork = (id: string, overrides: Partial<RuntimeSession> = {}) => session(id, { piSessionId: `pi-${id}`, createdAt: 20,
    forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: "e1", piSessionId: `pi-${id}`, submissionId: `s-${id}` }, ...overrides });
  const source = session("src", { piSessionId: "pi-src", title: "T".repeat(300) });
  const many = Array.from({ length: 30 }, (_, index) => fork(`n${index}`, { createdAt: 100 + index, bucket: "archived", bucketChangedAt: index }));
  const rows = [source, fork("b", { status: "running", title: "Fork\u001b[31m b" }), fork("a", { createdAt: 10 }), ...many,
    fork("replaced", { piSessionId: "pi-new" }), fork("reserved", { pendingFork: { file: "/f", piSessionId: "pi-reserved", device: "1", inode: "1" } }), fork("child", { kind: "subagent", parentId: "src" })];
  const card = (id: string, sessions = rows) => inboxDetail(sessions, id, NOW)!.card;
  assert.deepEqual(card("src").forks?.map((item) => item.id), ["a", "b", ...many.map((row) => row.id)], "every exact fork, past the list's archive cap");
  assert.deepEqual(card("src").forks?.[1], { id: "b", title: "Fork b", status: "running", at: 20, entryId: "e1", piSessionId: "pi-b" });
  assert.equal(card("src").forkOf, undefined);
  assert.deepEqual([card("b").forkOf?.id, card("b").forkOf?.piSessionId, [...card("b").forkOf!.title].length, card("b").forks], ["src", "pi-src", 120, undefined]);
  assert.equal(card("replaced").forkOf, undefined);
  assert.equal(card("b", rows.map((row) => row.id === "src" ? { ...row, piSessionId: "pi-new" } : row)).forkOf, undefined);
  assert.deepEqual([inboxChild(rows, "src", "child", NOW)!.card.forkOf, inboxChild(rows, "src", "child", NOW)!.card.forks], [undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(buildInboxSnapshot(rows, NOW)), /forkOf|"forks"|forkOrigin|entryId/);
});
