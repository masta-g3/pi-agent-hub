import test from "node:test";
import assert from "node:assert/strict";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { QueuedMessage } from "../src/core/prompt.js";
import type { QueuedChange } from "../src/core/session-interaction.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { deferred, managedSession, tick } from "./helpers.js";

const ENTER = "\r", ESC = "\u001b", DOWN = "\u001b[B";
const steer: QueuedMessage = { id: "m1", text: "Use the token name", delivery: "steer", images: 1 };
const later: QueuedMessage = { id: "m2", text: "Then the docs", delivery: "followUp" };

async function dashboard(messages: QueuedMessage[], width = 100) {
  const row = managedSession("a", { title: "Checkout", status: "running", piSessionId: "pi", interaction: { version: 1, instanceId: "i" } });
  const controller = new SessionsController({ version: 1, sessions: [row] });
  const changes: [string, QueuedChange][] = [];
  const sent: unknown[] = [];
  const d = { fail: undefined as Error | undefined, stateFail: false, reading: undefined as Promise<string> | undefined };
  let now = 1;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, terminalRows: () => 40, now: () => now,
    loadInteractionState: async () => { if (d.stateFail) throw new Error("Session interaction unavailable"); return { questionProtocol: true, pending: [], messageDelivery: "busy", queued: { messages } }; },
    sendMessage: async (...args) => { sent.push(args); },
    readQueued: async (_target, id) => { if (d.fail) throw d.fail; if (d.reading) return d.reading; return id === "m1" ? "Use the token name\nplease" : "Then the docs"; },
    changeQueued: async (_target, id, change) => { if (d.fail) throw d.fail; changes.push([id, change]); },
  }, darkTheme);
  view.render(width);
  await view.refreshInteraction();
  const text = () => view.render(width).map(stripAnsi).join("\n");
  const type = async (...keys: string[]) => { for (const key of keys) view.handleInput(key); await tick(); await tick(); return text(); };
  const refresh = async () => { now += 5_000; await view.refreshInteraction(); };
  const click = (words: string) => { const lines = text().split("\n"); const y = lines.findIndex((line) => line.includes(words)); now += 5_000; view.handleInput(`\u001b[<0;${lines[y]!.indexOf(words) + 1};${y + 1}M`); };
  return Object.assign(d, { refresh, click, changes, sent, text, type, palette: (words: string) => type(":", ...words, ENTER) });
}

test("the card lists what waits; the palette edits a waiting message in place, whole, with its pictures", async () => {
  const d = await dashboard([steer, later]);
  assert.match(d.text(), /QUEUED +Use the token name +after this step/);
  assert.match(await d.palette("edit waiting"), /Edit waiting message[\s\S]*Use the token name +after this step[\s\S]*Then the docs +when the agent finishes/);
  assert.match(await d.type(ENTER), /Use the token name[\s\S]*please[\s\S]*1 image stays with it[\s\S]*Enter Save/);
  await d.type(..." now", ENTER);
  assert.deepEqual(d.changes, [["m1", { change: "edit", text: "Use the token name\nplease now" }]]);
  assert.doesNotMatch(d.text(), /Enter Save/);
});

test("move names the other time, delete asks with its own key, and Esc changes nothing", async () => {
  const d = await dashboard([steer, later], 80);
  assert.match(await d.palette("change when"), /Enter Send when the agent finishes/);
  assert.match(await d.type(DOWN), /Enter Send after this step/);
  await d.type(ENTER);
  assert.deepEqual(d.changes, [["m2", { change: "move", delivery: "steer" }]]);
  assert.match(await d.palette("delete waiting"), /Enter Delete/);
  await d.type(ESC);
  assert.equal(d.changes.length, 1);
  await d.palette("delete waiting");
  await d.type(ENTER);
  assert.deepEqual(d.changes[1], ["m1", { change: "delete" }]);
});

test("an edit that comes too late keeps its text and offers it to Reply, sending nothing", async () => {
  const d = await dashboard([later]);
  assert.match(await d.palette("edit waiting"), /Enter Save/, "one message needs no choice");
  await d.type(..." too");
  d.fail = new Error("Already sent to the agent");
  assert.match(await d.type(ENTER), /Then the docs too[\s\S]*Already sent to the agent[\s\S]*Enter Put in reply/);
  assert.match(await d.type(ENTER), /REPLY[\s\S]*Then the docs too/);
  assert.deepEqual([d.changes, d.sent], [[], []]);
});

test("late words stay in the dialog while Reply cannot open, and go there once it can", async () => {
  const d = await dashboard([later]);
  await d.palette("edit waiting");
  await d.type(..." too");
  d.fail = new Error("Already sent to the agent");
  await d.type(ENTER);
  d.stateFail = true;
  await d.refresh();
  assert.match(await d.type(ENTER), /Then the docs too[\s\S]*your text stays here[\s\S]*Enter Put in reply/);
  d.stateFail = false;
  await d.refresh();
  assert.match(await d.type(ENTER), /REPLY[\s\S]*Then the docs too/);
});

test("a click while a message is read never aims its words at another message", async () => {
  const d = await dashboard([steer, later]);
  await d.palette("edit waiting");
  const read = deferred<string>();
  d.reading = read.promise;
  await d.type(ENTER);
  d.click("Then the docs");
  read.resolve("text of m1");
  await tick();
  await d.type("!", ENTER);
  assert.deepEqual(d.changes, [["m1", { change: "edit", text: "text of m1!" }]]);
});

test("without a message Hub holds the three actions say why", async () => {
  for (const messages of [[], [{ text: "Typed in Pi", delivery: "steer" as const }]]) {
    const d = await dashboard(messages);
    assert.match(await d.palette("delete waiting"), /no message sent from Hub waits/);
  }
});
