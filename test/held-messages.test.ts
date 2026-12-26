import test from "node:test";
import assert from "node:assert/strict";
import { heldMessages, type HeldKind, type HeldMessage } from "../src/extension/held-messages.js";
import { HELD_DELETED, HELD_GONE, HELD_RETURNED, HELD_UNKNOWN } from "../src/core/session-interaction.js";

/** Pi's queue under the holder; `slow` keeps a sent message in another extension's `input` handler. */
function pi(all = false) {
  const queue: HeldMessage[] = []; let editor = "draft"; let slow: Promise<void> | undefined;
  const held = heldMessages({
    hasPending: () => queue.length > 0, takesAll: () => all,
    send: (message) => { void (async () => { await held.input({ source: "extension", streamingBehavior: message.delivery }); await slow; queue.push(message); })(); },
    toEditor: (texts) => { editor = [...texts, editor].join("\n\n"); },
  });
  const run = new AbortController();
  held.requested(run.signal);
  return { held, run, queue, taken: () => queue.splice(0).map((message) => message.text), editor: () => editor, slow: (work: Promise<void>) => { slow = work; },
    put: (text: string, delivery: HeldKind = "steer") => { assert.ok(held.add({ text, delivery, images: [] })); return held.list().find((message) => message.text === text)!.id; } };
}

test("one steer per step, follow-ups only when the run would end, all at once in all mode", async () => {
  const one = pi();
  one.put("F1", "followUp"); one.put("S1"); one.put("S2"); one.put("F2", "followUp");
  const steps = [];
  for (const calls of [["c"], ["c"], ["c"], [], []]) { await one.held.turnEnded("completed", calls); steps.push(one.taken()); one.held.requested(one.run.signal); }
  assert.deepEqual(steps, [["S1"], ["S2"], [], ["F1"], ["F2"]]);
  const all = pi(true);
  all.put("S1"); all.put("S2"); all.put("F1", "followUp");
  await all.held.turnEnded("completed", []);
  assert.deepEqual(all.taken(), ["S1", "S2"]);
});

test("a change finds the message here, or is refused once the handoff began", async () => {
  const { held, put, taken, slow } = pi();
  const a = put("A"), b = put("B"), c = put("C");
  assert.ok(held.edit(a, "A2")); assert.ok(held.remove(b)); assert.ok(held.move(c, "followUp"));
  assert.deepEqual(held.list().map(({ id, text, delivery }) => [id, text, delivery]), [[a, "A2", "steer"], [c, "C", "followUp"]]);
  let free!: () => void; slow(new Promise((resolve) => { free = resolve; }));
  const handoff = held.turnEnded("completed", ["call"]);
  assert.deepEqual([held.edit(a, "late"), held.remove(a), held.move(a, "followUp")], [false, false, false]);
  free(); await handoff;
  assert.deepEqual(taken(), ["A2"]);
});

test("an abort puts what is held before the draft at once, and nothing is handed after it", async () => {
  const { held, run, put, taken, editor } = pi();
  put("F1", "followUp"); put("S1");
  run.abort();
  assert.equal(editor(), "S1\n\nF1\n\ndraft");
  await held.turnEnded("aborted", []); await held.runEnded(); held.settled();
  assert.deepEqual([taken(), editor()], [[], "S1\n\nF1\n\ndraft"]);
});

test("a message typed in Pi takes the older held ones of its kind in first", async () => {
  const { held, put, taken } = pi();
  put("S1"); put("F1", "followUp");
  await held.input({ source: "interactive", streamingBehavior: "steer" });
  assert.deepEqual([taken(), held.list().map((message) => message.text)], [["S1"], ["F1"]]);
});

test("nothing is held between a step's end and the next request", async () => {
  const { held } = pi();
  await held.turnEnded("error", []);
  assert.equal(held.add({ text: "x", delivery: "steer", images: [] }), undefined);
});

test("a deleted message comes back once, at its place, with its pictures", async () => {
  const { held, put, taken } = pi();
  const images = [{ mimeType: "image/png", data: "AA==" }];
  const id = held.add({ text: "A", delivery: "steer", images })!;
  put("B");
  assert.ok(held.remove(id));
  assert.equal(held.why(id), HELD_DELETED);
  assert.ok(held.restore(id));
  assert.deepEqual(held.list().map(({ text, images }) => [text, images.length]), [["A", 1], ["B", 0]]);
  assert.equal(held.restore(id), false, "one Undo, one message");
  await held.turnEnded("completed", ["call"]);
  assert.deepEqual(taken(), ["A"]);
  assert.equal(held.why(id), HELD_GONE);
});

test("a late change is told what became of the message", () => {
  const { held, run, put } = pi();
  const id = put("A");
  run.abort();
  assert.deepEqual([held.why(id), held.why("other")], [HELD_RETURNED, HELD_UNKNOWN]);
});

test("a message edited or moved while an earlier one is handed over goes as it is then", async () => {
  const { held, put, taken, slow } = pi(true);
  put("A"); const b = put("B"), c = put("C");
  let free!: () => void; slow(new Promise((resolve) => { free = resolve; }));
  const handoff = held.turnEnded("completed", ["call"]);
  assert.ok(held.edit(b, "B2")); assert.ok(held.move(c, "followUp"));
  free(); await handoff;
  assert.deepEqual([taken().sort(), held.why(b)], [["A", "B2", "C"], HELD_GONE]);
});

test("an Undo belongs to its run: after a stop or the end, a deleted message never comes back", () => {
  for (const end of ["abort", "settled"] as const) {
    const { held, run, put, taken } = pi();
    const id = put("A");
    assert.ok(held.remove(id));
    if (end === "abort") run.abort(); else held.settled();
    held.requested(new AbortController().signal);
    assert.deepEqual([held.restore(id), held.list(), taken()], [false, [], []], end);
  }
});

test("a message another extension held up until its run was stopped goes to the editor, never into a new run", async () => {
  const editor: string[] = []; let send!: () => Promise<boolean>;
  const held = heldMessages({ hasPending: () => false, takesAll: () => false, toEditor: (texts) => { editor.push(...texts); },
    send: (message) => { send = () => held.input({ source: "extension", text: message.text }); } });
  const run = new AbortController();
  held.requested(run.signal);
  held.add({ text: "late", delivery: "followUp", images: [] });
  const handoff = held.turnEnded("completed", []);
  run.abort();
  await handoff;
  assert.deepEqual([await send(), editor], [true, ["late"]]);
  assert.equal(await held.input({ source: "extension", text: "late" }), false, "another extension's own message passes");
  // One that another extension changed never comes back by its words: the next run forgets it.
  const next = new AbortController();
  held.requested(next.signal);
  held.add({ text: "changed", delivery: "followUp", images: [] });
  const lost = held.turnEnded("completed", []);
  next.abort();
  await lost;
  held.requested(new AbortController().signal);
  assert.equal(await held.input({ source: "extension", text: "changed" }), false);
});
