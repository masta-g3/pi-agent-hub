import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import { validateDashboardShortcuts, type DashboardShortcut } from "../src/core/dashboard-shortcuts.js";
import { lastWords, readConversation, type ConversationRead } from "../src/core/conversation.js";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import { dashboardHelpSections } from "../src/tui/dashboard-commands.js";
import { LAST_MESSAGE_CHARS } from "../src/core/earlier.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { managedSession } from "./helpers.js";

const NOW = 10_000_000_000;
const [UP, DOWN, ESC, PAGE_DOWN] = ["\x1b[A", "\x1b[B", "\x1b", "\x1b[6~"];
const REPORT = ["The browser agent found a 9x win.", "", ...Array.from({ length: 40 }, (_, index) => `- Run ${index + 1} took ${index} ms`)].join("\n");

/** A session whose branch holds your prompt, `texts` and a latest message. */
function hub(texts: string[], options: { rows?: number; helper?: boolean; old?: boolean; status?: "running" | "waiting"; shortcuts?: DashboardShortcut[] } = {}) {
  const branch: unknown[] = [];
  let at = NOW - (texts.length + 4) * 600_000;
  const say = (role: string, text: string) => { branch.push({ type: "message", id: `m${branch.length}`, timestamp: new Date(at += 600_000).toISOString(), message: { role, content: [{ type: "text", text }] } }); };
  say("user", "An older prompt"); say("assistant", "An older answer");
  say("user", "make it faster");
  for (const text of texts) say("assistant", text);
  say("assistant", "The database is in Virginia.");
  const status = options.status ?? "running";
  const row = managedSession("s", { title: "Speed", status, piSessionId: "pi", interaction: { version: 1, instanceId: "i" } });
  const kid = { ...managedSession("kid", { title: "scout", status: "running" as const }), kind: "subagent" as const, parentId: "s", agentName: "scout", taskPreview: "Look" };
  const controller = new SessionsController({ version: 1, sessions: options.helper ? [row, kid] : [row] });
  const reads: unknown[] = [];
  const world = { branchId: "b", fail: undefined as string | undefined, stateFail: false, gate: undefined as Promise<void> | undefined, turn: true };
  let now = NOW;
  const view = new SessionsView(controller, () => {}, {
    terminalRows: () => options.rows ?? 44, now: () => now, interactionTarget, dashboardShortcuts: options.shortcuts,
    helper: { identify: async () => ({ piSessionId: "pi-kid", instanceId: "ik" }), answer: async () => undefined, keepTask() {} },
    loadInteractionState: async () => {
      if (world.stateFail) throw new Error("Bridge away");
      const words = lastWords(branch, world.branchId, 2_000);
      return { questionProtocol: true, pending: [], messageDelivery: "busy", ...(options.old ? { lastMessage: words.lastMessage } : words) } as SessionInteractionState;
    },
    loadConversation: async (target, read): Promise<ConversationRead> => {
      reads.push([target.managedId, read]);
      await world.gate;
      if (world.fail) throw new Error(world.fail);
      return readConversation(branch, { branchId: world.branchId, ...(read && "before" in read ? { before: read.before } : {}) });
    },
  }, darkTheme);
  const raw = (width = 120) => { const lines = view.render(width); for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${stripAnsi(line)}`); return lines.map(stripAnsi); };
  const text = (width?: number) => raw(width).join("\n");
  const poll = async () => { now += 2_000; await view.refreshInteraction(); await tick(); await tick(); };
  const press = async (...keys: string[]) => { for (const key of keys) { view.handleInput(key); await tick(); await tick(); text(); } };
  return { view, controller, branch, reads, world, say, text, raw, poll, press };
}
const many = (count: number) => Array.from({ length: count }, (_, index) => `Finding ${index + 1} is here.`);
const listed = (text: string) => [...text.matchAll(/Finding (\d+) /gu)].map((match) => Number(match[1]));

test("the card says how many came before the latest message, with the key, and says nothing for none", async () => {
  const some = hub(many(15));
  await some.poll();
  assert.match(some.text(), /AGENT +15 earlier · E/);
  assert.match(some.text(), /The database is in Virginia/);
  assert.deepEqual(some.reads, [], "nothing is read for the count");
  const none = hub([]);
  await none.poll();
  assert.doesNotMatch(none.text(), /earlier/);
  await none.press("E");
  assert.match(none.text(), /no earlier messages in this turn/);
  for (const width of [30, 40, 60, 90, 120, 160]) assert.match(some.text(width), /15 earlier/, `at ${width}`);
});

test("E lists the newest six, oldest first; ↑↓ choose, Enter reads one in place and closes it, Esc goes back", async () => {
  const it = hub([...many(5), "## Memory agent\n\nNo **10x** there."]);
  await it.poll();
  await it.press("E");
  assert.deepEqual(listed(it.text()), [1, 2, 3, 4, 5]);
  assert.match(it.text(), /▶ 10m +Memory agent/, "it starts at the newest");
  assert.match(it.text(), /↑↓ Choose +Enter Read +Esc Back/);
  await it.press("\r");
  assert.match(it.text(), /No 10x there/);
  assert.equal(it.text().match(/Memory agent/gu)!.length, 1, "the title is not repeated");
  assert.match(it.text(), /Enter Fold/);
  await it.press(UP, "\r");
  assert.doesNotMatch(it.text(), /No 10x there/, "one at a time");
  await it.press("\r", DOWN, "\r", "\r");
  assert.doesNotMatch(it.text(), /No 10x there/);
  const { length } = it.reads;
  await it.poll(); await it.poll();
  assert.equal(it.reads.length, length, "an open list reads only for a new message");
  await it.press(ESC);
  assert.doesNotMatch(it.text(), /Finding/);
  it.say("assistant", "Another"); await it.poll();
  assert.equal(it.reads.length, length, "closed, nothing is read");
  await it.press("E", "E");
  assert.doesNotMatch(it.text(), /Finding/, "its own key closes it");
});

test("Show older adds what is read, then pages, and keeps the choice beside what it added", async () => {
  const it = hub(many(40));
  await it.poll(); await it.press("E");
  assert.deepEqual(listed(it.text()), [35, 36, 37, 38, 39, 40]);
  await it.press(...Array(6).fill(UP));
  assert.match(it.text(), /▶ Show older/); assert.match(it.text(), /Enter Load/);
  await it.press("\r");
  assert.equal(it.reads.length, 1);
  assert.equal(listed(it.text())[0], 25);
  assert.match(it.text(), /▶ \w+ +Finding 34 /);
  for (let round = 0; round < 4; round += 1) await it.press(...Array(40).fill(UP), "\r");
  assert.equal(listed(it.text())[0], 1);
  assert.doesNotMatch(it.text(), /Show older|older answer/);
});

test("a long message scrolls with PgDn, and the chosen row stays in view in a short window", async () => {
  const it = hub([REPORT, ...many(4)], { rows: 24 });
  await it.poll(); await it.press("E", UP, UP, UP, UP);
  assert.match(it.text(), /▶ .*browser agent/);
  await it.press("\r");
  assert.match(it.text(), /browser agent/); assert.match(it.text(), /Run 1 took/);
  await it.press(PAGE_DOWN, PAGE_DOWN);
  assert.doesNotMatch(it.text(), /Run 1 took/); assert.match(it.text(), /Run 2\d took/);
  await it.poll();
  assert.match(it.text(), /Run 2\d took/, "a poll keeps the place");
  await it.press(DOWN);
  assert.match(it.text(), /▶ .*Finding 1 /);
  for (const width of [30, 45, 60, 100, 160]) assert.match(it.text(width), /Esc Back/, `at ${width}`);
});

test("the latest message joins the rows, a failed poll keeps them, and your next message closes them", async () => {
  const it = hub(many(6));
  await it.poll(); await it.press("E", UP, "\r");
  const { length } = it.reads;
  it.say("assistant", "Something newer."); await it.poll(); await it.poll();
  assert.equal(it.reads.length, length + 1, "one read for one new message");
  assert.match(it.text(), /7 earlier[^]*Finding 1 [^]*▶ \w+ +Finding 5 [^]*The database is in Virginia/);
  it.world.stateFail = true; await it.poll();
  assert.match(it.text(), /▶ \w+ +Finding 5 /);
  it.world.stateFail = false; it.say("user", "Now the docs"); it.say("assistant", "Yes."); await it.poll();
  assert.doesNotMatch(it.text(), /Finding/); assert.match(it.text(), /new turn began/);
});

test("a failed read says why and r reads again; a late one never lands in a closed list", async () => {
  const it = hub(many(3));
  await it.poll(); it.world.fail = "Bridge busy";
  await it.press("E");
  assert.match(it.text(), /Could not load · Bridge busy/); assert.match(it.text(), /r Retry/);
  it.world.fail = undefined; await it.press("r");
  assert.deepEqual(listed(it.text()), [1, 2, 3]);
  await it.press(ESC);
  let open!: () => void;
  it.world.gate = new Promise((resolve) => { open = resolve; });
  await it.press("E");
  assert.match(it.text(), /Loading/);
  await it.press(ESC); open(); await tick(); await tick();
  assert.doesNotMatch(it.text(), /Finding/);
});

test("a subagent's card lists its own messages through its read-only bridge", async () => {
  const it = hub(many(4), { helper: true });
  it.text(); await it.press("\x1b[C"); it.controller.selectSession("kid"); it.text(); await it.poll(); await it.poll();
  assert.match(it.text(), /AGENT +4 earlier · E/);
  await it.press("E");
  assert.deepEqual(listed(it.text()), [1, 2, 3, 4]);
  await it.press("\r");
  assert.match(it.text(), /Enter Fold/);
  assert.ok(it.reads.every((read) => (read as [string])[0] === "kid"));
  for (const width of [30, 60, 160]) assert.match(it.text(width), /Finding 4/, `at ${width}`);
});

test("an older session says how to get the count; a configured shortcut keeps E and the palette keeps the action", async () => {
  const old = hub(many(4), { old: true });
  await old.poll();
  assert.doesNotMatch(old.text(), /4 earlier/);
  await old.press("E");
  assert.match(old.text(), /cannot count its messages yet; run \/reload/);
  const shortcuts = validateDashboardShortcuts([{ key: "E", send: "/evaluate" }]);
  const taken = hub(many(4), { shortcuts });
  await taken.poll();
  assert.match(taken.text(), /4 earlier/); assert.doesNotMatch(taken.text(), /4 earlier · E/);
  await taken.press("E");
  assert.deepEqual(listed(taken.text()), []);
  await taken.press(...":earlier messages", "\r");
  assert.deepEqual(listed(taken.text()), [1, 2, 3, 4]);
  const keyIn = (given?: DashboardShortcut[]) => dashboardHelpSections(given)[0]!.commands.find((command) => command.label === "Earlier messages")!.displayKey;
  assert.deepEqual([keyIn(), keyIn(shortcuts)], ["E", undefined]);
});

/** Longer than a state carries, its last words in one line at the end. */
const LONG = `${"A line of the long report. ".repeat(120)}\n\nTHE VERY END`;
const toEnd = Array(80).fill(PAGE_DOWN);

test("C reads the rest of a message the state cut, once, and folding forgets it", async () => {
  assert.ok(LONG.length > LAST_MESSAGE_CHARS);
  const it = hub([]);
  it.say("assistant", LONG);
  await it.poll();
  assert.deepEqual(it.reads, [], "folded, nothing is read");
  await it.press("C", ...toEnd);
  assert.match(it.text(), /THE VERY END/);
  const { length } = it.reads;
  await it.poll(); await it.poll();
  assert.equal(it.reads.length, length, "a finished message is read once");
  await it.press("C");
  assert.doesNotMatch(it.text(), /THE VERY END/);
});

test("C reads the whole message from before your prompt too, and reads nothing for a short one", async () => {
  const it = hub([]);
  await it.poll(); await it.press("C");
  assert.deepEqual(it.reads, []);
  await it.press("C");
  it.say("assistant", LONG); it.say("user", "and now?");
  await it.poll(); await it.press("C", ...toEnd);
  assert.match(it.text(), /THE VERY END/);
});

test("a failed read of the rest keeps the start, says so once, and C twice tries again", async () => {
  const it = hub([]);
  it.say("assistant", LONG);
  await it.poll();
  it.world.fail = "Bridge busy";
  await it.press("C");
  assert.match(it.text(), /Could not load the rest .*Bridge busy/);
  assert.match(it.text(), /A line of the long report/);
  const { length } = it.reads;
  await it.poll();
  assert.equal(it.reads.length, length, "no retry by itself");
  it.world.fail = undefined;
  await it.press("C", "C", ...toEnd);
  assert.match(it.text(), /THE VERY END/);
});
