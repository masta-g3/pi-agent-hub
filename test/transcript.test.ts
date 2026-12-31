import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readConversation } from "../src/core/conversation.js";
import { acceptPage, groupSummary, hunkLabel, newTranscript, otherChanges, partsSummary, patchPath, runParts, runSummary, type Transcript } from "../src/core/transcript.js";

type Entry = { type: "message"; id: string; message: { role: string; content: string } };
const entry = (id: string, role: string, content: string): Entry => ({ type: "message", id, message: { role, content } });
/** A branch of `count` alternating messages, `m1` first. */
const branch = (count: number, text = (index: number) => `message ${index}`): Entry[] =>
  Array.from({ length: count }, (_, index) => entry(`m${index + 1}`, index % 2 ? "assistant" : "user", text(index + 1)));
const newest = (entries: Entry[], branchId = "b1") => readConversation(entries, { branchId });
const earlier = (entries: Entry[], before: string, branchId = "b1") => readConversation(entries, { branchId, before });
const ids = (chat: Transcript) => chat.items.map((item) => item.id);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `m${from + index}`);

test("the first page fills the transcript and an unchanged poll changes nothing", () => {
  const entries = branch(5);
  const chat = newTranscript();
  assert.deepEqual(acceptPage(chat, newest(entries)).map((item) => item.id), range(1, 5));
  assert.deepEqual(ids(chat), range(1, 5));
  assert.equal(chat.branchId, "b1");
  assert.equal(chat.before, undefined);
  const items = chat.items;
  const again = acceptPage(chat, newest(entries));
  assert.deepEqual(again, []);
  // Identity is kept, so the page rebuilds no element.
  assert.equal(chat.items, items);
  assert.equal(chat.newMessages, false);
});

test("a session opened before its first message still gets its history cursor", () => {
  const chat = newTranscript();
  assert.deepEqual(acceptPage(chat, newest([])), []);
  assert.equal(chat.branchId, "b1");
  // The phone slept; more than a page was recorded before the next poll.
  acceptPage(chat, newest(branch(30)));
  assert.deepEqual(ids(chat), range(11, 30));
  assert.equal(chat.before, "m11");
});

test("a new message is appended and reported once", () => {
  const entries = branch(3);
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  entries.push(entry("m4", "assistant", "done"));
  assert.deepEqual(acceptPage(chat, newest(entries)).map((item) => item.id), ["m4"]);
  assert.deepEqual(ids(chat), range(1, 4));
  assert.deepEqual(acceptPage(chat, newest(entries)), []);
  // Following the end, new content is not flagged as unseen.
  assert.equal(chat.newMessages, false);
  chat.following = false;
  entries.push(entry("m5", "user", "more"));
  acceptPage(chat, newest(entries));
  assert.equal(chat.newMessages, true);
  assert.deepEqual(ids(chat), range(1, 5));
});

test("a message whose text changed is replaced in place", () => {
  const entries = branch(3);
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  const before = chat.items;
  entries[1] = entry("m2", "assistant", "rewritten");
  const result = acceptPage(chat, newest(entries));
  assert.deepEqual(result, []);
  assert.deepEqual(ids(chat), range(1, 3));
  assert.equal(chat.items[1]!.text, "rewritten");
  // Only the changed message is a new object; its neighbors keep their elements.
  assert.equal(chat.items[0], before[0]);
  assert.equal(chat.items[2], before[2]);
  assert.notEqual(chat.items[1], before[1]);
});

test("an earlier page is prepended and leaves the newest page's revision, which is what since names", () => {
  const entries = branch(45);
  const chat = newTranscript();
  const first = newest(entries);
  acceptPage(chat, first);
  assert.deepEqual(ids(chat), range(26, 45));
  assert.equal(chat.before, "m26");

  const older = earlier(entries, chat.before!);
  // A revision names one page.
  assert.notEqual(older.revision, first.revision);
  // An earlier page adds nothing at the end, so it can never be taken for a reply just sent.
  assert.deepEqual(acceptPage(chat, older, true), []);
  assert.deepEqual(ids(chat), range(6, 45));
  assert.equal(chat.before, "m6");
  assert.equal(chat.revision, first.revision);

  // A newest-page poll must not move the history cursor back.
  acceptPage(chat, newest(entries));
  assert.equal(chat.before, "m6");
  assert.deepEqual(ids(chat), range(6, 45));

  acceptPage(chat, earlier(entries, chat.before!), true);
  assert.deepEqual(ids(chat), range(1, 45));
  assert.equal(chat.before, undefined);
  // Loading the same earlier page twice adds nothing.
  acceptPage(chat, older, true);
  assert.deepEqual(ids(chat), range(1, 45));
});

test("a page limited by size carries fewer than twenty items and still pages to the start", () => {
  const entries = branch(12, (index) => `${index} ${"x".repeat(50_000)}`);
  const chat = newTranscript();
  const first = newest(entries);
  assert.ok(first.items.length < 12 && first.items.length > 0);
  acceptPage(chat, first);
  let pages = 1;
  while (chat.before !== undefined) {
    acceptPage(chat, earlier(entries, chat.before), true);
    pages += 1;
    assert.ok(pages < 20, "paging must end");
  }
  assert.deepEqual(ids(chat), range(1, 12));
  assert.ok(pages > 2);
});

test("a different branch replaces the transcript", () => {
  const chat = newTranscript();
  acceptPage(chat, newest(branch(30)));
  chat.following = false;
  chat.newMessages = true;
  const forked = [entry("f1", "user", "new start"), entry("f2", "assistant", "ok")];
  const result = acceptPage(chat, newest(forked, "b2"));
  assert.deepEqual(result.map((item) => item.id), ["f1", "f2"]);
  assert.deepEqual(ids(chat), ["f1", "f2"]);
  assert.equal(chat.branchId, "b2");
  assert.equal(chat.before, undefined);
  assert.equal(chat.following, true);
  assert.equal(chat.newMessages, false);
  // An earlier page that was requested on the old branch is refused.
  acceptPage(chat, earlier(branch(30), "m11"), true);
  assert.deepEqual(ids(chat), ["f1", "f2"]);
  assert.equal(chat.before, undefined);
});

test("more than a page of new messages replaces the transcript when following", () => {
  const entries = branch(10);
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  for (let index = 11; index <= 45; index += 1) entries.push(entry(`m${index}`, index % 2 ? "user" : "assistant", `message ${index}`));
  const result = acceptPage(chat, newest(entries));
  // No gap is spliced in: the transcript restarts at the newest page, with history reloadable.
  assert.deepEqual(ids(chat), range(26, 45));
  assert.deepEqual(result.map((item) => item.id), range(26, 45));
  assert.equal(chat.before, "m26");
});

test("a page that shares nothing with the transcript replaces it, even when it is the whole branch", () => {
  const chat = newTranscript();
  acceptPage(chat, newest(branch(4)));
  // Same branch id, different messages, and no earlier page: the shown messages are gone.
  const rewritten = [entry("n1", "user", "after compaction"), entry("n2", "assistant", "ok")];
  assert.deepEqual(acceptPage(chat, newest(rewritten)).map((item) => item.id), ["n1", "n2"]);
  assert.deepEqual(ids(chat), ["n1", "n2"]);
});

test("more than a page of new messages keeps the reader's place when scrolled up", () => {
  const entries = branch(10);
  const chat = newTranscript();
  acceptPage(chat, newest(entries));
  assert.equal(chat.revision, newest(entries).revision, "the newest page taken whole is the token sent as since");
  chat.following = false;
  for (let index = 11; index <= 45; index += 1) entries.push(entry(`m${index}`, index % 2 ? "user" : "assistant", `message ${index}`));
  const result = acceptPage(chat, newest(entries));
  assert.deepEqual(result, []);
  assert.deepEqual(ids(chat), range(1, 10));
  assert.equal(chat.newMessages, true);
  // The skipped page is not held, so the next poll must not claim it is unchanged.
  assert.equal(chat.revision, undefined);
  // Going to the end follows again and loads the newest page.
  chat.following = true;
  assert.deepEqual(acceptPage(chat, newest(entries)).map((item) => item.id), range(26, 45));
  assert.deepEqual(ids(chat), range(26, 45));
  assert.equal(chat.newMessages, false);
});


test("the compiled module imports nothing, so the phone can load it as is", async () => {
  const compiled = await readFile(new URL("../src/core/transcript.js", import.meta.url), "utf8");
  // Node-only names compile fine but fail in the browser.
  assert.doesNotMatch(compiled, /^\s*import\s|\bimport\(|\brequire\(|\bBuffer\b|\bprocess\./mu);
  assert.match(compiled, /export function acceptPage/u);
});

test("a prompt whose fork token changed is replaced in place, though its text did not", () => {
  const page = (forkToken?: string) => ({ branchId: "b1", revision: forkToken ?? "none", items: [{ id: "m1", role: "user" as const, text: "Use SQLite", ...(forkToken ? { forkToken } : {}) }] });
  const chat = newTranscript();
  acceptPage(chat, page());
  for (const token of ["a".repeat(64), "b".repeat(64), undefined]) {
    assert.deepEqual(acceptPage(chat, page(token)), []);
    assert.equal(chat.items[0]!.forkToken, token);
  }
  const items = chat.items;
  acceptPage(chat, page());
  assert.equal(chat.items, items, "an unchanged token keeps the list");
});

test("a run's line names its failed calls in place of the notes", () => {
  const run = [{ id: "a", role: "assistant" as const, text: "Checking.", interim: true as const, at: 0, tools: [{ tool: "bash", failed: true as const }, { tool: "read" }, { tool: "bash", pending: true as const }] }];
  const texts = (partial = false) => runSummary(run, undefined, undefined, partial).map((part) => part.text);
  assert.deepEqual(texts().slice(1), ["3 tools", "1 failed"]);
  assert.deepEqual(texts(true), ["Worked …", "3+ tools", "1+ failed", "earlier steps above"]);
  assert.deepEqual(runSummary(run, undefined, undefined, false).filter((part) => part.fault).map((part) => part.text), ["1 failed"]);
});

test("a hunk's line reads as the lines it covers", () => {
  assert.deepEqual(hunkLabel("@@ -4,7 +4,9 @@ export function totals() {"), { lines: "Lines 4–12", context: "export function totals() {" });
  assert.deepEqual(hunkLabel("@@ -1 +1 @@"), { lines: "Line 1", context: "" });
  assert.deepEqual(hunkLabel("@@ -3,2 +2,0 @@"), { lines: "Lines 3–4", context: "" });
  assert.equal(hunkLabel("@@ changes @@"), undefined);
});

test("other changes leave out the reviewed file and older ones, give no number for a list cut short, and stay unknown when a repository failed", () => {
  const files = [{ path: "a.ts" }, { path: "src/b.ts" }, { path: "c.ts" }];
  const old = { path: "old.md", older: true as const };
  const patch = "--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1 +1 @@\n";
  assert.equal(otherChanges([{ files, more: 0 }], patchPath(patch)), "2 other files changed");
  assert.equal(otherChanges([{ files: [...files.slice(0, 2), old], more: 0 }], "a.ts"), "1 other file changed");
  assert.equal(otherChanges([{ files: [...files, old], more: 0 }], "old.md"), "3 other files changed", "the shown file is itself folded");
  assert.equal(otherChanges([{ files: [files[0]!, old], more: 0 }], "a.ts"), undefined, "only leftovers besides it");
  assert.equal(otherChanges([{ files, more: 3 }], "a.ts"), "Other changed files");
  assert.equal(otherChanges([{ files, more: 0 }], patchPath("")), undefined);
  assert.equal(otherChanges([{ files, more: 0 }], "in/another/worktree.ts"), undefined);
  assert.equal(otherChanges([{ files: [{ path: "a.ts" }], more: 0 }, { files: [{ path: "a.ts", older: true }], more: 0 }], "a.ts"), undefined, "which of the two is shown is not known");
  assert.equal(otherChanges([{ files, more: 0 }, { files: [], more: 0, error: "Not a Git repository" }], "a.ts"), undefined);
});

const step = (id: string, text: string, tools: import("../src/core/conversation.js").ToolLine[], times: { at?: number; until?: number } = {}) =>
  ({ id, role: "assistant" as const, text, interim: true as const, tools, ...times });

test("a run reads in order: each note, then the calls between it and the next note as one group", () => {
  const run = [
    step("a", "", [{ tool: "bash", call: "a:0", ms: 9_000 }], { at: 0, until: 9_000 }),
    // Calls without a note go on with the group before them, also across items.
    step("b", "", [{ tool: "read", call: "b:0" }, { tool: "bash", call: "b:1", failed: true }], { at: 9_000, until: 18_000 }),
    step("c", "The review is done.", [], { at: 20_000 }),
    step("d", "Still building.", [{ tool: "read", call: "d:0", pending: true }], { at: 21_000 }),
  ];
  const parts = runParts(run);
  assert.deepEqual(parts.map((part) => "note" in part ? part.note.id : part.lines.map((line) => line.key)), [["a:0", "b:0", "b:1"], "c", "d", ["d:0"]]);
  assert.deepEqual(parts.map((part) => part.key), ["a:0", "c", "d", "d:0"]);
  const groups = parts.flatMap((part) => "note" in part ? [] : [groupSummary(part)]);
  assert.deepEqual(groups, [[{ text: "3 tools" }, { text: "1 failed", fault: true }, { text: "18s" }], [{ text: "1 tool" }]]);
});

test("a group's time is unknown without its end, and counts calls an older bridge only counted", () => {
  const [group] = runParts([{ ...step("a", "", [{ tool: "read" }], { at: 0 }), moreTools: 4 }]);
  assert.deepEqual("note" in group! ? undefined : groupSummary(group!), [{ text: "5 tools" }]);
  // Two items: one end that is not known leaves the whole unknown.
  const [mixed] = runParts([step("a", "", [{ tool: "read" }], { at: 0, until: 5_000 }), step("b", "", [{ tool: "read" }], { at: 6_000 })]);
  assert.deepEqual("note" in mixed! ? undefined : groupSummary(mixed!), [{ text: "2 tools" }]);
});

test("the key above a long running turn counts the notes and tools it holds", () => {
  const parts = runParts([step("a", "One.", [{ tool: "read" }, { tool: "read" }]), step("b", "Two.", [{ tool: "read" }])]);
  assert.equal(partsSummary(parts), "2 earlier notes, 3 tools");
  assert.equal(partsSummary(parts.slice(0, 1)), "1 earlier note");
  assert.equal(partsSummary(parts.slice(0, 1), true), "1+ earlier notes");
  assert.equal(partsSummary(parts.slice(1, 2)), "2 earlier tools");
});

test("an item says when the last result of its calls was recorded, and nothing while one still runs", () => {
  const time = (second: number) => new Date(second * 1000).toISOString();
  const calls = { type: "message", id: "m1", timestamp: time(1), message: { role: "assistant", content: [{ type: "text", text: "Go" }, ...["c1", "c2"].map((id) => ({ type: "toolCall", id, name: "read", arguments: { path: id } }))] } };
  const result = (id: string, second: number) => ({ type: "message", id: `r-${id}`, timestamp: time(second), message: { role: "toolResult", toolCallId: id, toolName: "read", content: [] } });
  const until = (entries: unknown[]) => readConversation(entries, { branchId: "b", tools: true }).items[0]!.until;
  assert.equal(until([calls, result("c1", 4)]), undefined);
  assert.equal(until([calls, result("c1", 4), result("c2", 9)]), 9_000);
});

test("a closed line names the skills its calls loaded apart from the tools; one that failed is a tool", () => {
  const skill = (detail: string, over = {}) => ({ tool: "skill", detail, ...over });
  const line = (...tools: import("../src/core/conversation.js").ToolLine[]) => { const [group] = runParts([step("a", "", tools)]); return "note" in group! ? [] : groupSummary(group!).map((part) => part.text); };
  assert.deepEqual(line(skill("commit"), { tool: "bash" }), ["1 tool", "skill commit"]);
  assert.deepEqual(line(skill("commit"), skill("commit")), ["skill commit"]);
  assert.deepEqual(line(skill("review"), skill("commit")), ["skills review and commit"]);
  assert.deepEqual(line(skill("a"), skill("b"), skill("c")), ["3 skills"]);
  assert.deepEqual(line(skill("gone", { failed: true })), ["1 tool", "1 failed"]);
  assert.deepEqual(runSummary([step("a", "", [skill("commit"), { tool: "bash" }, { tool: "bash", failed: true }])], undefined, undefined, false).map((part) => part.text), ["Worked", "2 tools", "1 failed", "skill commit"]);
});
