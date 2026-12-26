import test from "node:test";
import assert from "node:assert/strict";
import { buildRenderModel } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { orderedSessions } from "../src/core/session-order.js";
import { observeAttentionDelivery, createAttentionDeliveryState } from "../src/app/attention-delivery.js";
import { isUnread, visibleAttention } from "../src/core/unread.js";
import { buildDashboardCommands } from "../src/tui/dashboard-commands.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import { webActions } from "../src/web/commands.js";
import { buildInboxSnapshot, inboxDetail } from "../src/web/inbox.js";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import type { RuntimeSession, TurnEnd } from "../src/core/types.js";

const NOW = 1_800_000_000_000;
const row = (id: string, extra: Partial<RuntimeSession> = {}): RuntimeSession => ({
  id, title: `Title ${id}`, cwd: `/repo/${id}`, group: "myapp", tmuxSession: id, status: "idle", piSessionId: `pi-${id}`,
  interaction: { version: 1, instanceId: "i" }, createdAt: 1, updatedAt: 1, lastActivityAt: NOW - 60_000, ...extra,
});
const FAILED: TurnEnd = { kind: "failed", reason: "Credit balance too low" };
const QUESTION: TurnEnd = { kind: "interrupted", what: "question", toolCallId: "q1", requestId: "r1" };
const TURN: TurnEnd = { kind: "interrupted", what: "turn" };
const request = (kind: "question" | "ready", requestId: string) => ({ version: 1 as const, updatedAt: 1, attention: { kind, requestId, text: "Older request" } });
const screen = (sessions: RuntimeSession[], width: number, grouping?: "stage") => renderSessions(buildRenderModel({ sessions, selectedId: sessions[0]!.id, width, height: 50, now: NOW, guidanceHidden: true, ...(grouping ? { grouping } : {}) }), darkTheme).lines.map(stripAnsi).join("\n");
const tierOf = (sessions: RuntimeSession[], id: string) => {
  const web = buildInboxSnapshot(sessions, NOW).tiers.find((tier) => tier.sessions.some((session) => session.id === id))?.tier;
  const model = buildRenderModel({ sessions, width: 120, now: NOW });
  const terminal = model.sections.find((section) => section.groups.some((group) => group.sessions.some((session) => session.id === id)))?.cockpitTier;
  assert.equal(web, terminal);
  return web;
};

test("a failed turn is in HEALTH with its reason on both surfaces, before an older request that its card keeps", () => {
  for (const status of ["idle", "waiting"] as const) assert.equal(tierOf([row("a", { status, turnEnd: FAILED })], "a"), "health");
  const asking = row("a", { turnEnd: FAILED, context: request("ready", "r0") });
  assert.equal(tierOf([asking], "a"), "health");
  for (const width of [60, 140]) assert.match(screen([asking], width), /Turn failed · Credit balance too low/, String(width));
  assert.match(screen([asking], 140), /RDY\s+Older request/);
  assert.match(screen([asking], 140, "stage"), /ERROR Turn failed/);
  const web = buildInboxSnapshot([asking], NOW).tiers[0]!.sessions[0]!;
  assert.deepEqual(web.line, { kind: "failed", text: "Credit balance too low", tone: "fault" });
  assert.equal(web.turnEnd, "failed");
  assert.equal(web.status, "idle");
  assert.equal(web.attention?.requestId, "r0");
  assert.equal(inboxDetail([asking], "a", NOW)!.card.error, "Credit balance too low");
  assert.match(screen([row("a", { turnEnd: { kind: "failed" } })], 140), /Turn failed · no reason given/);
});

test("failed turns order with errors, and a running session has no mark", () => {
  const sessions = [row("new", { status: "waiting", lastActivityAt: NOW }), row("failed", { turnEnd: FAILED, lastActivityAt: 1 })];
  assert.deepEqual(orderedSessions(sessions).map(({ id }) => id), ["failed", "new"]);
  assert.equal(tierOf([row("a", { status: "running", turnEnd: FAILED })], "a"), "active");
});

test("an interrupted session keeps its tier and says what was cut off", () => {
  for (const [turnEnd, text] of [[QUESTION, "question not answered"], [TURN, "turn did not finish"]] as const) {
    assert.equal(tierOf([row("a", { turnEnd })], "a"), "quiet");
    for (const width of [60, 140]) assert.match(screen([row("a", { turnEnd })], width), new RegExp(`Interrupted · ${text}`));
    assert.match(screen([row("a", { turnEnd })], 140, "stage"), new RegExp(`Interrupted · ${text}`));
    assert.deepEqual(buildInboxSnapshot([row("a", { turnEnd })], NOW).tiers[0]!.sessions[0]!.line, { kind: "interrupted", text });
  }
});

test("only the question that died with its Pi stops being a request; read state and notifications stay", () => {
  const dead = row("a", { turnEnd: QUESTION, context: request("question", "r1") });
  assert.equal(visibleAttention(dead), undefined);
  assert.equal(isUnread(dead), false);
  assert.equal(dead.dismissedRequestId, undefined);
  assert.equal(tierOf([dead], "a"), "quiet");
  assert.equal(visibleAttention({ ...dead, context: request("question", "r2") })?.requestId, "r2");
  assert.equal(tierOf([{ ...dead, context: request("ready", "r2") }], "a"), "needs-you");
  assert.equal(visibleAttention({ ...dead, turnEnd: TURN })?.requestId, "r1");
  const seen = createAttentionDeliveryState([{ ...dead, turnEnd: undefined }], NOW);
  assert.deepEqual(observeAttentionDelivery(seen, [dead], NOW + 1).fresh, []);
});

test("a marked session keeps every live action on both surfaces", () => {
  const plain = row("a");
  const actions = (session: RuntimeSession) => buildDashboardCommands({ sessions: [session], selectedId: "a", capabilities: { openSession: true, sendMessage: true, renameSession: true, forkSession: true, restart: true, acknowledge: true, deleteSession: true } })
    .filter((command) => command.targetSessionId === "a").map(({ id, enabled }) => [id, enabled]);
  const state: SessionInteractionState = { answerChannel: "rpiv-events", questionProtocol: true, pending: [], messageDelivery: "idle" };
  const web = (session: RuntimeSession) => webActions({ sessions: [session], session, state, shortcuts: [] });
  for (const turnEnd of [FAILED, QUESTION, TURN]) {
    const marked = row("a", { turnEnd });
    assert.deepEqual(interactionTarget(marked), interactionTarget(plain));
    assert.deepEqual(actions(marked), actions(plain));
    assert.deepEqual(web(marked), web(plain));
    assert.equal(buildInboxSnapshot([marked], NOW).tiers[0]!.sessions[0]!.canInteract, true);
  }
});
