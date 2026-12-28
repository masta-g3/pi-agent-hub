import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession } from "../src/core/types.js";
import { stripAnsi } from "../src/tui/theme.js";
import { inboxDetail } from "../src/web/inbox.js";
import { managedSession } from "./helpers.js";
import { renderFleet } from "./tui-helpers.js";

const NOW = 1_000_000;
const agentCall = { current: { tool: "subagent", detail: "wait critic", at: NOW - 12_000 } };
const parent = (over: Partial<RuntimeSession> = {}) => managedSession("p", { title: "Checkout", status: "idle", lastActivityAt: NOW, ...over });
const kid = (id: string, over: Partial<RuntimeSession> = {}) => managedSession(id, { kind: "subagent", parentId: "p", status: "running", agentName: id, ...over });
const workflow = { version: 1 as const, updatedAt: 1, activeIndex: 1, steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "review", short: "RV", label: "Review" }], lens: { stages: [{ label: "Types", state: "done" as const }, { label: "Docs", state: "active" as const }] } };
const run = { orchestration: { ticketIds: ["shop-1"], goal: "Ship it" }, lens: { run: { label: "RUN", nodes: [{ label: "shop-1", state: "active" as const }] } } };
const draw = (sessions: RuntimeSession[], width = 160) => renderFleet(sessions, { selectedId: "p", now: NOW, height: 40, width });
const rows = (sessions: RuntimeSession[], width = 160) => { const layout = draw(sessions, width); return layout.lines.map(stripAnsi).map((line) => width >= 100 ? [...line].slice(0, layout.listWidth).join("") : line).join("\n"); };

test("the terminal row and card name whom an idle parent waits for, and show the wait call itself while its turn runs", () => {
  const critic = kid("critic", { lens: { doing: "Reading the diff" } });
  for (const status of ["idle", "waiting"] as const) {
    const sessions = [parent({ status }), critic];
    assert.match(rows(sessions), /WAITING +for critic · Reading/u, status);
    const card = draw(sessions).lines.map(stripAnsi).join("\n");
    assert.match(card, /NOW +Waiting for critic/u);
    assert.doesNotMatch(card, /waiting for the model|nothing reported yet/u);
  }
  const calls = [parent({ status: "running", activity: agentCall }), critic];
  assert.match(rows(calls), /DOING +subagent +wait critic/u);
  assert.match(draw(calls).lines.map(stripAnsi).join("\n"), /NOW +12s +subagent +wait critic/u);
  const three = rows([parent(), critic, kid("second"), kid("third")]);
  assert.match(three, /WAITING +for 3 subagents/u);
  for (const width of [30, 44, 60, 80, 100, 160, 220]) for (const line of draw([parent(), critic], width).lines) assert.ok(visibleWidth(line) <= width);
  assert.match(rows([parent(), critic], 44), /WAITING +for critic/u);
  // A helper that ends takes the state with it; the parent's own request wins.
  assert.doesNotMatch(rows([parent(), { ...critic, status: "idle" }]), /WAITING/u);
  const asks = rows([parent({ status: "waiting", context: { version: 1, updatedAt: 1, attention: { kind: "question", text: "Which one?", requestId: "r" } } }), critic]);
  assert.match(asks, /Which one\?/u);
  assert.doesNotMatch(asks, /WAITING/u);
  // A questionnaire the bridge holds is a request too, also before the producer says so.
  const held = renderFleet([parent(), critic], { selectedId: "p", now: NOW, height: 40, width: 160, selectedQuestion: { header: "Pick", question: "Which one?" } }).lines.map(stripAnsi).join("\n");
  assert.match(held, /ASKS +Pick/u);
  assert.doesNotMatch(held, /NOW +Waiting for/u);
});

test("a wait reads the same with a workflow step and with a declared run", () => {
  assert.match(rows([parent({ workflow }), kid("critic")]), /WAITING +for critic/u);
  assert.doesNotMatch(rows([parent({ workflow }), kid("critic")]), /Docs|REVIEW/u);
  const orch = rows([parent(run), kid("critic")]);
  assert.match(orch, /ORCH +Waiting for critic/u);
  assert.doesNotMatch(orch, /WAITING| of 1 done/u);
});

test("the web says the same, and the wait moves no row and asks for nothing", () => {
  const read = (...sessions: RuntimeSession[]) => inboxDetail(sessions, "p", NOW)!;
  const idle = read(parent(), kid("critic", { taskPreview: "Review it" }));
  assert.deepEqual([idle.session.line, idle.session.wait], [{ kind: "waiting", text: "for critic · Review it" }, { word: "Waiting for subagent", on: "critic" }]);
  assert.deepEqual(read(parent(), kid("a"), kid("b")).session.wait, { word: "Waiting for subagents", on: "2 subagents" });
  const calls = read(parent({ status: "running", activity: agentCall }), kid("a")).session;
  assert.deepEqual([calls.wait, calls.line], [undefined, { kind: "now", text: "subagent wait critic", tone: "live" }]);
  assert.equal(read(parent({ workflow }), kid("critic")).session.stepper, undefined, "the wait takes the nodes' place");
  assert.equal(read(parent({ workflow }), kid("critic")).session.step, "Review");
  const orch = read(parent(run), kid("critic")).session;
  assert.deepEqual([orch.stepper, orch.line, orch.runCount, orch.wait?.word], [undefined, { kind: "waiting", text: "for critic" }, undefined, "Waiting for subagent"]);
  assert.equal(read(parent(), kid("critic", { status: "idle" })).session.wait, undefined);
  assert.deepEqual([idle.session.attention, idle.session.unread], [undefined, read(parent()).session.unread]);
});
