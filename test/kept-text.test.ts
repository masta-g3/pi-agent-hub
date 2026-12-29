import test from "node:test";
import assert from "node:assert/strict";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { AnswerInput, InteractionTarget, PendingQuestion } from "../src/core/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";
import { deferred, managedSession, tick } from "./helpers.js";

const row = (id: string, values: Partial<RuntimeSession> = {}) => managedSession(id, { title: `Session ${id}`, status: "waiting", piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: "one" }, ...values });
const ask = (toolCallId: string, count = 1): PendingQuestion => ({ toolCallId, params: { questions: Array.from({ length: count }, (_, index) => ({ header: `Q${index}`, question: `Which for ${toolCallId} ${index}?`, options: [{ label: "First", description: "" }, { label: "Second", description: "" }] })) } });
const type = (view: SessionsView, text: string) => { for (const char of text) view.handleInput(char); };
const ESC = "\x1b", ENTER = "\r", TAB = "\t", RIGHT = "\x1b[C", CTRL_U = "\x15";

function setup(input: { pending?: PendingQuestion[]; sessions?: RuntimeSession[]; answer?: SessionsViewActions["submitAnswer"]; send?: SessionsViewActions["sendMessage"]; pin?: boolean; height?: number } = {}) {
  const live = { pending: input.pending ?? [ask("call")], silent: false };
  const controller = new SessionsController({ version: 1, sessions: input.sessions ?? [row("s"), row("other")] });
  controller.selectSession("s");
  const answered: { target: InteractionTarget; call: string; answers: AnswerInput[] }[] = [];
  const sent: { target: InteractionTarget; text: string }[] = [];
  let now = 1_000_000;
  const view = new SessionsView(controller, () => { throw new Error("a key reached the fleet"); }, {
    terminalRows: () => input.height ?? 40, interactionTarget, now: () => now, renameSession: () => { throw new Error("renamed"); },
    loadInteractionState: async (target) => { if (live.silent) throw new Error("silent"); return { answerChannel: "rpiv-events", questionProtocol: true, pending: target.managedId === "s" ? live.pending : [], messageDelivery: "idle" }; },
    submitAnswer: async (target, call, answers) => { answered.push({ target, call, answers }); await input.answer?.(target, call, answers); },
    sendMessage: async (target, text, delivery) => { sent.push({ target, text }); await input.send?.(target, text, delivery); },
    ...(input.pin ? { sidePaneState: () => ({ slots: ["s"], capacity: 2, constrained: false, splitPercent: 50 }) } : {}),
  });
  const text = (width = 120) => stripAnsi(view.render(width).join("\n"));
  const poll = async () => { now += 2_000; text(); await view.refreshInteraction(); return text(); };
  /** A read whose result is not drawn yet. */
  const read = async () => { now += 2_000; await view.refreshInteraction(); };
  const session = () => controller.snapshot().sessions.find((each) => each.id === "s")!;
  const action = (label: string) => { view.handleInput(":"); type(view, label); view.handleInput(ENTER); };
  return { view, controller, live, answered, sent, text, poll, read, session, action };
}
const typed = async (hub: ReturnType<typeof setup>, words = "Use the second CDN", note = "ask Ana first") => {
  await hub.poll();
  hub.view.handleInput(TAB);
  if (note) { hub.view.handleInput("n"); type(hub.view, note); hub.view.handleInput(ENTER); }
  hub.view.handleInput("t"); type(hub.view, words);
};

test("an answer and note stay on the card when the question closes, whether it is open, folded or out of sight", async () => {
  for (const how of ["open", "folded", "away"]) {
    const hub = setup();
    await typed(hub);
    if (how !== "open") { hub.view.handleInput(ESC); hub.view.handleInput(ESC); }
    if (how === "away") { hub.controller.selectSession("other"); await hub.poll(); assert.doesNotMatch(hub.text(), /KEPT/); }
    hub.live.pending = [];
    if (how === "away") { await hub.poll(); hub.controller.selectSession("s"); }
    const shown = await hub.poll();
    assert.match(shown, /KEPT +Answer · Use the second CDN[^]*Note · ask Ana first[^]*: Put in reply or clear/, how);
    if (how === "open") assert.match(shown, /your text stays on its card/);
    assert.equal(hub.answered.length, 0);
  }
});

test("text of every question shows once, and the open editor speaks for its page, also when it was emptied", async () => {
  const hub = setup({ pending: [ask("call", 3)] });
  await typed(hub, "one", "");
  hub.view.handleInput(ENTER); hub.view.handleInput("t"); type(hub.view, "two"); hub.view.handleInput(ESC); hub.view.handleInput(RIGHT);
  hub.view.handleInput("t"); type(hub.view, "three"); hub.view.handleInput(ESC); hub.view.handleInput("t"); hub.view.handleInput("\x7f".repeat(1));
  for (let index = 0; index < 5; index += 1) hub.view.handleInput("\x7f");
  hub.live.pending = [];
  const shown = await hub.poll();
  assert.equal(shown.match(/Answer · one/g)?.length, 1, shown);
  assert.equal(shown.match(/Answer · two/g)?.length, 1);
  assert.doesNotMatch(shown, /three/);
});

test("nothing typed keeps nothing: a choice alone, blank text and an untouched suggestion go", async () => {
  const hub = setup({ sessions: [row("s", { context: { version: 1, updatedAt: 1, attention: { kind: "ready", requestId: "r", text: "Done", reply: "Go on" } } })] });
  await hub.poll();
  hub.view.handleInput(TAB); hub.view.handleInput("2"); hub.view.handleInput("t"); type(hub.view, "   "); hub.view.handleInput(ESC); hub.view.handleInput(ESC);
  hub.live.pending = []; await hub.poll();
  hub.view.handleInput("p"); assert.match(hub.text(), /Go on/); hub.view.handleInput(ESC);
  hub.session().interaction = { version: 1, instanceId: "two" };
  assert.doesNotMatch(await hub.poll(), /KEPT/);
});

test("a second question starts empty, and the first one's text is not lost to it", async () => {
  const hub = setup();
  await typed(hub, "for the first", "");
  hub.live.pending = [ask("next")];
  await hub.poll();
  hub.view.handleInput(TAB);
  assert.match(hub.text(), /Which for next/);
  hub.view.handleInput(ENTER); await tick();
  assert.deepEqual(hub.answered.map(({ call, answers }) => [call, answers]), [["next", [{ questionIndex: 0, kind: "option", optionIndex: 0 }]]]);
  hub.live.pending = [];
  assert.match(await hub.poll(), /KEPT +Answer · for the first/);
});

test("a reload, another conversation and a stop keep answers and replies, and never bring them back into an editor", async () => {
  for (const change of [{ interaction: { version: 1 as const, instanceId: "two" } }, { piSessionId: "pi-new" }, { status: "stopped" as const }]) {
    const hub = setup({ pending: [] });
    await hub.poll(); hub.view.handleInput("p"); type(hub.view, "my reply"); hub.view.handleInput(ESC);
    hub.live.pending = [ask("call")];
    await typed(hub, "my answer", "");
    hub.view.handleInput(ESC); hub.view.handleInput(ESC);
    Object.assign(hub.session(), change);
    hub.live.pending = [ask("call")];
    const shown = await hub.poll();
    assert.match(shown, /Answer · my answer/, JSON.stringify(change));
    assert.match(shown, /Reply · my reply/, JSON.stringify(change));
    if (change.status) continue;
    hub.view.handleInput(TAB); hub.view.handleInput("t");
    assert.doesNotMatch(/Type something\.[^]*/.exec(hub.text())![0], /my answer/);
    hub.view.handleInput(ESC); hub.view.handleInput(ESC);
    hub.live.pending = []; await hub.poll();
    hub.view.handleInput("p");
    assert.doesNotMatch(/REPLY[^]*/.exec(hub.text())![0], /my reply/);
    assert.deepEqual([hub.answered, hub.sent], [[], []]);
  }
});

test("a key that arrives as Pi changes never acts on the fleet", async () => {
  for (const key of ["q", "R", "d", ENTER]) for (const open of ["answer", "reply"]) {
    const hub = setup(open === "reply" ? { pending: [] } : {});
    if (open === "answer") await typed(hub, "my words", ""); else { await hub.poll(); hub.view.handleInput("p"); type(hub.view, "my words"); }
    hub.text();
    hub.session().piSessionId = "pi-new";
    hub.view.handleInput(key);
    const shown = hub.text();
    assert.doesNotMatch(shown, /Rename|Delete session/);
    assert.match(shown, /my words/);
    assert.match(shown, /your text stays on its card/);
    assert.deepEqual([hub.answered, hub.sent], [[], []]);
  }
});

const reachesFleet = (hub: ReturnType<typeof setup>) => assert.throws(() => hub.view.handleInput("q"), /a key reached the fleet/);

test("a key meant for a panel that closed by itself is dropped until its end was drawn", async () => {
  const closings: Record<string, (hub: ReturnType<typeof setup>) => Promise<void>> = {
    "question closed": async (hub) => { await typed(hub, "my words", ""); hub.text(); hub.live.pending = []; await hub.read(); },
    "answer sent": async (hub) => { await typed(hub, "my words", ""); hub.view.handleInput(ENTER); hub.text(); await tick(); },
    "answer refused": async (hub) => { await typed(hub, "my words", ""); hub.view.handleInput(ENTER); hub.text(); await tick(); },
    "reply sent": async (hub) => { await hub.poll(); hub.view.handleInput("p"); type(hub.view, "my words"); hub.view.handleInput(ENTER); hub.text(); await tick(); },
  };
  for (const [name, close] of Object.entries(closings)) {
    const hub = setup(name === "answer refused" ? { answer: async () => { throw new Error("Question answered elsewhere"); } } : name === "reply sent" ? { pending: [] } : {});
    await close(hub);
    for (const key of ["q", "q", ENTER, "R"]) assert.doesNotThrow(() => hub.view.handleInput(key), name);
    assert.doesNotMatch(hub.text(), /Rename/, name);
    reachesFleet(hub);
  }
});

test("a panel the user closed takes no further key", async () => {
  for (const open of ["answer", "reply"]) {
    const hub = setup(open === "reply" ? { pending: [] } : {});
    await hub.poll(); hub.view.handleInput(open === "answer" ? TAB : "p"); hub.text();
    hub.view.handleInput(ESC);
    reachesFleet(hub);
  }
});

test("a closed question without typed text is forgotten, one with text is not", async () => {
  const hub = setup();
  const drafts = () => (hub.view as unknown as { questionDrafts: unknown[] }).questionDrafts.length;
  for (let index = 0; index < 5; index += 1) {
    hub.live.pending = [ask(`call-${index}`)];
    await hub.poll(); hub.view.handleInput(TAB); hub.view.handleInput(ESC);
    assert.equal(drafts(), 1, "an open question keeps its choices");
  }
  hub.live.pending = []; await hub.poll();
  assert.equal(drafts(), 0);
  hub.live.pending = [ask("typed")];
  await typed(hub, "my words", "");
  hub.live.pending = []; await hub.poll();
  assert.equal(drafts(), 1);
});

test("an answer in flight is not kept, a confirmed one is gone, and a refused or unconfirmed one stays", async () => {
  for (const [end, kept] of [[undefined, false], ["Question answered elsewhere", true], ["Delivery not confirmed; check Pi before retrying", true]] as const) {
    const gate = deferred<void>();
    const hub = setup({ answer: () => gate.promise });
    await typed(hub, "my answer", "");
    hub.view.handleInput(ENTER); await tick();
    hub.live.pending = [];
    assert.doesNotMatch(await hub.poll(), /KEPT/, "in flight");
    if (end) gate.reject(new Error(end)); else gate.resolve();
    await tick(); await hub.poll();
    assert.equal(/KEPT +Answer · my answer/.test(await hub.poll()), kept, String(end));
    assert.equal(hub.answered.length, 1);
  }
});

test("Clear drops only this session's kept text, and a silent bridge neither shows nor drops it", async () => {
  const hub = setup();
  await typed(hub, "my answer", "");
  hub.live.pending = [];
  hub.live.silent = true;
  assert.doesNotMatch(await hub.poll(), /KEPT/);
  hub.live.silent = false;
  assert.match(await hub.poll(), /KEPT/);
  hub.controller.selectSession("other"); await hub.poll();
  hub.view.handleInput(":"); type(hub.view, "kept"); assert.doesNotMatch(hub.text(), /Clear kept text/); hub.view.handleInput(ESC);
  hub.controller.selectSession("s"); await hub.poll();
  hub.action("Clear kept text");
  assert.doesNotMatch(await hub.poll(), /KEPT|my answer/);
  assert.deepEqual(hub.sent, []);
});

test("Put in reply joins the text to the reply in hand, sends nothing by itself, and Enter sends it once", async () => {
  const hub = setup({ pending: [] });
  await hub.poll(); hub.view.handleInput("p"); type(hub.view, "and more"); hub.view.handleInput(ESC);
  hub.live.pending = [ask("call")];
  await typed(hub);
  hub.live.pending = [];
  await hub.poll();
  hub.action("Put kept text in reply");
  const shown = hub.text(160);
  assert.match(shown, /Use the second CDN ask Ana first and more|Use the second CDN ask Ana first█? ?and more/);
  assert.doesNotMatch(shown, /KEPT/);
  assert.deepEqual(hub.sent, []);
  hub.view.handleInput(ENTER); await tick();
  assert.deepEqual(hub.sent.map(({ text }) => text), ["Use the second CDN ask Ana first and more"]);
});

test("Put in reply is refused while a reply is being sent, and the text stays", async () => {
  const gate = deferred<void>();
  const hub = setup({ send: () => gate.promise });
  await typed(hub, "my answer", "");
  hub.live.pending = [];
  await hub.poll();
  hub.view.handleInput("p"); type(hub.view, "first"); hub.view.handleInput(ENTER); await tick();
  hub.view.handleInput(ESC);
  hub.action("Put kept text in reply");
  gate.resolve(); await tick();
  assert.match(await hub.poll(), /KEPT +Answer · my answer/);
  assert.deepEqual(hub.sent.map(({ text }) => text), ["first"]);
});

test("text goes with its session, and another session with that id later does not get it", async () => {
  const hub = setup();
  await typed(hub, "my answer", "");
  hub.live.pending = [];
  await hub.poll();
  const sessions = hub.controller.snapshot().registry.sessions;
  const [gone] = sessions.splice(sessions.findIndex(({ id }) => id === "s"), 1);
  hub.controller.selectSession("other"); hub.text();
  sessions.push(gone!);
  hub.controller.selectSession("s");
  assert.doesNotMatch(await hub.poll(), /KEPT/);
});

test("long kept text folds, C opens it, and the short strip, Backlog and a pin show it too", async () => {
  const words = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
  const hub = setup();
  await typed(hub, words, "");
  hub.live.pending = [];
  const folded = await hub.poll();
  assert.match(folded, /KEPT +Answer · word0/); assert.match(folded, /more lines · C/); assert.doesNotMatch(folded, /word59/);
  hub.view.handleInput("C");
  assert.match(hub.text(), /word59/);
  hub.view.handleInput("C");
  const strip = hub.text(90).split("\n").filter((line) => /KEPT|word\d/.test(line));
  assert.equal(strip.length, 1, strip.join("\n"));
  hub.session().bucket = "backlog";
  assert.match(hub.text(90), /KEPT +Answer · word0/);
  assert.match(hub.text(120), /KEPT +Answer · word0/);
  const pinned = setup({ pin: true });
  await typed(pinned, words, "");
  pinned.live.pending = [];
  await pinned.poll();
  assert.match(pinned.text(60), /KEPT +Answer · word0/);
  pinned.view.handleInput("i");
  assert.match(pinned.text(60), /word59/);
});

test("Ctrl+U in the reply box clears for good", async () => {
  const hub = setup({ pending: [] });
  await hub.poll(); hub.view.handleInput("p"); type(hub.view, "gone"); hub.view.handleInput(CTRL_U); hub.view.handleInput(ESC);
  hub.session().piSessionId = "pi-new";
  assert.doesNotMatch(await hub.poll(), /KEPT|gone/);
});
