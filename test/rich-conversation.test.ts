import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { conversationPicture, PICTURE_BYTES_MAX, readConversation, type ConversationPage } from "../src/core/conversation.js";
import { acceptPage, newTranscript, shownItems } from "../src/core/transcript.js";
import { INTERACTION_BYTE_CAP, isWriteRequest, parseInteractionRequest, requestSessionInteraction, type InteractionRequest } from "../src/core/session-interaction.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import { createWebServer, type WebServerDeps } from "../src/web/server.js";
import { ConversationReader } from "../src/tui/conversation.js";
import { stripAnsi } from "../src/tui/theme.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { managedSession } from "./helpers.js";

const entry = (id: string, message: unknown) => ({ type: "message", id, message });
const LAYOUT = { question: "Which layout?", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style" }] };
const PARTS = { question: "Which parts?", multiSelect: true, options: [{ label: "Header", description: "" }, { label: "Body", description: "The text" }, { label: "Footer", description: "" }] };
const ask = (questions: unknown[], id = "call-1") => entry(`ask-${id}`, { role: "assistant", content: [{ type: "toolCall", id, name: "ask_user_question", arguments: { questions } }] });
const answered = (details: unknown, id = "call-1") => entry(`answer-${id}`, { role: "toolResult", toolName: "ask_user_question", toolCallId: id, details });
const page = (branch: unknown[], options = {}): ConversationPage => readConversation(branch, { branchId: "b", ...options });
const exchangeOf = (questions: unknown[], details: unknown) => page([ask(questions), answered(details)]).items.at(-1)!;

test("an answer carries the whole exchange: each question, its options, the choice and the note", () => {
  const item = exchangeOf([LAYOUT, PARTS, { ...LAYOUT, question: "Which theme?" }, { ...LAYOUT, question: "Skipped?" }], { cancelled: false, globalNote: "Ship it.", answers: [
    { questionIndex: 0, question: "Which layout?", kind: "option", answer: "Bubbles", notes: "only on phones" },
    { questionIndex: 1, question: "Which parts?", kind: "multi", answer: null, selected: ["Footer", "Header"] },
    { questionIndex: 2, question: "Which theme?", kind: "custom", answer: "my own\nwords" },
  ] });
  assert.equal(item.role, "answer");
  assert.equal(item.toolCallId, "call-1");
  assert.deepEqual(item.exchange, { note: "Ship it.", questions: [
    { question: "Which layout?", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style", chosen: true }], note: "only on phones" },
    { question: "Which parts?", options: [{ label: "Header", chosen: true }, { label: "Body", description: "The text" }, { label: "Footer", chosen: true }] },
    { question: "Which theme?", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style" }], typed: "my own\nwords" },
    { question: "Skipped?", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style" }], unanswered: true },
  ] });
  // An older page still reads the text.
  assert.match(item.text, /Which layout\?\nBubbles\nNotes: only on phones/u);
});

test("a multi-select keeps typed words beside its choices, and an empty one is an answer", () => {
  const typed = exchangeOf([PARTS], { cancelled: false, answers: [{ questionIndex: 0, question: "Which parts?", kind: "multi", answer: "and a sidebar", selected: ["Body"] }] });
  assert.equal(typed.exchange!.questions[0]!.typed, "and a sidebar");
  assert.deepEqual(typed.exchange!.questions[0]!.options.filter((option) => option.chosen).map((option) => option.label), ["Body"]);
  assert.match(typed.text, /Body, and a sidebar/u);
  const none = exchangeOf([PARTS], { cancelled: false, answers: [{ questionIndex: 0, question: "Which parts?", kind: "multi", answer: null, selected: [] }] });
  assert.equal(none.exchange!.questions[0]!.unanswered, undefined);
});

test("a cancelled questionnaire says so and names no choice", () => {
  const { exchange } = exchangeOf([LAYOUT], { cancelled: true, globalNote: "Not now", answers: [{ questionIndex: 0, question: "Which layout?", kind: "option", answer: "Bubbles" }] });
  assert.equal(exchange!.cancelled, true);
  assert.equal(exchange!.note, "Not now");
  assert.ok(exchange!.questions[0]!.options.every((option) => !option.chosen));
});

test("an exchange drops the Recommended marker from labels and flags the option, still matching the choice", () => {
  const { exchange } = exchangeOf([{ question: "How?", options: [{ label: "Serial (Recommended)", description: "One at a time" }, { label: "Parallel", description: "[recommended] Fast" }] }],
    { cancelled: false, answers: [{ questionIndex: 0, question: "How?", kind: "option", answer: "Serial (Recommended)" }] });
  assert.deepEqual(exchange!.questions[0]!.options, [{ label: "Serial", description: "One at a time", chosen: true, recommended: true }, { label: "Parallel", description: "Fast", recommended: true }]);
});

test("a long exchange is cut to fit, says so, and never carries terminal commands", () => {
  const long = "界".repeat(40_000);
  const item = exchangeOf([{ question: `\x1b]52;c;secret\x07${long}`, options: [{ label: "A", description: long }, { label: "B", description: long }] }],
    { cancelled: false, answers: [{ questionIndex: 0, question: `\x1b]52;c;secret\x07${long}`, kind: "option", answer: "B", notes: long }] });
  assert.equal(item.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(item.exchange)) <= 64 * 1024);
  assert.equal(item.exchange!.questions[0]!.options[1]!.chosen, true);
  assert.doesNotMatch(JSON.stringify(item), /secret/u);
  assert.doesNotMatch(item.exchange!.questions[0]!.question, /\p{Cs}/u);
});

test("a question hides once its answer is loaded, also when the two are on different pages", () => {
  const branch = [ask([LAYOUT]), answered({ cancelled: false, answers: [{ questionIndex: 0, question: "Which layout?", kind: "option", answer: "Bubbles" }] }), entry("last", { role: "assistant", content: "Done" })];
  const chat = newTranscript();
  acceptPage(chat, page(branch, { limit: 2 }));
  assert.deepEqual(shownItems(chat.items).map((item) => item.role), ["answer", "assistant"]);
  acceptPage(chat, page(branch, { limit: 2, before: chat.before }), true);
  assert.equal(chat.items.length, 3);
  assert.deepEqual(shownItems(chat.items).map((item) => item.role), ["answer", "assistant"]);
  // Open, or answered on a bridge that sends no exchange: the question stays, as before.
  assert.deepEqual(shownItems(page([branch[0]]).items).map((item) => item.role), ["question"]);
  const old = page(branch).items.map(({ exchange: _, toolCallId, ...item }) => ({ ...item, ...(item.role === "question" ? { toolCallId } : {}) }));
  assert.equal(shownItems(old).length, 3);
});

test("the terminal's Conversation shows one block per answered questionnaire", () => {
  const reader = new ConversationReader();
  reader.accept(page([ask([LAYOUT, PARTS]), answered({ cancelled: false, globalNote: "Ship it.", answers: [
    { questionIndex: 0, question: "Which layout?", kind: "option", answer: "Bubbles", notes: "only on phones" },
    { questionIndex: 1, question: "Which parts?", kind: "custom", answer: "all of *them*" }] })]));
  const lines = reader.render(60, 40).map(stripAnsi);
  const text = lines.join("\n");
  assert.equal(text.split("Which layout?").length, 2, text);
  assert.match(text, /✓ Bubbles — Messenger style/u);
  assert.match(text, /Note: only on phones/u);
  assert.match(text, /Other options: Transcript/u);
  assert.match(text, /all of \*them\*/u, "typed words stay as typed");
  assert.match(text, /Note: Ship it\./u);
  assert.doesNotMatch(text, /ANSWER/u);
  for (const width of [12, 30]) assert.ok(reader.render(width, 60).every((line) => visibleWidth(line) <= width));
  const cancelled = new ConversationReader();
  cancelled.accept(page([ask([LAYOUT]), answered({ cancelled: true, answers: [] })]));
  assert.match(cancelled.render(60, 20).map(stripAnsi).join("\n"), /Cancelled without an answer/u);
});

test("a question and its answer that arrive together are revealed from the block", () => {
  const reader = new ConversationReader();
  const start = [entry("u", { role: "user", content: "Start" })];
  reader.accept(page(start));
  reader.accept(page([...start, ask([LAYOUT]), answered({ cancelled: false, answers: [{ questionIndex: 0, question: "Which layout?", kind: "option", answer: "Bubbles" }] }),
    entry("long", { role: "assistant", content: Array.from({ length: 40 }, (_, index) => `Line ${index}`).join("\n\n") })]));
  assert.match(reader.render(60, 10).map(stripAnsi).join("\n"), /Which layout\?/u);
});

// ---- pictures ----

/** A complete PNG header, filler and end marker, as the image reply's tests build one. */
function png(width: number, height: number, filler = 8): string {
  const chunk = (type: string, data: Buffer) => { const length = Buffer.alloc(4); length.writeUInt32BE(data.length); return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", Buffer.alloc(filler, 7)), Buffer.from("0000000049454e44ae426082", "hex")]).toString("base64");
}
const image = (data: string, mimeType = "image/png") => ({ type: "image", data, mimeType });
const TINY = png(20, 10);
// Far above the ordinary 256 KiB frame, as a screenshot is.
const SCREENSHOT = png(1920, 1080, 900 * 1024);
const HUGE = png(100, 100, PICTURE_BYTES_MAX);
const SENT = entry("shots", { role: "user", content: [{ type: "text", text: "look" }, image(TINY), image(SCREENSHOT), image("PHN2Zy8+", "image/svg+xml"), image(HUGE), image(TINY)] });
const TOOL = entry("tool", { role: "toolResult", toolName: "read", content: [image(TINY)] });

test("a message names its pictures by place, type and size, never their bytes", () => {
  const [item] = page([SENT]).items;
  assert.deepEqual(item!.pictures!.map(({ bytes: _, ...picture }) => picture), [
    { index: 1, type: "image/png", width: 20, height: 10 }, { index: 2, type: "image/png", width: 1920, height: 1080 }, { index: 3 }, { index: 4 }]);
  assert.equal(item!.pictures![0]!.bytes, Buffer.from(TINY, "base64").length);
  assert.equal(item!.morePictures, 1);
  assert.ok(JSON.stringify(item).length < 1_000);
  assert.deepEqual(page([entry("only", { role: "user", content: [image(TINY)] })]).items.map(({ text, pictures }) => [text, pictures?.length]), [["", 1]]);
  assert.equal(page([TOOL, entry("plain", { role: "user", content: "hi" })]).items[0]!.pictures, undefined);
});

test("only a readable picture of a user message on the branch is given out", () => {
  const branch = [SENT, TOOL, entry("agent", { role: "assistant", content: [image(TINY)] })];
  assert.deepEqual(conversationPicture(branch, "shots", 1), { type: "image/png", data: TINY });
  for (const [id, index] of [["shots", 0], ["shots", 3], ["shots", 4], ["shots", 99], ["tool", 0], ["agent", 0], ["gone", 0]] as const) assert.equal(conversationPicture(branch, id, index), undefined, `${id} ${index}`);
});

test("the terminal counts your pictures", () => {
  const reader = new ConversationReader();
  reader.accept(page([SENT, entry("one", { role: "user", content: [image(TINY)] })]));
  const text = reader.render(60, 40).map(stripAnsi).join("\n");
  assert.match(text, /5 pictures/u);
  assert.match(text, /1 picture\b/u);
});

async function bridge(overrides: Partial<InteractionAdapter> = {}) {
  const dir = await mkdtemp("/tmp/hc-pic.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  const server = await startSessionInteraction({
    managedId: "managed", piSessionId: "pi", env,
    events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
    getPiSessionId: () => "pi", getBranch: () => [SENT, TOOL], isIdle: () => true, hasPendingMessages: () => false,
    getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], sendUserMessage() {},
    abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {}, ...overrides,
  });
  return { server, request: (body: Record<string, unknown>) => requestSessionInteraction({ ...server.target, version: 1, id: crypto.randomUUID(), ...body } as InteractionRequest, env),
    async close() { await server.close(); await rm(dir, { recursive: true, force: true }); } };
}

test("the bridge answers one picture past the ordinary frame, and nothing else past it", async () => {
  assert.ok(SCREENSHOT.length > INTERACTION_BYTE_CAP);
  const b = await bridge();
  try {
    assert.deepEqual(await b.request({ kind: "picture", entryId: "shots", index: 2 }), { type: "image/png", data: SCREENSHOT });
    await assert.rejects(b.request({ kind: "picture", entryId: "tool", index: 0 }), /Picture unavailable/u);
    await assert.rejects(b.request({ kind: "picture", entryId: "shots", index: 4 }), /Picture unavailable/u);
    await assert.rejects(b.request({ kind: "picture", entryId: "shots", index: 1, piSessionId: "other" }), /unavailable/u);
    const read = await b.request({ kind: "read" }) as ConversationPage;
    assert.equal(read.items[0]!.pictures!.length, 4);
  } finally { await b.close(); }
  const child = await bridge({ subagent: true });
  try { await assert.rejects(child.request({ kind: "picture", entryId: "shots", index: 1 }), /Not available for a subagent/u); } finally { await child.close(); }
  const base = { version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "picture", entryId: "e", index: 0 };
  const parsed = parseInteractionRequest(base);
  // A read, so its answer is never kept as a receipt.
  assert.equal(parsed && isWriteRequest(parsed), false);
  for (const bad of [{ index: -1 }, { index: 1.5 }, { index: "0" }, { entryId: "../x" }, { entryId: undefined }]) assert.equal(parseInteractionRequest({ ...base, ...bad }), undefined);
});

test("the web serves one picture of the exact conversation and bridge, uncached, with its own type", async () => {
  const asked: unknown[] = [];
  let answer = { type: "image/png" as const, data: TINY };
  const child = managedSession("child", { kind: "subagent", parentId: "a" });
  const deps = {
    staticDir: ".", sessions: () => [managedSession("a", { piSessionId: "pi-a", status: "idle", interaction: { version: 1, instanceId: "i-a" } }), child],
    loadState: async () => ({ questionProtocol: true, answerChannel: "rpiv-events", pending: [] }), loadConversation: async () => page([SENT]),
    identify: async () => ({ piSessionId: "pi-c", instanceId: "i-c" }),
    async loadPicture(target: unknown, entryId: string, index: number) { asked.push([target, entryId, index]); if (entryId === "gone") throw new Error("Picture unavailable"); return answer; },
  } as unknown as WebServerDeps;
  const web = createWebServer(deps);
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const root = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}/api/sessions`;
  const get = (query: string, id = "a") => fetch(`${root}/${id}/picture?${query}`);
  const bound = "piSessionId=pi-a&instanceId=i-a";
  try {
    const ok = await get(`${bound}&entry=shots&index=1`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
    assert.equal(ok.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(Buffer.from(await ok.arrayBuffer()).toString("base64"), TINY);
    assert.deepEqual(asked, [[{ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }, "shots", 1]]);
    assert.equal((await get("piSessionId=pi-a&instanceId=old&entry=shots&index=1")).status, 409);
    assert.equal((await get(`${bound}&entry=..%2Fx&index=1`)).status, 400);
    assert.equal((await get(`${bound}&entry=shots&index=x`)).status, 400);
    assert.equal((await get(`${bound}&entry=shots`)).status, 400);
    assert.equal((await get("piSessionId=pi-c&instanceId=i-c&entry=shots&index=1", "child")).status, 404);
    assert.equal(asked.length, 1);
    assert.equal((await get(`${bound}&entry=gone&index=1`)).status, 503);
    // The type is the server's own reading, never the bridge's word.
    answer = { type: "image/png", data: Buffer.from("<svg/>").toString("base64") };
    assert.equal((await get(`${bound}&entry=shots&index=1`)).status, 503);
    const own = await (await fetch(`${root}/a`)).json() as { conversation: ConversationPage };
    assert.equal(own.conversation.items[0]!.pictures!.length, 4);
    // A helper's page keeps to text and a count.
    const helper = await (await fetch(`${root}/a/agents/child`)).json() as { conversation: { items: Record<string, unknown>[] } };
    assert.equal(helper.conversation.items[0]!.pictures, undefined);
    assert.equal(helper.conversation.items[0]!.morePictures, 5);
  } finally { await web.close(); }
});
