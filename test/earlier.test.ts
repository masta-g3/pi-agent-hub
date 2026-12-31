import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationItem, ConversationPage } from "../src/core/conversation.js";
import { earlierCount, earlierRows, exchangeTitle, findWhole, isCut, LAST_MESSAGE_CHARS, messageTitle, newEarlier, readEarlier, readWhole, showNewest, wantsWhole, wholeOf, withAsides, type TurnWords } from "../src/core/earlier.js";

test("a title is the message's own first line as plain text", () => {
  for (const [text, title] of [
    ["We have the first real 10x candidate. More follows.\n\nDetails", "We have the first real 10x candidate. More follows."],
    ["\n\n  \nAfter blank lines", "After blank lines"],
    ["## Results\n\nAll good", "Results"], ["### **Bold** heading ###\ntext", "Bold heading"],
    ["Results\n=====\ntext", "Results"], ["---\n\nAfter a rule", "After a rule"], ["***\nAfter stars", "After stars"],
    ["- first item\n- second", "first item"], ["1. **Fix** the bug\n2. Test", "Fix the bug"], ["- [x] done item", "done item"], ["> - quoted `item`", "quoted item"],
    ["| Name | Speed |\n|---|:---:|\n| a | 9x |", "Name, Speed"], ["|---|\n| a |", "a"],
    ["```sh\nnpm test\n```\nThe tests pass.", "The tests pass."], ["```sh\n\nnpm test\n```", "npm test"], ["~~~\nx\n~~~", "x"], ["````md\n```\ninner\n```\n````\nOutside", "Outside"],
    ["[the guide](https://example.com/a_(b)) explains it", "the guide explains it"], ["[![build](https://x.test/b.svg)](https://x.test) passes", "build passes"],
    ["![](https://x.test/b.svg)\nUnder a picture", "Under a picture"], ["<https://example.com/a>", "https://example.com/a"], ["https://example.com/a_b_c is live", "https://example.com/a_b_c is live"],
    ["[guide]: https://example.com\nText", "Text"], ["<!-- note -->\nText", "Text"],
    ["Run `a ** b` and `snake_case`, then **stop**", "Run a ** b and snake_case, then stop"], ["`` a`b `` works", "a`b works"],
    ["my_file_name and 2 * 3 * 4 and *em* and _em_ and ~~old~~", "my_file_name and 2 * 3 * 4 and em and em and old"], ["__init__ stays? __bold__ goes", "init stays? bold goes"],
    ["Escaped \\*stars\\* and \\_lines\\_", "Escaped *stars* and _lines_"], ["**Found it: the list\nwas cut** at two", "Found it: the list"], ["***Both*** marks", "Both marks"],
    ["a\tb   c", "a b c"], ["<b>raw</b> html", "<b>raw</b> html"], ["#hashtag stays", "#hashtag stays"], ["-5 degrees", "-5 degrees"], ["🎉 It works", "🎉 It works"],
    ["---", "---"], ["  ", ""],
  ] as const) assert.equal(messageTitle(text), title, JSON.stringify(text));
  assert.equal(messageTitle("🎉".repeat(300)), `${"🎉".repeat(200)}…`);
});

test("a title costs little for any text", () => {
  const started = performance.now();
  for (const text of ["*".repeat(200_000), "[".repeat(200_000), "`".repeat(199_999) + "x", "- ".repeat(100_000), "\n".repeat(200_000), "|".repeat(200_000), "a](".repeat(60_000), "**a ".repeat(50_000), "-|".repeat(100_000), "- - =x".repeat(30_000)]) messageTitle(text);
  assert.ok(performance.now() - started < 1_000, `${performance.now() - started} ms`);
});

const item = (id: string, role: ConversationItem["role"] = "assistant", text = `Text ${id}`): ConversationItem => ({ id, role, text });
/** A bridge over `items`, `size` to a page. */
function bridge(items: ConversationItem[], size = 5) {
  const asked: string[] = [];
  const page = (end: number): ConversationPage => { const start = Math.max(0, end - size); return { branchId: "b", revision: String(items.length), items: items.slice(start, end), ...(start ? { before: items[start]!.id } : {}) }; };
  return { asked, items, read: {
    newest: async () => { asked.push("newest"); return page(items.length); },
    before: async (cursor: string) => { asked.push(cursor); return page(items.findIndex((each) => each.id === cursor)); },
  } };
}
const wordsFor = (items: ConversationItem[]): TurnWords => ({ turn: { branchId: "b", user: "u", messages: items.length - 1, latest: items.at(-1)!.id } });
const said = (count: number) => [item("old"), item("u", "user"), ...Array.from({ length: count }, (_, index) => item(`m${index + 1}`))];
const ids = (rows: ConversationItem[]) => rows.map(({ id }) => id.slice(1)).join(" ");

test("the newest six show first; Show older adds ten that are read, then reads pages, and ends at your message", async () => {
  const hub = bridge(said(30), 20);
  const words = wordsFor(hub.items);
  const earlier = newEarlier(words.turn);
  const read = (older = false) => readEarlier(earlier, words, older, () => true, hub.read);
  await read();
  assert.deepEqual([ids(earlierRows(earlier, words).rows), earlierRows(earlier, words).older], ["24 25 26 27 28 29", true]);
  await read(true);
  assert.equal(ids(earlierRows(earlier, words).rows).split(" ")[0], "14");
  assert.deepEqual(hub.asked, ["newest"], "nothing read for those already there");
  await read(true);
  assert.equal(ids(earlierRows(earlier, words).rows).split(" ")[0], "11");
  await read(true);
  assert.deepEqual(hub.asked, ["newest", "m11"]);
  assert.deepEqual([earlierRows(earlier, words).rows[0]!.id, earlierRows(earlier, words).older], ["m1", false]);
  showNewest(earlier, words);
  assert.equal(earlierRows(earlier, words).rows.length, 6);
});

test("the first read goes on until six are there, past pages of tool calls; a message that joins drops none", async () => {
  const items = said(9);
  items.splice(6, 0, ...Array.from({ length: 12 }, (_, index) => item(`t${index}`, "assistant", "")));
  const hub = bridge(items, 4);
  const earlier = newEarlier(wordsFor(items).turn);
  await readEarlier(earlier, wordsFor(items), false, () => true, hub.read);
  assert.equal(ids(earlierRows(earlier, wordsFor(items)).rows), "3 4 5 6 7 8");
  items.push(item("m10"));
  const next = wordsFor(items);
  assert.equal(ids(earlierRows(earlier, next).rows), "3 4 5 6 7 8 9", "before it is read");
  await readEarlier(earlier, next, false, () => true, hub.read);
  assert.equal(ids(earlierRows(earlier, next).rows), "3 4 5 6 7 8 9");
  // More than a page since: what was there cannot be joined, so it starts at the newest again.
  for (let index = 11; index < 30; index += 1) items.push(item(`m${index}`));
  await readEarlier(earlier, wordsFor(items), false, () => true, hub.read);
  assert.equal(earlierRows(earlier, wordsFor(items)).rows.at(-1)!.id, "m28");
  assert.ok(earlierRows(earlier, wordsFor(items)).rows.length >= 6);
});

test("a message still being written is not a row; your next message ends the turn; a stopped walk changes nothing", async () => {
  const items = [item("u", "user"), item("m1"), { ...item("m2"), started: 7 }, item("v", "user"), item("n1")];
  const earlier = newEarlier({ branchId: "b", user: "u", messages: 2 });
  const words: TurnWords = { writing: true, lastMessageAt: 7, turn: { branchId: "b", user: "u", messages: 2 } };
  await readEarlier(earlier, words, false, () => false, bridge(items).read);
  assert.deepEqual(earlier.chat.items, []);
  await readEarlier(earlier, words, false, () => true, bridge(items).read);
  assert.equal(ids(earlierRows(earlier, words).rows), "1");
  // A page of a newer turn alone shows nothing while, or after, the walk back fails.
  const later = [item("u", "user"), item("m1"), item("m2"), item("v", "user"), item("n1"), item("w", "user"), item("n2")];
  const lost = newEarlier({ branchId: "b", user: "u", messages: 2 });
  await assert.rejects(readEarlier(lost, wordsFor(later.slice(0, 3)), false, () => true, { ...bridge(later, 3).read, before: async () => { throw new Error("busy"); } }), /busy/);
  assert.deepEqual(earlierRows(lost, wordsFor(later.slice(0, 3))), { rows: [], older: false });
  await assert.rejects(readEarlier(earlier, words, false, () => true, { ...bridge(items).read, newest: async () => { throw new Error("gone"); } }), /gone/);
  assert.equal(ids(earlierRows(earlier, words).rows), "1", "a failed read keeps what is there");
  assert.deepEqual([earlierCount(undefined), earlierCount(words.turn)], [undefined, 1]);
});

test("while the latest message is being written, only messages proven to be this turn's are rows", async () => {
  const writing: TurnWords = { writing: true, lastMessageAt: 7, turn: { branchId: "b", user: "u", messages: 9 } };
  // The next turn already fills the newest page; the message that was being written has its start time.
  const items = [...said(8), { ...item("m9"), started: 7 }, item("v", "user"), ...Array.from({ length: 6 }, (_, index) => item(`n${index + 1}`))];
  for (const size of [6, 3]) {
    const earlier = newEarlier(writing.turn);
    const hub = bridge(items, size);
    await readEarlier(earlier, writing, false, () => { assert.doesNotMatch(ids(earlierRows(earlier, writing).rows) && earlierRows(earlier, writing).rows.map(({ id }) => id).join(), /n/); return true; }, hub.read);
    assert.deepEqual(earlierRows(earlier, writing).rows.map(({ id }) => id), ["m3", "m4", "m5", "m6", "m7", "m8"], `pages of ${size}`);
  }
  // Not recorded yet: nothing names it, so the walk goes to your message.
  const open = bridge(said(30), 10);
  const fresh = newEarlier(writing.turn);
  await readEarlier(fresh, writing, false, () => true, open.read);
  assert.equal(ids(earlierRows(fresh, writing).rows), "25 26 27 28 29 30");
  assert.ok(fresh.chat.items.some(({ id }) => id === "u"));
});

test("a long turn known by its latest message reads one page, and stays known while the next one is written", async () => {
  const hub = bridge(said(300), 20);
  const words = wordsFor(hub.items);
  const earlier = newEarlier(words.turn);
  await readEarlier(earlier, words, false, () => true, hub.read);
  assert.deepEqual([hub.asked, ids(earlierRows(earlier, words).rows)], [["newest"], "294 295 296 297 298 299"]);
  const writing: TurnWords = { writing: true, lastMessageAt: 7, turn: { branchId: "b", user: "u", messages: 301 } };
  assert.equal(ids(earlierRows(earlier, writing).rows), "294 295 296 297 298 299 300");
  await readEarlier(earlier, writing, false, () => true, hub.read);
  assert.deepEqual([hub.asked, ids(earlierRows(earlier, writing).rows)], [["newest", "newest"], "294 295 296 297 298 299 300"]);
});

test("after a failed walk back from a newer turn, opening again shows nothing until this turn is reached", async () => {
  const items = [...said(3), item("v", "user"), ...Array.from({ length: 8 }, (_, index) => item(`n${index + 1}`))];
  const words = wordsFor(said(3));
  const earlier = newEarlier(words.turn);
  const hub = bridge(items, 6);
  await assert.rejects(readEarlier(earlier, words, false, () => true, { ...hub.read, before: async () => { throw new Error("busy"); } }), /busy/);
  showNewest(earlier, words);
  assert.deepEqual(earlierRows(earlier, words), { rows: [], older: false });
  await readEarlier(earlier, words, false, () => true, hub.read);
  assert.deepEqual(earlierRows(earlier, words).rows.map(({ id }) => id), ["m1", "m2"]);
});

test("a message is cut only past the state's limit, never for its own ellipsis", () => {
  assert.equal(isCut("and so on\u2026"), false);
  assert.equal(isCut("x".repeat(LAST_MESSAGE_CHARS)), false);
  assert.equal(isCut(`${"x".repeat(LAST_MESSAGE_CHARS)}\u2026`), true);
  assert.equal(isCut(`${"🎉".repeat(LAST_MESSAGE_CHARS)}\u2026`), true);
});

test("the whole message is found by its time and start, past pages of tool calls, and grows while it is written", async () => {
  const start = "x".repeat(LAST_MESSAGE_CHARS);
  const cut = `${start}\u2026`;
  const full = { ...item("m", "assistant", `${start} the end`), at: 5, started: 3 };
  assert.equal(findWhole({ text: cut, at: 4 }, [full]), undefined, "another message with the same start");
  const hub = bridge([item("u", "user"), full, ...Array.from({ length: 12 }, (_, index) => item(`t${index}`, "compaction"))]);
  const whole = wholeOf(undefined, { text: cut, at: 5 })!;
  assert.equal(wantsWhole(whole, 0), true);
  await readWhole(whole, () => 100, () => true, hub.read);
  assert.equal(whole.text, `${start} the end`);
  assert.equal(hub.asked.length, 3);
  assert.equal(wantsWhole(whole, 1_000_000), false);
  // Written: read again after a while; once recorded, what was read stays until the last read.
  const writing = wholeOf(undefined, { text: cut, at: 3, writing: true })!;
  const live = { newest: async () => ({ branchId: "b", revision: "1", unchanged: true as const, live: { at: 3, text: `${start} so far` } }), before: hub.read.before };
  await readWhole(writing, () => 100, () => true, live);
  assert.equal(writing.text, `${start} so far`);
  assert.deepEqual([wantsWhole(writing, 200), wantsWhole(writing, 5_000)], [false, true]);
  const recorded = wholeOf(writing, { text: cut, at: 5 })!;
  assert.deepEqual([recorded.text, wantsWhole(recorded, 200)], [`${start} so far`, true]);
  await readWhole(recorded, () => 300, () => true, hub.read);
  assert.equal(recorded.text, `${start} the end`);
});

test("a turn's drawings stand among its earlier messages where they were made, without those shown apart or from another turn", () => {
  const said = (id: string, text: string, ...calls: string[]): ConversationItem => ({ id, role: "assistant", text, at: 5, ...(calls.length ? { tools: calls.map((call) => ({ tool: "drawing", detail: call, call, widget: true as const })) } : {}) });
  const you = (id: string): ConversationItem => ({ id, role: "user", text: "Go" });
  const earlier = newEarlier({ branchId: "b", user: "u", messages: 3 });
  earlier.chat.items = [you("before"), said("x", "Old", "x:1"), you("u"), said("a", "", "a:0"), said("m1", "One", "m1:1"), said("m2", "Two"), said("m3", "Latest", "m3:1", "m3:2"), you("next"), said("y", "", "y:0")];
  const words: TurnWords = { turn: { branchId: "b", user: "u", messages: 3, latest: "m3" } };
  const listed = (shown: string[] = []) => withAsides(earlier, earlierRows(earlier, words), new Set(shown)).map((row) => "id" in row ? row.id : row.call);
  showNewest(earlier, words);
  assert.deepEqual(listed(["m3:2"]), ["a:0", "m1", "m1:1", "m2", "m3:1"]);
  // Drawings alone, once your message is read.
  earlier.chat.items = [you("u"), said("m3", "Latest", "m3:1")];
  showNewest(earlier, words);
  assert.deepEqual(listed(), ["m3:1"]);
  earlier.chat.items = [said("m1", "One", "m1:1"), said("m2", "Two"), said("m3", "Latest")];
  earlier.chat.before = "m1";
  earlier.first = "m2";
  assert.deepEqual(listed(), ["m2"], "an older one waits for Show older");
});

test("an answered question stands among them with your answer first, also a cancelled one, and an open one does not", () => {
  const options = [{ label: "Keep fixed", chosen: true as const }, { label: "Blend" }];
  const earlier = newEarlier({ branchId: "b", user: "u", messages: 2 });
  earlier.chat.items = [{ id: "u", role: "user", text: "Go" }, { id: "m1", role: "assistant", text: "One" }, { id: "q1", role: "question", text: "Stay fixed?" }, { id: "x1", role: "answer", text: "Keep fixed", exchange: { questions: [{ question: "Stay fixed?", options }] } },
    { id: "m2", role: "assistant", text: "Latest" }, { id: "q2", role: "question", text: "Next?" }];
  const words: TurnWords = { turn: { branchId: "b", user: "u", messages: 2, latest: "m2" } };
  showNewest(earlier, words);
  assert.deepEqual(withAsides(earlier, earlierRows(earlier, words), new Set()).map((row) => "id" in row && row.id), ["m1", "x1"]);
  const plain = [{ label: "Keep fixed" }, { label: "Blend" }];
  assert.deepEqual(exchangeTitle({ questions: [{ question: "**Stay** fixed?", options }, { question: "Why?", options: plain, typed: "They are\nclear" }] }), { answer: "Keep fixed, They are", question: "Stay fixed? Why?" });
  assert.equal(exchangeTitle({ cancelled: true, questions: [{ question: "Stay fixed?", options: plain }] }).answer, "Cancelled");
  assert.equal(exchangeTitle({ questions: [{ question: "Stay fixed?", options: plain, unanswered: true }] }).answer, "Not answered");
});
