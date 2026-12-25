import test from "node:test";
import assert from "node:assert/strict";
import { messageQueue } from "../src/extension/message-queue.js";
import { queuedLabel, queuedLines, queuedRest } from "../src/core/prompt.js";

/** Pi's own queue beside the tracker: `put` is what `input` and Pi's queue do for one message, `take` a delivery. */
function pi() {
  let steer: string[] = [], follow: string[] = [];
  const queue = messageQueue(() => steer.length + follow.length > 0);
  const put = (text: string, delivery: "steer" | "followUp" = "followUp", as: string | null = text, images = 0) => {
    queue.input({ text, streamingBehavior: delivery, ...(images ? { images: Array(images).fill({}) } : {}) });
    if (as !== null) (delivery === "steer" ? steer : follow).push(as);
  };
  const take = () => { const text = steer.length ? steer.shift()! : follow.shift()!; queue.delivered(text); return text; };
  const turn = () => { queue.turnEnded(); };
  return { queue, put, take, turn, restore() { steer = []; follow = []; }, texts: () => queue.list().map((entry) => entry.text) };
}

test("waiting messages list steers before follow-ups, oldest first, and go one by one as Pi takes them", () => {
  const { put, take, texts, queue } = pi();
  put("later"); put("now", "steer"); put("now too", "steer"); put("last", "followUp", "last", 2);
  assert.deepEqual(texts(), ["now", "now too", "later", "last"]);
  assert.deepEqual(queue.list().at(-1), { text: "last", delivery: "followUp", images: 2 });
  for (const left of [["now too", "later", "last"], ["later", "last"], ["last"], []]) { take(); assert.deepEqual(texts(), left); }
});

test("all mode: several delivered in one step go together, and the same text waits as often as it was sent", () => {
  const { put, take, texts, turn, queue } = pi();
  put("go", "steer"); put("go", "steer"); put("go");
  turn(); take(); take();
  queue.agentSpeaks();
  assert.deepEqual(texts(), ["go"]);
});

test("a delivered text can differ: a skill, a template, another extension's words, a note about its picture", () => {
  const skill = (body: string) => `<skill name="review" location="/s/SKILL.md">\n${body}\n</skill>\n\nthe card`;
  const a = pi();
  a.put("/skill:review the card", "followUp", skill("Body")); a.put("then this");
  a.take();
  assert.deepEqual(a.texts(), ["then this"]);
  const b = pi();
  b.put("/plan x", "followUp", "Expanded template"); b.put("keep");
  b.take();
  assert.deepEqual(b.texts(), ["keep"]);
  const c = pi();
  c.put("changed", "steer", "other words"); c.put("keep", "steer");
  c.take();
  assert.deepEqual(c.texts(), ["keep"]);
  const d = pi();
  d.put("first"); d.put("look", "followUp", "look\n\n[Image resized]", 1);
  d.take(); d.take();
  assert.deepEqual(d.texts(), []);
});

test("a message another extension handled never outlasts the next delivery or step", () => {
  const alone = pi();
  alone.put("mine", "steer", null);
  assert.deepEqual(alone.texts(), [], "nothing waits in Pi");
  alone.put("real");
  assert.deepEqual(alone.texts(), ["real"], "and it does not come back with the next one");
  const before = pi();
  before.put("handled", "steer", null); before.put("real", "steer"); before.put("after", "steer");
  before.take();
  assert.deepEqual(before.texts(), ["after"], "one ahead of the delivered text was never queued");
  const steer = pi();
  steer.put("later"); steer.put("handled", "steer", null);
  steer.turn(); steer.queue.agentSpeaks();
  assert.deepEqual(steer.texts(), ["later"], "Pi would have delivered a steer before the agent spoke again");
});

test("a steer waits on when an extension's message took its step, or when it came after the step ended", () => {
  const { put, texts, turn, queue } = pi();
  put("mine", "steer");
  turn(); queue.otherDelivered(); queue.agentSpeaks();
  assert.deepEqual(texts(), ["mine"]);
  const late = pi();
  late.put("queued"); late.turn(); late.put("late", "steer"); late.queue.agentSpeaks();
  assert.deepEqual(late.texts(), ["late", "queued"]);
});

test("Stop and Alt+Up empty the list at once, also when the messages are sent again", () => {
  const { put, texts, restore } = pi();
  put("one"); put("two", "steer");
  restore();
  assert.deepEqual(texts(), []);
  put("one, edited");
  assert.deepEqual(texts(), ["one, edited"]);
});

test("the prompt that starts a run takes nothing from the queue; a cleared queue stays empty while Pi still holds one", () => {
  const { put, texts, queue } = pi();
  queue.input({ text: "start" });
  put("waits");
  queue.delivered("start");
  assert.deepEqual(texts(), ["waits"]);
  queue.clear();
  assert.deepEqual(texts(), []);
});

test("overview lines: two at most, no text twice, and a count that never understates", () => {
  const steer = (text: string) => ({ text, delivery: "steer" as const });
  assert.deepEqual(queuedLines(undefined, []), { lines: [], rest: 0 });
  assert.deepEqual(queuedLines({ messages: [] }, []), { lines: [], rest: 0 });
  const three = { messages: [steer("a"), steer("b"), steer("c")], more: 2 };
  assert.deepEqual(queuedLines(three, []), { lines: [steer("a"), steer("b")], rest: 3 });
  assert.deepEqual(queuedLines({ messages: [steer("Go on."), steer("go  on"), steer("c")] }, []), { lines: [steer("Go on."), steer("c")], rest: 1 });
  assert.deepEqual(queuedLines({ messages: [steer("Same")] }, ["same."]), { lines: [], rest: 1 });
  assert.deepEqual([queuedRest(2, 3), queuedRest(0, 1), queuedRest(1, 0)], ["3 more", "1 waiting", undefined]);
  assert.equal(queuedLabel("/skill:review  the card"), "/review the card");
});

test("a run's first prompt takes nothing even when Pi changed its text; nor does one Pi queued unseen after a compaction", () => {
  const template = pi();
  template.queue.input({ text: "/plan x" });
  template.put("then test");
  template.queue.delivered("Expanded template");
  assert.deepEqual(template.texts(), ["then test"]);
  template.take();
  assert.deepEqual(template.texts(), []);
  // Typed during /compact: Pi starts a run with A and queues B before the run is active, so B comes in as an idle prompt.
  const compact = pi();
  compact.queue.input({ text: "A" }); compact.queue.input({ text: "B" });
  compact.queue.delivered("A");
  compact.put("D", "steer");
  compact.turn();
  compact.queue.delivered("B"); compact.queue.agentSpeaks();
  assert.deepEqual(compact.texts(), ["D"]);
  // The same words twice: the run's own first.
  const twice = pi();
  twice.queue.input({ text: "go" }); twice.put("go");
  twice.queue.delivered("go");
  assert.deepEqual(twice.texts(), ["go"]);
  // One another extension handled while idle is forgotten with the run.
  const handled = pi();
  handled.queue.input({ text: "/mine" }); handled.queue.runEnded();
  handled.put("x", "steer", "changed"); handled.take();
  handled.put("y");
  assert.deepEqual(handled.texts(), ["y"]);
});

test("messages Alt+Up joined never show an expanded body, wherever it starts", () => {
  const body = '<skill name="review" location="/Users/x/SKILL.md">\nSECRET body\n</skill>\n\nthe card';
  assert.equal(queuedLabel(`one\n\n${body}`), undefined);
  assert.equal(queuedLabel(`one\n\n  <file name="/a.md">\nSECRET`), undefined);
  assert.equal(queuedLabel(body), "/review the card");
  assert.equal(queuedLabel('say <file name="x"> in words'), 'say <file name="x"> in words');
});
