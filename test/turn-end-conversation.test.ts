import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { conversationToken, readConversation, type ConversationPage } from "../src/core/conversation.js";
import { conversationNotice } from "../src/core/turn.js";
import { acceptPage, newTranscript } from "../src/core/transcript.js";
import { requestSessionInteraction, type InteractionRequest } from "../src/core/session-interaction.js";
import type { TurnEnd } from "../src/core/types.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import { ConversationReader } from "../src/tui/conversation.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";

const message = (id: string, value: Record<string, unknown>) => ({ type: "message", id, timestamp: "2026-12-26T10:00:00.000Z", message: value });
const ASK = message("m2", { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "q1", name: "ask_user_question", arguments: { questions: [{ question: "Which?", header: "H", options: [{ label: "Plan only", description: "Write" }, { label: "Build", description: "Do" }] }] } }] });
const FAILED: TurnEnd = { kind: "failed", reason: "tool_use ids were found without tool_result blocks" };
const QUESTION: TurnEnd = { kind: "interrupted", what: "question", toolCallId: "q1" };

test("the notice closes only the newest page, changes its revision and is never an item", () => {
  // After a crash with a question open: your first message ends in an empty reply with an error.
  const branch = [message("m1", { role: "user", content: "Go" }), ASK, message("m3", { role: "user", content: "Continue" }),
    message("m4", { role: "assistant", content: [], stopReason: "error", errorMessage: "400" })];
  const plain = readConversation(branch, { branchId: "b", limit: 2 });
  const page = readConversation(branch, { branchId: "b", limit: 2, notice: conversationNotice(FAILED) });
  assert.deepEqual(page.notice, { kind: "failed", title: "Turn failed", text: "tool_use ids were found without tool_result blocks" });
  assert.deepEqual(page.items, plain.items);
  assert.notEqual(page.revision, plain.revision);
  assert.equal(readConversation(branch, { branchId: "b", limit: 2, before: page.before, notice: conversationNotice(FAILED) }).notice, undefined);
  assert.equal(conversationNotice(undefined), undefined);
});

test("a transcript that is already open shows the notice and drops it, and never one that follows a gap", () => {
  const items = (...ids: string[]) => ids.map((id) => ({ id, role: "user" as const, text: id }));
  const transcript = newTranscript();
  const notice = conversationNotice(FAILED);
  acceptPage(transcript, { branchId: "b", revision: "1", items: items("a") });
  acceptPage(transcript, { branchId: "b", revision: "2", items: items("a"), notice });
  assert.equal(transcript.notice, notice);
  acceptPage(transcript, { branchId: "b", revision: "0", items: [] }, true);
  assert.equal(transcript.notice, notice, "an older page says nothing about the end");
  acceptPage(transcript, { branchId: "b", revision: "3", items: items("a", "b") });
  assert.equal(transcript.notice, undefined);
  transcript.following = false;
  acceptPage(transcript, { branchId: "b", revision: "4", items: items("y", "z"), notice });
  assert.equal(transcript.notice, undefined);
});

test("the bridge sends the notice as it stands now, also to a reader that holds the page; a helper's never does", async () => {
  const dir = await mkdtemp("/tmp/hnote.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  let end: TurnEnd | undefined = QUESTION;
  const adapter: InteractionAdapter = { managedId: "managed", piSessionId: "pi", env,
    events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
    getPiSessionId: () => "pi", getBranch: () => [message("m1", { role: "user", content: "Go" }), ASK], isIdle: () => true, hasPendingMessages: () => false,
    getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], sendUserMessage() {}, abort() {}, compact() {}, reload() {},
    listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {}, turnEnd: () => end };
  try {
    for (const readOnly of [false, true]) {
      const server = await startSessionInteraction({ ...adapter, readOnly });
      const read = (since?: string) => requestSessionInteraction({ ...server.target, version: 1, id: crypto.randomUUID(), kind: "read", ...(since ? { since } : {}) } as InteractionRequest, env) as Promise<ConversationPage>;
      try {
        end = QUESTION;
        const page = await read();
        assert.equal(page.notice?.toolCallId, readOnly ? undefined : "q1");
        if (readOnly) continue;
        const token = conversationToken(page);
        assert.ok("unchanged" in await read(token));
        end = undefined;
        assert.equal((await read(token)).notice, undefined);
        assert.ok(!("unchanged" in await read(token)), "the mark is gone, so the page changed");
      } finally { await server.close(); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("the dashboard ends the conversation with the notice, closes the dead question and drops both when the agent works", () => {
  const items = readConversation([message("m1", { role: "user", content: "Go" }), ASK], { branchId: "b" }).items;
  const reader = new ConversationReader();
  const draw = (width = 60) => reader.render(width, 30, darkTheme);
  const text = () => draw().map(stripAnsi).join("\n");
  const label = (tone: "success" | "muted") => draw().some((line) => line.includes(styleToken(darkTheme, tone, "  PI · QUESTION")));
  reader.accept({ branchId: "b", revision: "1", items });
  assert.ok(label("success"));
  reader.accept({ branchId: "b", revision: "2", items, notice: conversationNotice(QUESTION) });
  assert.match(text(), /Build — Do[\s\S]*Not answered\. The session restarted\. Reply to continue\.$/);
  assert.ok(label("muted"));
  reader.now = { text: "Waiting for the model" };
  assert.doesNotMatch(text(), /Not answered/);
  reader.now = undefined;
  reader.accept({ branchId: "b", revision: "3", items, notice: conversationNotice({ kind: "failed", reason: "Credit balance is too low" }) });
  assert.match(text(), /× Turn failed\n {4}Credit balance is too low$/);
  assert.ok(label("success"));
  reader.accept({ branchId: "b", revision: "4", items, notice: conversationNotice({ kind: "interrupted", what: "turn" }) });
  assert.match(text(), /Interrupted\. The turn did not finish/);
  for (const width of [20, 40]) assert.ok(draw(width).every((line) => stripAnsi(line).length <= width));
  reader.accept({ branchId: "b", revision: "5", items });
  assert.doesNotMatch(text(), /Interrupted/);
});
