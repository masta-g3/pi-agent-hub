import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { readConversation, conversationText, forkPromptToken, lastWords, validForkText } from "../src/core/conversation.js";

const entry = (id: string, message: unknown) => ({ type: "message", id, message });
const text = (text: string) => ({ type: "text", text });
const question = { question: "Which login?", header: "Login", options: [{ label: "Email", description: "Use a link", preview: "SECRET PREVIEW" }, { label: "Password", description: "Use a password" }] };
const call = { type: "toolCall", id: "call-1", name: "ask_user_question", arguments: { questions: [question] } };

test("conversation includes authored text but not thinking, tools, metadata or summaries", () => {
  const result = readConversation([
    entry("u", { role: "user", content: [text("Explain **login**."), { type: "image", data: "secret" }] }),
    entry("a", { role: "assistant", content: [{ type: "thinking", thinking: "secret reasoning" }, text("First paragraph.\n\nSecond paragraph."), { type: "toolCall", name: "bash", arguments: { command: "secret" } }] }),
    entry("tool", { role: "toolResult", toolName: "bash", content: [text("secret output")] }),
    entry("empty", { role: "assistant", content: [{ type: "thinking", thinking: "secret" }] }),
    { type: "compaction", id: "summary", summary: "secret summary" },
    { type: "custom_message", id: "custom", content: "secret" },
  ], { branchId: "branch" });
  assert.deepEqual(result.items.map(({ role, text }) => ({ role, text })), [
    { role: "user", text: "Explain **login**." },
    { role: "assistant", text: "First paragraph.\n\nSecond paragraph." },
    { role: "compaction", text: "Context compacted" },
  ]);
  assert.equal(result.branchId, "branch");
  assert.equal(result.before, undefined);
});

test("an agent message written before a tool call is interim; the one that ends the turn is not", () => {
  const result = readConversation([
    entry("u", { role: "user", content: [text("Fix it.")] }),
    entry("a1", { role: "assistant", content: [text("Running the tests first."), { type: "toolCall", id: "t1", name: "bash", arguments: {} }] }),
    entry("r1", { role: "toolResult", toolName: "bash", toolCallId: "t1", content: [text("ok")] }),
    entry("a2", { role: "assistant", content: [text("Fixed."), { type: "thinking", thinking: "x" }] }),
  ], { branchId: "branch" });
  assert.deepEqual(result.items.map((item) => [item.id, item.interim]), [["u", undefined], ["a1", true], ["a2", undefined]]);
});

test("questions and canonical native answers form readable exchanges without duplicate previews", () => {
  const result = readConversation([
    entry("ask", { role: "assistant", content: [text("Choose a method."), call] }),
    entry("answer", { role: "toolResult", toolName: "ask_user_question", toolCallId: "call-1", content: [text("raw tool envelope")], details: { cancelled: false, answers: [{ questionIndex: 0, question: question.question, kind: "option", answer: "Email", preview: "SECRET PREVIEW", notes: "Keep it simple." }], globalNote: "Ship it." } }),
  ], { branchId: "branch" });
  assert.deepEqual(result.items.map((x) => x.role), ["assistant", "question", "answer"]);
  assert.match(result.items[1]!.text, /Which login\?/);
  assert.match(result.items[1]!.text, /Email/);
  assert.match(result.items[2]!.text, /Email/);
  assert.match(result.items[2]!.text, /Keep it simple/);
  assert.match(result.items[2]!.text, /Ship it/);
  assert.doesNotMatch(JSON.stringify(result), /SECRET PREVIEW|raw tool envelope/);
});

test("unmatched or malformed tool results never fabricate an answer", () => {
  for (const details of [undefined, { cancelled: false, answers: [] }, { cancelled: false, answers: [{ questionIndex: 0, question: question.question, kind: "option", answer: "Not an option" }] }, { cancelled: false, answers: [{ questionIndex: 0, question: "Another question", kind: "custom", answer: "yes" }] }]) {
    const result = readConversation([
      entry("ask", { role: "assistant", content: [call] }),
      entry("result", { role: "toolResult", toolName: "ask_user_question", toolCallId: "call-1", details }),
    ], { branchId: "b" });
    assert.equal(result.items.filter((x) => x.role === "answer").length, 0);
  }
  assert.equal(readConversation([entry("r", { role: "toolResult", toolName: "ask_user_question", toolCallId: "unknown", details: { cancelled: true, answers: [] } })], { branchId: "b" }).items.length, 0);
});

test("custom, empty multiselect and cancellation are distinct from fabricated answers", () => {
  const multi = { ...question, multiSelect: true };
  const branch = [entry("ask", { role: "assistant", content: [{ ...call, arguments: { questions: [multi] } }] })];
  const result = (details: unknown) => readConversation([...branch, entry("r", { role: "toolResult", toolName: "ask_user_question", toolCallId: "call-1", details })], { branchId: "b" });
  assert.match(result({ cancelled: false, answers: [{ questionIndex: 0, question: multi.question, kind: "multi", answer: null, selected: [] }] }).items.at(-1)!.text, /No options selected/);
  assert.match(result({ cancelled: false, answers: [{ questionIndex: 0, question: multi.question, kind: "custom", answer: "Passkeys instead" }] }).items.at(-1)!.text, /Passkeys instead/);
  assert.match(result({ cancelled: true, answers: [] }).items.at(-1)!.text, /cancelled/i);
});

test("items carry the time Pi recorded them, when it is a valid date", () => {
  const at = "2026-11-11T14:02:03.000Z";
  const result = readConversation([
    { ...entry("u", { role: "user", content: "Hi" }), timestamp: at },
    { ...entry("ask", { role: "assistant", content: [text("Choose."), call] }), timestamp: "2026-11-11T14:05:00.000Z" },
    { ...entry("bad", { role: "assistant", content: "No clock" }), timestamp: "yesterday" },
    { ...entry("number", { role: "assistant", content: "Number" }), timestamp: 1_700_000_000_000 },
    entry("none", { role: "assistant", content: "Untimed" }),
  ], { branchId: "branch" });
  assert.deepEqual(result.items.map((item) => [item.role, item.at]), [
    ["user", Date.parse(at)], ["assistant", Date.parse("2026-11-11T14:05:00.000Z")], ["question", Date.parse("2026-11-11T14:05:00.000Z")],
    ["assistant", undefined], ["assistant", undefined], ["assistant", undefined],
  ]);
  assert.equal("at" in result.items[3]!, false);
});

test("older-page cursors stay stable on append and reject foreign cursors", () => {
  const branch = Array.from({ length: 27 }, (_, i) => entry(`m${i}`, { role: "user", content: `message ${i}` }));
  const latest = readConversation(branch, { branchId: "b", limit: 20 });
  assert.equal(latest.items.length, 20);
  assert.equal(latest.items[0]!.text, "message 7");
  const older = readConversation([...branch, entry("new", { role: "user", content: "new message" })], { branchId: "b", before: latest.before, limit: 20 });
  assert.deepEqual(older.items.map((x) => x.text), branch.slice(0, 7).map((_, i) => `message ${i}`));
  assert.equal(older.before, undefined);
  assert.throws(() => readConversation(branch, { branchId: "b", before: "foreign" }), /cursor/i);
});

test("output is bounded in bytes, explicitly shortened and always makes paging progress", () => {
  const branch = Array.from({ length: 9 }, (_, i) => entry(`m${i}`, { role: "assistant", content: [text("🦊\n\"".repeat(20_000))] }));
  let before: string | undefined;
  const seen = new Set<string>();
  do {
    const page = readConversation(branch, { branchId: "b", before });
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 256 * 1024);
    assert.ok(page.items.length > 0);
    for (const item of page.items) {
      assert.equal(seen.has(item.id), false);
      seen.add(item.id);
      assert.equal(item.truncated, true);
      assert.match(item.text, /Content shortened/);
      assert.doesNotMatch(item.text, /\ufffd/);
    }
    before = page.before;
  } while (before);
  assert.equal(seen.size, 9);
});

test("terminal sanitizing preserves Markdown whitespace and strips control sequences", () => {
  assert.equal(conversationText("\x1b[31mRed\x1b[0m\n\n```ts\n\tcode\n```\x07"), "Red\n\n```ts\n\tcode\n```");
  assert.equal(conversationText("\x1b]52;c;secret\x07visible"), "visible");
});

test("the latest assistant message is the newest finished text, bounded and sanitized", () => {
  const branch = [
    entry("older", { role: "assistant", content: [text("Older answer.")] }),
    entry("said", { role: "assistant", content: [{ type: "thinking", thinking: "secret" }, text("\u001b[31mDone\u001b[0m with **parsers**."), text("Next: tests.")] }),
    entry("user", { role: "user", content: [text("Thanks")] }),
    entry("tools", { role: "assistant", content: [{ type: "toolCall", name: "bash", arguments: { command: "secret" } }] }),
    entry("result", { role: "toolResult", toolName: "bash", content: [text("secret output")] }),
    entry("pending", { role: "assistant", stopReason: "pending", content: [text("Still streaming")] }),
  ];
  const said = (from: readonly unknown[], max = 2_000) => lastWords(from, "b", max).lastMessage;
  // Since "Thanks" the agent has only run tools: its earlier answer no longer stands as what it said.
  const since = lastWords(branch, "b", 2_000);
  assert.equal(since.lastMessage, undefined);
  assert.equal(since.previousMessage?.text, "Done with **parsers**.\nNext: tests.", "it is the message from before yours");
  assert.equal(since.turn, undefined);
  const answered = branch.slice(0, 2);
  assert.equal(said(answered), "Done with **parsers**.\nNext: tests.");
  assert.equal(said(answered, 4), "Done…");
  // Text the agent writes while working on the new message shows, with later tool calls after it.
  const working = [...branch.slice(0, 3), entry("note", { role: "assistant", content: [text("Checking the parser first.")] }), ...branch.slice(3)];
  assert.equal(said(working), "Checking the parser first.");
  assert.equal(lastWords(working, "b", 100).previousMessage, undefined);
  assert.equal(said([entry("plain", { role: "assistant", content: "Plain \u0007string" })]), "Plain string");
  assert.equal(said([entry("emoji", { role: "assistant", content: [text("😀😀😀")] })], 2), "😀😀…", "bounds count characters, not UTF-16 units");
  assert.equal(said(branch.slice(3)), undefined);
  assert.deepEqual(lastWords([], "b", 100), {});
});

test("the count since your last message is the conversation's own text items, with their ids and times", () => {
  const at = (minute: number) => `2026-12-26T10:0${minute}:00.000Z`;
  const message = (id: string, minute: number, body: Record<string, unknown>) => ({ type: "message", id, timestamp: at(minute), message: body });
  const call = (id: string) => ({ type: "toolCall", id, name: "bash", arguments: {} });
  const branch: unknown[] = [
    message("a0", 0, { role: "assistant", content: [text("Before.")] }),
    message("u1", 1, { role: "user", content: [text('<skill name="x" location="/s">\nnever closed')] }),
    message("a1", 2, { role: "assistant", timestamp: 1, content: [text("First."), call("c1"), text("Second."), call("c2")] }),
    message("a2", 3, { role: "assistant", timestamp: 2, content: [call("c3")] }),
    message("a3", 4, { role: "assistant", timestamp: 3, content: [text("  "), call("c4")] }),
    message("a4", 5, { role: "assistant", timestamp: 4, content: [text("Third.")] }),
  ];
  const items = () => readConversation(branch, { branchId: "b", tools: true }).items.filter((item) => item.role === "assistant" && item.text.trim());
  // Also after a message of yours that has no safe label.
  const words = lastWords(branch, "b", 100);
  assert.deepEqual(words, { lastMessage: "Third.", lastMessageAt: Date.parse(at(5)), turn: { branchId: "b", user: "u1", messages: 3, latest: "a4" } });
  assert.deepEqual(items().slice(1).map((item) => item.id), ["a1", "a1:t1", "a4"]);
  // One message with text on both sides of a call: the text after it is the latest, never both joined.
  assert.deepEqual(lastWords(branch.slice(0, 3), "b", 100).turn, { branchId: "b", user: "u1", messages: 2, latest: "a1:t1" });
  assert.equal(lastWords(branch.slice(0, 3), "b", 100).lastMessage, "Second.");
  // The text being written is the latest, counts once, and is not counted again when its entry arrives.
  const writing = lastWords(branch, "b", 100, { at: 9, text: "Four" });
  assert.deepEqual(writing, { lastMessage: "Four", lastMessageAt: 9, writing: true, turn: { branchId: "b", user: "u1", messages: 4 } });
  branch.push(message("a5", 6, { role: "assistant", timestamp: 9, content: [text("Fourth.")] }));
  assert.deepEqual(lastWords(branch, "b", 100).turn, { branchId: "b", user: "u1", messages: 4, latest: "a5" });
  // You wrote last: the message before yours, with its time and no count.
  branch.push(message("u2", 7, { role: "user", content: [text("Thanks")] }));
  assert.deepEqual(lastWords(branch, "b", 100), { lastPrompt: "Thanks", lastPromptAt: Date.parse(at(7)), previousMessage: { text: "Fourth.", at: Date.parse(at(6)) } });
  // Without a message of yours there is nothing to count from.
  assert.equal(lastWords(branch.slice(0, 1), "b", 100).turn, undefined);
});

test("emphasized markdown keeps bold and paints inline code in the accent", async () => {
  const { renderMarkdown } = await import("../src/tui/conversation.js");
  const { darkTheme, styleToken, stripAnsi } = await import("../src/tui/theme.js");
  const lines = renderMarkdown("Run `pnpm build` for the **new** pane.", 80, darkTheme, true).join("\n");
  assert.ok(lines.includes(styleToken(darkTheme, "accent", "pnpm build")), JSON.stringify(lines));
  assert.match(lines, /\u001b\[1m(?:\u001b\[[0-9;]*m)*new/u);
  const flat = renderMarkdown("Run `pnpm build` for the **new** pane.", 80, darkTheme).join("\n");
  assert.ok(!flat.includes("\u001b[1m") && !flat.includes(styleToken(darkTheme, "accent", "pnpm build")));
  assert.equal(stripAnsi(lines), stripAnsi(flat));
});

test("a compaction is a short marker in the transcript and never carries its summary", () => {
  const result = readConversation([
    entry("a", { role: "user", content: "Start" }),
    { type: "compaction", id: "c", timestamp: "2026-01-01T00:00:00.000Z", summary: "PRIVATE SUMMARY", firstKeptEntryId: "a", tokensBefore: 152_400 },
    { type: "compaction", id: "d", summary: "PRIVATE SUMMARY", firstKeptEntryId: "a" },
    entry("b", { role: "assistant", content: [text("After")] }),
  ], { branchId: "branch" });
  assert.deepEqual(result.items.map((x) => [x.role, x.text]), [["user", "Start"], ["compaction", "Context compacted from 152k tokens"], ["compaction", "Context compacted"], ["assistant", "After"]]);
  assert.equal(result.items[1]!.at, Date.parse("2026-01-01T00:00:00.000Z"));
});

test("fork selection binds the native prompt, not its wording, page or later appends", () => {
  const content = "  @file\n\tUse SQLite.  \n";
  const first = entry("first", { role: "user", content });
  const second = entry("second", { role: "user", content: [text(content)] });
  const branch = [first, second];
  const token = createHash("sha256").update(JSON.stringify(first)).digest("hex");
  assert.equal(forkPromptToken(first), token);
  assert.equal(validForkText(content), true);
  assert.ok(readConversation(branch, { branchId: "b" }).items.every((item) => !("forkToken" in item)));
  for (const tools of [true, false]) {
    const options = { branchId: "b", forks: true, tools, limit: 1 };
    const latest = readConversation(branch, options);
    assert.equal(latest.before, "second");
    assert.match(latest.items[0]!.forkToken!, /^[a-f0-9]{64}$/);
    assert.notEqual(latest.items[0]!.forkToken, token);
    const older = readConversation([...branch, entry("next", { role: "assistant", content: "OK" })], { ...options, before: latest.before });
    assert.deepEqual(older.items, [{ id: "first", role: "user", text: content, forkToken: token }]);
    const changed = readConversation([first, { ...second, parentId: "first" }], options);
    assert.notEqual(changed.items[0]!.forkToken, latest.items[0]!.forkToken);
    assert.notEqual(changed.revision, latest.revision);
  }
});

test("fork originals and edits must be complete literal UTF-8 text within the item budget", () => {
  const full = "🦊".repeat(16_384);
  assert.equal(validForkText(full), true);
  const branch = Array.from({ length: 4 }, (_, i) => entry(`p${i}`, { role: "user", content: full }));
  const page = readConversation(branch, { branchId: "b", forks: true });
  assert.equal(page.before, "p1");
  assert.ok(page.items.every((item) => item.forkToken && item.text === full));
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 256 * 1024);
  for (const content of [undefined, 4, "", " \n\t", full + "x", "\ud800", "x\udc00", "a\r\nb", "\x1b[31mRed", "x\0", "/fork", "  /skill:plan", '<skill name="plan" location="dir">\nPlan\n</skill>\n\nGo']) {
    assert.equal(validForkText(content), false);
    const prompt = entry("p", { role: "user", content });
    assert.equal(forkPromptToken(prompt), undefined);
    assert.equal(readConversation([prompt], { branchId: "b", forks: true }).items[0]?.forkToken, undefined);
  }
});

test("fork selection excludes mixed blocks, pending messages, invalid identities and projected exchanges", () => {
  const user = { role: "user", content: "Hi" };
  const branch = [
    { ...entry("custom", user), type: "custom_message" }, entry(" ", user), entry("bad:id", user),
    entry("pending", { ...user, stopReason: "pending" }),
    entry("mixed", { ...user, content: [text("Hi"), { type: "image", data: "img" }] }),
    entry("multi", { ...user, content: [text("Hi"), text("there")] }),
    entry("ask", { role: "assistant", content: [text("Choose"), call] }),
    entry("result", { role: "toolResult", toolName: "ask_user_question", toolCallId: "call-1", details: { cancelled: true, answers: [] } }),
  ];
  for (const value of branch) assert.equal(forkPromptToken(value), undefined);
  for (const tools of [true, false]) {
    const page = readConversation(branch, { branchId: "b", tools, forks: true });
    assert.ok(page.items.every((item) => !("forkToken" in item)));
  }
});

test("a page is the same as from the whole branch, whatever part of the branch it needs", () => {
  let seed = 7;
  const chance = (share: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff < share;
  /** Every item, read page by page. */
  const paged = (branch: unknown[], options: { limit: number; tools?: boolean }) => {
    const items: unknown[] = [];
    let before: string | undefined;
    do {
      const page = readConversation(branch, { branchId: "b", before, ...options });
      items.unshift(...page.items);
      before = page.before;
    } while (before !== undefined);
    return items;
  };
  for (let run = 0; run < 150; run += 1) {
    const branch: unknown[] = [];
    const open: { id: string; name: string }[] = [];
    // At most 20 entries open an item, so pages of 20 are cut from the whole branch.
    for (let opened = 0, index = 0; opened < 20 && index < 120; index += 1) {
      const id = `e${index}`;
      if (open.length && chance(0.4)) {
        const settled = open.splice(chance(0.5) ? 0 : open.length - 1, 1)[0]!;
        branch.push(entry(id, { role: "toolResult", toolCallId: settled.id, toolName: settled.name, isError: chance(0.1), details: { cancelled: true, answers: [] }, content: [] }));
        continue;
      }
      const says = chance(0.2);
      if (says) opened += 1;
      if (says && chance(0.3)) { branch.push(entry(id, { role: "user", content: `prompt ${index}` })); continue; }
      // Ids repeat, also between a questionnaire and other work, answered or not.
      const calls = Array.from({ length: chance(0.3) ? 2 : 1 }, (_, place) => ({ ...call, id: chance(0.2) ? "again" : `c${index}-${place}`, name: chance(0.3) ? "ask_user_question" : "bash" }));
      open.push(...calls.filter(() => chance(0.8)));
      branch.push(entry(id, { role: "assistant", content: [...(says ? [text(`note ${index}`)] : []), ...calls, ...(chance(0.1) ? [text("after")] : [])] }));
    }
    for (const tools of [true, undefined]) {
      const whole = paged(branch, { limit: 20, tools });
      for (const limit of [1, 3]) assert.deepEqual(paged(branch, { limit, tools }), whole, `run ${run}`);
    }
  }
});

test("a questionnaire that repeats the id of an unanswered one stays hidden however far back that one is", () => {
  const branch = [entry("q1", { role: "assistant", content: [call] }), ...Array.from({ length: 60 }, (_, i) => entry(`m${i}`, { role: "user", content: `message ${i}` })), entry("q2", { role: "assistant", content: [text("Again"), call] })];
  assert.deepEqual(readConversation(branch, { branchId: "b" }).items.slice(-2).map((item) => item.id), ["m59", "q2"]);
});

test("a read looks only at the end of the branch, and its revision names the page", () => {
  const read = new Set<string>();
  const branch = Array.from({ length: 1_000 }, (_, i) => {
    const message = { role: i % 2 ? "assistant" : "user", content: `message ${i}` };
    return { type: "message", id: `m${i}`, get message() { read.add(`m${i}`); return message; } };
  });
  const page = readConversation(branch, { branchId: "b" });
  assert.equal(page.items.length, 20);
  assert.equal(read.size, 21);
  read.clear();
  readConversation(branch, { branchId: "b", before: page.before });
  assert.equal(read.size, 22);

  // Out of the page: the reader would get the same items again, so the token stays.
  branch[500]!.message.content = "edited";
  assert.equal(readConversation(branch, { branchId: "b" }).revision, page.revision);
  branch[985]!.message.content = "edited";
  assert.notEqual(readConversation(branch, { branchId: "b" }).revision, page.revision);

  // A run without any text has no such entry: it is read from its start and still pages.
  const calls = Array.from({ length: 700 }, (_, i) => entry(`w${i}`, { role: "assistant", content: [{ type: "toolCall", id: `w${i}`, name: "bash", arguments: {} }] }));
  const run = readConversation(calls, { branchId: "b", tools: true });
  assert.equal(run.items.length, 20);
  assert.equal(run.before, run.items[0]!.id);
});
