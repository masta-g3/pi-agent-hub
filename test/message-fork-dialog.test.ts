import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { HistoricalForkInput } from "../src/app/session-lifecycle.js";
import { forkPromptToken, readConversation, type ConversationItem, type ConversationPage } from "../src/core/conversation.js";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import type { MessageForkResult } from "../src/tui/message-fork-dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { deferred, managedSession, tick } from "./helpers.js";

const ENTER = "\r", ESC = "\u001b", UP = "\u001b[A", DOWN = "\u001b[B", CTRL_J = "\n", CTRL_U = "\u0015", CTRL_X = "\u0018", CTRL_Y = "\u0019";
const paste = (text: string) => `\u001b[200~${text}\u001b[201~`;
const NOW = new Date(2026, 5, 1, 15, 0).getTime();
const at = (minute: number) => new Date(2026, 5, 1, 14, minute).getTime();
const token = "a".repeat(64);
const prompt = (id: string, text: string, minute = 0): ConversationItem => ({ id, role: "user", text, at: at(minute), forkToken: token });
const reply = (id: string): ConversationItem => ({ id, role: "assistant", text: `Reply ${id}` });
const page = (items: ConversationItem[], before?: string, branchId = "branch"): ConversationPage => ({ branchId, revision: "r", items, ...(before ? { before } : {}) });
const newest = page([prompt("one", "Compare storage options", 20), reply("r1"), prompt("two", "Use SQLite", 25), reply("r2")]);
const source = (values: Partial<RuntimeSession> = {}) =>
  managedSession("src", { title: "Storage", piSessionId: "pi-src", sessionFile: "/tmp/src.jsonl", interaction: { version: 1, instanceId: "bridge" }, ...values });
const forkRow = (input: HistoricalForkInput, values: Partial<RuntimeSession> = {}) => managedSession("fork", {
  title: "Fork · Storage", piSessionId: "pi-fork", status: "stopped",
  forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: input.selection.entryId, piSessionId: "pi-fork", submissionId: input.submissionId }, ...values,
});

/** The clipboard action works on macOS only, so both platforms are checked on every host. */
function onPlatform(platform: NodeJS.Platform, check: () => void): void {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...original, value: platform });
  try { check(); } finally { Object.defineProperty(process, "platform", original); }
}

function checkCopy(d: ReturnType<typeof dashboard>, text: string): void {
  onPlatform("linux", () => {
    assert.doesNotMatch(d.text(), /Ctrl\+Y|Copied/);
    d.type(CTRL_Y);
    assert.deepEqual(d.copied, []);
    assert.doesNotMatch(d.text(), /Copied/);
  });
  onPlatform("darwin", () => {
    assert.match(d.text(), /Ctrl\+Y Copy/);
    d.type(CTRL_Y);
    assert.deepEqual(d.copied, [text]);
    assert.match(d.text(), /Copied\./);
  });
}

function dashboard(options: { sessions?: RuntimeSession[]; load?: SessionsViewActions["loadConversation"]; send?: (input: HistoricalForkInput) => Promise<MessageForkResult>; rows?: number; width?: number } = {}) {
  const sessions = options.sessions ?? [source(), managedSession("other", { title: "Other" })];
  const controller = new SessionsController({ version: 1, sessions });
  controller.selectSession(sessions[0]!.id);
  const sent: HistoricalForkInput[] = [], copied: string[] = [], attached: string[] = [];
  const size = { rows: options.rows ?? 30, width: options.width ?? 100 };
  let clock = NOW;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, now: () => clock, terminalRows: () => size.rows,
    loadConversation: options.load ?? (async () => newest),
    forkFromMessage: (input) => { sent.push(input); return (options.send ?? (() => new Promise(() => {})))(input); },
    copy: (text) => { copied.push(text); },
    switchInsideTmux: (name) => { attached.push(name); }, attachOutsideTmux: (name) => { attached.push(name); },
  }, darkTheme);
  /** The registry as the next refresh would load it. */
  const setRows = (rows: RuntimeSession[]) => Object.assign(controller, { registry: { version: 1, sessions: rows }, rowsCache: undefined });
  const text = () => view.render(size.width).map(stripAnsi).join("\n");
  const type = (...keys: string[]) => { for (const key of keys) view.handleInput(key); };
  return {
    controller, view, sent, copied, attached, size, setRows, text, type,
    chars: (value: string) => type(...value),
    async open() { type(":", ..."fork from", ENTER); await tick(); await tick(); return text(); },
    async settle() { await tick(); await tick(); return text(); },
    mouse(row: string, button = 0, wait = 1_000) {
      clock += wait;
      const lines = text().split("\n");
      const y = lines.findIndex((line) => line.includes(row));
      assert.ok(y >= 0, `no row has ${row}`);
      type(`\u001b[<${button};${lines[y]!.indexOf(row) + 1};${y + 1}M`);
    },
  };
}

test("the picker lists editable prompts oldest first with the newest selected, and search narrows them", async () => {
  const d = dashboard({ load: async () => page([...newest.items, { ...prompt("cmd", "no token"), forkToken: undefined }]) });
  const text = await d.open();
  assert.ok(text.indexOf("14:20  Compare storage options") < text.indexOf("14:25  Use SQLite"));
  assert.match(text, /▎ 14:25 {2}Use SQLite/);
  assert.doesNotMatch(text, /Reply r1|no token|Earlier prompts/);
  d.chars("STOR");
  assert.match(d.text(), /Find: STOR/);
  assert.match(d.text(), /▎ 14:20 {2}Compare/);
  assert.doesNotMatch(d.text(), /Use SQLite/);
  d.chars("zz");
  assert.match(d.text(), /No loaded prompt matches/);
  d.type(CTRL_U, ENTER);
  assert.doesNotMatch(d.text(), /Edit in new session/);
  d.type(ESC);
  assert.doesNotMatch(d.text(), /Fork from message/);
});

test("prompts with the same words stay separate choices", async () => {
  const d = dashboard({ load: async () => page([prompt("first", "Go on", 1), prompt("second", "Go on", 2)]) });
  await d.open();
  d.type(UP, ENTER, ENTER);
  assert.deepEqual(d.sent[0]!.selection, { branchId: "branch", entryId: "first", forkToken: token });
});

test("pages without a prompt are read until one appears, and earlier pages keep the picked branch", async () => {
  const pages = [page([reply("r9")], "r9"), page([reply("r8")], "r8"), page([prompt("p2", "Second", 2)], "p2"), page([reply("r1")], "r1"), page([prompt("p1", "First", 1)])];
  const cursors: unknown[] = [];
  const d = dashboard({ load: async (_target, options) => { cursors.push(options); return pages.shift()!; } });
  const text = await d.open();
  assert.match(text, /Earlier prompts\s*│\n│▎ 14:02 {2}Second/);
  assert.equal(cursors.length, 3);
  d.type(UP);
  assert.match(d.text(), /▎ Earlier prompts/);
  assert.match(d.text(), /Enter Load/);
  d.type(ENTER);
  assert.match(await d.settle(), /▎ 14:01 {2}First/);
  assert.deepEqual(cursors.slice(1), ["r9", "r8", "p2", "r1"].map((before) => ({ before, branchId: "branch" })));
  assert.doesNotMatch(d.text(), /Earlier prompts/);
});

test("only a fully read conversation without prompts names the Pi requirement", async () => {
  const older = deferred<ConversationPage>();
  let reads = 0;
  const d = dashboard({ load: async () => reads++ ? older.promise : page([reply("r2")], "r2") });
  assert.doesNotMatch(await d.open(), /Requires Pi/);
  older.resolve(page([reply("r1")]));
  assert.match(await d.settle(), /No editable prompts\. Requires Pi 1\.11\+; reload Pi after updating\./);
});

test("a failed read retries; a late page for a closed picker is dropped", async () => {
  let fail = true;
  const late = deferred<ConversationPage>();
  const d = dashboard({ load: async () => { if (fail) throw new Error("Session interaction timed out"); return late.promise; } });
  assert.match(await d.open(), /timed out[\s\S]*Enter Retry/);
  fail = false;
  d.type(ENTER);
  assert.match(d.text(), /Loading prompts/);
  d.type(ESC);
  late.resolve(newest);
  assert.doesNotMatch(await d.settle(), /Fork from message/);
});

test("a branch change while reading older pages reloads the prompts and says so", async () => {
  let reads = 0;
  const d = dashboard({ load: async (_target, options) => {
    reads += 1;
    if (options && "before" in options) throw new Error("Conversation branch changed");
    return reads === 1 ? page([prompt("old", "Old branch")], "old") : page([prompt("new", "New branch")], undefined, "other");
  } });
  await d.open();
  d.type(UP, ENTER);
  const text = await d.settle();
  assert.match(text, /New branch/);
  assert.match(text, /Conversation changed; prompts reloaded/);
  assert.doesNotMatch(text, /Old branch/);
});

test("a replaced conversation reloads before a prompt can be chosen", async () => {
  const targets: string[] = [];
  const d = dashboard({ load: async (target) => { targets.push(target.piSessionId); return newest; } });
  await d.open();
  d.setRows([source({ piSessionId: "pi-new" })]);
  d.type(ENTER);
  assert.match(await d.settle(), /Session changed; prompts reloaded/);
  assert.deepEqual(targets, ["pi-src", "pi-new"]);
});

test("a turn recorded while the picker is open does not move the choice off its exact entry", async () => {
  const entry = (id: string, role: "user" | "assistant", text: string) => ({ type: "message", id, message: { role, content: [{ type: "text", text }] } });
  const branch = [entry("e1", "user", "Go on"), entry("e2", "assistant", "Done"), entry("e3", "user", "Go on"), entry("e4", "assistant", "Done")];
  const d = dashboard({ load: async (_target, options) => readConversation([...branch], { branchId: "branch", limit: 2, forks: true, ...(options && "before" in options ? { before: options.before } : {}) }) });
  await d.open();
  branch.push(entry("e5", "user", "Go on"), entry("e6", "assistant", "Done"));
  d.type(UP, ENTER);
  await d.settle();
  d.type(DOWN, ENTER, "!", ENTER);
  assert.deepEqual(d.sent.map(({ selection, text }) => [selection, text]), [[{ branchId: "branch", entryId: "e3", forkToken: forkPromptToken(branch[2]) }, "Go on!"]]);
});

test("the wheel moves the selection, a click selects and a double-click edits", async () => {
  const d = dashboard();
  await d.open();
  d.mouse("Use SQLite", 64);
  assert.match(d.text(), /▎ 14:20/);
  d.mouse("Use SQLite");
  assert.match(d.text(), /▎ 14:25/);
  d.mouse("Use SQLite", 0, 100);
  assert.match(d.text(), /Edit in new session/);
  d.type(ESC);
  await d.open();
  d.mouse("Enter Edit");
  assert.match(d.text(), /Edit in new session/);
});

test("the Conversation view keeps its own page while the picker reads another", async () => {
  const reads: unknown[] = [];
  const d = dashboard({ load: async (_target, options) => { reads.push(options); return page([prompt("one", "Compare", 1), reply("r1")], "one"); } });
  Object.assign((d.view as unknown as { actions: SessionsViewActions }).actions, { loadInteractionState: async (): Promise<SessionInteractionState> => ({ answerChannel: "rpiv-events", questionProtocol: true, pending: [], messageDelivery: "idle" }) });
  d.type("c");
  await d.settle();
  const reader = (d.view as unknown as { conversationReader: Record<string, unknown> }).conversationReader;
  const state = () => ["items", "before", "branchId", "following", "revision"].map((key) => reader[key]);
  const before = state();
  await d.open();
  d.type(ESC);
  assert.deepEqual(state(), before);
  assert.equal(reader.items, before[0]);
});

test("the editor sends literal multiline text once and says what is left out and shared", async () => {
  const d = dashboard();
  await d.open();
  d.type(ENTER);
  assert.match(d.text(), /Replacing "Use SQLite"/);
  assert.match(d.text(), /Later messages left out\. Both sessions can change the same files\./);
  d.type(CTRL_U, paste("  Use DuckDB\r\n\tkeep  the   schema"), CTRL_J, "\t", "x", " ");
  d.type(ENTER, ENTER);
  assert.equal(d.sent.length, 1);
  const { submissionId, ...sent } = d.sent[0]!;
  assert.match(submissionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(sent, { source: { managedId: "src", piSessionId: "pi-src", instanceId: "bridge" },
    selection: { branchId: "branch", entryId: "two", forkToken: token }, text: "  Use DuckDB\n\tkeep  the   schema\n\tx " });
  assert.match(d.text(), /Sending… Closing this does not stop it/);
  d.type("z", CTRL_X, CTRL_U);
  assert.match(d.text(), /Sending…/);
  assert.match(d.text(), /Use DuckDB/);
});

test("text the engine refuses is explained before anything is sent", async () => {
  const d = dashboard();
  await d.open();
  d.type(ENTER);
  for (const [text, reason] of [["  ", /Message is required/], [" /new", /Commands cannot be sent/], ["<skill name='x'>", /Skill blocks/], ["é".repeat(33_000), /over 64 KiB/]] as const) {
    d.type(CTRL_U, paste(text), ENTER);
    assert.match(d.text(), reason);
  }
  assert.equal(d.sent.length, 0);
});

test("a changed edit outlives Esc and a stopped original; an untouched prompt does not", async () => {
  const d = dashboard();
  await d.open();
  d.type(ENTER, ESC);
  assert.match(await d.open(), /Find:/);
  d.type(ENTER, "!", ESC);
  assert.match(await d.open(), /Edit in new session[\s\S]*Use SQLite!█/);
  d.type(ESC);
  d.setRows([source({ status: "stopped", interaction: undefined })]);
  const text = await d.open();
  assert.match(text, /Cannot send: the original stopped or changed\./);
  assert.match(text, /Use SQLite!/);
  d.type(ENTER, "x");
  assert.equal(d.sent.length, 0);
  assert.match(d.text(), /Use SQLite!\s*│/);
  checkCopy(d, "Use SQLite!");
  d.type(CTRL_X);
  assert.doesNotMatch(d.text(), /Edit in new session/);
  await d.open();
  assert.match(d.text(), /session is not live/);
});

test("Ctrl+X discards the edit and returns to the picker", async () => {
  const d = dashboard();
  await d.open();
  d.type(ENTER, "!", CTRL_X);
  assert.match(d.text(), /Find:[\s\S]*▎ 14:25/);
  d.type(ENTER);
  assert.match(d.text(), /Use SQLite█/);
});

test("the edit is separate from the reply draft", async () => {
  const d = dashboard();
  const drafts = (d.view as unknown as { replyDrafts: Map<string, unknown> }).replyDrafts;
  const draft = { target: interactionTarget(source()), input: { value: "my reply", cursor: 8 } };
  drafts.set("src", draft);
  await d.open();
  d.type(ENTER, "!", ENTER);
  assert.equal(drafts.get("src"), draft);
  assert.equal(draft.input.value, "my reply");
});

test("success selects the new row without attaching, only from the open editor on the original", async () => {
  for (const leave of ["stay", "close", "moved"] as const) {
    const result = deferred<MessageForkResult>();
    const d = dashboard({ send: () => result.promise });
    await d.open();
    d.type(ENTER, "!", ENTER);
    if (leave === "close") d.type(ESC);
    if (leave === "moved") d.controller.selectSession("other");
    d.setRows([source(), managedSession("other", { title: "Other" }), forkRow(d.sent[0]!)]);
    result.resolve({ status: "accepted", forkId: "fork" });
    const text = await d.settle();
    assert.equal(d.controller.selected()?.id, leave === "stay" ? "fork" : leave === "moved" ? "other" : "src", leave);
    assert.doesNotMatch(text, /Edit in new session/);
    if (leave !== "stay") assert.match(text, /Sent in new session → Fork · Storage/);
    assert.deepEqual(d.attached, []);
    d.controller.selectSession("src");
    assert.match(await d.open(), /Find:/, "the sent edit is gone");
  }
});

test("success never selects a fork row that already moved to another conversation", async () => {
  const result = deferred<MessageForkResult>();
  const d = dashboard({ send: () => result.promise });
  await d.open();
  d.type(ENTER, "!", ENTER);
  d.setRows([source(), forkRow(d.sent[0]!, { piSessionId: "pi-later" })]);
  result.resolve({ status: "accepted", forkId: "fork" });
  assert.match(await d.settle(), /Sent in new session/);
  assert.equal(d.controller.selected()?.id, "src");
});

test("closing and reopening during a send shows that send and then its result", async () => {
  const result = deferred<MessageForkResult>();
  const d = dashboard({ send: () => result.promise });
  await d.open();
  d.type(ENTER, "!", ENTER, ESC);
  assert.match(await d.open(), /Sending…/);
  d.type(ENTER, ESC);
  result.resolve({ status: "refused", reason: "Another fork is being prepared" });
  assert.match(await d.settle(), /Edit refused · Storage/);
  assert.match(await d.open(), /Use SQLite!█[\s\S]*Could not send: Another fork is being prepared/);
  assert.equal(d.sent.length, 1);
  d.type(ENTER);
  assert.equal(d.sent.length, 2, "a refusal created nothing, so the user may send again");
  assert.notEqual(d.sent[0]!.submissionId, d.sent[1]!.submissionId);
});

test("a pending send offers no fork, also in a short window where its row already exists", async () => {
  const d = dashboard({ rows: 10, width: 60 });
  await d.open();
  d.type(ENTER, "!", ENTER);
  d.setRows([source(), forkRow(d.sent[0]!, { piSessionId: undefined, pendingFork: { file: "/f", device: "1", inode: "1", piSessionId: "pi-fork" } })]);
  assert.match(d.text(), /Sending/);
  assert.doesNotMatch(d.text(), /Go to fork/);
  d.type(ENTER);
  assert.equal(d.controller.selected()?.id, "src");
});

test("a changed branch keeps the text but can never be sent again", async () => {
  const d = dashboard({ send: async () => ({ status: "refused", reason: "Conversation branch changed" }) });
  await d.open();
  d.type(ENTER, "!", ENTER);
  assert.match(await d.settle(), /Use SQLite![\s\S]*Cannot send: the original stopped or changed/);
  d.type(ENTER);
  assert.equal(d.sent.length, 1);
});

for (const [status, words] of [["saved-not-sent", /Not sent\. The session is saved without this edit\./], ["unconfirmed", /Not confirmed\. Check this fork before resending\./]] as const) {
  test(`${status} keeps the edit, never resends and goes to the existing fork`, async () => {
    const d = dashboard({ send: async () => ({ status, forkId: "fork" }) });
    await d.open();
    d.type(ENTER, "!", ENTER);
    d.setRows([source(), forkRow(d.sent[0]!)]);
    const text = await d.settle();
    assert.match(text, words);
    assert.match(text, /Use SQLite!/);
    checkCopy(d, "Use SQLite!");
    d.type(ENTER);
    assert.equal(d.controller.selected()?.id, "fork");
    assert.deepEqual([d.sent.length, d.attached.length], [1, 0]);
    d.controller.selectSession("src");
    assert.match(await d.open(), words, "the edit stays until discarded");
    // A fork that moved to another conversation is no longer the one this send created.
    d.setRows([source(), forkRow(d.sent[0]!, { piSessionId: "pi-later" })]);
    assert.doesNotMatch(d.text(), /Go to fork/);
    d.type(ENTER);
    assert.equal(d.controller.selected()?.id, "src");
  });
}

test("a send without a known result finds its fork only by the exact submission", async () => {
  const d = dashboard({ send: async () => ({ status: "unconfirmed", reason: "socket closed" }) });
  await d.open();
  d.type(ENTER, "!", ENTER);
  assert.match(await d.settle(), /Not confirmed\. No matching session found; check before resending\. socket closed/);
  d.type(ENTER);
  assert.equal(d.controller.selected()?.id, "src");
  const twin = { ...forkRow(d.sent[0]!), id: "twin" };
  d.setRows([source(), forkRow(d.sent[0]!), twin]);
  assert.doesNotMatch(d.text(), /Go to fork/, "two matches are ambiguous");
  d.setRows([source(), forkRow(d.sent[0]!)]);
  assert.match(d.text(), /Enter Go to fork/);
  d.type(ENTER);
  assert.equal(d.controller.selected()?.id, "fork");
  assert.equal(d.sent.length, 1);
});

test("a busy original can be edited and is named in the warning", async () => {
  const d = dashboard({ sessions: [source({ status: "running" })] });
  await d.open();
  d.type(ENTER);
  assert.match(d.text(), /Original still working\. Both can change the same files\./);
  const row = d.text().split("\n").findIndex((line) => line.includes("Enter Send"));
  d.setRows([source({ status: "waiting" })]);
  assert.match(d.text(), /Both sessions can change the same files/);
  assert.equal(d.text().split("\n").findIndex((line) => line.includes("Enter Send")), row);
});

test("every size keeps the source, two text rows, the warning and the send key, and typing never moves the footer", async () => {
  for (const width of [30, 40, 60, 80, 140]) for (const rows of [10, 12, 16, 24, 40]) for (const status of ["idle", "running"] as const) {
    const d = dashboard({ sessions: [source({ status })], width, rows });
    const label = `${width}x${rows} ${status}`;
    const picker = await d.open();
    assert.match(picker, /Find:[\s\S]*Use SQLite[\s\S]*Enter Edit/, label);
    d.type(ENTER, CTRL_U, paste("first line\nsecond line\nthird 界界 line"));
    const lines = d.text().split("\n");
    assert.ok(lines.length <= rows && lines.every((line) => visibleWidth(line) <= width), label);
    const text = lines.join("\n");
    assert.match(text, /Replacing "/, label);
    assert.match(text, /second line[\s\S]*third 界界 line█/, label);
    assert.match(text.replace(/[│\s]+/g, " "), /Later (messages left out|omitted)/, label);
    assert.match(text.replace(/[│\s]+/g, " "), /files/, label);
    const footer = lines.findIndex((line) => line.includes("Enter Send"));
    assert.ok(footer > 0, label);
    d.type(CTRL_U, ENTER);
    const refused = d.text().split("\n");
    assert.match(refused.join("\n"), /Message is required/, label);
    assert.equal(refused.findIndex((line) => line.includes("Enter Send")), footer, label);
    d.type(paste("a\n".repeat(50)));
    assert.equal(d.text().split("\n").findIndex((line) => line.includes("Enter Send")), footer, label);
  }
  const short = dashboard({ rows: 9 });
  assert.match(await short.open(), /Resize to use this dialog/);
});
