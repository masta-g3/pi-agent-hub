import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createAttentionDeliveryState, observeAttentionDelivery } from "../src/app/attention-delivery.js";
import { SessionsController } from "../src/app/controller.js";
import { writeJsonAtomic } from "../src/core/atomic-json.js";
import { heartbeatPath, registryPath } from "../src/core/paths.js";
import { updateRegistry } from "../src/core/registry.js";
import { HEARTBEAT_STALE_MS } from "../src/core/status.js";
import type { RuntimeSession } from "../src/core/types.js";
import { isUnread, runningQuestion, visibleAttention } from "../src/core/unread.js";
import { buildDashboardProjection, buildRenderModel, needsYouOwners } from "../src/tui/render-model.js";
import { stripAnsi } from "../src/tui/theme.js";
import { buildInboxSnapshot, inboxDetail } from "../src/web/inbox.js";
import { managedSession, withTempHubDir } from "./helpers.js";
import { renderFleet, rowLine } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
const QUESTION = { version: 1 as const, updatedAt: NOW, attention: { requestId: "r1", kind: "question" as const, text: "We found two. Which provider?", title: "Auth · Which provider?" } };
const workflow = { updatedAt: 1, activeIndex: 1, ticketId: "shop-001", steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }] };
const EXPANDED = { expandedProjectParentIds: new Set(["p"]), expandedBoardParentIds: new Set(["p"]) };

/** The rows as a refresh leaves them, from the subagent's heartbeat as pi-tmux-subagents writes it. */
async function observed(beat: Record<string, unknown> = {}, over: { parent?: Partial<RuntimeSession>; child?: Partial<RuntimeSession>; at?: number } = {}) {
  let rows: RuntimeSession[] = [];
  await withTempHubDir("hub-question-", async () => {
    const child = { kind: "subagent" as const, parentId: "p", agentName: "scout-auth", taskPreview: "Map the auth flow" };
    const sessions = [managedSession("p", { title: "Login fix", group: "api", ...over.parent }), managedSession("c", { ...child, status: "running", ...over.child })];
    await writeJsonAtomic(registryPath(), { version: 1, sessions });
    await mkdir(dirname(heartbeatPath("c")), { recursive: true });
    await writeFile(heartbeatPath("c"), JSON.stringify({ managedSessionId: "c", ...child, cwd: "/tmp/c", state: "running", stateSince: NOW, updatedAt: NOW, ...beat }));
    const controller = new SessionsController({ version: 1, sessions }, async () => "present");
    await controller.refresh(over.at ?? NOW);
    rows = controller.snapshot().sessions;
  });
  return rows;
}
const childOf = (rows: RuntimeSession[]) => rows.find((row) => row.id === "c")!;
const webParent = (rows: RuntimeSession[]) => inboxDetail(rows, "p", NOW)!.session;

test("a running subagent's question takes its row's glyph and task on both lists", async () => {
  const rows = await observed({ context: QUESTION, activity: { current: { tool: "bash", detail: "npm test", at: NOW } } });
  for (const width of [60, 100, 160]) {
    const layout = renderFleet(rows, { selectedId: "p", now: NOW, width, height: 30, ...EXPANDED });
    assert.match(rowLine(layout, "c"), /\? scout-auth Auth · Which/u, String(width));
    assert.doesNotMatch(rowLine(layout, "c"), /Map the auth|npm test|●/u);
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width);
  }
  assert.deepEqual(webParent(rows).children, [{ id: "c", name: "scout-auth", status: "running", text: "Auth · Which provider?", task: "Map the auth flow", attention: "question", asks: "Auth · Which provider?" }]);
  // `ask_question` publishes no title when the text already is the question.
  const plain = await observed({ context: { ...QUESTION, attention: { requestId: "r2", kind: "question", text: "Proceed?" } } });
  assert.match(rowLine(renderFleet(plain, { selectedId: "p", now: NOW, ...EXPANDED }), "c"), /\? scout-auth Proceed\?/u);
});

test("the parent counts a question its folded row hides, and nothing else about it changes", async () => {
  for (const parent of [{ status: "idle" }, { status: "waiting" }, { status: "running" }, { status: "waiting", workflow }] as Partial<RuntimeSession>[]) {
    // The child's own registry row keeps the parent's: only the heartbeat's question differs.
    const [asks, plain] = [await observed({ context: QUESTION }, { parent }), await observed({}, { parent })].map((rows) => rows.map((row) => row.id === "p" ? { ...row, ...parent } : row)) as [RuntimeSession[], RuntimeSession[]];
    const model = (sessions: RuntimeSession[], input = {}) => buildRenderModel({ sessions, selectedId: "p", width: 120, now: NOW, ...input });
    assert.equal(model(asks).selected!.hiddenChildRequestCount, 1);
    assert.equal(model(asks, EXPANDED).selected!.hiddenChildRequestCount, undefined, "its row shows it");
    assert.equal(model(asks, { grouping: "stage" }).selected!.hiddenChildRequestCount, 1);
    assert.match(stripAnsi(renderFleet(asks, { now: NOW }).lines.join("\n")), /\?1/u);
    const { hiddenChildRequestCount: _, askingSubagent, ...row } = model(asks).selected!;
    assert.equal(askingSubagent?.agentName, "scout-auth");
    assert.deepEqual(row, model(plain).selected);
    const { hiddenChildRequests, children: __, ...web } = webParent(asks);
    const { hiddenChildRequests: none, children: ___, ...webPlain } = webParent(plain);
    assert.deepEqual([hiddenChildRequests, none], [1, 0]);
    assert.deepEqual(web, webPlain);
    const placed = (rows: RuntimeSession[]) => [...buildDashboardProjection({ sessions: rows }).cockpitPlacementById];
    assert.deepEqual(placed(asks), placed(plain));
    assert.deepEqual(buildInboxSnapshot(asks, NOW).requestCount, 0);
  }
});

test("the parent's card names the subagent that asks before one that only works, until it is answered", async () => {
  const works: RuntimeSession = { ...managedSession("b", { kind: "subagent", parentId: "p", agentName: "worker", taskPreview: "Build it" }), status: "running" };
  const sub = (rows: RuntimeSession[]) => renderFleet([rows[0]!, works, ...rows.slice(1)], { selectedId: "p", now: NOW, width: 160, height: 40 }).lines.map((line) => stripAnsi(line).split("│").at(-1)!.trimEnd()).filter((line) => /SUB {2}/u.test(line)).at(-1);
  for (const parent of [{ status: "running" }, { status: "waiting" }] as Partial<RuntimeSession>[]) {
    const asks = (await observed({ context: QUESTION }, { parent })).map((row) => row.id === "p" ? { ...row, ...parent } : row);
    const plain = (await observed({}, { parent })).map((row) => row.id === "p" ? { ...row, ...parent } : row);
    assert.match(sub(asks)!, /SUB +scout-auth · \? Auth · Which provider\? · \+1 more$/u);
    assert.match(sub(plain)!, /SUB +worker · Build it · \+1 more$/u);
    assert.doesNotMatch(rowLine(renderFleet([asks[0]!, works, ...asks.slice(1)], { now: NOW }), "p"), /Which provider/u);
  }
});

test("the web card lists a subagent that asks first, with those it hangs under, also past its cap", async () => {
  const rows = await observed({ context: QUESTION }, { child: { createdAt: 2 } });
  const kid = (id: string, over: Partial<RuntimeSession> = {}): RuntimeSession => ({ ...managedSession(id, { kind: "subagent", parentId: "p", agentName: id, taskPreview: `Task ${id}`, createdAt: 1 }), status: "running", ...over });
  const many = Array.from({ length: 30 }, (_, index) => kid(`k${index}`));
  const listed = (sessions: RuntimeSession[]) => inboxDetail(sessions, "p", NOW)!.card.subagents;
  const direct = listed([rows[0]!, ...many, childOf(rows)]);
  assert.deepEqual([direct[0]!.id, direct[0]!.asks, direct[1]!.id, direct[1]!.asks], ["c", "Auth · Which provider?", "k0", undefined]);
  const nested = listed([rows[0]!, ...many, kid("up"), { ...childOf(rows), parentId: "up" }]);
  assert.deepEqual(nested.slice(0, 3).map((child) => child.id), ["up", "c", "k0"]);
  assert.equal(inboxDetail([rows[0]!, ...many, childOf(rows)], "p", NOW)!.session.children?.[0]?.id, "k0", "the list keeps its order");
});

test("the question is no request of the user's: no read, no next request, no notification", async () => {
  const rows = await observed({ context: QUESTION });
  const child = childOf(rows);
  assert.equal(runningQuestion(child)?.requestId, "r1");
  assert.deepEqual([visibleAttention(child), isUnread(child), needsYouOwners(rows)], [undefined, false, []]);
  assert.deepEqual(observeAttentionDelivery(createAttentionDeliveryState([]), rows, NOW).fresh, []);
  const footer = (sessions: RuntimeSession[]) => buildRenderModel({ sessions, width: 120, now: NOW, ...EXPANDED }).footer;
  assert.equal(footer(rows), footer(await observed()));
  assert.deepEqual(buildDashboardProjection({ sessions: rows, filter: "Map the auth" }).visible.map((row) => row.id), ["p", "c"], "its task still finds it");
  assert.deepEqual(buildDashboardProjection({ sessions: rows, filter: "Which provider" }).visible.map((row) => row.id), ["p", "c"], "so does the question its row shows");
});

test("a silent, interrupted, failed, stopping, or parentless subagent never asks through its parent", async () => {
  const asks = (rows: RuntimeSession[]) => [runningQuestion(childOf(rows))?.requestId, webParent(rows).hiddenChildRequests];
  assert.deepEqual(asks(await observed({ context: QUESTION })), ["r1", 1]);
  assert.deepEqual(asks(await observed({ context: QUESTION }, { at: NOW + HEARTBEAT_STALE_MS + 1 })), [undefined, 0]);
  for (const state of ["error", "shutdown", "starting"]) assert.deepEqual(asks(await observed({ context: QUESTION, state })), [undefined, 0], state);
  // Hub last saw it waiting; it then ran, asked and went silent unseen, so its row stays waiting. That is no request.
  const unseen = await observed({ context: { ...QUESTION, ticket: { id: "shop-001" } } }, { at: NOW + HEARTBEAT_STALE_MS + 1, child: { status: "waiting" } });
  assert.equal(childOf(unseen).status, "waiting");
  assert.deepEqual([asks(unseen), visibleAttention(childOf(unseen))], [[undefined, 0], undefined]);
  assert.deepEqual(observeAttentionDelivery(createAttentionDeliveryState([]), unseen, NOW).fresh, []);
  assert.equal(childOf(unseen).context?.ticket?.id, "shop-001", "the rest of its context stays");
  // An interrupt ends as waiting, and its producer takes the question away with it.
  const interrupted = await observed({ state: "waiting" });
  assert.deepEqual([asks(interrupted), visibleAttention(childOf(interrupted))], [[undefined, 0], undefined]);
  // Ready handoffs and blockers are not questions; a main session has its own rule.
  assert.equal(runningQuestion(childOf(await observed({ context: { ...QUESTION, attention: { kind: "blocked", text: "No key" } } }))), undefined);
  const orphan = (await observed({ context: QUESTION, parentId: "gone" })).map((row) => row.id === "c" ? { ...row, parentId: "gone" } : row);
  assert.equal(webParent(orphan).hiddenChildRequests, 0);
  assert.deepEqual(needsYouOwners(orphan), []);
  assert.equal(buildInboxSnapshot(orphan, NOW).requestCount, 0);
  assert.equal(buildDashboardProjection({ sessions: orphan }).cockpitTierById.get("c"), "active");
});

test("a row its producer marks waiting during a refresh turns no running question into a request", async () => {
  await withTempHubDir("hub-question-race-", async () => {
    const sessions = [managedSession("p"), managedSession("c", { kind: "subagent", parentId: "p", status: "running", agentName: "scout-auth" })];
    await writeJsonAtomic(registryPath(), { version: 1, sessions });
    await mkdir(dirname(heartbeatPath("c")), { recursive: true });
    await writeFile(heartbeatPath("c"), JSON.stringify({ managedSessionId: "c", kind: "subagent", parentId: "p", cwd: "/tmp/c", state: "running", stateSince: NOW, updatedAt: NOW, context: { ...QUESTION, ticket: { id: "shop-001" } } }));
    let marks = false;
    const controller = new SessionsController({ version: 1, sessions }, async () => {
      if (marks) {
        marks = false;
        await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.map((row) => row.id === "c" ? { ...row, status: "waiting" as const, updatedAt: NOW + 500 } : row) }));
      }
      return "present";
    });
    await controller.refresh(NOW);
    const before = observeAttentionDelivery(createAttentionDeliveryState([]), controller.snapshot().sessions, NOW).state;
    marks = true;
    await controller.refresh(NOW + 1_000);
    const rows = controller.snapshot().sessions;
    const child = childOf(rows);
    assert.deepEqual([child.status, child.context?.ticket?.id], ["waiting", "shop-001"], "the row changed under the refresh, which kept the rest of its context");
    assert.deepEqual([visibleAttention(child), runningQuestion(child)], [undefined, undefined]);
    assert.deepEqual(observeAttentionDelivery(before, rows, NOW + 1_000).fresh, []);
    assert.deepEqual([needsYouOwners(rows), buildInboxSnapshot(rows, NOW).requestCount, webParent(rows).hiddenChildRequests], [[], 0, 0]);
    // The next refresh applies the heartbeat again, and the row asks again.
    await controller.refresh(NOW + 2_000);
    assert.equal(runningQuestion(childOf(controller.snapshot().sessions))?.requestId, "r1");
    assert.doesNotMatch(await readFile(registryPath(), "utf8"), /Which provider/u);
  });
});

test("a subagent that ends while it asks keeps no question", async () => {
  await withTempHubDir("hub-question-end-", async () => {
    const sessions = [managedSession("p"), managedSession("c", { kind: "subagent", parentId: "p", status: "running", agentName: "scout-auth", taskPreview: "Map it" })];
    await writeJsonAtomic(registryPath(), { version: 1, sessions });
    await mkdir(dirname(heartbeatPath("c")), { recursive: true });
    await writeFile(heartbeatPath("c"), JSON.stringify({ managedSessionId: "c", kind: "subagent", parentId: "p", cwd: "/tmp/c", state: "running", stateSince: NOW, updatedAt: NOW, context: QUESTION }));
    const controller = new SessionsController({ version: 1, sessions }, async () => "present");
    await controller.refresh(NOW);
    assert.ok(runningQuestion(childOf(controller.snapshot().sessions)));
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((row) => row.id !== "c") }));
    await controller.refresh(NOW + 1_000);
    const rows = controller.snapshot().sessions;
    assert.equal(childOf(rows).ended?.how, "stopped");
    assert.equal(childOf(rows).context?.attention, undefined);
    assert.equal(webParent(rows).hiddenChildRequests, 0);
    assert.deepEqual(buildDashboardProjection({ sessions: rows, filter: "Which provider" }).visible, []);
  });
});

test("a ticket runner in the narrowest board column still says what it asks and which ticket it is", async () => {
  const parent = { status: "running" as const, workflow, orchestration: { ticketIds: ["connectors-003"] } };
  const beat = { context: QUESTION, model: { provider: "anthropic", id: "claude-opus-4-5" }, workflow: { ...workflow, ticketId: "connectors-003" } };
  const rows = (await observed(beat, { parent })).map((row) => row.id === "p" ? { ...row, ...parent } : row);
  const text = (width: number) => renderFleet(rows, { selectedId: "p", grouping: "stage", width, height: 40, now: NOW, ...EXPANDED }).lines.map(stripAnsi).join("\n");
  assert.match(text(46), /\? …-003 Auth · Whic…/u);
  assert.match(text(160), /\? ⊛ connectors-003 +EX Auth · Which provider\?/u);
  const fleet = renderFleet(rows, { selectedId: "p", width: 160, height: 40, now: NOW, ...EXPANDED });
  assert.match(rowLine(fleet, "c"), /\? ⊛ connectors-003/u);
});
