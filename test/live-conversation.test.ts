import test from "node:test";
import assert from "node:assert/strict";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { ConversationItem, ConversationPage, ConversationRead, LiveText } from "../src/core/conversation.js";
import { ConversationReader } from "../src/tui/conversation.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";
import { deferred, managedSession, tick } from "./helpers.js";

const said = (id: string, text: string, more: Partial<ConversationItem> = {}): ConversationItem => ({ id, role: "assistant", text, ...more });
const you: ConversationItem = { id: "u", role: "user", text: "Fix the login loop" };
const page = (revision: string, items: ConversationItem[]): ConversationPage => ({ branchId: "b", revision, items });
const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`).join("  \n");
/** Beginnings of Markdown blocks, as they stand while a message is written. */
const BARE = [">", "> ", "-", "- ", "1.", "#", "# ", "```", "```ts\n", "|", "| a |\n|", "---", "**", "\u200b", "[", "<", ">\n>"];
const WRITING = { text: "Writing…" };

function reader(items = [you]) {
  const it = new ConversationReader(() => 0);
  it.accept(page("1", items));
  it.now = WRITING;
  const show = (height = 12) => it.render(60, height).map((line) => stripAnsi(line).trimEnd());
  show();
  return { it, show };
}

test("live text is the turn's newest note, grows, and becomes the recorded answer in the same place", () => {
  const { it, show } = reader();
  it.takeLive({ at: 5, text: "I found the cause" });
  assert.deepEqual(show().slice(-2), ["  I found the cause", "  Writing…"]);
  it.takeLive({ at: 5, text: "I found the cause: the cookie is set twice." });
  assert.equal(show().filter((line) => /I found/.test(line)).length, 1);
  it.accept(page("2", [you, said("a", "I found the cause: the cookie is set twice.", { started: 5 })]));
  it.takeLive(undefined);
  it.now = undefined;
  const done = show();
  assert.equal(done.filter((line) => /I found/.test(line)).length, 1, done.join("\n"));
  assert.ok(done.includes("  PI"));
  assert.equal(it.newMessages, false);
});

test("text cut to fit the frame says that the rest comes", () => {
  const { it, show } = reader();
  it.takeLive({ at: 5, text: "Part one", truncated: true });
  assert.match(show().join("\n"), /Part one\n {2}Still writing · The rest shows when the message is\n {2}finished\n {2}Writing…/);
});

test("a follower sees the text from its first line, stays there, and follows the end after End", () => {
  const { it, show } = reader();
  it.takeLive({ at: 5, text: lines(1, 4) });
  assert.match(show(8).at(-1)!, /Writing/);
  it.takeLive({ at: 5, text: lines(1, 30) });
  assert.equal(show(8)[0], "  line 1");
  assert.equal(it.newMessages, true);
  it.takeLive({ at: 5, text: lines(1, 40) });
  assert.equal(show(8)[0], "  line 1", "it stays there");
  it.end();
  assert.match(show(8).at(-1)!, /Writing/);
  it.takeLive({ at: 5, text: lines(1, 60) });
  const tail = show(8);
  assert.deepEqual(tail.slice(-2), ["  line 60", "  Writing…"]);
  it.accept(page("2", [you, said("a", lines(1, 60), { started: 5 })])); it.takeLive(undefined); it.now = undefined;
  assert.ok(show(8).includes("  line 60"));
});

test("a short preview that ends as a long answer is read from its start, unless End was chosen", () => {
  for (const interim of [false, true]) for (const end of [false, true]) {
    const { it, show } = reader();
    it.takeLive({ at: 5, text: "line 1" }); show(8);
    if (end) { it.end(); show(8); }
    it.accept(page("2", [you, said("a", lines(1, 40), { started: 5, ...(interim ? { interim: true as const } : {}) })])); it.takeLive(undefined); it.now = undefined;
    const rows = show(8);
    assert.equal(rows.includes("  line 1"), !end, rows.join("\n"));
    assert.equal(rows.includes("  line 40"), end, rows.join("\n"));
    assert.equal(it.newMessages, !end);
    assert.deepEqual(show(8), rows);
  }
});

test("live text without a visible row yet draws nothing and breaks nothing", () => {
  for (const text of BARE) {
    const { it, show } = reader();
    it.takeLive({ at: 5, text });
    assert.match(show(8).join("\n"), /Writing…/, text);
    it.scroll(-1); show(8); it.end(); show(8);
    it.accept(page("2", [you, said("a", text, { started: 5 })])); it.takeLive(undefined); it.now = undefined;
    show(8);
  }
});

test("a reader who scrolled up keeps the same rows through growth, the record and a next message", () => {
  const older = Array.from({ length: 30 }, (_, index) => said(`o${index}`, `older ${index}`));
  for (const inside of [false, true]) for (const interim of [true, false]) {
    const { it, show } = reader([...older, you]);
    it.takeLive({ at: 5, text: lines(1, 40) });
    show(10); it.end(); show(10);
    it.scroll(inside ? -15 : -70);
    const held = show(10);
    assert.match(held.join(), inside ? /line 2\d/ : /older/);
    const same = (why: string) => assert.deepEqual(show(10), held, `${inside} ${interim} ${why}`);
    it.takeLive({ at: 5, text: lines(1, 50) }); same("growth");
    it.takeLive({ at: 5, text: lines(1, 50) }); same("unchanged");
    const record = said("a", lines(1, 50), { started: 5, ...(interim ? { interim: true as const, tools: [{ tool: "bash" }] } : {}) });
    it.accept(page("2", [...older.slice(-10), you, record])); it.takeLive(interim ? { at: 9, text: "next" } : undefined);
    if (!interim) it.now = undefined;
    same("record");
    if (interim) { it.takeLive({ at: 9, text: "next one" }); same("next"); }
  }
});

test("a message split by a call hands over its last text, once", () => {
  const { it, show } = reader();
  it.takeLive({ at: 5, text: "after the call" });
  show();
  it.accept(page("2", [you, said("a", "before the call", { interim: true, started: 5, tools: [{ tool: "read" }] }), said("a:t1", "after the call", { interim: true, started: 5, tools: [{ tool: "bash" }] })]));
  it.takeLive(undefined);
  const rows = show();
  assert.equal(rows.filter((line) => /after the call/.test(line)).length, 1, rows.join("\n"));
  assert.ok(rows.findIndex((line) => /before the call/.test(line)) < rows.findIndex((line) => /after the call/.test(line)));
  assert.equal(it.newMessages, false);
});

test("live text never joins an old page: after a skipped gap it only says there is more, until End reads the newest", () => {
  const { it, show } = reader(Array.from({ length: 30 }, (_, index) => said(`o${index}`, `older ${index}`)));
  it.scroll(-20); show(10);
  it.accept(page("9", [said("far", "far away")]));
  it.takeLive({ at: 5, text: "live now" });
  assert.equal(it.newMessages, true);
  for (let step = 0; step < 20; step += 1) it.scroll(5);
  assert.doesNotMatch(show(60).join("\n"), /live now/);
  it.end();
  it.accept(page("9", [said("far", "far away")])); it.takeLive({ at: 5, text: "live now" });
  assert.match(show(60).join("\n"), /far away[^]*live now/);
});

test("an older page that pushes out the end takes the live text with it, and the reader stays", () => {
  const big = (id: string) => said(id, `${id} ${"x".repeat(60_000)}`);
  const { it, show } = reader([big("n1"), said("end", "the end")]);
  it.takeLive({ at: 5, text: "live now" });
  show(10); it.home(); show(10);
  for (let step = 0; step < 20; step += 1) { it.accept({ ...page("1", [big(`o${step}`)]), before: `o${step}` }, true); show(10); it.home(); show(10); }
  assert.equal(it.revision, undefined);
  const held = show(10);
  it.takeLive({ at: 5, text: "live now, and more" });
  assert.deepEqual(show(10), held);
  assert.equal(it.newMessages, true);
  assert.doesNotMatch(it.render(60, 100_000).join("\n"), /live now/);
});

function dashboard(loadConversation: SessionsViewActions["loadConversation"], options: { status?: "running" | "waiting"; words?: Partial<SessionInteractionState> } = {}) {
  const controller = new SessionsController({ version: 1, sessions: [managedSession("s", { status: options.status ?? "running", piSessionId: "pi", interaction: { version: 1, instanceId: "i" } })] });
  let now = 1_000_000;
  let renders = 0;
  const live = { error: false };
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 40, now: () => now, interactionTarget, requestRender: () => { renders += 1; },
    loadInteractionState: async () => { if (live.error) throw new Error("Session interaction unavailable"); return { questionProtocol: true, pending: [], messageDelivery: "busy", ...(options.words ?? { writing: true, lastMessage: "x" }) }; }, loadConversation });
  const text = () => stripAnsi(view.render(120).join("\n"));
  const transcript = () => /CONVERSATION[^]*/.exec(text())?.[0] ?? "";
  const poll = async () => { now += 2_000; await view.refreshInteraction(); await tick(); return transcript(); };
  return { view, controller, live, text, transcript, poll, renders: () => renders };
}

test("Conversation asks for live text with every newest page, shows it from a changed and an unchanged answer, and redraws", async () => {
  const asked: unknown[] = [];
  let live: LiveText | undefined = { at: 5, text: "I found" };
  const hub = dashboard(async (_target, options) => {
    asked.push(options);
    const read: ConversationRead = options && "since" in options ? { branchId: "b", revision: "1", unchanged: true } : { ...page("1", [you]) };
    return { ...read, ...(live ? { live } : {}) };
  });
  await hub.poll(); hub.view.handleInput("c"); await tick();
  assert.match(hub.transcript(), /I found *\n *Writing…/);
  live = { at: 5, text: "I found the cause" };
  const before = hub.renders();
  assert.match(await hub.poll(), /I found the cause/);
  assert.ok(hub.renders() > before);
  assert.deepEqual(asked, [{ tools: true, live: true }, { since: "b:1", tools: true, live: true }]);
  // The turn can end on the row before its record is read: the text stays until then.
  hub.controller.snapshot().sessions[0]!.status = "waiting"; hub.controller.snapshot().registry.sessions[0]!.status = "waiting";
  assert.match(hub.transcript(), /I found the cause/);
  hub.live.error = true;
  assert.doesNotMatch(await hub.poll(), /I found the cause/, "a silent bridge drops it");
});

test("the last line and the card tell a thinking model from one that has not answered, below writing and a call", async () => {
  const options: { words: Partial<SessionInteractionState> } = { words: {} };
  const hub = dashboard(async () => page("1", [you]), options);
  assert.match(await hub.poll().then(hub.text), /NOW +waiting for the model/);
  options.words = { thinking: true };
  assert.match(await hub.poll().then(hub.text), /NOW +Thinking…/);
  hub.view.handleInput("c"); await tick();
  assert.match(await hub.poll(), /\n *Thinking…/);
  options.words = { thinking: true, writing: true, lastMessage: "x" };
  assert.match(await hub.poll(), /\n *Writing…/);
  options.words = { thinking: true };
  hub.controller.snapshot().sessions[0]!.activity = { current: { tool: "bash", detail: "npm test", at: 1 } };
  assert.match(await hub.poll(), /npm test/);
  assert.doesNotMatch(hub.transcript(), /Thinking/);
  hub.controller.snapshot().sessions[0]!.activity = undefined;
  options.words = {};
  assert.match(await hub.poll(), /\n *Waiting for the model/);
});

test("a late answer never reaches a closed Conversation or another conversation", async () => {
  for (const how of ["close", "replace"] as const) {
    const gate = deferred<ConversationRead>();
    let hold = false;
    const hub = dashboard(async (target) => hold && target.piSessionId === "pi" ? gate.promise : page("1", [you]));
    await hub.poll(); hub.view.handleInput("c"); await tick();
    hold = true;
    const waiting = hub.poll();
    if (how === "close") { hub.view.handleInput("c"); hub.text(); }
    else { hub.controller.snapshot().registry.sessions[0]!.piSessionId = "pi-new"; hub.controller.snapshot().sessions[0]!.piSessionId = "pi-new"; hub.text(); }
    gate.resolve({ branchId: "b", revision: "1", unchanged: true, live: { at: 5, text: "SECRET" } });
    await waiting;
    assert.doesNotMatch(hub.text(), /SECRET/, how);
    assert.equal((hub.view as unknown as { conversationReader: ConversationReader }).conversationReader.live, undefined, how);
  }
});
