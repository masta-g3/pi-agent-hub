import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { promptVersions, type ConversationPage } from "../src/core/conversation.js";
import { requestSessionInteraction, type InteractionRequest, type SessionInteractionState } from "../src/core/session-interaction.js";
import { BRANCH_MARK } from "../src/extension/branch-move.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";

type Manager = ReturnType<typeof SessionManager.create>;
const say = (manager: Manager, role: "user" | "assistant" | "system", text: string) => manager.appendMessage((role === "assistant"
  ? { role, content: [{ type: "text", text }], api: "x", provider: "x", model: "x", stopReason: "stop", timestamp: 1, usage: {} }
  : { role, content: [{ type: "text", text }], timestamp: 1 }) as never);
const texts = (manager: Manager) => manager.getBranch().flatMap((entry) => entry.type === "message" ? [(entry.message as { content: { text: string }[] }).content[0]!.text] : []);

/** A bridge over Pi's own session tree. `navigateTree` moves as Pi 1.12 does: to a prompt's parent, filling an empty editor. */
async function world() {
  const dir = await mkdtemp("/tmp/hmov.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  const manager = SessionManager.create(dir, dir);
  const pi = { idle: true, waiting: false, compacting: false, prompt: false, editor: "", sent: [] as unknown[], commands: 0, runs: true, cancelled: false,
    onTree: () => {}, onSend: (text: string) => { say(manager, "user", text); pi.idle = false; } };
  let server!: Awaited<ReturnType<typeof startSessionInteraction>>;
  let late: (() => Promise<void>) | undefined;
  const tree = { async navigateTree(id: string) {
    if (!pi.idle) throw new Error("Wait for the current response to finish before navigating the session tree.");
    if (pi.cancelled) return { cancelled: true };
    const entry = manager.getEntry(id)!;
    const prompt = entry.type === "message" && entry.message.role === "user";
    const leaf = prompt ? entry.parentId : id;
    if (leaf === null) manager.resetLeaf(); else manager.branch(leaf);
    server.branchChanged();
    pi.onTree();
    // As Pi's editor keeps any text it is given.
    if (prompt && !pi.editor.trim()) pi.editor = (entry.message as { content: { text: string }[] }).content[0]!.text.replace(/\r\n?/gu, "\n").replace(/\t/gu, "    ");
    return { cancelled: false };
  } };
  const adapter: InteractionAdapter = { managedId: "managed", piSessionId: "pi", env, forkVersion: "1.12.0",
    events: { on: (name, fn) => { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit: (name, value) => { bus.emit(name, value); } },
    getPiSessionId: () => "pi", getBranch: () => manager.getBranch(), getEntries: () => manager.getEntries(), isIdle: () => pi.idle, hasPendingMessages: () => pi.waiting,
    getEditorText: () => pi.editor, setEditorText: (text) => { pi.editor = text; }, compacting: () => pi.compacting, uiPromptOpen: () => pi.prompt, getCommands: () => [],
    abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {},
    sendUserMessage: (text, options) => { pi.sent.push([text, options]); pi.onSend(text as string); },
    markBranch: () => { manager.appendCustomEntry(BRANCH_MARK, {}); },
    inTree: (run) => { pi.commands += 1; late = () => run(tree); if (pi.runs) void late(); },
  };
  server = await startSessionInteraction(adapter);
  const request = (body: Record<string, unknown>) => requestSessionInteraction({ ...server.target, version: 1, id: crypto.randomUUID(), ...body } as InteractionRequest, env);
  const page = async () => await request({ kind: "read" }) as ConversationPage;
  const state = async () => await request({ kind: "state" }) as SessionInteractionState;
  return { pi, manager, adapter, server, request, page, state, late: () => late!(),
    async edit(prompt: string, text: string) {
      const { branchId, items } = await page();
      const item = items.find((entry) => entry.text === prompt)!;
      return await request({ kind: "edit-here", branchId, entryId: item.id, forkToken: item.forkToken, text });
    },
    async show(prompt: string, side: "previous" | "next") {
      const { branchId, items } = await page();
      return await request({ kind: "show-version", branchId, entryId: items.find((entry) => entry.text === prompt)!.versions![side]! });
    },
    versions: async () => (await page()).items.filter((item) => item.versions).map((item) => [item.text, item.versions!.index, item.versions!.count, Boolean(item.versions!.previous), Boolean(item.versions!.next)]),
    async close() { await server.close(); await rm(dir, { recursive: true, force: true }); } };
}
type World = Awaited<ReturnType<typeof world>>;
const talk = (w: World) => { for (const [role, text] of [["user", "Compare"], ["assistant", "Compared"], ["user", "Use SQLite"], ["assistant", "Used SQLite"], ["user", "Add tests"], ["assistant", "Added"]] as const) say(w.manager, role, text); };
const reply = (w: World, text: string) => { say(w.manager, "assistant", text); w.pi.idle = true; };

test("an edit continues the same conversation from before the prompt, once and literally, and every version stays reachable", async () => {
  const w = await world();
  try {
    talk(w);
    assert.deepEqual(await w.versions(), []);
    assert.deepEqual(await w.edit("Use SQLite", "/review $1 @file"), { delivery: "refused", reason: "The edit cannot be sent" });
    assert.deepEqual(await w.edit("Use SQLite", "Use DuckDB"), { delivery: "accepted" });
    assert.deepEqual(w.pi.sent, [["Use DuckDB", { expandPromptTemplates: false }]]);
    assert.deepEqual(texts(w.manager), ["Compare", "Compared", "Use DuckDB"]);
    assert.equal(w.pi.editor, "", "the old prompt is not left in Pi's editor");
    reply(w, "Used DuckDB");
    assert.deepEqual(await w.versions(), [["Use DuckDB", 2, 2, true, false]]);

    assert.deepEqual(await w.show("Use DuckDB", "previous"), { delivery: "accepted" });
    assert.deepEqual(texts(w.manager), ["Compare", "Compared", "Use SQLite", "Used SQLite", "Add tests", "Added"]);
    assert.deepEqual(await w.versions(), [["Use SQLite", 1, 2, false, true]]);
    const reopened = SessionManager.open(w.manager.getSessionFile()!);
    assert.deepEqual(texts(reopened), texts(w.manager), "a restart opens the version shown, before any reply");

    say(w.manager, "user", "Go on"); reply(w, "Going");
    await w.show("Use SQLite", "next");
    assert.deepEqual(texts(w.manager), ["Compare", "Compared", "Use DuckDB", "Used DuckDB"]);
    await w.show("Use DuckDB", "previous");
    assert.equal(texts(w.manager).at(-1), "Going", "a version opens where it was left");
    assert.deepEqual(w.pi.sent.length, 1, "showing a version sends nothing");
  } finally { await w.close(); }
});

test("the first prompt can be edited, and metadata or a system message before a prompt does not split its versions", async () => {
  const w = await world();
  try {
    say(w.manager, "system", "Tools"); talk(w);
    // Rules and Hub write their own entries after a move, and Pi a changed system prompt.
    w.pi.onTree = () => { w.manager.appendCustomEntry("workflow-runtime", {}); say(w.manager, "system", "More tools"); };
    await w.edit("Compare", "Contrast"); reply(w, "Contrasted");
    assert.deepEqual(texts(w.manager), ["Tools", "More tools", "Contrast", "Contrasted"]);
    await w.edit("Contrast", "Weigh"); reply(w, "Weighed");
    assert.deepEqual(await w.versions(), [["Weigh", 3, 3, true, false]]);
    await w.show("Weigh", "previous");
    assert.deepEqual(await w.versions(), [["Contrast", 2, 3, true, true]]);
  } finally { await w.close(); }
});

test("Send here says why it cannot run, and nothing moves or is sent", async () => {
  const w = await world();
  try {
    talk(w);
    assert.deepEqual((await w.state()).editHere, {});
    const { branchId, items } = await w.page();
    const pick = { kind: "edit-here", branchId, entryId: items[2]!.id, forkToken: items[2]!.forkToken, text: "Use DuckDB" };
    const cases: [Partial<World["pi"]>, RegExp][] = [[{ idle: false }, /^Agent is working/], [{ compacting: true, idle: false }, /^Agent is compacting/], [{ prompt: true, idle: false }, /question/], [{ waiting: true }, /waiting/]];
    for (const [patch, reason] of cases) {
      const before = { ...w.pi };
      Object.assign(w.pi, patch);
      assert.match((await w.state()).editHere!.unavailable!, reason);
      const refused = await w.request(pick) as { delivery: string; reason: string };
      assert.equal(refused.delivery, "refused");
      assert.match(refused.reason, reason);
      Object.assign(w.pi, before);
    }
    assert.equal(w.pi.commands, 0);
    for (const patch of [{ branchId: "older" }, { forkToken: "0".repeat(64) }, { entryId: "missing" }]) assert.equal((await w.request({ ...pick, ...patch }) as { delivery: string }).delivery, "refused");
    assert.equal((await w.request({ kind: "show-version", branchId, entryId: items[0]!.id }) as { delivery: string }).delivery, "refused", "not another version");
    w.pi.cancelled = true;
    assert.deepEqual(await w.request(pick), { delivery: "refused", reason: "Another extension stopped the move" });
    assert.deepEqual([texts(w.manager).length, w.pi.sent, w.pi.editor], [6, [], ""]);
  } finally { await w.close(); }
});

test("a run that starts between the press and the move, or during it, keeps the edit unsent", async () => {
  for (const during of [false, true]) {
    const w = await world();
    try {
      talk(w);
      const start = () => { w.pi.idle = false; if (during) say(w.manager, "user", "Typed in Pi"); };
      if (during) w.pi.onTree = start;
      else { const { inTree } = w.adapter; w.adapter.inTree = (run) => { start(); inTree!(run); }; }
      const result = await w.edit("Use SQLite", "Use DuckDB") as { delivery: string; reason: string };
      assert.equal(result.delivery, "refused");
      assert.match(result.reason, during ? /Another message started first/ : /Agent is working/);
      assert.deepEqual(w.pi.sent, []);
      assert.deepEqual(texts(w.manager).slice(-1), [during ? "Typed in Pi" : "Added"]);
    } finally { await w.close(); }
  }
});

test("a command Pi runs too late moves nothing", async () => {
  const w = await world();
  try {
    talk(w);
    w.pi.runs = false;
    const result = await w.edit("Use SQLite", "Use DuckDB") as { delivery: string; reason: string };
    assert.deepEqual(result, { delivery: "refused", reason: "Pi did not start the move; try again" });
    await w.late();
    assert.deepEqual([texts(w.manager).length, w.pi.sent], [6, []]);
  } finally { await w.close(); }
});

test("a draft in Pi's editor survives an edit", async () => {
  const w = await world();
  try {
    talk(w);
    w.pi.editor = "half a thought";
    await w.edit("Use SQLite", "Use DuckDB");
    assert.equal(w.pi.editor, "half a thought");
  } finally { await w.close(); }
});

test("text typed in Pi while it moves is kept, and an old prompt with tabs is still taken out", async () => {
  const w = await world();
  try {
    talk(w); say(w.manager, "user", "Do:\tthis"); say(w.manager, "assistant", "Done");
    await w.edit("Do:\tthis", "Do that"); reply(w, "Done that");
    assert.equal(w.pi.editor, "");
    w.pi.onTree = () => { w.pi.editor = "typed meanwhile"; };
    await w.show("Do that", "previous");
    assert.equal(w.pi.editor, "typed meanwhile");
    w.pi.editor = "";
    await w.edit("Use SQLite", "Use DuckDB");
    assert.equal(w.pi.editor, "typed meanwhile");
  } finally { await w.close(); }
});

test("an edit Pi throws back returns to the version that was shown, also after a restart", async () => {
  const w = await world();
  try {
    talk(w);
    // An unanswered prompt at the end: Pi can only return past it, so it is marked before it is left.
    say(w.manager, "user", "Unanswered");
    w.pi.onTree = () => { w.manager.appendCustomEntry("workflow-runtime", {}); };
    w.pi.onSend = () => { throw new Error("no"); };
    const result = await w.edit("Use SQLite", "Use DuckDB") as { delivery: string; reason: string };
    assert.deepEqual(result, { delivery: "refused", reason: "Pi did not take the edit" });
    assert.equal(texts(w.manager).at(-1), "Unanswered");
    assert.equal(texts(SessionManager.open(w.manager.getSessionFile()!)).at(-1), "Unanswered");
    assert.equal(w.pi.editor, "");
    assert.deepEqual(await w.versions(), []);
  } finally { await w.close(); }
});

test("once Pi has the edit, anything but that exact message is unconfirmed, and it is never sent again", async () => {
  const cases: ((w: World) => void)[] = [
    (w) => { say(w.manager, "user", "Changed by an extension"); },
    (w) => { w.server.branchChanged(); },
    () => {},
    // The conversation cannot be read any more.
    (w) => { const { getBranch } = w.adapter; let reads = 0; w.adapter.getBranch = () => { if (reads++ < 2) throw new Error("gone"); return getBranch(); }; },
  ];
  for (const [index, onSend] of cases.entries()) {
    const w = await world();
    try {
      talk(w);
      w.pi.onSend = () => onSend(w);
      assert.deepEqual(await w.edit("Use SQLite", "Use DuckDB"), { delivery: "unconfirmed" }, String(index));
      assert.equal(w.pi.sent.length, 1);
    } finally { await w.close(); }
  }
});

test("while Hub moves the conversation, other writes are refused", async () => {
  const w = await world();
  try {
    talk(w);
    w.pi.runs = false;
    const edit = w.edit("Use SQLite", "Use DuckDB");
    while (!w.pi.commands) await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(w.request({ kind: "send-message", text: "Hello", delivery: "send" }), /moving this conversation/);
    await assert.rejects(w.request({ kind: "set-model", provider: "x", model: "x" }), /moving this conversation/);
    assert.equal((await w.state()).editHere!.unavailable, "Hub is moving this conversation");
    await w.late();
    assert.deepEqual(await edit, { delivery: "accepted" });
    reply(w, "Used DuckDB");
    await w.request({ kind: "send-message", text: "Hello", delivery: "send" });
  } finally { await w.close(); }
});

test("neither a second move nor a reply starts until the first one's edit is recorded", async () => {
  const w = await world();
  try {
    talk(w);
    // Pi has the edit but does not show it, or that it works, yet.
    w.pi.onSend = () => {};
    const edit = w.edit("Use SQLite", "Use DuckDB");
    while (!w.pi.sent.length) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(await w.edit("Compare", "Contrast"), { delivery: "refused", reason: "Hub is moving this conversation" });
    await assert.rejects(w.request({ kind: "send-message", text: "Hello", delivery: "send" }), /moving this conversation/);
    assert.equal(w.pi.sent.length, 1);
    say(w.manager, "user", "Use DuckDB");
    assert.deepEqual(await edit, { delivery: "accepted" });
    assert.deepEqual((await w.state()).editHere, {});
  } finally { await w.close(); }
});

test("a reply written under one version is not sent to another", async () => {
  const w = await world();
  try {
    talk(w);
    await w.edit("Use SQLite", "Use DuckDB"); reply(w, "Used DuckDB");
    const { branchId } = await w.page();
    await w.show("Use DuckDB", "previous");
    const count = w.pi.sent.length;
    const images = [{ mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }];
    for (const body of [{ kind: "send-message" }, { kind: "send-images", images }]) await assert.rejects(w.request({ ...body, text: "Go on", delivery: "send", branchId }), /another version/);
    assert.equal(w.pi.sent.length, count);
    await w.request({ kind: "send-message", text: "Go on", delivery: "send", branchId: (await w.page()).branchId });
    assert.equal(w.pi.sent.length, count + 1);
  } finally { await w.close(); }
});

test("a subagent, an older Pi and an adapter without the command offer no edit here", async () => {
  for (const patch of [{ subagent: true }, { forkVersion: "1.10.0" }, { inTree: undefined }] as Partial<InteractionAdapter>[]) {
    const w = await world();
    try {
      talk(w);
      Object.assign(w.adapter, patch);
      assert.equal((await w.state()).editHere, undefined);
      const { branchId, items } = await w.page();
      await assert.rejects(w.request({ kind: "edit-here", branchId, entryId: items[0]!.id, forkToken: "0".repeat(64), text: "Other" }));
      assert.equal(w.pi.commands, 0);
    } finally { await w.close(); }
  }
});

test("versions: a version left on an unanswered prompt has no arrow target, and compaction or an unmoved session has none", () => {
  const manager = SessionManager.inMemory("/tmp");
  say(manager, "user", "One"); const base = say(manager, "assistant", "Done");
  const first = say(manager, "user", "Two"); say(manager, "assistant", "Two done");
  assert.equal(promptVersions(manager.getEntries(), manager.getBranch()).size, 0);
  manager.branch(base);
  const second = say(manager, "user", "Three");
  manager.branch(base);
  const third = say(manager, "user", "Four"); say(manager, "assistant", "Four done");
  assert.deepEqual(promptVersions(manager.getEntries(), manager.getBranch()).get(third), { index: 3, count: 3 }, "Pi would show the place before `Three`, not it");
  manager.branch(first);
  assert.deepEqual(promptVersions(manager.getEntries(), manager.getBranch()).get(first), { index: 1, count: 3 });
  manager.branch(second); say(manager, "assistant", "Three done");
  assert.deepEqual(promptVersions(manager.getEntries(), manager.getBranch()).get(second), { index: 2, count: 3, previous: first, next: third });
});
