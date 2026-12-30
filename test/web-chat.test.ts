import test from "node:test";
import assert from "node:assert/strict";
import { readConversation, validForkText, type ConversationItem } from "../src/core/conversation.js";
import { readFile } from "node:fs/promises";
import { acceptPage, newTranscript } from "../src/core/transcript.js";
import { editablePrompt, PROMPT_LABEL_CHARS, promptHeadline, promptHistory, promptLabel, readBack, RECALL_MAX, recallText, splitPrompt } from "../src/core/prompt.js";

interface Sent { localId: number; text: string; delivery: "send" | "steer" | "followUp"; status: string }

// The page ships as plain browser modules, so the test loads the same file the phone does.
const { editRefusal, settleSent, storedEdit } = await import(new URL("../../web/chat.js", import.meta.url).href) as {
  settleSent(sent: Sent[], appended: ConversationItem[]): Sent[];
  editRefusal(text: string): string | undefined;
  storedEdit(json: string, key: string): object | undefined;
};

type Entry = { type: "message"; id: string; message: { role: string; content: string } };
const entry = (id: string, role: string, content: string): Entry => ({ type: "message", id, message: { role, content } });
/** A branch of `count` alternating messages, `m1` first. */
const branch = (count: number, text = (index: number) => `message ${index}`): Entry[] =>
  Array.from({ length: count }, (_, index) => entry(`m${index + 1}`, index % 2 ? "assistant" : "user", text(index + 1)));
const newest = (entries: Entry[], branchId = "b1") => readConversation(entries, { branchId });
const earlier = (entries: Entry[], before: string, branchId = "b1") => readConversation(entries, { branchId, before });

const sent = (localId: number, text: string, delivery: Sent["delivery"] = "followUp"): Sent => ({ localId, text, delivery, status: "accepted" });
const user = (id: string, text: string): ConversationItem => ({ id, role: "user", text });

test("a queued reply is retired by its own recorded message only", () => {
  const queue = [sent(1, "please also  fix\nthe resync ")];
  assert.deepEqual(settleSent(queue, [user("m1", "something else")]), queue);
  assert.deepEqual(settleSent(queue, [{ id: "m2", role: "assistant", text: "please also fix the resync" }]), queue);
  assert.deepEqual(settleSent(queue, [{ id: "m3", role: "answer", text: "please also fix the resync" }]), queue);
  assert.deepEqual(settleSent(queue, []), queue);
  // Whitespace differences still match.
  assert.deepEqual(settleSent(queue, [user("m4", "  please also fix the resync")]), []);
});

test("two equal queued replies retire one per recorded message, across polls", () => {
  const entries = branch(2);
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  let queue = [sent(1, "go on"), sent(2, "go on")];

  entries.push(entry("m3", "user", "go on"));
  queue = settleSent(queue, acceptPage(chat, newest(entries)));
  assert.deepEqual(queue.map((item) => item.localId), [2]);
  // The same recorded message must not retire the second reply on later polls.
  for (let poll = 0; poll < 3; poll += 1) queue = settleSent(queue, acceptPage(chat, newest(entries)));
  assert.deepEqual(queue.map((item) => item.localId), [2]);

  entries.push(entry("m4", "assistant", "working"), entry("m5", "user", "go on"));
  queue = settleSent(queue, acceptPage(chat, newest(entries)));
  assert.deepEqual(queue, []);
});

test("earlier history never retires a queued reply", () => {
  const entries = branch(44);
  entries[2] = entry("m3", "user", "go on");
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  let queue = [sent(1, "go on")];
  while (chat.before !== undefined) queue = settleSent(queue, acceptPage(chat, earlier(entries, chat.before), true));
  assert.equal(chat.items.some((item) => item.id === "m3" && item.text === "go on"), true);
  assert.deepEqual(queue.map((item) => item.localId), [1]);
});

test("a reply to an idle agent is retired by the next recorded user message, whatever its text", () => {
  // Pi may expand a template, so the recorded text can differ from what was typed.
  const queue = [sent(1, "review this", "send"), sent(2, "later", "followUp")];
  assert.deepEqual(settleSent(queue, [{ id: "m1", role: "assistant", text: "review this" }]).map((item) => item.localId), [1, 2]);
  assert.deepEqual(settleSent(queue, [user("m2", "Review the change in full: review this")]).map((item) => item.localId), [2]);
  // A reply whose delivery is unknown must not swallow the record of the retry that follows it.
  const retry = [{ ...sent(1, "first try", "send"), status: "unknown" }, sent(2, "second try", "send")];
  assert.deepEqual(settleSent(retry, [user("m6", "second try")]).map((item) => item.localId), [1]);
  // One recorded message retires one reply.
  assert.deepEqual(settleSent([sent(1, "a", "send"), sent(2, "a", "steer")], [user("m3", "a")]).map((item) => item.localId), [2]);
  assert.deepEqual(settleSent([sent(1, "a", "steer"), sent(2, "b", "steer")], [user("m4", "b"), user("m5", "a")]), []);
});

test("a skill invocation shows as its name and the words typed after it", () => {
  const skill = '<skill name="review" location="/home/u/.agents/skills/review/SKILL.md">\nReferences are relative to /x.\n\n# Review\nbody with </skill> inside\n</skill>';
  assert.deepEqual(splitPrompt(`${skill}\n\nfocus on the dock`), {
    attachments: [{ kind: "skill", name: "review", body: "References are relative to /x.\n\n# Review\nbody with </skill> inside" }],
    text: "focus on the dock",
  });
  assert.deepEqual(splitPrompt(skill).text, "");
  assert.equal(splitPrompt(skill).attachments[0]!.name, "review");
});

test("attached files show as names, and their bodies may contain a closing tag", () => {
  const text = '<file name="/jobs/1/task.md">\nTask: read </file> here\n</file>\n<file name="/tmp/b.png"></file>\nPlease review';
  assert.deepEqual(splitPrompt(text), {
    attachments: [{ kind: "file", name: "task.md", body: "Task: read </file> here" }, { kind: "file", name: "b.png", body: "" }],
    text: "Please review",
  });
});

test("typed text that mentions a closing file tag is never folded away", () => {
  for (const text of ['<file name="/a.md">\nbody\n</file>\nExplain why the </file> tag is rejected.', '<file name="/a.md">\nbody\n</file>\nExplain this XML:\n</file>\nWhy?']) {
    assert.deepEqual(splitPrompt(text), { attachments: [], text });
  }
});

test("text that only resembles a block stays as typed", () => {
  for (const text of ["<skill name=\"x\">no location</skill>", "see <file name=\"a\">x</file>", "<skill name=\"a\" location=\"b\">\nnever closed", "[continue]"]) {
    assert.deepEqual(splitPrompt(text), { attachments: [], text });
  }
});

// ---- tool lines in the read ----

const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: "toolCall", id, name, arguments: args });
const text = (value: string) => ({ type: "text", text: value });
const said = (id: string, ...content: unknown[]) => ({ type: "message", id, timestamp: "2026-12-08T10:00:00.000Z", message: { role: "assistant", content } });
const result = (id: string, toolCallId: string, output: string) => ({ type: "message", id, message: { role: "toolResult", toolName: "bash", toolCallId, content: [text(output)], details: { stdout: output } } });
const withTools = (entries: unknown[], before?: string) => readConversation(entries, { branchId: "b1", tools: true, cwd: "/repo", ...(before ? { before } : {}) });

test("tool calls attach to the note they follow, in block order, named with one short argument", () => {
  const entries = [
    { type: "message", id: "u1", message: { role: "user", content: "go" } },
    said("a1", text("Running the tests."), call("c1", "bash", { command: "cd /repo && npm test\necho done" }), call("c2", "read", { path: "/repo/src/a.ts" }), text("Then building."), call("c3", "tmux_subagent", { agent: "scout", task: "look" })),
    result("r1", "c1", "SECRET-OUTPUT-1"),
    said("a2", call("c4", "edit", { path: "/elsewhere/b.ts", oldText: "SECRET-ARG" })),
    said("a3", text("Done.")),
  ];
  const page = withTools(entries);
  assert.deepEqual(page.items.map((item) => [item.id, item.text, item.interim, item.tools]), [
    ["u1", "go", undefined, undefined],
    ["a1", "Running the tests.", true, [{ tool: "bash", detail: "npm test", call: "a1:1" }, { tool: "read", detail: "src/a.ts", call: "a1:2", pending: true }]],
    // A later part of the message keeps its own id; a tool run with no text before it joins the note it follows.
    ["a1:t1", "Then building.", true, [{ tool: "subagent", detail: "scout look", call: "a1:4", pending: true }, { tool: "edit", detail: "/elsewhere/b.ts", call: "a2:0", pending: true }]],
    ["a3", "Done.", undefined, undefined],
  ]);
  const json = JSON.stringify(page);
  assert.equal(json.includes("SECRET-OUTPUT"), false, "no tool result reaches the page");
  assert.equal(json.includes("SECRET-ARG"), false, "no argument past the short detail reaches the page");
  // Without the flag the page is exactly today's notes-only projection.
  const plain = readConversation(entries, { branchId: "b1" });
  assert.equal(JSON.stringify(plain).includes("\"tools\""), false);
  assert.deepEqual(plain.items.map((item) => item.id), ["u1", "a1", "a3"]);
});

test("a tool run with no note before it is one empty interim item; requests and handoffs are not work", () => {
  const entries = [
    { type: "message", id: "u1", message: { role: "user", content: "go" } },
    said("a1", call("c1", "bash", { command: "ls" }), call("h1", "hand_off", { kind: "ready" }), call("q1", "ask_user_question", { questions: [] })),
    said("a2", call("c2", "bash", { command: "pwd" })),
  ];
  const items = withTools(entries).items;
  assert.deepEqual(items.map((item) => [item.id, item.text, item.interim, item.tools]), [
    ["u1", "go", undefined, undefined],
    ["a1:w0", "", true, [{ tool: "bash", detail: "ls", call: "a1:0", pending: true }, { tool: "bash", detail: "pwd", call: "a2:0", pending: true }]],
  ]);
  assert.equal(items[1]!.at, Date.parse("2026-12-08T10:00:00.000Z"));
  // A message that starts with a tool call: its first text still keeps the entry's id.
  const lead = withTools([said("a1", call("c1", "bash", { command: "ls" }), text("Found it."), call("c2", "bash", { command: "pwd" }))]).items;
  assert.deepEqual(lead.map((item) => [item.id, item.text, item.tools?.map((line) => line.detail)]), [["a1:w0", "", ["ls"]], ["a1", "Found it.", ["pwd"]]]);
  // A reply that only hands off is the turn's answer, not a note; the notes-only read keeps its old shape.
  const handed = [said("a1", text("All done."), call("h1", "hand_off", { kind: "ready" }))];
  assert.equal(withTools(handed).items[0]!.interim, undefined);
  // A handoff-only message adds nothing.
  assert.equal(withTools([said("a1", call("h1", "hand_off", {}))]).items.length, 0);
});

test("an item carries at most thirty tool lines and the rest go on in the next", () => {
  const calls = Array.from({ length: 41 }, (_, index) => call(`c${index}`, "bash", { command: `step ${index}` }));
  const [note, next] = withTools([said("a1", text("Working."), ...calls)]).items;
  assert.equal(note!.tools!.length, 30);
  assert.equal(note!.tools![29]!.detail, "step 29");
  assert.deepEqual([next!.text, next!.interim, next!.tools!.length, next!.tools![0]!.detail], ["", true, 11, "step 30"]);
});

test("a tool-only change moves the revision", () => {
  const entries: unknown[] = [said("a1", text("Working."), call("c1", "bash", { command: "ls" }))];
  const first = withTools(entries).revision;
  (entries[0] as { message: { content: unknown[] } }).message.content.push(call("c2", "bash", { command: "pwd" }));
  assert.notEqual(withTools(entries).revision, first);
});

test("a prompt's jump label is the words typed on one line, else the names of what Pi expanded", () => {
  assert.equal(promptLabel("  fix the\n\nleak  "), "fix the leak");
  const skill = '<skill name="review" location="/s/review/SKILL.md">\nBody\n</skill>';
  assert.equal(promptLabel(`${skill}\n\nfocus on the dock`), "focus on the dock");
  assert.equal(promptLabel(skill), "/review");
  assert.equal(promptLabel('<file name="/jobs/1/task.md">\nTask body\n</file>\n'), "@task.md");
  assert.equal(promptLabel("   "), "");
});

test("the overview's prompt line names a skill as typed and never shows a skill or file body", () => {
  const skill = '<skill name="review" location="/s/review/SKILL.md">\nSECRET skill body\n</skill>';
  const file = '<file name="/jobs/1/task.md">\nSECRET file body\n</file>\n';
  assert.equal(promptHeadline("  Add guest\n\ncheckout.  "), "Add guest checkout.");
  assert.equal(promptHeadline(`${skill}\n\nfocus on tests`), "/review focus on tests");
  assert.equal(promptHeadline(skill), "/review");
  assert.equal(promptHeadline(file), "@task.md");
  assert.equal(promptHeadline(`${file}Please review`), "Please review");
  assert.equal(promptHeadline(`${file}${skill}\n\nfocus on tests`), "/review focus on tests");
  // Markup Pi's shapes do not match gives no line: the transcript keeps it as typed, the overview shows nothing of it.
  for (const malformed of ['<skill name="review" location="/s">\nSECRET never closed', '<skill name="review" location="/s">\nSECRET\n</skill>\n\nSECRET the format\n</skill>\n\nfocus', '<file name="/a.md">\nSECRET\n</file>\nWhy </file>?', `${file}<skill name="x" location="/s">\nSECRET`]) {
    assert.equal(promptHeadline(malformed), undefined, malformed);
    assert.equal(splitPrompt(malformed).text.includes("SECRET"), true, "the transcript keeps malformed markup as typed");
  }
  assert.equal(promptHeadline("   "), undefined);
  const long = "word ".repeat(55).trim();
  assert.equal([...long].length, 274);
  const cut = promptHeadline(long)!;
  assert.equal([...cut].length, PROMPT_LABEL_CHARS + 1);
  assert.equal(cut.endsWith("…"), true);
  assert.equal(promptHeadline("😀".repeat(200))!, `${"😀".repeat(PROMPT_LABEL_CHARS)}…`, "cut by characters, not UTF-16 units");
});

test("the compiled prompt module imports nothing, so the phone can load it as is", async () => {
  const compiled = await readFile(new URL("../src/core/prompt.js", import.meta.url), "utf8");
  assert.doesNotMatch(compiled, /^\s*import\s|\bimport\(|\brequire\(|\bBuffer\b|\bprocess\./mu);
  assert.match(compiled, /export function promptLabel/u);
});

test("the page refuses exactly the edited messages the server would", () => {
  for (const text of ["Use DuckDB", "  spaced\n\n\ttext @file  ", "a / b", "<skills>", "\u{1F600}", "é".repeat(32_768), "", " \n", "/compact", "\n /skill:x", '<skill name="x">', "<SKILL>", "é".repeat(32_769),
    "\ud800", "bell\u0007", "\u001b[31mred", "carriage\rreturn", "\u0085", "\u000b"]) {
    assert.equal(editRefusal(text) === undefined, validForkText(text), JSON.stringify(text.slice(0, 20)));
  }
});

test("only a whole typed prompt with a token can be edited", () => {
  const item = { id: "m1", role: "user", text: "Use @notes.md", forkToken: "t" };
  assert.equal(editablePrompt(item), true);
  for (const change of [{ role: "assistant" }, { forkToken: undefined }, { truncated: true }, { text: '<file name="/a.md">\nbody\n</file>\nRead it' }]) assert.equal(editablePrompt({ ...item, ...change }), false);
});

test("a stored edit is read back only for its own conversation, with nothing it does not know", () => {
  const binding = { managedId: "s", piSessionId: "pi", instanceId: "i", branchId: "b", entryId: "m1", forkToken: "t" };
  const read = (value: unknown, key = "s:pi") => storedEdit(typeof value === "string" ? value : JSON.stringify(value), key);
  assert.deepEqual(read({ binding, text: "" }), { binding, text: "", stale: false });
  assert.deepEqual(read({ binding, attempt: { submissionId: "u", outcome: "accepted", lookup: "odd", forkId: "f" } }), { binding, text: undefined, stale: false, attempt: { submissionId: "u" } });
  for (const value of ["{", "null", { binding }, { binding, text: 4 }, { binding: { ...binding, entryId: "" }, text: "x" }, { binding, text: "x", attempt: {} }]) assert.equal(read(value), undefined, JSON.stringify(value));
  // One sent in place made no session: there is nothing to look up.
  assert.deepEqual(read({ binding, text: "x", attempt: { here: true, submissionId: "u", forkId: "f" } }), { binding, text: "x", stale: false, attempt: { here: true } });
  assert.equal(read({ binding, text: "x" }, "s:other"), undefined);
});

test("waiting messages: the page's own replies stand for theirs, and one that went back to Pi's editor no longer reads Queued", async () => {
  const { waitingTurns, settleWaiting } = await import(new URL("../../web/chat.js", import.meta.url).href) as any;
  const label = (value: string) => value.trim();
  const m = (value: string, delivery = "followUp") => ({ text: value, delivery });
  const reply = (value: string, delivery = "followUp", status = "accepted") => ({ localId: value, text: value, delivery, status });
  // Two of the same text and one local reply: the other one shows.
  assert.deepEqual(waitingTurns([m("a"), m("a"), m("b")], [reply("a", "followUp", "sending")], [], label), [m("a"), m("b")]);
  assert.deepEqual(waitingTurns([m("a")], [], [{ role: "user", text: "a" }], label), [], "recorded in the same read");
  assert.deepEqual(waitingTurns([m("a")], [reply("a", "send")], [], label), [m("a")]);
  const none = { messages: [] };
  const statuses = (sent: any[], ...reads: unknown[]) => reads.reduce((all: any[], queued) => settleWaiting(all, queued, label), sent).map((entry: any) => entry.status);
  assert.deepEqual(statuses([reply("a")], { messages: [m("a")] }, none), ["accepted"], "its record can come with the next read");
  assert.deepEqual(statuses([reply("a")], { messages: [m("a")] }, none, none), ["unknown"]);
  assert.deepEqual(statuses([reply("a")], { messages: [m("a")] }, none, { messages: [m("a")] }, none), ["accepted"]);
  assert.deepEqual(statuses([reply("a", "steer")], none, none, none), ["accepted"], "never waited: it may have started a run");
  assert.deepEqual(statuses([reply("a")], { messages: [m("a")] }, { messages: [], more: 1 }, { messages: [], more: 1 }), ["accepted"]);
  assert.deepEqual(statuses([reply("a")], undefined, undefined), ["accepted"], "an older bridge");
});

test("a reply Hub holds is known by its id: a change on another page replaces this page's copy", async () => {
  const { waitingTurns, settleWaiting } = await import(new URL("../../web/chat.js", import.meta.url).href) as any;
  const label = (value: string) => value.trim();
  const reply = { localId: 1, text: "a", delivery: "followUp", status: "accepted", message: "m1" };
  const at = (text: string, delivery = "followUp") => ({ messages: [{ id: "m1", text, delivery }] });
  assert.deepEqual([settleWaiting([reply], at("a"), label).length, waitingTurns(at("a").messages, [reply], [], label)], [1, []]);
  for (const changed of [at("b"), at("a", "steer")]) {
    const left = settleWaiting([reply], changed, label);
    assert.deepEqual([left, waitingTurns(changed.messages, left, [], label)], [[], changed.messages]);
  }
  // The same words under another id are another message.
  assert.equal(waitingTurns([{ id: "m2", text: "a", delivery: "followUp" }, ...at("a").messages], [reply], [], label).length, 1);
});

test("a picture's record keeps its reply when Pi noted a resize under the caption", () => {
  const sent = [{ localId: 1, text: "look", delivery: "followUp", status: "accepted", images: 1 }] as unknown as Sent[];
  const item = (value: string) => ({ id: "m", role: "user", text: value }) as ConversationItem;
  assert.deepEqual(settleSent(sent, [item("look\n\n[Image: original 4000x3000, displayed at 2000x1500.]")]), []);
  assert.deepEqual(settleSent(sent, [item("look\n\nat this")]), sent);
});

test("Up recalls what you typed: never a skill's or file's body, nor Pi's notes about pictures", () => {
  const recall = (text: string, more = {}) => recallText({ role: "user", text, ...more });
  const skill = '<skill name="review" location="/s/SKILL.md">\nSECRET\n</skill>';
  const file = '<file name="/a.md">\nSECRET\n</file>\n';
  const resized = "[Image: original 4000x3000, displayed at 2000x1500. Multiply coordinates by 2.00 to map to original image.]";
  const converted = "[Image converted from image/webp to image/png.]";
  const omitted = "[Image omitted: could not be converted to a supported inline image format.]";
  const pictures = { pictures: [{}] };
  assert.equal(recall("Two\n  lines"), "Two\n  lines");
  assert.equal(recall(skill), "/review");
  assert.equal(recall(`${skill}\n\nfocus on\ntests`), "/review focus on\ntests");
  assert.equal(recall(`${file}Read it`), "Read it");
  assert.equal(recall(`${file}${skill}\n\nfocus`), "/review focus");
  assert.equal(recall("Fix this", pictures), "Fix this");
  assert.equal(recall(`Fix this\n\n${converted}\n${resized}`, pictures), "Fix this");
  assert.equal(recall(`${skill}\n\n${resized}`, pictures), "/review");
  assert.equal(recall(`Fix this\n\n${omitted}\n${resized}`, { morePictures: 1 }), "Fix this");
  for (const [text, more] of [
    ["", pictures], ["  \n", {}], [file, {}], [`\n\n${resized}`, pictures],
    ["cut", { truncated: true }], ["said", { role: "assistant" }],
    // Without the picture, or away from the end, nothing tells Pi's note from typed words.
    [`Fix this\n\n${resized}`, {}], [`${resized}\n\nFix this`, pictures], [`Fix\n\n${resized}\n\n${resized}`, pictures],
    // Markup that Pi's shapes do not match, or that a body closes early.
    [`<skill name="x" location="y">\nSECRET`, {}], [`Do this\n\n${file}`, {}],
    ['<skill name="x" location="y">\nA\n</skill>\n\nSECRET\n</skill>\n\ntyped', {}],
  ] as const) assert.equal(recall(text, more), undefined, text);
});

test("the history is newest first, reads older pages only as far as asked, and stops at Pi's limit", async () => {
  const user = (text: string) => ({ role: "user", text });
  const history = promptHistory({ branchId: "b", before: "p1", items: [user("one"), { role: "assistant", text: "ok" }, user("two"), user("two")] });
  assert.deepEqual(history, { branchId: "b", before: "p1", texts: ["two", "one"] });
  const pages = [{ before: "p2", items: [{ role: "assistant", text: "work" }] }, { before: "p3", items: [user("zero"), user("one")] }, { before: undefined, items: [] }];
  const asked: unknown[] = [];
  const older = async (cursor: unknown) => { asked.push(cursor); return { branchId: "b", ...pages[asked.length - 1]! }; };
  await readBack(history, () => 2, older);
  assert.deepEqual(asked, [], "already read");
  await readBack(history, () => 3, older);
  assert.deepEqual(history.texts, ["two", "one", "zero"], "the same message across two pages counts once");
  assert.deepEqual(asked, [{ before: "p1", branchId: "b" }, { before: "p2", branchId: "b" }]);
  await readBack(history, () => 9, older);
  assert.equal(asked.length, 3, "no page before the first");
  // A read the reader let go of and its retry, both out for the same page: it counts once.
  const twice = promptHistory({ branchId: "b", before: "p1", items: [user("new")] });
  const answers: ((page: { branchId: string; items: { role: string; text: string }[] }) => void)[] = [];
  const both = [1, 2].map(() => readBack(twice, () => 5, () => new Promise(resolve => { answers.push(resolve); })));
  for (const answer of answers) answer({ branchId: "b", items: [user("old"), user("older")] });
  await Promise.all(both);
  assert.deepEqual(twice.texts, ["new", "older", "old"]);
  const many = promptHistory({ branchId: "b", before: "p", items: Array.from({ length: 150 }, (_, index) => user(`m${index}`)) });
  assert.deepEqual([many.texts.length, many.texts[0]], [RECALL_MAX, "m149"]);
  await readBack(many, () => 101, async () => assert.fail("the limit is reached"));
});
