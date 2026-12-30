import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import { forkBoundary, initialForkDelivery } from "../src/extension/historical-fork.js";

const text = "  same text\n@file  ";
const user = (content: string = text) => ({ type: "message", id: randomUUID(), message: { role: "user", content: [{ type: "text", text: content }] } } as unknown as SessionEntry);
function launch(transform?: string) {
  const entries = [user()];
  const token = randomUUID();
  const hooks = new Map<string, (event: unknown) => unknown>();
  const emit = (name: string, event: unknown = {}) => hooks.get(name)?.(event);
  const calls: unknown[] = [];
  const pi = {
    on(name: string, hook: (event: unknown) => unknown) { hooks.set(name, hook); },
    sendUserMessage(content: string, options: unknown) {
      calls.push([content, options]);
      emit("input", { source: "extension", text: transform ?? content });
    },
  } as unknown as ExtensionAPI;
  const delivery = initialForkDelivery(pi, `${token}:${forkBoundary(entries)}`)!;
  const send = delivery.bind("startup", () => entries)!;
  return { entries, calls, delivery, emit, send: (key: string = token) => send(key, text) };
}

test("the launch binds one submission; a prior identical message or pre-append event is not confirmation", async () => {
  const f = launch();
  f.entries.push({ type: "session_info", name: "Fork" } as SessionEntry);
  assert.equal(await f.send(randomUUID()), "saved-not-sent");
  let finished = false;
  const result = f.send().finally(() => { finished = true; });
  assert.deepEqual(f.calls, [[text, { expandPromptTemplates: false }]]);
  assert.equal(await f.send(), "saved-not-sent");
  for (const event of ["session_before_switch", "session_before_tree", "session_before_fork"]) assert.deepEqual(f.emit(event), { cancel: true });
  assert.ok(f.delivery.cancelCompaction("threshold"));
  f.emit("before_agent_start", { messageType: "user", prompt: text });
  f.emit("message_end", { message: { role: "user", content: text } });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(finished, false);
  f.entries.push(user());
  assert.equal(await result, "accepted");
  assert.equal(f.emit("session_before_switch"), undefined);
  assert.equal(f.delivery.cancelCompaction("manual"), false);
  assert.equal(f.delivery.cancelCompaction("overflow"), false);
  assert.equal(f.calls.length, 1);
});

test("reload, navigation, other input, a changed prefix or new tracking invalidates the launch", async () => {
  for (const event of ["session_tree", "session_shutdown", "input", "mutation", "tracking", "another turn"]) {
    const f = launch();
    if (event === "mutation") f.entries[0] = user("changed");
    else if (event === "tracking") f.entries.push({ type: "custom", customType: "workflow-runtime", data: { step: "execute" } } as SessionEntry);
    else if (event === "another turn") f.entries.push(user());
    else f.emit(event, { reason: "reload", source: "interactive" });
    assert.equal(await f.send(), "saved-not-sent", event);
    assert.deepEqual(f.calls, []);
    assert.equal(f.delivery.bind("reload", () => f.entries), undefined);
  }
});

test("an earlier input hook can rewrite the first send but cannot enable pre-send compaction", async () => {
  const f = launch("transformed");
  const result = f.send();
  assert.equal(f.delivery.cancelCompaction("threshold"), true);
  f.emit("before_agent_start", { messageType: "user", prompt: "transformed" });
  assert.equal(await result, "unconfirmed");
  assert.equal(f.delivery.cancelCompaction("threshold"), false);
});

test("a transformed, competing or interrupted send never confirms another entry", async () => {
  for (const event of ["session_tree", "session_shutdown", "input", "transformed", "prefix", "extra"]) {
    const f = launch();
    const result = f.send();
    f.emit("before_agent_start", { messageType: "user", prompt: text });
    if (event === "prefix") f.entries[0] = user("changed");
    else if (event === "extra") f.entries.push(user("another turn"));
    else if (event !== "transformed") f.emit(event, { source: "interactive", text });
    f.entries.push(user(event === "transformed" ? "other" : text));
    assert.equal(await result, "unconfirmed", event);
    assert.equal(f.emit("session_before_tree"), undefined);
    assert.equal(await f.send(), "saved-not-sent");
  }
});

test("a fork's first turn is claimed once, only for its own edited message", async () => {
  const f = launch();
  assert.equal(f.delivery.claimFirstTurn(), false, "nothing was sent yet");
  const result = f.send();
  assert.equal(f.delivery.claimFirstTurn(), false, "the turn has not started");
  f.emit("before_agent_start", { messageType: "user", prompt: text });
  assert.equal(f.delivery.claimFirstTurn(), true);
  assert.equal(f.delivery.claimFirstTurn(), false);
  f.entries.push(user());
  assert.equal(await result, "accepted");
  f.emit("before_agent_start", { messageType: "user", prompt: text });
  assert.equal(f.delivery.claimFirstTurn(), false, "a later turn");

  const other = launch("transformed");
  void other.send();
  other.emit("before_agent_start", { messageType: "user", prompt: "transformed" });
  assert.equal(other.delivery.claimFirstTurn(), false);
});
