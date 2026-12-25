import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { readConversation, toolDetail, TOOL_TEXT_BYTES, type ConversationPage, type ToolDetail } from "../src/core/conversation.js";
import { callResult } from "../src/core/transcript.js";
import { INTERACTION_BYTE_CAP, isWriteRequest, parseInteractionRequest, requestSessionInteraction, type InteractionRequest } from "../src/core/session-interaction.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import { ConversationReader } from "../src/tui/conversation.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { SessionsController } from "../src/app/controller.js";
import { stripAnsi } from "../src/tui/theme.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createWebServer, type WebServerDeps } from "../src/web/server.js";
import { managedSession, tick } from "./helpers.js";

const START = Date.parse("2026-12-24T10:00:00.000Z");
const entry = (id: string, message: unknown, seconds = 0) => ({ type: "message", id, timestamp: new Date(START + seconds * 1000).toISOString(), message });
const call = (id: string, name: string, args: unknown) => ({ type: "toolCall", id, name, arguments: args });
const says = (id: string, content: unknown[], seconds = 0) => entry(id, { role: "assistant", content }, seconds);
const result = (toolCallId: string, toolName: string, text: string, over: Record<string, unknown> = {}, seconds = 0) =>
  entry(`r-${toolCallId}`, { role: "toolResult", toolCallId, toolName, content: [{ type: "text", text }], isError: false, ...over }, seconds);
const lines = (branch: unknown[], options = {}) => readConversation(branch, { branchId: "b", tools: true, cwd: "/repo", ...options }).items.flatMap((item) => item.tools ?? []);
const DIFF = " 1 one\n-2 two\n+2 TWO\n+3 three\n   ...";

test("a tool line says whether its call failed, how long it took and what an edit changed, never its output", () => {
  const branch = [
    says("a", [call("c1", "bash", { command: "npm test" })]), result("c1", "bash", "SECRET", {}, 4),
    says("b", [call("c2", "edit", { path: "/repo/a.ts", edits: [] })], 5), result("c2", "edit", "ok", { details: { diff: DIFF } }, 6),
    says("c", [call("c3", "bash", { command: "false" })], 7), result("c3", "bash", "SECRET", { isError: true }, 16),
    says("d", [call("c4", "bash", { command: "sleep 9" })], 17),
  ];
  assert.deepEqual(lines(branch), [
    { tool: "bash", detail: "npm test", call: "a:0", ms: 4000 },
    { tool: "edit", detail: "a.ts", call: "b:0", ms: 1000, added: 2, removed: 1 },
    { tool: "bash", detail: "false", call: "c:0", failed: true, ms: 9000 },
    { tool: "bash", detail: "sleep 9", call: "d:0", pending: true },
  ]);
  assert.equal(JSON.stringify(readConversation(branch, { branchId: "b" })).includes("\"tools\""), false);
});

test("calls that ran together show only a measured time: Pi stores their results at once", () => {
  const branch = [says("a", [call("c1", "read", { path: "x" }), call("c2", "bash", { command: "sleep 9" })]), result("c1", "read", "x", {}, 9), result("c2", "bash", "", {}, 9)];
  assert.deepEqual(lines(branch).map((line) => line.ms), [undefined, undefined]);
  assert.deepEqual(lines(branch, { toolMs: (id: string) => id === "c1" ? 12 : undefined }).map((line) => line.ms), [12, undefined]);
});

test("every call of a long run has its own line: past thirty they go on in an item of their own", () => {
  const calls = Array.from({ length: 65 }, (_, index) => call(`c${index}`, "bash", { command: `call ${index}` }));
  const page = readConversation([says("a", [{ type: "text", text: "Look" }, ...calls])], { branchId: "b", tools: true });
  assert.deepEqual(page.items.map((item) => [item.id, item.text, item.tools!.length, item.interim]), [["a", "Look", 30, true], ["a:c31", "", 30, true], ["a:c61", "", 5, true]]);
  assert.equal(page.items.some((item) => item.moreTools), false);
  assert.deepEqual(page.items.flatMap((item) => item.tools!).map((line) => line.detail), calls.map((_, index) => `call ${index}`));
});

const only = (block: unknown, results: unknown[] = []) => toolDetail([says("a", [block]), ...results], "a:0")!;
const texts = (detail: ToolDetail) => detail.sections.map(({ label, text }) => [label, text]);

test("a command opens to all its lines and its output; a failed or running one says so", () => {
  const block = call("c", "bash", { command: "cd x\nnpm test" });
  const done = only(block, [result("c", "bash", "one\ntwo\n")]);
  assert.deepEqual(texts(done), [["Command", "cd x\nnpm test"], ["Output", "one\ntwo\n"]]);
  assert.deepEqual(done.sections.map((section) => section.lines), [2, 2]);
  assert.deepEqual(only(block), { sections: [{ label: "Command", lines: 2, text: "cd x\nnpm test" }], pending: true });
});

test("an edit opens as Pi's diff, one that failed as what it asked for with the error, a write as its text", () => {
  const edit = call("c", "edit", { path: "/repo/a.ts", edits: [{ oldText: "a\nb", newText: "c" }] });
  const done = only(edit, [result("c", "edit", "ok", { details: { diff: DIFF } })]);
  assert.equal(done.path, "/repo/a.ts");
  assert.deepEqual(done.sections, [{ label: "Change", lines: 5, text: DIFF, diff: "numbered" }]);
  const failed = only(edit, [result("c", "edit", "not found", { isError: true, details: {} })]);
  assert.deepEqual(texts(failed), [["Change asked for", "-a\n-b\n+c"], ["Error", "not found"]]);
  assert.deepEqual(texts(only(call("c", "write", { path: "n.ts", content: "new\n" }), [result("c", "write", "ok")])), [["Written", "new\n"]]);
});

test("a read names the lines it holds, without Pi's note about the rest", () => {
  const read = (args: object, text: string) => only(call("c", "read", { path: "a.ts", ...args }), [result("c", "read", text)]).sections[0]!;
  assert.deepEqual(read({}, "one\ntwo\n"), { label: "Lines 1–2", lines: 2, text: "one\ntwo\n" });
  assert.equal(read({ offset: 10, limit: 2 }, "a\nb\n\n[38 more lines in file. Use offset=12 to continue.]").label, "Lines 10–11 of 49");
  assert.equal(read({}, "a\nb\n\n[Showing lines 1-2 of 900 (50.0KB limit). Use offset=3 to continue.]").label, "Lines 1–2 of 900");
});

test("another tool opens to its arguments and result; a picture is only a size, and control text is gone", () => {
  const detail = only(call("c", "fetch", { url: "https://x", deep: { a: 1 } }), [result("c", "fetch", "", { content: [{ type: "text", text: "\x1b[31mred\x1b[0m\x1b]52;c;SECRET\x07" }, { type: "image", mimeType: "image/png", data: Buffer.alloc(300).toString("base64") }] })]);
  assert.deepEqual(texts(detail), [["Arguments", "url: https://x\ndeep: {\n  \"a\": 1\n}"], ["Result", "red"]]);
  assert.deepEqual(detail.pictures, [{ bytes: 300 }]);
  assert.equal(JSON.stringify(detail).includes("SECRET"), false);
});

test("text between two terminal links stays, and an older bridge's command claims no success", () => {
  const link = (name: string) => `\x1b]8;;file:///${name}\x1b\\${name}\x1b]8;;\x1b\\`;
  assert.equal(only(call("c", "bash", { command: "x" }), [result("c", "bash", `${link("a.ts")} one\nIMPORTANT\n${link("b.ts")} end`)]).sections[1]!.text, "a.ts one\nIMPORTANT\nb.ts end");
  assert.equal(only(call("c", "bash", { command: "x" }), [result("c", "bash", "\x1b(B\x1b[mplain\x1b7\x1b=\0 <b>text</b>")]).sections[1]!.text, "plain <b>text</b>");
  assert.deepEqual(callResult({ tool: "bash", detail: "npm test" }, false), { text: "" });
  assert.equal(callResult({ tool: "bash", call: "a:0" }, false).state, "done");
});

test("a long output keeps its start and end in whole lines and counts the middle", () => {
  const all = Array.from({ length: 20_000 }, (_, index) => `line ${index} é`).join("\n");
  const [, output] = only(call("c", "bash", { command: "x" }), [result("c", "bash", all)]).sections;
  const { text, tail, skipped, lines: count } = output!;
  assert.equal(count, 20_000);
  assert.ok(Buffer.byteLength(text + tail) <= TOOL_TEXT_BYTES && Buffer.byteLength(text + tail) > TOOL_TEXT_BYTES * 0.9);
  assert.ok(text.startsWith("line 0 é\n") && text.endsWith(" é\n") && tail!.startsWith("line ") && tail!.endsWith("line 19999 é"));
  assert.equal(text.split("\n").length - 1 + skipped!.lines + tail!.split("\n").length, 20_000);
  assert.equal(skipped!.bytes, Buffer.byteLength(all) - Buffer.byteLength(text + tail));
  // One line without a break is still cut between characters.
  const [, one] = only(call("c", "bash", { command: "x" }), [result("c", "bash", "é".repeat(80_000))]).sections;
  assert.doesNotMatch(one!.text + one!.tail, /\uFFFD/u);
});

test("only a work call of the supplied branch opens; a repeated id takes the result after its own call", () => {
  const branch = [says("a", [{ type: "thinking", thinking: "SECRET" }, call("same", "bash", { command: "1" })]), result("same", "bash", "first"),
    says("b", [call("same", "bash", { command: "2" })]), entry("r2", { role: "toolResult", toolCallId: "same", toolName: "bash", content: [{ type: "text", text: "second" }] }),
    says("q", [call("ask", "ask_user_question", {})]), says("p", [call("x", "bash", {})])];
  assert.equal(toolDetail(branch, "a:1")!.sections[1]!.text, "first");
  assert.equal(toolDetail(branch, "b:0")!.sections[1]!.text, "second");
  // Pi keeps the entries before a compaction on the branch, so their calls still open.
  const compacted = [...branch, { type: "compaction", id: "z", summary: "SECRET", firstKeptEntryId: "p" }];
  assert.equal(toolDetail(compacted, "a:1")!.sections[1]!.text, "first");
  assert.equal(readConversation(compacted, { branchId: "b", tools: true }).items.flatMap((item) => item.tools ?? []).length, 3);
  for (const gone of ["a:0", "a:9", "q:0", "r2:0", "other:0"]) assert.equal(toolDetail(branch, gone), undefined, gone);
});

async function bridge(overrides: Partial<InteractionAdapter> = {}) {
  const dir = await mkdtemp("/tmp/hc-tool.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  const server = await startSessionInteraction({
    managedId: "managed", piSessionId: "pi", env,
    events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
    getPiSessionId: () => "pi", getBranch: () => [], isIdle: () => true, hasPendingMessages: () => false,
    getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], sendUserMessage() {},
    abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {}, ...overrides,
  });
  return { server, request: (body: Record<string, unknown>) => requestSessionInteraction({ ...server.target, version: 1, id: crypto.randomUUID(), ...body } as InteractionRequest, env),
    async close() { await server.close(); await rm(dir, { recursive: true, force: true }); } };
}

test("the bridge opens one call of the shown branch, also of a helper and past the ordinary frame", async () => {
  // Quotes and line breaks double as JSON: the worst case for the frame.
  const worst = "\"\n".repeat(60_000);
  const branch = [says("a", [call("c", "bash", { command: worst })]), result("c", "bash", worst)];
  for (const readOnly of [false, true]) {
    const b = await bridge({ getBranch: () => branch, readOnly });
    try {
      const { branchId } = await b.request({ kind: "read", tools: true }) as ConversationPage;
      const detail = await b.request({ kind: "tool", branchId, call: "a:0" }) as ToolDetail;
      assert.ok(JSON.stringify(detail).length > INTERACTION_BYTE_CAP);
      assert.equal(detail.sections[1]!.lines, 60_000 * 1);
      await assert.rejects(b.request({ kind: "tool", branchId, call: "gone:0" }), /Tool call unavailable/u);
      await assert.rejects(b.request({ kind: "tool", branchId, call: "a:0", instanceId: "old" }), /unavailable/u);
      b.server.branchChanged();
      await assert.rejects(b.request({ kind: "tool", branchId, call: "a:0" }), /Conversation branch changed/u);
    } finally { await b.close(); }
  }
  const base = { version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "tool", branchId: "b", call: "e:0" };
  const parsed = parseInteractionRequest(base);
  // A read, so output is never kept in a receipt.
  assert.equal(parsed && isWriteRequest(parsed), false);
  for (const bad of [{ call: "e" }, { call: "../x:0" }, { call: "e:-1" }, { call: undefined }, { branchId: undefined }]) assert.equal(parseInteractionRequest({ ...base, ...bad }), undefined);
});

test("the web opens a call of the exact conversation and bridge, uncached, for a parent and a helper", async () => {
  const asked: unknown[] = [];
  let fail: string | undefined;
  const answer: ToolDetail = { sections: [{ label: "Output", lines: 1, text: "OUTPUT" }] };
  const branch = [says("a", [call("c", "bash", { command: "npm test" })]), result("c", "bash", "OUTPUT", { isError: true }, 2)];
  const deps = {
    staticDir: ".", sessions: () => [managedSession("a", { piSessionId: "pi-a", status: "running", interaction: { version: 1, instanceId: "i-a" } }), managedSession("child", { kind: "subagent", parentId: "a", status: "running" })],
    loadState: async () => ({ questionProtocol: true, answerChannel: "rpiv-events", pending: [] }), loadConversation: async () => readConversation(branch, { branchId: "b", tools: true }),
    identify: async () => ({ piSessionId: "pi-c", instanceId: "i-c" }),
    async loadTool(target: unknown, branchId: string, id: string) { asked.push([target, branchId, id]); if (fail) throw new Error(fail); return answer; },
  } as unknown as WebServerDeps;
  const web = createWebServer(deps);
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const root = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}/api/sessions/a`;
  const own = "piSessionId=pi-a&instanceId=i-a";
  const helper = "piSessionId=pi-c&instanceId=i-c";
  const status = async (path: string) => (await fetch(`${root}${path}`)).status;
  try {
    const list = await (await fetch(root)).text();
    assert.equal(list.includes("OUTPUT"), false, "the list never carries output");
    assert.deepEqual((JSON.parse(list) as { conversation: ConversationPage }).conversation.items[0]!.tools, [{ tool: "bash", detail: "npm test", call: "a:0", failed: true, ms: 2000 }]);
    const ok = await fetch(`${root}/tool?${own}&branch=b&call=a:0`);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ok.json(), answer);
    assert.equal(await status(`/agents/child/tool?${helper}&branch=b&call=a:0`), 200);
    assert.deepEqual(asked, [[{ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }, "b", "a:0"], [{ managedId: "child", piSessionId: "pi-c", instanceId: "i-c" }, "b", "a:0"]]);
    assert.equal(await status("/tool?piSessionId=pi-a&instanceId=old&branch=b&call=a:0"), 409);
    assert.equal(await status("/agents/child/tool?piSessionId=pi-c&instanceId=old&branch=b&call=a:0"), 409);
    for (const query of ["branch=b&call=a", "branch=b", "call=a:0"]) assert.equal(await status(`/tool?${own}&${query}`), 400, query);
    assert.equal(asked.length, 2);
    fail = "Conversation branch changed";
    assert.equal(await status(`/tool?${own}&branch=old&call=a:0`), 409);
    fail = "Tool call unavailable";
    assert.equal(await status(`/tool?${own}&branch=b&call=a:0`), 503);
  } finally { await web.close(); }
});

const WORK = () => [entry("u", { role: "user", content: "Fix it" }), says("a", [{ type: "text", text: "First look." }, call("c1", "read", { path: "/repo/a.ts" })]), result("c1", "read", "text"),
  says("b", [{ type: "text", text: "Now test." }, call("c2", "bash", { command: "npm test" })], 60), result("c2", "bash", "one\ntwo", { isError: true }, 69)];

test("the terminal folds a turn's work to one line that opens to its notes and calls", () => {
  const reader = new ConversationReader();
  reader.accept(readConversation([...WORK(), entry("z", { role: "assistant", content: "Fixed." }, 120)], { branchId: "b", tools: true, cwd: "/repo" }));
  const draw = (width = 60, height = 30) => reader.render(width, height).map((line) => stripAnsi(line).trimEnd());
  assert.deepEqual(draw().filter((line) => line.trim()), ["  YOU", "  Fix it", "  ▸ Worked 2m · 2 tools · 1 failed", "  PI", "  Fixed."]);
  assert.equal(reader.choice, "some");
  reader.step(1);
  assert.ok(draw().includes("▎ ▸ Worked 2m · 2 tools · 1 failed"));
  assert.equal(reader.toggle(), true);
  const text = draw().join("\n");
  assert.match(text, /▾ Worked 2m.*\n {4}First look\. +\d\d:\d\d\n {4}│ read {3}a\.ts\n {4}Now test\. +\d\d:\d\d\n {4}│ bash {3}npm test +× Failed 9s\n/u);
  // The mark walks the calls and stays on the last one.
  for (let index = 0; index < 3; index += 1) reader.step(1);
  assert.equal(reader.toggle(), true);
  assert.deepEqual(reader.unread(), ["b:1"]);
  assert.deepEqual(reader.unread(), [], "read once");
  assert.match(draw().join("\n"), /Loading…/u);
  reader.showCall("b:1", { detail: toolDetail(WORK(), "b:1")! });
  assert.match(draw().join("\n"), /npm test +× Failed 9s\n {4}│ {3}Output · 2 lines\n {4}│ {3}one\n {4}│ {3}two\n/u);
  for (const width of [30, 44, 90]) assert.ok(draw(width).every((line) => visibleWidth(line) <= width));
  reader.toggle();
  assert.doesNotMatch(draw().join("\n"), /Output/u);
});

test("the terminal keeps a running turn's newest note under its line, and reads an open call again once it ended", () => {
  const reader = new ConversationReader();
  const branch = WORK();
  const ended = branch.pop()!;
  const page = () => readConversation(branch, { branchId: "b", tools: true, cwd: "/repo" });
  reader.working = true;
  reader.accept(page());
  const draw = (height = 30) => reader.render(60, height).map((line) => stripAnsi(line).trimEnd()).join("\n");
  assert.match(draw(), /▸ Working · 2 tools · 2 notes\n {4}Now test\./u);
  assert.doesNotMatch(draw(), /First look/u);
  reader.step(1); reader.toggle(); draw(); reader.step(1); reader.step(1); reader.toggle();
  assert.match(draw(), /npm test +Running/u);
  reader.showCall(reader.unread()[0]!, { detail: toolDetail(branch, "b:1")! });
  assert.match(draw(), /Still running/u);
  assert.deepEqual(reader.unread(), []);
  branch.push(ended);
  reader.accept(page());
  assert.deepEqual(reader.unread(), ["b:1"]);
});

test("closing a call from inside its long output leaves the reader at its line", () => {
  const reader = new ConversationReader();
  const branch = [says("a", [call("c", "bash", { command: "npm test" })]), result("c", "bash", Array.from({ length: 200 }, (_, index) => `row ${index}`).join("\n"))];
  reader.accept(readConversation(branch, { branchId: "b", tools: true }));
  const draw = () => reader.render(60, 10).map(stripAnsi).join("\n");
  draw(); reader.step(1); reader.toggle(); draw(); reader.step(1); reader.toggle(); reader.showCall("a:0", { detail: toolDetail(branch, "a:0")! });
  draw(); reader.scroll(50);
  assert.match(draw(), /^▎ {3}│ bash {3}npm test/u, "the call's line stays above its output");
  assert.match(draw(), /row 5\d/u);
  reader.toggle();
  assert.match(draw(), /npm test/u);
  assert.doesNotMatch(draw(), /row/u);
});

test("choosing reaches calls off screen, up and down scroll one line, and a reply is shown from its start", () => {
  const reader = new ConversationReader();
  const branch: unknown[] = [entry("u", { role: "user", content: "Go" }), says("a", Array.from({ length: 65 }, (_, index) => call(`c${index}`, "bash", { command: `step ${index}` })))];
  reader.accept(readConversation(branch, { branchId: "b", tools: true }));
  const draw = () => reader.render(60, 10).map((line) => stripAnsi(line).trimEnd());
  draw(); reader.step(1); reader.toggle(); draw();
  for (let index = 0; index < 40; index += 1) {
    reader.step(1);
    assert.equal(draw().filter((line) => line.startsWith("▎")).length, 1, `step ${index} is on screen`);
  }
  assert.match(draw().find((line) => line.startsWith("▎"))!, /step 39/u);
  const before = draw();
  reader.scroll(1);
  assert.deepEqual(draw().slice(0, 9).map((line) => line.slice(1)), before.slice(1).map((line) => line.slice(1)));
  reader.end(); draw();
  branch.push(says("b", [{ type: "text", text: "One more." }, call("x", "bash", { command: "last" })]), entry("z", { role: "assistant", content: Array.from({ length: 30 }, (_, index) => `Line ${index}`).join("\n\n") }));
  reader.accept(readConversation(branch, { branchId: "b", tools: true }));
  assert.deepEqual(draw().slice(0, 2), ["  PI", "  Line 0"]);
});

test("paging back in an opened turn skips no row, and a reader inside one keeps it when old items are dropped", () => {
  const branch: unknown[] = [entry("u", { role: "user", content: "Go" })];
  for (let index = 0; index < 150; index += 1) branch.push(says(`n${index}`, [{ type: "text", text: `Note ${index}.` }, call(`c${index}`, "bash", { command: `step ${index}` })]));
  const read = (before?: string) => readConversation(branch, { branchId: "b", tools: true, ...(before ? { before } : {}) });
  const reader = new ConversationReader();
  reader.accept(read());
  const draw = () => reader.render(60, 10).map((line) => stripAnsi(line).replace(/ +\d\d:\d\d$/u, "").trimEnd());
  draw(); reader.step(1); reader.toggle(); draw();
  reader.scroll(1_000);
  const seen = new Set<string>();
  for (let press = 0; press < 400; press += 1) {
    for (const line of draw()) { const step = /step (\d+)/u.exec(line)?.[1]; if (step) seen.add(step); }
    reader.scroll(-1); draw();
    if (reader.atTop && reader.before) { const rows = draw().slice(1); reader.accept(read(reader.before), true); assert.deepEqual(draw().slice(1), rows); }
  }
  assert.equal(seen.size, 150);
  // Inside the turn, more than the reader holds arrives: what goes is not what is read.
  reader.scroll(40);
  const rows = draw();
  for (let index = 0; index < 24; index += 1) { branch.push(entry(`big${index}`, { role: "assistant", content: "word ".repeat(12_000) })); reader.accept(read()); assert.deepEqual(draw(), rows, `after ${index}`); }
});

test("a reader at the blank row under a turn stays there when an earlier page extends the turn", () => {
  const branch: unknown[] = [entry("u0", { role: "user", content: "First" })];
  for (let index = 0; index < 30; index += 1) branch.push(says(`n${index}`, [{ type: "text", text: `Note ${index}.` }, call(`c${index}`, "bash", { command: `step ${index}` })]));
  for (let index = 0; index < 8; index += 1) branch.push(entry(`m${index}`, { role: index % 2 ? "user" : "assistant", content: `Message ${index}` }));
  const read = (before?: string) => readConversation(branch, { branchId: "b", tools: true, ...(before ? { before } : {}) });
  const reader = new ConversationReader();
  reader.accept(read());
  const draw = () => reader.render(60, 8).map((line) => stripAnsi(line).trimEnd());
  draw(); reader.home(); draw(); reader.scroll(1);
  const rows = draw();
  assert.deepEqual(rows.slice(0, 3), ["", "  PI", "  Message 0"]);
  reader.accept(read(reader.before), true);
  assert.deepEqual(draw(), rows);
});

test("the dashboard reads a call only on Enter, from the conversation it shows", async () => {
  const session = managedSession("a", { piSessionId: "pi-a", status: "idle", interaction: { version: 1, instanceId: "i-a" } });
  const asked: unknown[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session] }), () => {}, {
    interactionTarget: () => ({ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }), loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => readConversation(WORK(), { branchId: "b", tools: true, cwd: "/repo" }),
    loadTool: async (...args) => { asked.push(args); return toolDetail(WORK(), "b:1")!; }, terminalRows: () => 40, now: () => 0,
  });
  const draw = () => stripAnsi(view.render(120).join("\n"));
  draw(); view.handleInput("c"); await tick();
  assert.match(draw(), /▸ Worked/u);
  view.handleInput("\x1b[A"); assert.doesNotMatch(draw(), /Enter Open\/close/u, "up only scrolls");
  view.handleInput("\x1b[D"); assert.match(draw(), /Enter Open\/close/u);
  view.handleInput("\r"); draw(); view.handleInput("\x1b[C"); view.handleInput("\x1b[C");
  assert.deepEqual(asked, []);
  view.handleInput("\r"); await tick();
  assert.deepEqual(asked, [[{ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }, "b", "b:1"]]);
  assert.match(draw(), /│ {3}two/u);
  view.disposeInteraction();
});

test("the dashboard reads a call again when it ended while its answer was on the way", async () => {
  const branch = WORK();
  const ended = branch.pop()!;
  let now = 0;
  let calls = 0;
  let answer!: () => void;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [managedSession("a", { piSessionId: "pi-a", status: "running", interaction: { version: 1, instanceId: "i-a" } })] }), () => {}, {
    interactionTarget: () => ({ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }), loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => readConversation(branch, { branchId: "b", tools: true, cwd: "/repo" }),
    loadTool: async (_target, _branch, id) => { const detail = toolDetail(branch, id)!; calls += 1; if (calls === 1) await new Promise<void>((done) => { answer = done; }); return detail; },
    terminalRows: () => 40, now: () => now,
  });
  const draw = () => stripAnsi(view.render(120).join("\n"));
  draw(); view.handleInput("c"); await tick(); draw();
  view.handleInput("\x1b[D"); view.handleInput("\r"); draw(); view.handleInput("\x1b[C"); view.handleInput("\x1b[C"); view.handleInput("\r");
  branch.push(ended);
  now += 1000;
  await view.refreshInteraction();
  answer(); await tick(); await tick();
  assert.equal(calls, 2);
  assert.match(draw(), /│ {3}two/u);
  view.disposeInteraction();
});
