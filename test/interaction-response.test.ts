import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname } from "node:path";
import { interactionSocketPath, requestSessionInteraction, type InteractionRequest } from "../src/core/session-interaction.js";

test("client rejects malformed state, history and acceptance payloads before they reach the view", async () => {
  const dir = await mkdtemp("/tmp/hc13.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const path = interactionSocketPath("managed", env);
  await mkdir(dirname(path));
  let result: unknown;
  const server = createServer((socket) => socket.once("data", (data) => {
    const request = JSON.parse(data.toString());
    socket.end(JSON.stringify({ ...request, ok: true, result }) + "\n");
  }));
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const request = (kind: InteractionRequest["kind"], extra: Record<string, unknown> = {}) => requestSessionInteraction({ version: 1, id: "request", managedId: "managed", piSessionId: "pi", instanceId: "instance", kind, ...extra } as InteractionRequest, env);
  try {
    for (const value of [{}, { pending: [], questionProtocol: "yes" }, { questionProtocol: false, pending: [], questionUnavailableReason: 42 }, { questionProtocol: true, pending: [{ toolCallId: "call", params: { questions: [{ header: "h", question: "Q?", options: [] }] } }] }]) {
      result = value;
      await assert.rejects(request("state"), /Invalid interaction response/);
    }
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "tool", text: "private output" }] };
    await assert.rejects(request("read"), /Invalid interaction response/);
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "assistant", text: null }] };
    await assert.rejects(request("read"), /Invalid interaction response/);
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "assistant", text: "Hi", at: "14:02" }] };
    await assert.rejects(request("read"), /Invalid interaction response/);
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "assistant", text: "Hi", at: Number.MAX_VALUE * 2 }] };
    await assert.rejects(request("read"), /Invalid interaction response/);
    // An extension from before message times sends none; a current one sends epoch milliseconds.
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "assistant", text: "Hi" }, { id: "j", role: "user", text: "Yo", at: 1_700_000_000_000 }] };
    assert.deepEqual(await request("read"), result);
    // An extension from before `since` ignores it and sends the full page, which is accepted as before.
    assert.deepEqual(await request("read", { since: "b:r" }), result);
    // Unchanged answers only the token the read sent, and carries nothing else.
    result = { branchId: "b", revision: "r", unchanged: true };
    assert.deepEqual(await request("read", { since: "b:r" }), result);
    await assert.rejects(request("read"), /Invalid interaction response/);
    await assert.rejects(request("read", { since: "b:other" }), /Invalid interaction response/);
    result = { branchId: "b", revision: "r", unchanged: true, items: [] };
    await assert.rejects(request("read", { since: "b:r" }), /Invalid interaction response/);
    // Live text answers only a newest-page read that asked for it.
    for (const page of [{ unchanged: true }, { items: [] }]) {
      result = { branchId: "b", revision: "r", ...page, live: { at: 1, text: "so far" } };
      assert.deepEqual(await request("read", { since: "b:r", live: true }), result);
      await assert.rejects(request("read", { since: "b:r" }), /Invalid interaction response/);
    }
    result = { branchId: "b", revision: "r", items: [], live: { at: 1, text: 2 } };
    await assert.rejects(request("read", { live: true }), /Invalid interaction response/);
    result = { questionProtocol: true, pending: [], lastMessage: "so far", writing: true };
    assert.deepEqual(await request("state", { live: true }), result);
    await assert.rejects(request("state"), /Invalid interaction response/);
    result = { questionProtocol: true, pending: [], thinking: true };
    assert.deepEqual(await request("state", { live: true }), result);
    await assert.rejects(request("state"), /Invalid interaction response/);
    // Only the fact, never a text in its place.
    for (const thinking of [false, "a thought"]) {
      result = { questionProtocol: true, pending: [], thinking };
      await assert.rejects(request("state", { live: true }), /Invalid interaction response/);
    }
    // Ages, a count and an anchor only describe a text that came with them.
    const turn = { branchId: "b", user: "u1", messages: 2, latest: "a2" };
    result = { questionProtocol: true, pending: [], lastPrompt: "Go", lastPromptAt: 1, lastMessage: "Done", lastMessageAt: 2, turn };
    assert.deepEqual(await request("state"), result);
    result = { questionProtocol: true, pending: [], previousMessage: { text: "Before", at: 1 } };
    assert.deepEqual(await request("state"), result);
    for (const bad of [{ turn }, { lastMessageAt: 2 }, { lastPromptAt: 1 }, { lastMessage: "Done", turn: { ...turn, messages: 0 } }, { lastMessage: "Done", turn: { ...turn, messages: undefined } },
      { lastMessage: "Done", lastMessageAt: "now" }, { lastMessage: "Done", previousMessage: { text: "Before" } }, { previousMessage: { text: "x".repeat(2_002) } }]) {
      result = { questionProtocol: true, pending: [], ...bad };
      await assert.rejects(request("state"), /Invalid interaction response/, JSON.stringify(bad).slice(0, 80));
    }
    result = { accepted: false };
    await assert.rejects(request("submit-answer"), /Invalid interaction response/);
    result = { accepted: true };
    assert.deepEqual(await request("submit-answer"), result);
    await assert.rejects(request("deliver-fork"), /Invalid interaction response/);
    result = { delivery: "retry" };
    await assert.rejects(request("deliver-fork"), /Invalid interaction response/);
    result = { branchId: "b", revision: "r", items: [{ id: "i", role: "assistant", text: "not a prompt", forkToken: "a".repeat(64) }] };
    await assert.rejects(request("read"), /Invalid interaction response/);
    result = { file: "relative.jsonl", piSessionId: "other", handle: crypto.randomUUID(), device: "1", inode: "2", boundary: "0:" + "b".repeat(64) };
    await assert.rejects(request("prepare-fork"), /Invalid interaction response/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
