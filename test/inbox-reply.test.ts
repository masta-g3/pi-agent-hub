import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { mkdtemp, rm } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { startSessionInteraction } from "../src/extension/session-interaction.js";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import { DELIVERY_UNCONFIRMED, requestSessionInteraction, type MessageDelivery, type SessionInteractionState } from "../src/core/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { dashboardFooter, dashboardHelpSections } from "../src/tui/dashboard-commands.js";
import { stripAnsi } from "../src/tui/theme.js";
import { tick } from "./helpers.js";

const session: RuntimeSession = { id: "s", title: "Dashboard UI polish", cwd: "/tmp/repo", group: "cards", tmuxSession: "s", status: "waiting", piSessionId: "pi-s", interaction: { version: 1, instanceId: "instance" }, createdAt: 1, updatedAt: 1 };
const type = (view: SessionsView, value: string) => { for (const char of value) view.handleInput(char); };
const text = (view: SessionsView, width = 80) => stripAnsi(view.render(width).join("\n"));
const SKILLS = ["plan-md", "execute", "review", "reflect", "commit", "write-pr"].map(name => ({ name, description: name === "reflect" ? `${name} skill ${"and more words ".repeat(9).trim()}` : `${name} skill` }));
const WORKFLOW = { steps: [["plan-md", "PL"], ["execute", "EX"], ["review", "RV"], ["reflect", "RF"], ["commit", "CM"]].map(([id, short]) => ({ id: id!, short: short! })), activeIndex: 2, currentStepComplete: true, updatedAt: 1 };
type LoadConversation = NonNullable<SessionsViewActions["loadConversation"]>;
/** A conversation in pages, newest first, on one branch; `hold` keeps reads open until `release()`. */
class History {
  branchId = "b1"; hold = false; reads: unknown[] = []; error?: string;
  private waiting: (() => void)[] = [];
  constructor(public pages: string[][]) {}
  release() { this.hold = false; for (const go of this.waiting.splice(0)) go(); }
  read: LoadConversation = async (_target, options) => {
    this.reads.push(options);
    if (this.hold) await new Promise<void>(resolve => this.waiting.push(resolve));
    if (this.error) throw new Error(this.error);
    const cursor = options && "before" in options ? options : undefined;
    if (cursor && cursor.branchId !== this.branchId) throw new Error("Conversation branch changed");
    const at = cursor ? Number(cursor.before) : 0;
    return { branchId: this.branchId, revision: "r", items: this.pages[at]!.map((text, index) => ({ id: `${at}-${index}`, role: "user" as const, text })), ...(at + 1 < this.pages.length ? { before: String(at + 1) } : {}) };
  };
}
const UP = "\u001b[A", DOWN = "\u001b[B";
/** The reply line with its caret. */
const line = (view: SessionsView, width = 120) => (/^.*█.*$/m.exec(text(view, width))?.[0] ?? "").replace(/^.*│/u, "").trim();
async function setup(options: { busy?: boolean; error?: string; ready?: boolean; host?: string; height?: number; skills?: boolean | typeof SKILLS; workflow?: boolean; reply?: false; history?: History } = {}) {
  const selected = structuredClone(session);
  if (options.workflow) selected.workflow = structuredClone(WORKFLOW);
  if (options.ready) selected.context = { version: 1, updatedAt: 1, attention: { kind: "ready", text: "Review the change", recommendation: "Run the checks", ...(options.reply === false ? {} : { reply: "Yes, run them." }), requestId: "r" } };
  const controller = new SessionsController({ version: 1, sessions: [selected] });
  const sent: { target: unknown; message: string; delivery: MessageDelivery }[] = [];
  const stops: unknown[] = [];
  let delivery: "idle" | "busy" = options.busy ? "busy" : "idle";
  let now = 1;
  let offline = false;
  const view = new SessionsView(controller, () => { throw new Error("global quit fired"); }, {
    terminalRows: () => options.height ?? 24, interactionTarget, now: () => now,
    loadInteractionState: async () => { if (offline) throw new Error("bridge is silent"); return { questionProtocol: true, pending: [], messageDelivery: delivery, ...(options.skills || options.workflow ? { skills: Array.isArray(options.skills) ? options.skills : SKILLS } : {}) }; },
    sendMessage: async (target, message, mode) => { sent.push({ target, message, delivery: mode }); if (options.error) throw new Error(options.error); },
    stopTurn: async (target) => { stops.push(target); },
    ...(options.history ? { loadConversation: options.history.read } : {}),
    ...(options.host?.startsWith("board") ? { initialViewState: { grouping: "stage" as const } } : {}),
    ...(options.host === "pin" || options.host === "follow" ? { sidePaneState: () => ({ slots: [session.id], capacity: 2, constrained: false, splitPercent: 50, following: options.host === "follow" }) } : {}),
  });
  view.render(80); await view.refreshInteraction();
  const poll = async (silent: boolean) => { offline = silent; now += 60_000; await view.refreshInteraction(); };
  return { view, controller, sent, stops, poll, busy: async () => { delivery = "busy"; now += 2000; await view.refreshInteraction(); } };
}

test("p opens the shared card editor; literal keys and paste submit to the exact idle parent", async () => {
  const { view, sent } = await setup();
  view.handleInput("p");
  assert.match(text(view), /REPLY · Dashboard UI polish · Send/);
  assert.match(text(view), /Enter Send.*Esc Keep draft/);
  assert.doesNotMatch(text(view), /Send to|Esc Cancel/);
  type(view, "qj:pS"); view.handleInput("\u001b[200~\nhello\tworld\u001b[201~");
  view.handleInput("\r"); await tick();
  assert.deepEqual(sent, [{ target: interactionTarget(session), message: "qj:pS\nhello\tworld", delivery: "send" }]);
  assert.match(text(view), /Accepted · Sent/);
  view.handleInput("p"); assert.doesNotMatch(text(view), /qj:pS/);
});

test("ready handoff context stays visible above the focused reply editor", async () => {
  const { view } = await setup({ ready: true });
  view.handleInput("p");
  const rendered = text(view, 80);
  assert.match(rendered, /→ Run the checks/);
  assert.match(rendered, /Reply: “Yes, run them\.”/);
  assert.match(rendered, /[^“]Yes, run them\.█/);
});

test("blank input stays focused; Esc preserves edited and intentionally empty drafts", async () => {
  const { view, sent } = await setup({ ready: true });
  view.handleInput("p"); assert.match(text(view), /Yes, run them\.█/); assert.equal(sent.length, 0);
  view.handleInput("\u0015"); view.handleInput("\r"); assert.match(text(view), /message is required/);
  view.handleInput("\u001b"); view.handleInput("p"); assert.doesNotMatch(text(view), /them\.█/);
  type(view, "draft"); view.handleInput("\u001b"); view.handleInput("p"); assert.match(text(view), /draft█/);
  assert.equal(sent.length, 0);
});

test("ready prefill sends only on Enter and accepted draft is cleared without a second prefill", async () => {
  const { view, sent } = await setup({ ready: true });
  view.handleInput("p"); assert.equal(sent.length, 0);
  view.handleInput("\r"); await tick(); assert.equal(sent[0]?.message, "Yes, run them.");
  view.handleInput("p"); assert.doesNotMatch(text(view), /them\.█/);
});

test("without a suggested reply the editor starts empty and the recommendation stays on the card", async () => {
  const { view, sent } = await setup({ ready: true, reply: false });
  view.handleInput("p");
  assert.match(text(view), /→ Run the checks/);
  assert.doesNotMatch(text(view), /Go ahead|Reply:|checks█/);
  view.handleInput("\r"); assert.match(text(view), /message is required/); assert.equal(sent.length, 0);
});

test("an untouched suggested reply follows its request, open or closed; edited text stays", async () => {
  const { view, controller, sent } = await setup({ ready: true });
  const ask = (requestId?: string, reply?: string) => {
    controller.snapshot().sessions[0]!.context = { version: 1, updatedAt: 2, ...(requestId ? { attention: { kind: "blocked" as const, text: `Request ${requestId}`, requestId, ...(reply ? { reply } : {}) } } : {}) };
  };
  view.handleInput("p"); assert.match(text(view), /them\.█/);
  // Open: the next request replaces it, one without a reply removes it.
  ask("r2", "Use the new token."); assert.match(text(view), /token\.█/);
  ask("r3"); assert.doesNotMatch(text(view), /token|them/);
  // Closed: the next opening starts with the current request's reply, and none when the request is gone.
  ask("r4", "Try again."); view.handleInput("\u001b"); ask("r5", "Skip it."); view.handleInput("p"); assert.match(text(view), /Skip it\.█/);
  view.handleInput("\u001b"); ask(); view.handleInput("p"); assert.doesNotMatch(text(view), /Skip it/);
  // Edited text stays through a new request; clearing it does not bring that request's reply in.
  ask("r6", "Go on."); assert.match(text(view), /Go on\.█/);
  type(view, " Then stop."); ask("r7", "No."); assert.match(text(view), /Go on\. Then stop\.█/);
  view.handleInput("\u0015"); assert.doesNotMatch(text(view), /No\.█|Go on/);
  // A box the user left empty holds nothing to keep.
  ask("r8", "Yes to that."); assert.match(text(view), /Yes to that\.█/);
  view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "Yes to that.");
});

test("a reply after a failed turn starts empty: the older request's suggestion answers something else", async () => {
  const { view, controller, sent } = await setup({ ready: true });
  view.handleInput("p"); assert.match(text(view), /them\.█/);
  const row = controller.snapshot().sessions[0]! as RuntimeSession;
  row.turnEnd = { kind: "failed", reason: "Overloaded" };
  view.handleInput("\r"); await tick();
  assert.equal(sent.length, 0);
  assert.doesNotMatch(text(view), /them\.█/);
  type(view, "try again"); view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "try again");
});

const suggest = (controller: SessionsController, requestId: string, reply: string) => {
  controller.snapshot().sessions[0]!.context = { version: 1, updatedAt: 2, attention: { kind: "ready", text: `Request ${requestId}`, requestId, reply } };
};

test("Enter never answers a new request with the reply suggested for the one before it", async () => {
  const { view, controller, sent } = await setup({ ready: true });
  view.handleInput("p"); assert.match(text(view), /them\.█/);
  suggest(controller, "r2", "Delete it.");
  view.handleInput("\r"); await tick();
  assert.equal(sent.length, 0);
  assert.match(text(view, 120), /Request changed/); assert.match(text(view), /Delete it\.█/);
  // The same words for another request are still another answer.
  suggest(controller, "r3", "Delete it.");
  view.handleInput("\r"); await tick(); assert.equal(sent.length, 0);
  text(view); view.handleInput("\r"); await tick(); assert.equal(sent[0]?.message, "Delete it.");
});

test("a refused suggested reply stays while the agent works", async () => {
  const { view, controller } = await setup({ ready: true, error: "Pi started working; choose Steer now or Queue for later" });
  view.handleInput("p"); text(view); view.handleInput("\r"); await tick();
  controller.snapshot().sessions[0]!.status = "running";
  assert.match(text(view), /them\.█/);
});

test("a request that arrives while the bridge is silent does not hide the workflow steps", async () => {
  const { view, controller, poll } = await setup({ workflow: true, ready: true });
  view.handleInput("p"); assert.match(text(view, 120), /\[reflect\]/);
  await poll(true); suggest(controller, "r2", "Go on."); text(view, 120);
  await poll(false); assert.match(text(view, 120), /\[reflect\]/);
});

test("Enter while the bridge is silent does not keep the old suggested reply for the next request", async () => {
  const { view, controller, sent, poll } = await setup({ ready: true });
  view.handleInput("p"); await poll(true); suggest(controller, "r2", "Go on.");
  view.handleInput("\r"); await tick(); assert.equal(sent.length, 0);
  await poll(false); assert.match(text(view), /Go on\.█/);
});

test("workflow steps that load after the suggested reply take its place; edited text stays", async () => {
  for (const edited of [false, true]) {
    const { view, controller } = await setup({ skills: true, ready: true });
    view.handleInput("p"); if (edited) type(view, " Now.");
    controller.snapshot().sessions[0]!.workflow = structuredClone(WORKFLOW);
    if (edited) assert.match(text(view, 120), /them\. Now\.█/);
    else assert.match(text(view, 120), /\[reflect\]/);
  }
});

test("a sent or cleared suggested reply does not return when the workflow steps go", async () => {
  for (const send of [true, false]) {
    const { view, controller } = await setup({ skills: true, ready: true });
    view.handleInput("p"); view.handleInput(send ? "\r" : "\u0015"); await tick(); text(view); if (!send) view.handleInput("\u001b");
    const row = controller.snapshot().sessions[0]!;
    row.workflow = structuredClone(WORKFLOW); view.handleInput("p"); assert.match(text(view, 120), /\[reflect\]/);
    row.workflow = undefined; assert.doesNotMatch(text(view, 120), /them\.█/);
  }
});

for (const queue of [false, true]) test(`busy reply ${queue ? "queues" : "steers"} literal text`, async () => {
  const { view, sent } = await setup({ busy: true });
  view.handleInput("p"); type(view, "/template literal");
  assert.match(text(view), /Use before the next model call, after current tools/);
  if (queue) { view.handleInput("\t"); view.handleInput("\u001b[C"); view.handleInput("x"); }
  assert.match(text(view), queue ? /Queue for later/ : /Steer now/);
  view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.delivery, queue ? "followUp" : "steer"); assert.equal(sent[0]?.message, "/template literal");
  assert.match(text(view), queue ? /Accepted · Queued/ : /Accepted · Steer requested/);
});

test("idle to busy rejects without a send, keeps draft, and requires an explicit resubmit", async () => {
  const { view, sent, busy } = await setup(); view.handleInput("p"); type(view, "keep me"); await busy();
  view.handleInput("\r"); await tick();
  assert.equal(sent.length, 0);
  assert.match(text(view, 130), /Rejected · Pi started working; choose Steer now or Queue for later/);
  assert.match(text(view), /keep me█/);
  view.handleInput("\t"); view.handleInput("\u001b[C"); view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.delivery, "followUp");
});

for (const field of ["instanceId", "piSessionId"] as const) test(`${field} replacement keeps the draft on the card, never in the new editor`, async () => {
  const { view, controller, sent } = await setup(); view.handleInput("p"); type(view, "private draft"); view.handleInput("\u001b");
  const row = controller.snapshot().sessions[0]!;
  if (field === "instanceId") row.interaction = { version: 1, instanceId: "replacement" }; else row.piSessionId = "replacement";
  text(view); await view.refreshInteraction(); view.handleInput("p");
  const shown = text(view);
  assert.doesNotMatch(shown.slice(shown.indexOf("REPLY")), /private draft/, "never in the new editor"); assert.match(shown, /KEPT +Reply · private draft/); assert.equal(sent.length, 0);
});

test("drafts never move to another selected parent and restore only on the original target", async () => {
  const { view, controller, sent } = await setup(); view.handleInput("p"); type(view, "original draft");
  const other = { ...session, id: "other", title: "Other", piSessionId: "other-pi" };
  controller.snapshot().registry.sessions.push(other);
  controller.selectSession("other"); text(view); await view.refreshInteraction(); view.handleInput("p");
  assert.doesNotMatch(text(view), /original draft/); view.handleInput("\u001b");
  controller.selectSession("s"); await view.refreshInteraction(); view.handleInput("p"); assert.match(text(view), /original draft█/); assert.equal(sent.length, 0);
});

for (const host of ["fleet", "board-wide", "board-phone", "pin", "follow"]) test(`p uses the shared panel in ${host}`, async () => {
  const { view } = await setup({ host }); view.handleInput("p");
  assert.match(text(view, host === "board-phone" ? 60 : 160), /REPLY/);
  type(view, "local"); assert.match(text(view, host === "board-phone" ? 60 : 160), /local█/);
});

for (const width of [80, 60, 30]) for (const busy of [false, true]) test(`reply fits ${width} columns (${busy ? "busy" : "idle"}) with a wrapped input`, async () => {
  const { view } = await setup({ busy, height: 24 }); view.handleInput("p"); type(view, "界".repeat(100));
  const rows = view.render(width); const rendered = stripAnsi(rows.join("\n"));
  assert.match(rendered, /REPLY/); assert.match(rendered, /界█/); assert.match(rendered, /Enter (Send|Steer)/);
  assert.ok(rows.length <= 24); for (const row of rows) assert.ok(visibleWidth(row) <= width, row);
  assert.equal(rendered.split("\n").filter(line => line.includes("界")).length, Math.min(10, Math.ceil(200 / (width - 1 - (rendered.split("\n").find(line => line.includes("界"))!.search("界"))))));
});

for (const width of [30, 59, 60, 80]) for (const busy of [false, true]) test(`reply header preserves identity once at ${width} columns (${busy ? "busy" : "idle"})`, async () => {
  const { view } = await setup({ busy }); view.handleInput("p");
  const rendered = text(view, width);
  const header = rendered.split("\n").find(line => line.includes("REPLY"))!;
  assert.match(header, width < 60 ? new RegExp(`REPLY · ${busy ? "Steer now" : "Send"}`) : new RegExp(`REPLY · Dashboard UI polish · ${busy ? "Steer now" : "Send"}`));
  if (width < 60) assert.doesNotMatch(header, /Dashboard UI polish/);
});

test("30-column busy controls use the deck's complete reserved key rows, including after scrolling", async () => {
  const { view } = await setup({ busy: true, height: 12 }); view.handleInput("p");
  type(view, "local draft");
  const keys = ["Tab Delivery", "←/→ Steer/Queue", "Enter Steer now", "Esc Keep draft"];
  // Card rows carry the selection stripe; compare the text inside it.
  const rows = () => view.render(30).map(stripAnsi).map(line => line.replace(/^▌/u, "").trim());
  assert.ok(rows().includes("REPLY · Steer now"));
  for (const key of keys) assert.ok(rows().includes(key), key);
  view.handleInput("\u001b[6~");
  for (const key of keys) assert.ok(rows().includes(key), key);
  view.handleInput("\t"); view.handleInput("\u001b[C");
  assert.ok(rows().includes("REPLY · Queue for later"));
  assert.ok(rows().includes("Enter Queue for later"));
});

test("30-column fleet reply reserves its retained receipt ahead of optional card context", async () => {
  const { view, controller } = await setup({ busy: true, ready: true, error: DELIVERY_UNCONFIRMED, height: 12 });
  controller.snapshot().sessions[0]!.context!.ticket = { id: "cards-004", subtitle: "A long task subtitle that competes with the retained delivery receipt" };
  view.handleInput("p"); type(view, "keep this"); view.handleInput("\r"); await tick();
  const rendered = text(view, 30);
  assert.match(rendered, /Delivery unknown · Check Pi/);
  assert.match(rendered, /Enter Steer now/);
});

for (const [error, expected] of [["Producer refused", /Rejected · Producer refused/], [DELIVERY_UNCONFIRMED, /Delivery unknown · Check Pi before retrying/]] as const) test(`reply retains draft and receipt: ${error}`, async () => {
  const { view } = await setup({ error }); view.handleInput("p"); type(view, "keep this"); view.handleInput("\r"); await tick();
  assert.match(text(view, 120), expected); assert.match(text(view), /keep this█/);
  view.handleInput("\u001b"); assert.match(text(view, 120), expected); view.handleInput("p"); assert.match(text(view), /keep this█/);
});

for (const host of ["fleet", "board-wide", "board-phone", "pin", "follow"]) test(`reply uses the shared receipt without a second panel-owned copy in ${host}`, async () => {
  const { view } = await setup({ host, error: "Producer refused" });
  view.handleInput("p"); type(view, "keep this"); view.handleInput("\r"); await tick();
  const rendered = text(view, host === "board-phone" || host === "fleet" ? 60 : 160);
  const receipts = rendered.match(/Rejected · Producer refused/g) ?? [];
  // The fleet keeps the row's receipt beside the card's single shared one; a board card keeps its live status.
  assert.equal(receipts.length, host === "fleet" ? 2 : 1, "one receipt per surface");
});

for (const width of [160, 120, 80, 60, 30]) test(`footer puts Reply after Next at ${width}`, () => {
  assert.match(dashboardFooter(width), width === 30 ? /^\] Next · p Reply · : Actions/ : /^\] Next request · p Reply · : All actions/);
});

test("card replies reach the real guarded socket: idle expands, busy stays literal, and an unobserved busy race rejects", async () => {
  const dir = await mkdtemp("/tmp/inbox-reply.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const events = new EventEmitter();
  let idle = true;
  const nativeDraft = "Untouched Pi editor draft";
  const received: unknown[] = [];
  const server = await startSessionInteraction({ managedId: session.id, piSessionId: session.piSessionId!, env,
    events: { on: (name, fn) => { events.on(name, fn); return () => { events.off(name, fn); }; }, emit: (name, value) => { events.emit(name, value); } },
    getPiSessionId: () => session.piSessionId!, getBranch: () => [], isIdle: () => idle, hasPendingMessages: () => false,
    abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {},
    getEditorText: () => nativeDraft, setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [],
    sendUserMessage: (message, options) => { received.push({ message, options }); },
  });
  try {
    const live: RuntimeSession = { ...session, interaction: { version: 1, instanceId: server.target.instanceId } };
    const controller = new SessionsController({ version: 1, sessions: [live] });
    let now = 1;
    let completed: Promise<void> | undefined;
    const view = new SessionsView(controller, () => {}, { terminalRows: () => 24, interactionTarget, now: () => now,
      loadInteractionState: async target => await requestSessionInteraction({ ...target, version: 1, id: crypto.randomUUID(), kind: "state" }, env) as SessionInteractionState,
      sendMessage: (target, message, delivery) => {
        completed = requestSessionInteraction({ ...target, version: 1, id: crypto.randomUUID(), kind: "send-message", text: message, delivery }, env).then(() => {});
        return completed;
      },
    });
    view.render(80); await view.refreshInteraction(); view.handleInput("p"); type(view, "/template idle"); view.handleInput("\r"); await completed; await tick();
    assert.match(text(view), /Accepted · Sent/);
    view.handleInput("p"); type(view, "/template busy"); idle = false; view.handleInput("\r");
    await assert.rejects(completed!, /Pi started working; choose Steer now or Queue for later/); await tick();
    assert.match(text(view, 120), /Rejected · Pi started working/);
    view.handleInput("\t"); view.handleInput("\u001b[C"); view.handleInput("\r"); await completed; await tick();
    text(view); now += 2000; await view.refreshInteraction(); view.handleInput("p"); type(view, "/template steer"); view.handleInput("\r"); await completed; await tick();
    assert.deepEqual(received, [
      { message: "/template idle", options: { deliverAs: "steer", expandPromptTemplates: true } },
      { message: "/template busy", options: { deliverAs: "followUp", expandPromptTemplates: false } },
      { message: "/template steer", options: { deliverAs: "steer", expandPromptTemplates: false } },
    ]);
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

test("/ in Reply lists the session's loaded skills; arrows choose, Tab completes, and Enter sends Pi's skill command", async () => {
  const { view, sent } = await setup({ skills: true });
  view.handleInput("p"); type(view, "/re");
  const listed = text(view, 120);
  assert.match(listed, /▌\/review  review skill/);
  assert.match(listed, /\/reflect  reflect skill and more/);
  assert.doesNotMatch(listed, /\/commit/);
  assert.match(listed, /↑↓ Choose +Tab Complete/);
  view.handleInput("\u001b[B"); view.handleInput("\t");
  assert.match(text(view), /\/reflect █/);
  assert.doesNotMatch(text(view), /reflect skill/);
  type(view, "only docs"); view.handleInput("\r"); await tick(); text(view);
  assert.equal(sent[0]?.message, "/skill:reflect only docs");
  // Enter on an open list completes rather than sending a half-typed name.
  view.handleInput("p"); type(view, "/com"); view.handleInput("\r");
  assert.equal(sent.length, 1); assert.match(text(view), /\/commit █/);
});

test("long skill descriptions stay on one row each, cut to the panel width, below the card's own rows", async () => {
  // A ready handoff adds card rows above the reply, shifting the panel body.
  const { view } = await setup({ skills: true, ready: true });
  view.handleInput("p"); view.handleInput("\u0015"); type(view, "/re");
  const rows = text(view, 120).split("\n");
  // A wrapped description would put its later words on rows of their own.
  assert.equal(rows.filter(row => /more words/.test(row)).length, 1);
  assert.ok(rows.find(row => /\/reflect/.test(row))?.includes("…"));
});

test("a typed /name for a loaded skill steers as the skill; other slash text is unchanged", async () => {
  const { view, sent } = await setup({ skills: true, busy: true });
  view.handleInput("p"); type(view, "/review now"); view.handleInput("\r"); await tick(); text(view);
  view.handleInput("p"); type(view, "/template x"); view.handleInput("\r"); await tick();
  assert.deepEqual(sent.map(item => [item.message, item.delivery]), [["/skill:review now", "steer"], ["/template x", "steer"]]);
});

test("workflow steps show as chips with the next step picked; arrows move it and Enter sends it", async () => {
  const { view, sent } = await setup({ workflow: true });
  view.handleInput("p");
  assert.match(text(view, 120), /plan-md execute review \[reflect\] commit/);
  assert.match(text(view, 120), /Enter Send \/reflect +←\/→ Step +Esc Keep draft/);
  view.handleInput("\u001b[D"); assert.match(text(view, 120), /execute \[review\] reflect/);
  view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "/skill:review");
  // After a send, the pick returns to the workflow's next step.
  text(view); view.handleInput("p"); assert.match(text(view, 120), /\[reflect\]/);
  type(view, "x"); assert.doesNotMatch(text(view, 120), /\[reflect\]/);
  // With text typed, the arrows edit the input again.
  view.handleInput("\u001b[D"); assert.match(text(view, 120), /█x/);
});

test("a ready handoff with workflow chips starts empty so Enter sends the next step", async () => {
  const { view, sent } = await setup({ workflow: true, ready: true });
  view.handleInput("p");
  assert.match(text(view, 120), /→ Run the checks/);
  assert.match(text(view, 120), /Reply: “Yes, run them\.”/);
  assert.match(text(view, 120), /\[reflect\]/);
  assert.doesNotMatch(text(view, 120), /them\.█/);
  view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "/skill:reflect");
});

test("narrow busy chips advertise the step keys, not Steer/Queue arrows", async () => {
  const { view, sent } = await setup({ workflow: true, busy: true });
  view.handleInput("p");
  const rendered = text(view, 30);
  assert.match(rendered, /Enter Steer \/reflect/);
  assert.match(rendered, /←\/→ Step/);
  assert.doesNotMatch(rendered, /Steer\/Queue/);
  view.handleInput("\u001b[C"); view.handleInput("\r"); await tick();
  assert.deepEqual(sent.map(item => [item.message, item.delivery]), [["/skill:commit", "steer"]]);
});

test("busy delivery focus keeps the arrows for Steer and Queue, and the pick stays", async () => {
  const { view, sent } = await setup({ workflow: true, busy: true });
  view.handleInput("p"); assert.match(text(view, 120), /\[reflect\]/);
  view.handleInput("\t"); view.handleInput("\u001b[C");
  assert.match(text(view, 120), /Queue for later/);
  view.handleInput("\t"); assert.match(text(view, 120), /\[reflect\]/);
  view.handleInput("\r"); await tick();
  assert.deepEqual(sent.map(item => [item.message, item.delivery]), [["/skill:reflect", "followUp"]]);
});

test("a long skill list shows six rows that scroll with the pick, and says where the pick is", async () => {
  const { view } = await setup({ skills: Array.from({ length: 20 }, (_, index) => ({ name: `skill-${index + 1}`, description: "" })) });
  const shown = () => text(view, 120).match(/\/skill-\d+/gu);
  view.handleInput("p"); type(view, "/");
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6].map(n => `/skill-${n}`));
  assert.match(text(view, 120), /Send · 1\/20/);
  view.handleInput(UP);
  assert.deepEqual(shown(), [15, 16, 17, 18, 19, 20].map(n => `/skill-${n}`));
  assert.match(text(view, 120), /Send · 20\/20/);
  view.handleInput("\t");
  assert.match(line(view), /\/skill-20/);
});

test("without a workflow or loaded skills there are no chips", async () => {
  for (const options of [{ skills: true }, {}]) {
    const { view } = await setup(options); view.handleInput("p");
    assert.doesNotMatch(text(view, 120), /\[|Step/);
    type(view, "/re"); if (!options.skills) assert.doesNotMatch(text(view, 120), /Choose/);
  }
});

for (const width of [160, 80, 60, 30]) for (const busy of [false, true]) test(`skill chips and completions fit ${width} columns (${busy ? "busy" : "idle"})`, async () => {
  const { view } = await setup({ workflow: true, busy, height: 24 }); view.handleInput("p");
  for (const rows of [view.render(width), (type(view, "/"), view.render(width))]) {
    const rendered = stripAnsi(rows.join("\n"));
    assert.ok(rows.length <= 24); for (const row of rows) assert.ok(visibleWidth(row) <= width, row);
    assert.match(rendered, /REPLY/);
    if (busy && width >= 60) assert.match(rendered, /Delivery/);
  }
  view.handleInput("\u0015");
  assert.match(text(view, width), /reflect/);
});

test("> sends the next step's skill once the step is complete; card, palette and Help name it", async () => {
  const { view, sent } = await setup({ workflow: true });
  assert.match(text(view, 120), /> Next: \/reflect/);
  view.handleInput(">"); await tick();
  assert.deepEqual(sent.map(item => [item.message, item.delivery]), [["/skill:reflect", "send"]]);
  assert.match(text(view, 120), /Accepted · Sent \/reflect/);
  const help = dashboardHelpSections().flatMap(section => section.commands).find(command => command.displayKey === ">");
  assert.equal(help?.label, "Next skill");
});

for (const [name, change, reason] of [
  ["busy", { busy: true }, /Pi is busy; reply with Steer or Queue instead/],
  ["incomplete", { incomplete: true }, /current workflow step is not complete/],
  ["no workflow", { skills: true }, /no workflow step to continue/],
  ["not a loaded skill", { missing: true }, /next workflow step is not a skill loaded in this session/],
] as const) test(`> explains why it cannot send: ${name}`, async () => {
  const { view, sent, controller } = await setup({ workflow: !("skills" in change), skills: true, busy: "busy" in change });
  const row = controller.snapshot().sessions[0]!;
  if ("incomplete" in change) row.workflow!.currentStepComplete = false;
  if ("missing" in change) row.workflow!.steps[3] = { id: "polish", short: "PO" };
  view.handleInput(">"); await tick();
  assert.equal(sent.length, 0);
  assert.match(text(view, 160), reason);
  assert.doesNotMatch(text(view, 160), /Next: \//);
});

// "compact" lists Fork and compact first, so Compact is one row down.
// Ranking puts the exact label first, so Enter runs it without moving the cursor.
const palette = (view: SessionsView, query: string) => { view.handleInput(":"); type(view, query); view.handleInput("\r"); };

test("Stop turn from the palette stops the exact busy parent once; the card lists it after Reply", async () => {
  const { view, sent, stops, controller } = await setup({ busy: true });
  controller.snapshot().sessions[0]!.status = "running";
  assert.match(text(view, 120), /p Reply\s+Stop\u00a0turn\s/);
  palette(view, "stop turn"); await tick();
  assert.deepEqual(stops, [interactionTarget(session)]);
  assert.equal(sent.length, 0);
  assert.match(text(view, 120), /Accepted · Stop requested/);
});

test("Compact from the palette sends /compact once to the exact idle parent", async () => {
  const { view, sent, stops } = await setup();
  palette(view, "compact"); await tick();
  assert.deepEqual(sent, [{ target: interactionTarget(session), message: "/compact", delivery: "send" }]);
  assert.equal(stops.length, 0);
  assert.match(text(view, 120), /Accepted · Compact/);
});

test("a refused Compact shows Pi's reason as Rejected", async () => {
  const { view, sent } = await setup({ error: "Nothing to compact" });
  palette(view, "compact"); await tick();
  assert.equal(sent.length, 1);
  assert.match(text(view, 120), /Rejected · Nothing to compact/);
});

for (const [name, busy, query, reason] of [
  ["Stop turn while idle", false, "stop turn", /Pi is not working/],
  ["Compact while busy", true, "compact", /Pi is busy/],
] as const) test(`${name} shows the reason and writes nothing`, async () => {
  const { view, sent, stops } = await setup({ busy });
  palette(view, query); await tick();
  assert.match(text(view, 160), reason);
  assert.equal(sent.length + stops.length, 0);
});

test("the keyless Stop turn keycap is width-safe and a click on it stops the exact parent", async () => {
  for (const width of [30, 60, 80, 120, 160]) {
    const { view, stops, controller } = await setup({ busy: true });
    controller.snapshot().sessions[0]!.status = "running";
    const lines = view.render(width);
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    const row = lines.findIndex(line => stripAnsi(line).includes("Stop\u00a0turn"));
    if (row < 0) continue; // Narrow cards drop keys from the right; the palette still lists it.
    const x = stripAnsi(lines[row]!).indexOf("Stop\u00a0turn");
    view.handleInput(`\u001b[<0;${x + 1};${row + 1}M`); view.handleInput(`\u001b[<0;${x + 1};${row + 1}m`); await tick();
    assert.deepEqual(stops, [interactionTarget(session)], `${width}`);
  }
});

test("a Stop turn chosen before Pi restarted writes nothing to the new bridge", async () => {
  const { view, stops, controller } = await setup({ busy: true });
  view.handleInput(":"); type(view, "stop turn");
  controller.snapshot().sessions[0]!.interaction = { version: 1, instanceId: "replacement" };
  await view.refreshInteraction();
  view.handleInput("\r"); await tick();
  assert.equal(stops.length, 0);
});

const PASTE = "Check these two:\n- cart.ts\n\n  - total.ts";
const paste = (view: SessionsView, value: string) => view.handleInput(`\u001b[200~${value}\u001b[201~`);
const CTRL_J = "\n";

for (const [name, keys, delivery] of [["send", [], "send"], ["steer", [], "steer"], ["queue", ["\t", "\u001b[C", "\t"], "followUp"]] as const) test(`a pasted reply shows its lines and reaches Pi with them: ${name}`, async () => {
  const { view, sent } = await setup({ busy: name !== "send" });
  view.handleInput("p"); paste(view, PASTE); view.handleInput(CTRL_J); type(view, "Thanks");
  const shown = view.render(120).map(line => stripAnsi(line).split("│").at(-1)!.replace(/^▌/u, "").trimEnd());
  const at = shown.findIndex(line => line.includes("Check these two:"));
  const indent = shown[at]!.indexOf("Check");
  assert.deepEqual(shown.slice(at, at + 5).map(line => line.slice(indent)), [...PASTE.split("\n"), "Thanks█"]);
  assert.equal(sent.length, 0);
  for (const key of keys) view.handleInput(key);
  view.handleInput("\r"); await tick();
  assert.deepEqual(sent.map(item => [item.message, item.delivery]), [[`${PASTE}\nThanks`, delivery]]);
});

test("Ctrl+J never sends, picks or opens: with chips, the skill list, delivery and a panel too short to draw", async () => {
  const chips = await setup({ workflow: true, busy: true });
  chips.view.handleInput("p"); chips.view.handleInput(CTRL_J); type(chips.view, "x"); chips.view.render(120);
  chips.view.handleInput("\u0015"); type(chips.view, "/re"); chips.view.handleInput(CTRL_J);
  assert.doesNotMatch(text(chips.view, 120), /Tab Complete/);
  chips.view.handleInput("\t"); chips.view.handleInput(CTRL_J); type(chips.view, "z"); chips.view.handleInput("\t");
  chips.view.handleInput("\r"); await tick();
  assert.deepEqual(chips.sent.map(item => item.message), ["/re\n"], "the delivery choice takes no text");
  const short = await setup({ height: 5 });
  short.view.handleInput("p"); type(short.view, "tight"); assert.match(text(short.view), /tight█/, "the input goes before its heading"); short.view.handleInput("\u0015"); short.view.handleInput("\u001b");
  const tiny = await setup({ height: 3 });
  tiny.view.handleInput("p"); type(tiny.view, "keep"); assert.match(text(tiny.view), /Enter Open in Pi/);
  // Opening Pi would throw here: this view has no such action.
  tiny.view.handleInput(CTRL_J);
  assert.match(text(tiny.view), /Enter Open in Pi/); assert.equal(tiny.sent.length, 0);
});

test("a skill keeps its words on later lines", async () => {
  const { view, sent } = await setup({ skills: true });
  view.handleInput("p"); paste(view, "/review\nthe card\nthe rows"); view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "/skill:review\nthe card\nthe rows");
});

for (const width of [30, 60, 120]) for (const height of [12, 24]) for (const busy of [false, true]) test(`a 30-line reply keeps its cursor and keys in view at ${width}x${height} (${busy ? "busy" : "idle"})`, async () => {
  const { view } = await setup({ busy, height, ready: true });
  view.handleInput("p"); view.handleInput("\u0015"); paste(view, Array.from({ length: 30 }, (_, index) => `row${index + 1}`).join("\n"));
  for (const [keys, shown] of [["", "row30█"], [UP.repeat(1), "row29█"]] as const) {
    if (keys) view.handleInput(keys);
    const rows = view.render(width);
    assert.ok(rows.length <= height); for (const row of rows) assert.ok(visibleWidth(row) <= width, row);
    const rendered = stripAnsi(rows.join("\n"));
    assert.ok(rendered.includes(shown), `${shown}\n${rendered}`); assert.match(rendered, /REPLY/); assert.match(rendered, /Enter (Send|Steer)/); assert.match(rendered, /Esc Keep draft/);
  }
  for (let index = 0; index < 28; index += 1) view.handleInput(UP);
  assert.match(text(view, width), /row1█/);
});

test("Up and Down move by the rows on screen, and a recalled message keeps its lines", async () => {
  const history = new History([["  First\n  second"]]);
  const { view, sent } = await setup({ history });
  view.handleInput("p"); paste(view, "one\ntwo"); text(view, 120);
  view.handleInput(UP); assert.match(line(view), /^one█$/);
  view.handleInput(DOWN); assert.match(line(view), /^two█$/);
  view.handleInput(UP); view.handleInput(UP); await tick(); assert.equal(history.reads.length, 0); assert.match(line(view), /^█one$/);
  view.handleInput(UP); await tick(); assert.match(line(view), /^█ {2}First$/);
  assert.match(text(view, 120), /First\s*\n.* {2}second/);
  view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "  First\n  second");
  // A row on screen, not a line: a long line wraps.
  const long = await setup({ history: new History([["Earlier"]]) });
  long.view.handleInput("p"); type(long.view, "word ".repeat(60)); long.view.render(80);
  long.view.handleInput(UP); await tick(); assert.doesNotMatch(text(long.view), /Earlier|█word/);
});

test("Up in Reply brings back earlier messages, page by page, and Down returns to the exact draft", async () => {
  const history = new History([["Fix the login", "Run\n  the suite"], ["The first"]]);
  const { view, sent } = await setup({ history });
  view.handleInput("p"); type(view, "half ");
  view.handleInput(UP); await tick();
  assert.match(line(view), /█half/, "away from the start, Up goes there first"); assert.equal(history.reads.length, 0);
  view.handleInput(UP); await tick(); assert.match(line(view), /█Run$/);
  assert.equal(history.reads.length, 1);
  view.handleInput(UP); await tick(); assert.match(line(view), /█Fix the login$/);
  view.handleInput(UP); await tick(); assert.match(line(view), /█The first$/);
  assert.deepEqual(history.reads, [undefined, { before: "1", branchId: "b1" }]);
  view.handleInput(UP); await tick(); assert.match(line(view), /█The first$/);
  view.handleInput(DOWN); assert.match(line(view), /Fix the login█$/);
  view.handleInput(DOWN); view.handleInput(DOWN); type(view, "a ");
  assert.match(line(view), /a █half/);
  // An edited recall is the draft; closing Reply on an unedited one keeps the user's own.
  view.handleInput(UP); view.handleInput(UP); await tick(); view.handleInput("\u001b"); view.handleInput("p");
  assert.match(line(view), /█a half/);
  view.handleInput(UP); await tick(); type(view, "Now "); view.handleInput(DOWN);
  assert.match(line(view), /th█e suite$/);
  assert.equal(sent.length, 0);
});

test("a recalled message sends as shown and leaves the draft for the next reply; a refused one stays", async () => {
  const options = { history: new History([["Run it again"]]), error: "Not now" as string | undefined };
  const { view, sent } = await setup(options);
  view.handleInput("p"); type(view, "half"); view.handleInput(UP); view.handleInput(UP); await tick();
  view.handleInput("\r"); await tick(); assert.match(line(view), /█Run it again$/);
  options.error = undefined;
  view.handleInput("\r"); await tick();
  assert.deepEqual(sent.map(item => item.message), ["Run it again", "Run it again"]);
  text(view); view.handleInput("p"); assert.match(line(view), /█half$/);
});

test("the draft behind an unedited recalled message is what the card keeps when Pi reloads", async () => {
  const { view, controller, sent, poll } = await setup({ history: new History([["Run it again"]]) });
  view.handleInput("p"); type(view, "half"); view.handleInput(UP); view.handleInput(UP); await tick();
  assert.match(line(view), /█Run it again$/);
  controller.snapshot().sessions[0]!.interaction = { version: 1, instanceId: "reloaded" };
  await poll(false);
  assert.match(text(view), /KEPT +Reply · half/);
  assert.doesNotMatch(text(view), /Run it again/);
  assert.equal(sent.length, 0);
});

test("skill completion, step chips and delivery keep their arrows before earlier messages", async () => {
  const skill = '<skill name="review" location="/s/SKILL.md">\nSECRET\n</skill>';
  const { view, sent } = await setup({ workflow: true, busy: true, history: new History([["Earlier", skill]]) });
  view.handleInput("p"); type(view, "/re"); view.handleInput(DOWN); view.handleInput("\t");
  assert.match(line(view), /\/reflect █$/);
  view.handleInput("\u0015"); view.handleInput("\t"); view.handleInput(UP); await tick();
  assert.doesNotMatch(text(view, 120), /█\/review/, "delivery has focus");
  view.handleInput("\t"); view.handleInput("\u001b[D"); assert.match(text(view, 120), /\[review\]/);
  view.handleInput(UP); await tick();
  assert.match(line(view), /█\/review$/); assert.doesNotMatch(text(view, 120), /SECRET|Tab Complete|\[review\]/);
  view.handleInput(UP); await tick(); assert.match(line(view), /█Earlier$/);
  view.handleInput(DOWN); view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "/skill:review");
});

test("a suggested reply behind a recalled message still follows its request", async () => {
  const { view, controller, sent } = await setup({ ready: true, history: new History([["Earlier"]]) });
  view.handleInput("p"); view.handleInput(UP); view.handleInput(UP); await tick(); assert.match(line(view), /█Earlier$/);
  suggest(controller, "r2", "Delete it."); assert.match(line(view), /█Earlier$/);
  view.handleInput(DOWN); assert.match(line(view), /Delete it\.█$/);
  // The request changes again unseen: Enter does not answer it.
  view.handleInput("\u001b[H"); view.handleInput(UP); await tick(); suggest(controller, "r3", "Keep it.");
  view.handleInput(DOWN); view.handleInput("\r"); await tick();
  assert.equal(sent.length, 0); assert.match(line(view), /Keep it\.█$/);
});

test("a turn that fails behind a recalled message drops the suggestion and keeps the recall", async () => {
  const { view, controller, sent } = await setup({ ready: true, history: new History([["Earlier"]]) });
  view.handleInput("p"); view.handleInput(UP); view.handleInput(UP); await tick(); assert.match(line(view), /█Earlier$/);
  (controller.snapshot().sessions[0]! as RuntimeSession).turnEnd = { kind: "failed", reason: "Overloaded" };
  assert.match(line(view), /█Earlier$/);
  view.handleInput(DOWN); assert.doesNotMatch(text(view), /them\.█|Earlier/);
  view.handleInput(UP); await tick(); view.handleInput("\r"); await tick();
  assert.equal(sent[0]?.message, "Earlier");
});

test("a late, failed or other branch's read never replaces the reply", async () => {
  const history = new History([["Newer"], ["Older"]]);
  const { view } = await setup({ history });
  view.handleInput("p"); history.hold = true; view.handleInput(UP); type(view, "x"); history.release(); await tick();
  assert.match(line(view), /x█$/);
  view.handleInput("\u0015"); history.hold = true; view.handleInput(UP); view.handleInput("\u001b"); view.handleInput("p"); history.release(); await tick();
  assert.doesNotMatch(text(view), /Newer/, "Reply was closed meanwhile");
  history.error = "bridge is silent"; view.handleInput(UP); await tick();
  assert.doesNotMatch(text(view), /Newer|silent/); history.error = undefined;
  // Two presses behind one read are two steps.
  history.hold = true; view.handleInput(UP); view.handleInput(UP); history.release(); await tick(); await tick();
  assert.match(line(view), /█Older$/);
  view.handleInput(DOWN); view.handleInput(DOWN); view.handleInput(UP); await tick(); assert.match(line(view), /█Newer$/);
  history.branchId = "b2"; view.handleInput(UP); await tick();
  assert.doesNotMatch(text(view), /Newer|Older/, "the draft is back");
});

test("a read that ends after its session is gone is dropped", async () => {
  const history = new History([["Earlier"]]);
  const { view, controller } = await setup({ history });
  view.handleInput("p"); history.hold = true; view.handleInput(UP);
  controller.snapshot().sessions.splice(0); history.release(); await tick();
  assert.doesNotMatch(text(view), /Earlier|REPLY/);
});
