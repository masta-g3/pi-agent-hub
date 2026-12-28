import { helperTask, HELPER_TASK_CHARS } from "../src/core/prompt.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { deliverHistoricalFork } from "../src/app/session-interaction.js";
import { SessionsController } from "../src/app/controller.js";
import { updateRegistry } from "../src/core/registry.js";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";
import { dirname } from "node:path";
import { heldMessages } from "../src/extension/held-messages.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import { requestSessionInteraction, interactionSocketPath, LAST_MESSAGE_CHARS, parseInteractionRequest, parsePendingQuestions, thinkingLevels, INTERACTION_BYTE_CAP, MODEL_ID_CHARS, MODEL_LIST_MAX, SKILL_LIST_MAX, SKILL_DESCRIPTION_CHARS, type InteractionRequest, type PiModelInfo, type SessionInteractionState, type SessionModels } from "../src/core/session-interaction.js";
import { managedSession, overrideEnv } from "./helpers.js";

test("bridge binds identities, pages branches, and guards/replays configured dispatch", async () => {
  const dir = await mkdtemp("/tmp/hc13.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const events = new EventEmitter();
  let draft = "";
  let sends = 0;
  const adapter: InteractionAdapter = { managedId: "managed", piSessionId: "pi", env,
    events: { on: (name, fn) => { events.on(name, fn); return () => { events.off(name, fn); }; }, emit: (name, value) => { events.emit(name, value); } },
    getPiSessionId: () => "pi", getBranch: () => [], isIdle: () => true, hasPendingMessages: () => false,
    getEditorText: () => draft, setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], abort() {}, compact() {}, reload() {},
    listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {},
    sendUserMessage: (text, options) => { assert.equal(text, "/skill:review"); assert.equal(options.expandPromptTemplates, true); sends++; },
  };
  const server = await startSessionInteraction(adapter);
  const request = (body: Record<string, unknown>, id: string = crypto.randomUUID()) => requestSessionInteraction({ ...server.target, version: 1, id, ...body } as InteractionRequest, env);
  try {
    assert.equal((await stat(interactionSocketPath("managed", env))).mode & 0o777, 0o600);
    await assert.rejects(requestSessionInteraction({ ...server.target, piSessionId: "other", version: 1, id: "wrong", kind: "state" }, env), /unavailable/i);
    const page = await request({ kind: "read", limit: 20 }) as { branchId: string };
    server.branchChanged();
    await assert.rejects(request({ kind: "read", branchId: page.branchId, limit: 20 }), /branch/i);
    await writeFile(`${dir}/config.json`, JSON.stringify({ version: 1, dashboard: { shortcuts: [{ key: "L", send: "/skill:review" }] } }));
    draft = "native draft";
    await assert.rejects(request({ kind: "run-shortcut", key: "L", expectedSend: "/skill:review" }), /draft/i);
    draft = "";
    const body = { kind: "run-shortcut", key: "L", expectedSend: "/skill:review" };
    await Promise.all([request(body, "once"), request(body, "once")]);
    assert.equal(sends, 1);
    await assert.rejects(request(body), /dispatch|busy/i);
    server.lifecycleChanged();
    await request(body);
    assert.equal(sends, 2);
    await assert.rejects(startSessionInteraction(adapter), /occupied/i);
  } finally { await server.close(); await rm(dir, { recursive: true, force: true }); }
});

async function fixture(overrides: { [K in keyof InteractionAdapter]?: InteractionAdapter[K] } = {}) {
  const dir = await mkdtemp("/tmp/hc13.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  const adapter: import("../src/extension/session-interaction.js").InteractionAdapter = {
    managedId: "managed", piSessionId: "pi", env,
    events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
    getPiSessionId: () => "pi", getBranch: () => [], isIdle: () => true, hasPendingMessages: () => false,
    getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], sendUserMessage() { throw new Error("unexpected send"); },
    abort() { throw new Error("unexpected abort"); }, compact() { throw new Error("unexpected compact"); }, reload() { throw new Error("unexpected reload"); },
    listModels: () => ({ models: [] }), async setModel() { throw new Error("unexpected setModel"); }, setThinkingLevel() { throw new Error("unexpected setThinkingLevel"); }, ...overrides,
  };
  const server = await startSessionInteraction(adapter);
  return { dir, env, bus, server, adapter,
    request(body: Record<string, unknown>, id: string = crypto.randomUUID()) { return requestSessionInteraction({ ...server.target, version: 1, id, ...body } as InteractionRequest, env); },
    async close() { await server.close(); await rm(dir, { recursive: true, force: true }); },
  };
}
const pending = [{ toolCallId: "call", params: { questions: [{ question: "Which?", header: "Choice", options: [{ label: "A", description: "first", hasPreview: true }, { label: "B", description: "second", hasPreview: false }] }] } }];
const prompt = (f: Awaited<ReturnType<typeof fixture>>, toolCallId = "call") => f.bus.emit("rpiv:ask-user:prompt", { toolCallId, ...pending[0]!.params });

const savedFork = (piSessionId = "pi") => managedSession("managed", { piSessionId,
  forkOrigin: { sourceId: "original", sourcePiSessionId: "source-pi", entryId: "abcd", piSessionId, submissionId: crypto.randomUUID() } });

test("startup handoff never sends if the fork or the original changed while waiting for Pi", async () => {
  const f = await fixture();
  const restore = overrideEnv(f.env);
  let checks = 0;
  const recheck = async () => { checks++; throw new Error("source changed"); };
  try {
    for (const piSessionId of ["different", "pi"]) {
      const child = savedFork(piSessionId);
      assert.equal(await deliverHistoricalFork(child, crypto.randomUUID(), "edit", recheck), "saved-not-sent");
    }
    assert.equal(checks, 1);
    assert.equal(await deliverHistoricalFork(savedFork(), crypto.randomUUID(), "edit", () => f.server.close()), "saved-not-sent");
  } finally { restore(); await f.close(); }
});

test("child startup timeout leaves the fork unsent", async t => {
  const f = await fixture();
  await f.server.close();
  const restore = overrideEnv(f.env);
  try {
    let now = Date.now();
    t.mock.method(Date, "now", () => now += 8000);
    assert.equal(await deliverHistoricalFork(savedFork(), crypto.randomUUID(), "edit", async () => assert.fail()), "saved-not-sent");
  } finally { restore(); await f.close(); }
});

test("one delivery receipt covers concurrent writes; a lost reply never triggers a second send", async () => {
  let calls = 0;
  const f = await fixture({ forkVersion: "1.11.0", async deliverFork() { calls++; return "accepted"; } });
  const restore = overrideEnv(f.env);
  try {
    const body = { kind: "deliver-fork", token: crypto.randomUUID(), text: "literal edit" };
    const child = savedFork();
    const id = child.forkOrigin!.submissionId;
    const both = Promise.all([f.request(body, id), f.request(body, id)]);
    assert.deepEqual(await both, [{ delivery: "accepted" }, { delivery: "accepted" }]);
    assert.equal(await deliverHistoricalFork(child, body.token, body.text, async () => {}), "accepted");
    await assert.rejects(f.request({ ...body, text: "different" }, id), /already used/);
    assert.equal(calls, 1);
    for (const patch of [{ isIdle: () => false }, { hasPendingMessages: () => true }, { getEditorText: () => "draft" }, { uiPromptOpen: () => true }]) {
      const previous = { ...f.adapter };
      Object.assign(f.adapter, patch);
      assert.deepEqual(await f.request(body), { delivery: "saved-not-sent" });
      Object.assign(f.adapter, previous);
    }
    f.adapter.forkVersion = "1.10.0";
    assert.equal(await deliverHistoricalFork(savedFork(), body.token, body.text, async () => {}), "unsupported");
    f.adapter.forkVersion = "1.11.0";
    prompt(f);
    assert.deepEqual(await f.request(body), { delivery: "saved-not-sent" });
    f.server.branchChanged();
    f.adapter.deliverFork = async () => { calls++; await f.server.close(); return "accepted"; };
    assert.equal(await deliverHistoricalFork(savedFork(), body.token, body.text, async () => {}), "unconfirmed");
    assert.equal(calls, 2);
  } finally { restore(); await f.close(); }
});

test("the source bridge requires a live reservation and unchanged prefix right up to publication", async t => {
  const sdk: typeof import("@earendil-works/pi-coding-agent") = await import(process.env.PI_HUB_TEST_SDK ?? "@earendil-works/pi-coding-agent");
  const dir = await mkdtemp("/tmp/hist.");
  const source = sdk.SessionManager.create(dir, dir);
  const append = (content: string) => source.appendMessage({ role: "user", content, timestamp: Date.now() });
  append("Important prefix");
  const entryId = append("Edit this");
  const piSessionId = source.getSessionId();
  const f = await fixture({ piSessionId, forkVersion: sdk.VERSION, forkManager: source, forkSdk: sdk, getPiSessionId: () => piSessionId, getBranch: () => source.getBranch() });
  const restore = overrideEnv(f.env);
  t.after(async () => { restore(); await f.close(); await rm(dir, { recursive: true, force: true }); });
  const parent = { id: "managed", title: "Source", group: "Work", cwd: dir, tmuxSession: "source", status: "running" as const, piSessionId, sessionFile: source.getSessionFile(), createdAt: 1, updatedAt: 1 };
  await updateRegistry(() => ({ version: 1, sessions: [parent] }));
  const page = await f.request({ kind: "read" }) as import("../src/core/conversation.js").ConversationPage;
  const childId = crypto.randomUUID(), submissionId = crypto.randomUUID();
  const prepare = () => f.request({ kind: "prepare-fork", childId, submissionId, entryId, branchId: page.branchId, forkToken: page.items[1]!.forkToken }) as Promise<import("../src/core/session-interaction.js").ForkPreparation>;
  const publish = (handle: string) => f.request({ kind: "publish-fork", handle });
  const reserve = async (copy: Awaited<ReturnType<typeof prepare>>) => {
    const forkOrigin = { sourceId: parent.id, sourcePiSessionId: piSessionId, piSessionId: copy.piSessionId, submissionId, entryId };
    await updateRegistry(() => ({ version: 1, sessions: [parent, { ...parent, id: childId, piSessionId: undefined, sessionFile: undefined, forkOrigin, pendingFork: copy }] }));
  };
  await updateRegistry(latest => { latest.sessions[0]!.cwd = f.dir; });
  await assert.rejects(prepare(), /source changed/i);
  await updateRegistry(latest => { latest.sessions[0]!.cwd = dir; });
  const abandoned = await prepare();
  await assert.rejects(publish(abandoned.handle), /reservation/i);
  assert.equal((await readdir(dir)).length, 1);
  const moved = await prepare();
  await reserve(moved);
  await updateRegistry(latest => { latest.sessions[1]!.additionalCwds = ["/different"]; });
  await assert.rejects(publish(moved.handle), /reservation/i);
  assert.equal((await readdir(dir)).length, 1);
  const changed = await prepare();
  await reserve(changed);
  const input = source.getBranch()[0]!;
  input.timestamp = new Date(1).toISOString();
  await assert.rejects(publish(changed.handle), /changed/i);
  assert.equal((await readdir(dir)).length, 1);
  const prepared = await prepare();
  await reserve(prepared);
  append("later");
  await publish(prepared.handle);
  await assert.rejects(publish(prepared.handle), /expired/i);
  assert.equal((await readdir(dir)).length, 2);
  assert.deepEqual(sdk.SessionManager.open(prepared.file).getBranch().map(e => e.id), [input.id]);
});

test("historical picks survive appends, not mutations, tree moves, reload or read-only bridges", async () => {
  const entry = { type: "message", id: "12345678", message: { role: "user", content: "Use SQLite" } };
  const branch = [entry];
  const f = await fixture({ forkVersion: "1.11.0", isIdle: () => false, getBranch: () => branch });
  try {
    const page = await f.request({ kind: "read", tools: true }) as import("../src/core/conversation.js").ConversationPage;
    const pick = { kind: "check-fork", branchId: page.branchId, entryId: entry.id, forkToken: page.items[0]!.forkToken };
    assert.match(pick.forkToken!, /^[a-f0-9]{64}$/);
    branch.push({ ...entry, id: "87654321" });
    await f.request(pick);
    await assert.rejects(f.request({ ...pick, instanceId: "newer" }), /unavailable/i);
    await assert.rejects(f.request({ ...pick, entryId: "87654321" }), /prompt/i);
    entry.message.content = "Use something else";
    await assert.rejects(f.request(pick), /prompt/i);
    entry.message.content = "Use SQLite";
    f.server.branchChanged();
    await assert.rejects(f.request(pick), /branch/i);
    for (const subagent of [true, false]) {
      const old = await fixture({ subagent, forkVersion: subagent ? "1.11.0" : "1.10.0", getBranch: () => branch });
      try {
        const page = await old.request({ kind: "read" }) as import("../src/core/conversation.js").ConversationPage;
        assert.equal(page.items[0]!.forkToken, undefined);
        await assert.rejects(old.request({ ...pick, branchId: page.branchId }), subagent ? /Not available for a subagent/ : /1\.11/);
      } finally { await old.close(); }
    }
  } finally { await f.close(); }
});

test("dashboard follows a Pi conversation switch only when the live bridge confirms both identities", async () => {
  const f = await fixture();
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: f.dir });
  try {
    const registry = await updateRegistry(() => ({ version: 1, sessions: [{
      id: "managed", title: "Old", piSessionId: "old", sessionFile: "/old.jsonl", cwd: f.dir,
      group: "test", tmuxSession: "managed", status: "idle", createdAt: 1, updatedAt: 1,
    }] }));
    const controller = new SessionsController(registry, async () => "present");
    await mkdir(`${f.dir}/heartbeats`, { recursive: true });
    const refresh = async (piSessionId: string, instanceId: string) => {
      await writeFile(`${f.dir}/heartbeats/managed.json`, JSON.stringify({
        managedSessionId: "managed", cwd: f.dir, state: "waiting", stateSince: 10, updatedAt: 10,
        piSessionId, piSessionFile: "/current.jsonl", piSessionName: "Current", interaction: { version: 1, instanceId },
      }));
      await controller.refresh(10);
      const row = controller.snapshot().registry.sessions[0]!;
      return [row.title, row.piSessionId, row.sessionFile];
    };
    assert.deepEqual(await refresh("pi", "wrong"), ["Old", "old", "/old.jsonl"]);
    assert.deepEqual(await refresh("other", f.server.target.instanceId), ["Old", "old", "/old.jsonl"]);
    assert.deepEqual(await refresh("pi", f.server.target.instanceId), ["Current", "pi", "/current.jsonl"]);
  } finally {
    restore();
    await f.close();
  }
});

test("official prompts track multiple questionnaires across dashboard connections, native closure, and branch changes", async () => {
  const f = await fixture();
  const state = () => f.request({ kind: "state" }) as Promise<SessionInteractionState>;
  try {
    assert.equal((await state()).questionProtocol, false);
    assert.equal((await state()).answerChannel, "rpiv-events");
    prompt(f);
    prompt(f, "second");
    assert.equal((await state()).questionProtocol, true);
    assert.deepEqual((await state()).pending.map(p => p.toolCallId), ["call", "second"]);
    // Each request opens a new dashboard connection; the producer process owns the tracker.
    assert.deepEqual((await state()).pending.map(p => p.toolCallId), ["call", "second"]);
    f.bus.emit("rpiv:ask-user:blocked", { active: true, toolCallId: "call" });
    assert.equal((await state()).pending.length, 2);
    f.bus.emit("rpiv:ask-user:blocked", { active: false, toolCallId: "call" });
    assert.deepEqual((await state()).pending.map(p => p.toolCallId), ["second"]);
    await assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [] }), /Question stale/);
    f.server.branchChanged();
    assert.deepEqual((await state()).pending, []);
    assert.equal((await state()).questionProtocol, true);
  } finally { await f.close(); }
  assert.equal(f.bus.listenerCount("rpiv:ask-user:prompt"), 0);
  assert.equal(f.bus.listenerCount("rpiv:ask-user:blocked"), 0);
});

test("official prompts ignore append-only fields and keep a snapshot of producer data", async () => {
  const f = await fixture();
  try {
    const questions = structuredClone(pending[0]!.params.questions);
    const payload = { toolCallId: "call", extra: "ignored", questions: questions.map(q => ({ ...q, extra: "ignored", options: q.options.map(o => ({ ...o, extra: "ignored" })) })) };
    f.bus.emit("rpiv:ask-user:prompt", payload);
    payload.questions[0]!.question = "changed later";
    assert.deepEqual((await f.request({ kind: "state" }) as SessionInteractionState).pending, pending);
  } finally { await f.close(); }
});

test("answer notes are optional bounded strings, never an answer on their own", () => {
  const request = { version: 1, id: "id", managedId: "managed", piSessionId: "pi", instanceId: "instance", kind: "submit-answer", toolCallId: "call" };
  const answer = { questionIndex: 0, kind: "option", optionIndex: 0 };
  for (const notes of [undefined, "", "Qualification", "x".repeat(8192)]) assert.ok(parseInteractionRequest({ ...request, answers: [{ ...answer, notes }] }));
  for (const notes of [1, null, {}, "x".repeat(8193)]) assert.equal(parseInteractionRequest({ ...request, answers: [{ ...answer, notes }] }), undefined);
  assert.equal(parseInteractionRequest({ ...request, answers: [{ questionIndex: 0, notes: "Only a note" }] }), undefined);
});

test("preview contract validates optional bounded text", () => {
  const value = structuredClone(pending);
  Object.assign(value[0]!.params.questions[0]!.options[0]!, { preview: "Real preview" });
  assert.equal(parsePendingQuestions(value)?.[0]?.params.questions[0]?.options[0]?.preview, "Real preview");
  Object.assign(value[0]!.params.questions[0]!.options[0]!, { preview: 1 });
  assert.equal(parsePendingQuestions(value), undefined);
  Object.assign(value[0]!.params.questions[0]!.options[0]!, { preview: "x".repeat(INTERACTION_BYTE_CAP) });
  assert.equal(parsePendingQuestions(value), undefined);
});

test("state reads sanitized previews only from the exact current-branch tool call and bounds the full frame", async () => {
  let branch: unknown[] = [];
  const f = await fixture({ getBranch: () => branch });
  const state = () => f.request({ kind: "state" }) as Promise<SessionInteractionState>;
  const entry = (id: string, preview: string) => ({ type: "message", id: "entry", message: { role: "assistant", content: [{ type: "toolCall", name: "ask_user_question", id, arguments: { questions: pending[0]!.params.questions.map(q => ({ ...q, options: q.options.map(o => ({ ...o, preview })) })) } }] } });
  try {
    prompt(f);
    branch = [entry("other", "wrong")];
    assert.equal((await state()).pending[0]?.params.questions[0]?.options[0]?.preview, undefined);
    branch = [entry("call", "real\u001b]52;c;secret\u0007 preview")];
    assert.equal((await state()).pending[0]?.params.questions[0]?.options[0]?.preview, "real preview");
    branch = [entry("call", "界\"\\\n".repeat(INTERACTION_BYTE_CAP))];
    const large = await state();
    assert.ok(large.pending[0]?.params.questions[0]?.options[0]?.preview?.length);
    assert.ok(Buffer.byteLength(JSON.stringify({ version: 1, id: "x".repeat(128), ...f.server.target, ok: true, result: large })) + 1 <= INTERACTION_BYTE_CAP);
    branch = [];
    assert.equal((await state()).pending[0]?.params.questions[0]?.options[0]?.preview, undefined);
    f.server.branchChanged();
    assert.deepEqual((await state()).pending, []);
  } finally { await f.close(); }
});

test("all sixteen previews share the remaining full-state byte budget", async () => {
  const questions = Array.from({ length: 4 }, (_, i) => ({ question: `Question ${i} ` + "q".repeat(48_000), header: `Tab ${i}`, options: Array.from({ length: 4 }, (_, j) => ({ label: `Option ${j}`, description: "Description", hasPreview: true })) }));
  const args = { questions: questions.map(q => ({ ...q, options: q.options.map(o => ({ ...o, preview: "\"\\\n界".repeat(INTERACTION_BYTE_CAP) })) })) };
  const f = await fixture({ getBranch: () => [{ type: "message", id: "entry", message: { role: "assistant", content: [{ type: "toolCall", name: "ask_user_question", id: "call", arguments: args }] } }] });
  try {
    f.bus.emit("rpiv:ask-user:prompt", { toolCallId: "call", questions });
    const state = await f.request({ kind: "state" }, "x".repeat(128)) as SessionInteractionState;
    assert.equal(state.pending[0]?.params.questions.length, 4);
    assert.ok(state.pending[0]?.params.questions[0]?.options[0]?.preview);
    assert.ok(Buffer.byteLength(JSON.stringify({ version: 1, id: "x".repeat(128), ...f.server.target, ok: true, result: state })) + 1 <= INTERACTION_BYTE_CAP);
    assert.ok(parsePendingQuestions(state.pending));
  } finally { await f.close(); }
});

test("official tracker validates prompt shapes and reports legacy and Pi-only prompts", async () => {
  const f = await fixture({ uiPromptOpen: () => true });
  const state = () => f.request({ kind: "state" }) as Promise<SessionInteractionState>;
  try {
    assert.equal((await state()).questionUnavailableReason, "This prompt can only be answered in Pi");
    for (const questions of [[], Array(5).fill(pending[0]!.params.questions[0]), [{ ...pending[0]!.params.questions[0], options: [] }], [{ ...pending[0]!.params.questions[0], options: [{ label: "A", description: "x", hasPreview: "yes" }, { label: "B", description: "y" }] }]]) {
      f.bus.emit("rpiv:ask-user:prompt", { toolCallId: "bad", questions });
    }
    assert.deepEqual((await state()).pending, []);
    assert.equal((await state()).questionProtocol, false);
    f.bus.emit("rpiv:ask-user:prompt", pending[0]!.params);
    assert.equal((await state()).questionUnavailableReason, "Update rpiv-ask-user-question to 2.15+ to answer from Hub");
  } finally { await f.close(); }
});

test("official answers map every input, subscribe before emit, and replay duplicate writes once", async () => {
  const f = await fixture();
  const attempts: { toolCallId: string; requestId: string; answers: unknown[] }[] = [];
  f.bus.on("rpiv:ask-user:answer", (request) => {
    attempts.push(request);
    f.bus.emit("rpiv:ask-user:answer-result", { requestId: "unrelated", ok: false, code: "not_found" });
    f.bus.emit("rpiv:ask-user:answer-result", { requestId: request.requestId, toolCallId: request.toolCallId, ok: true });
  });
  try {
    prompt(f); prompt(f, "second");
    const body = { kind: "submit-answer", toolCallId: "call", answers: [
      { questionIndex: 0, kind: "option", optionIndex: 1, notes: "Keep the boundary" },
      { questionIndex: 1, kind: "multi", optionIndices: [0, 2], notes: "Both" },
      { questionIndex: 2, kind: "custom", text: "My choice", notes: "Qualification" },
    ] };
    assert.deepEqual(await Promise.all([f.request(body, "answer"), f.request(body, "answer")]), [{ accepted: true }, { accepted: true }]);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]!.toolCallId, "call");
    assert.ok(attempts[0]!.requestId);
    assert.deepEqual(attempts[0]!.answers, [
      { questionIndex: 0, optionIndexes: [1], notes: "Keep the boundary" }, { questionIndex: 1, optionIndexes: [0, 2], notes: "Both" }, { questionIndex: 2, text: "My choice", notes: "Qualification" },
    ]);
    assert.deepEqual((await f.request({ kind: "state" }) as SessionInteractionState).pending.map(p => p.toolCallId), ["second"]);
    await assert.rejects(f.request({ ...body, toolCallId: "other" }, "answer"), /already used/);
    await f.request({ ...body, toolCallId: "second" });
    assert.notEqual(attempts[0]!.requestId, attempts[1]!.requestId);
    assert.equal(f.bus.listenerCount("rpiv:ask-user:answer-result"), 0);
  } finally { await f.close(); }
});

for (const [code, error, retained] of [
  ["not_found", /Question stale; answered elsewhere or closed/, false],
  ["invalid_answer", /Answer rejected: choose an option/, true],
  ["invalid_payload", /Answer rejected: choose an option/, true],
  ["unsupported_host", /This prompt can only be answered in Pi/, false],
] as const) test(`official verdict ${code} updates pending and reports the reason`, async () => {
  const f = await fixture();
  f.bus.on("rpiv:ask-user:answer", r => f.bus.emit("rpiv:ask-user:answer-result", { requestId: r.requestId, toolCallId: r.toolCallId, ok: false, code, reason: "choose an option" }));
  try {
    prompt(f);
    await assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [] }), error);
    const state = await f.request({ kind: "state" }) as SessionInteractionState;
    assert.equal(state.pending.length, retained ? 1 : 0);
    if (code === "unsupported_host") {
      assert.equal(state.questionUnavailableReason, "This prompt can only be answered in Pi");
      f.bus.emit("rpiv:ask-user:blocked", { active: false, toolCallId: "call" });
      assert.equal((await f.request({ kind: "state" }) as SessionInteractionState).questionUnavailableReason, undefined);
    }
  } finally { await f.close(); }
});

for (const [name, overrides] of [
  ["busy", { isIdle: () => false }], ["queued", { hasPendingMessages: () => true }],
  ["question", { uiPromptOpen: () => true }], ["draft", { getEditorText: () => "keep this" }],
] as const) test(`configured dispatch rejects ${name} at delivery`, async () => {
  const f = await fixture(overrides);
  try {
    await writeFile(`${f.dir}/config.json`, JSON.stringify({ version: 1, dashboard: { shortcuts: [{ key: "L", send: "/skill:review" }] } }));
    await assert.rejects(f.request({ kind: "run-shortcut", key: "L", expectedSend: "/skill:other" }), /changed/);
    await assert.rejects(f.request({ kind: "run-shortcut", key: "L", expectedSend: "/skill:review" }), new RegExp(name));
  } finally { await f.close(); }
});

test("configured dispatch stays blocked by an unsupported questionnaire until it closes", async () => {
  const f = await fixture();
  f.bus.on("rpiv:ask-user:answer", r => f.bus.emit("rpiv:ask-user:answer-result", { requestId: r.requestId, ok: false, code: "unsupported_host" }));
  try {
    await writeFile(`${f.dir}/config.json`, JSON.stringify({ version: 1, dashboard: { shortcuts: [{ key: "L", send: "/skill:review" }] } }));
    prompt(f);
    await assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [] }), /only be answered in Pi/);
    await assert.rejects(f.request({ kind: "run-shortcut", key: "L", expectedSend: "/skill:review" }), /pending Pi question/);
  } finally { await f.close(); }
});

test("shutdown cancels an in-flight answer and removes listeners", async () => {
  const f = await fixture();
  prompt(f);
  const seen = once(f.bus, "rpiv:ask-user:answer");
  const rejected = assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [] }), /not confirmed|unavailable/);
  await seen;
  await f.close();
  await rejected;
  assert.equal(f.bus.listenerCount("rpiv:ask-user:answer-result"), 0);
});

test("overlong custom state path fails explicitly without another state root", async () => {
  assert.throws(() => interactionSocketPath("managed", { PI_AGENT_HUB_DIR: "/tmp/" + "x".repeat(120) }), /too long/);
});

test("malformed and oversized socket frames close without invoking Pi", async () => {
  const { createConnection } = await import("node:net");
  const f = await fixture();
  try {
    for (const frame of ["{bad}\n", "x".repeat(256 * 1024 + 1)]) {
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection(interactionSocketPath("managed", f.env));
        const timer = setTimeout(() => { socket.destroy(); reject(new Error("did not close")); }, 1000);
        socket.on("connect", () => socket.write(frame));
        socket.on("error", () => {});
        socket.on("close", () => { clearTimeout(timer); resolve(); });
        socket.on("data", () => reject(new Error("malformed request got a reply")));
      });
    }
  } finally { await f.close(); }
});

test("tree change invalidates an in-flight answer with the branch error", async () => {
  const f = await fixture();
  prompt(f);
  const started = once(f.bus, "rpiv:ask-user:answer");
  try {
    const rejected = assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [] }), /Conversation branch changed/);
    await started;
    f.server.branchChanged();
    await rejected;
    assert.equal(f.bus.listenerCount("rpiv:ask-user:answer-result"), 0);
  } finally { await f.close(); }
});

test("confirmed stale socket is replaced, but a regular file is never removed", async () => {
  const { spawn } = await import("node:child_process");
  const f = await fixture();
  await f.server.close();
  const path = interactionSocketPath("managed", f.env);
  try {
    await writeFile(path, "not a socket");
    await assert.rejects(startSessionInteraction(f.adapter), /non-socket/);
    await rm(path);
    const child = spawn(process.execPath, ["--input-type=module", "-e", `import {createServer} from 'node:net'; createServer().listen(${JSON.stringify(path)},()=>process.stdout.write('ready'));`], { stdio: ["ignore", "pipe", "inherit"] });
    try { await once(child.stdout!, "data"); }
    finally { child.kill("SIGKILL"); await once(child, "close"); }
    const replacement = await startSessionInteraction(f.adapter);
    try { assert.notEqual(replacement.target.instanceId, f.server.target.instanceId); }
    finally { await replacement.close(); }
  } finally { await f.close(); }
});

test("message delivery uses Pi's steer and follow-up APIs without touching its editor or blocking on existing queues", async () => {
  let idle = false;
  const sent: unknown[] = [];
  const f = await fixture({ isIdle: () => idle, hasPendingMessages: () => true, getEditorText: () => "keep my draft",
    sendUserMessage: (text, options) => { sent.push({ text, options }); },
  });
  try {
    assert.equal((await f.request({ kind: "state" }) as { messageDelivery?: string }).messageDelivery, "busy");
    await f.request({ kind: "send-message", text: "change direction", delivery: "steer" });
    const queued = { kind: "send-message", text: "/literal text", delivery: "followUp" };
    await Promise.all([f.request(queued, "queued-once"), f.request(queued, "queued-once")]);
    idle = true;
    assert.equal((await f.request({ kind: "state" }) as { messageDelivery?: string }).messageDelivery, "idle");
    await f.request({ kind: "send-message", text: "new task", delivery: "send" });
    assert.deepEqual(sent, [
      { text: "change direction", options: { deliverAs: "steer", expandPromptTemplates: false } },
      { text: "/literal text", options: { deliverAs: "followUp", expandPromptTemplates: false } },
      { text: "new task", options: { deliverAs: "steer", expandPromptTemplates: true } },
    ]);
  } finally { await f.close(); }
});

test("send rejects an idle-to-busy race and stale session identity without dispatch", async () => {
  let sends = 0;
  let piSessionId = "pi";
  const f = await fixture({ isIdle: () => false, getPiSessionId: () => piSessionId, sendUserMessage: () => { sends++; } });
  try {
    await assert.rejects(f.request({ kind: "send-message", text: "hello", delivery: "send" }), /Steer|Queue/);
    piSessionId = "replacement";
    await assert.rejects(f.request({ kind: "send-message", text: "hello", delivery: "steer" }), /unavailable/);
    assert.equal(sends, 0);
  } finally { await f.close(); }
});

test("stop aborts a working agent once and refuses an idle one", async () => {
  let idle = false;
  let aborts = 0;
  const f = await fixture({ isIdle: () => idle, abort: () => { aborts++; } });
  try {
    await Promise.all([f.request({ kind: "stop" }, "stop-once"), f.request({ kind: "stop" }, "stop-once")]);
    assert.equal(aborts, 1);
    idle = true;
    await assert.rejects(f.request({ kind: "stop" }), /not working/);
    assert.equal(aborts, 1);
  } finally { await f.close(); }
});

test("Stop returns the messages Pi moved into its editor, and taking them back clears them once and only while unchanged", async () => {
  let editor = "";
  let queue: string[] = [];
  const sent: unknown[] = [];
  // As Pi's abort: queued messages first, then the draft; pictures are dropped.
  const f = await fixture({ isIdle: () => false, getEditorText: () => editor, setEditorText: (text) => { editor = text; },
    abort: () => { if (queue.length) editor = [...queue, editor].filter((text) => text.trim()).join("\n\n"); queue = []; },
    listModels: () => ({ current: { provider: "p", id: "m", input: ["text", "image"] }, models: [] }),
    sendUserMessage: (content) => { sent.push(content); queue.push(typeof content === "string" ? content : (content[0] as { text: string }).text); } });
  type Stopped = { accepted: true; returned?: { token: string; text?: string; images?: number } };
  const stop = async () => await f.request({ kind: "stop" }) as Stopped;
  try {
    assert.deepEqual(await stop(), { accepted: true }, "nothing queued, nothing returned");
    queue = ["first\n\nwith a gap", "typed in Pi"];
    editor = "my draft";
    const { returned } = await stop();
    assert.equal(returned?.text, "first\n\nwith a gap\n\ntyped in Pi");
    assert.equal(returned?.images, undefined);
    const offer = async () => (await f.request({ kind: "state" }) as SessionInteractionState).returned;
    assert.deepEqual(await offer(), { token: returned!.token, movable: true }, "any page can offer it, and no text rides the state");
    const [mine, other] = [crypto.randomUUID(), crypto.randomUUID()];
    const take = (token: string, claim: string) => f.request({ kind: "take-back", token, claim });
    // Two pages at once: one gets the text.
    const both = await Promise.allSettled([take(returned!.token, mine), take(returned!.token, other)]);
    assert.deepEqual(both.map((result) => result.status), ["fulfilled", "rejected"]);
    assert.deepEqual((both[0] as PromiseFulfilledResult<unknown>).value, { accepted: true, text: returned!.text });
    assert.match(String((both[1] as PromiseRejectedResult).reason), /Already moved to another reply box/);
    assert.equal(editor, "my draft", "Pi's own draft stays");
    editor = "typed since";
    assert.deepEqual(await take(returned!.token, mine), { accepted: true, text: returned!.text }, "the same claim after a lost answer");
    assert.equal(editor, "typed since");
    assert.equal(await offer(), undefined, "claimed: no page offers it");
    await assert.rejects(take(crypto.randomUUID(), mine), /no longer known/);
    // Changed or sent in Pi since: the messages stay there, and nothing offers them.
    editor = "";
    queue = ["second"];
    const again = await stop();
    for (const now of ["second, edited", ""]) {
      editor = now;
      assert.equal(await offer(), undefined);
      await assert.rejects(take(again.returned!.token, mine), /editor changed/);
      assert.equal(editor, now);
    }
    assert.deepEqual(await take(returned!.token, mine), { accepted: true, text: returned!.text }, "a lost answer outlives another Stop");
    // Too long to send back: still reported.
    editor = "";
    queue = ["x".repeat(70_000)];
    assert.deepEqual(Object.keys((await stop()).returned!), ["token"]);
    // A queued picture is gone; one already delivered is not counted.
    editor = "";
    const image = { mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" };
    await f.request({ kind: "send-images", text: "delivered", images: [image], delivery: "steer" });
    queue = [];
    await f.request({ kind: "send-images", text: "look here", images: [image], delivery: "followUp" });
    const pictures = await stop();
    assert.deepEqual([pictures.returned?.text, pictures.returned?.images], ["look here", 1]);
  } finally { await f.close(); }
});

test("a message sent while a manual compaction runs is refused with the reason and never reaches Pi", async () => {
  let compacting = true;
  const sent: unknown[] = [];
  const f = await fixture({ isIdle: () => false, compacting: () => compacting, sendUserMessage: (text) => { sent.push(text); } });
  try {
    for (const delivery of ["send", "steer", "followUp"]) await assert.rejects(f.request({ kind: "send-message", text: "hello", delivery }), /Pi is compacting; send this again when it finishes/);
    assert.deepEqual(sent, []);
    compacting = false;
    await f.request({ kind: "send-message", text: "hello", delivery: "followUp" });
    assert.deepEqual(sent, ["hello"]);
  } finally { await f.close(); }
});

test("/compact and /reload run Pi's own commands while idle, and never reach the model as text", async () => {
  let idle = true;
  const ran: string[] = [];
  const sent: unknown[] = [];
  let commands: { name: string; source: string }[] = [];
  const f = await fixture({ isIdle: () => idle, getCommands: () => commands, sendUserMessage: (text) => { sent.push(text); },
    compact: (instructions, done) => { ran.push(`compact:${instructions ?? ""}`); done.onComplete(); }, reload: () => { ran.push("reload"); } });
  try {
    await f.request({ kind: "send-message", text: "/compact", delivery: "send" });
    await f.request({ kind: "send-message", text: " /compact keep the test plan ", delivery: "send" });
    await f.request({ kind: "send-message", text: "/reload", delivery: "send" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(ran, ["compact:", "compact:keep the test plan", "reload"]);
    await assert.rejects(f.request({ kind: "send-message", text: "/reload now", delivery: "send" }), /no arguments/);
    // Other text that only starts the same way is a message.
    await f.request({ kind: "send-message", text: "/compactor", delivery: "send" });
    idle = false;
    for (const delivery of ["steer", "followUp"]) await assert.rejects(f.request({ kind: "send-message", text: "/compact", delivery }), /only while Pi is idle/);
    idle = true;
    // An extension's own /compact is that extension's command.
    commands = [{ name: "compact", source: "extension" }];
    await f.request({ kind: "send-message", text: "/compact", delivery: "send" });
    assert.deepEqual(sent, ["/compactor", "/compact"]);
    assert.equal(ran.length, 3);
  } finally { await f.close(); }
});

test("/compact passes Pi's immediate refusal back, and accepts a compaction still running after a short wait", async () => {
  let refuse = true;
  const f = await fixture({ compact: (_instructions, done) => {
    if (refuse) setTimeout(() => done.onError(new Error("Nothing to compact (session too small)")), 50);
  } });
  try {
    await assert.rejects(f.request({ kind: "send-message", text: "/compact", delivery: "send" }), /Nothing to compact \(session too small\)/);
    refuse = false;
    const started = Date.now();
    assert.deepEqual(await f.request({ kind: "send-message", text: "/compact", delivery: "send" }), { accepted: true });
    assert.ok(Date.now() - started < 5_000, "answers before the client gives up");
  } finally { await f.close(); }
});

test("explicit queued delivery still dispatches if Pi becomes idle", async () => {
  let options: unknown;
  const f = await fixture({ sendUserMessage: (_text, value) => { options = value; } });
  try {
    await f.request({ kind: "send-message", text: "next task", delivery: "followUp" });
    assert.deepEqual(options, { deliverAs: "followUp", expandPromptTemplates: false });
  } finally { await f.close(); }
});

test("message request parsing rejects blank text and unknown delivery modes", () => {
  const base = { version: 1, id: "request", managedId: "managed", piSessionId: "pi", instanceId: "instance", kind: "send-message", text: "hello", delivery: "steer" };
  assert.ok(parseInteractionRequest(base));
  for (const changes of [{ text: " " }, { text: 2 }, { delivery: "queue" }, { delivery: ["steer"] }, { delivery: undefined }]) {
    assert.equal(parseInteractionRequest({ ...base, ...changes }), undefined);
  }
});

test("lost producer receipt reports uncertainty and never retries a write", async () => {
  const f = await fixture();
  let submits = 0;
  prompt(f);
  f.bus.on("rpiv:ask-user:answer", () => submits++);
  try {
    await assert.rejects(f.request({ kind: "submit-answer", toolCallId: "call", answers: [{ questionIndex: 0, kind: "option", optionIndex: 0 }] }), /Delivery not confirmed; check Pi before retrying/);
    assert.equal(submits, 1);
    assert.equal((await f.request({ kind: "state" }) as SessionInteractionState).pending.length, 1);
  } finally { await f.close(); }
});

const skill = (name: string, description?: string) => ({ name: `skill:${name}`, source: "skill", ...(description ? { description } : {}) });

test("state lists the session's loaded skills, minus ones an extension command shadows, within the caps", async () => {
  const many = Array.from({ length: 60 }, (_, i) => skill(`s${String(i).padStart(2, "0")}`, "d".repeat(400)));
  const f = await fixture({ getCommands: () => [
    { name: "reload-runtime", source: "extension" }, { name: "skill:shadow", source: "extension" }, skill("shadow", "hidden"),
    { name: "template", source: "prompt" }, skill("review", "Review finished work."), ...many,
  ] });
  try {
    const state = await f.request({ kind: "state" }) as SessionInteractionState;
    assert.deepEqual(state.skills?.slice(0, 2), [{ name: "review", description: "Review finished work." }, { name: "s00", description: "d".repeat(SKILL_DESCRIPTION_CHARS) }]);
    assert.equal(state.skills?.length, SKILL_LIST_MAX);
    assert.ok(!state.skills?.some((entry) => entry.name === "shadow"));
  } finally { await f.close(); }
});

test("a near-cap questionnaire drops skills instead of failing the state reply", async () => {
  const questions = Array.from({ length: 4 }, (_, i) => ({ question: `Question ${i} ` + "q".repeat(63_000), header: `Tab ${i}`, options: [{ label: "A", description: "first" }, { label: "B", description: "second" }] }));
  const f = await fixture({ getCommands: () => Array.from({ length: 48 }, (_, i) => skill(`skill-${i}`, "x".repeat(160))) });
  try {
    f.bus.emit("rpiv:ask-user:prompt", { toolCallId: "call", questions });
    const state = await f.request({ kind: "state" }, "x".repeat(128)) as SessionInteractionState;
    assert.equal(state.pending[0]?.params.questions.length, 4);
    assert.ok((state.skills?.length ?? 0) < 48);
    assert.ok(Buffer.byteLength(JSON.stringify({ version: 1, id: "x".repeat(128), ...f.server.target, ok: true, result: state })) + 1 <= INTERACTION_BYTE_CAP);
  } finally { await f.close(); }
});

test("the state reply still fits beside a near-cap questionnaire, with whole ages, counts and earlier messages or none", async () => {
  const at = "2026-12-26T10:00:00.000Z";
  const entry = (id: string, role: string, content: string) => ({ type: "message", id, timestamp: at, message: { role, content } });
  const words = "\"界".repeat(LAST_MESSAGE_CHARS);
  let branch: unknown[] = [];
  const f = await fixture({ getBranch: () => branch });
  try {
    const cap = INTERACTION_BYTE_CAP;
    const size = (state: unknown) => Buffer.byteLength(JSON.stringify({ version: 1, id: "x".repeat(128), ...f.server.target, ok: true, result: state })) + 1;
    const ask = (length: number) => f.bus.emit("rpiv:ask-user:prompt", { toolCallId: "call", questions: Array.from({ length: 4 }, (_, i) => ({ question: `Question ${i} ` + "q".repeat(length), header: `Tab ${i}`, options: [{ label: "A", description: "first" }, { label: "B", description: "second" }] })) });
    ask(1_000);
    const room = cap - size(await f.request({ kind: "state" }, "x".repeat(128))) + 4_000;
    // Every amount of room from none to plenty: the frame never passes its cap, and nothing describes a text that is not there.
    const seen = new Set<string>();
    for (const left of [0, 20, 60, 90, 120, 160, 200, 260, 400, 900, 3_000, 14_000]) for (const last of ["user", "assistant"]) {
      branch = [entry("a0", "assistant", words), entry("u1", "user", "Go on"), ...(last === "assistant" ? [entry("a1", "assistant", words)] : [])];
      ask(Math.floor((room - left) / 4));
      const state = await f.request({ kind: "state" }, "x".repeat(128)) as SessionInteractionState;
      assert.equal(state.pending[0]!.params.questions.length, 4);
      assert.ok(size(state) <= cap, `${left}: ${size(state)}`);
      assert.ok(state.lastPrompt || state.lastPromptAt === undefined);
      assert.ok(state.lastMessage || state.lastMessageAt === undefined && state.turn === undefined);
      for (const key of ["lastPrompt", "lastPromptAt", "lastMessage", "lastMessageAt", "turn", "previousMessage"] as const) if (state[key] !== undefined) seen.add(key);
    }
    assert.equal(seen.size, 6, "the room reaches from nothing to every field");
  } finally { await f.close(); }
});

test("busy messages expand only a loaded, unshadowed /skill: command", async () => {
  const sent: unknown[] = [];
  let commands = [skill("review"), skill("shadow"), { name: "skill:shadow", source: "extension" }];
  const f = await fixture({ isIdle: () => false, getCommands: () => commands, sendUserMessage: (text, options) => { sent.push({ text, options }); } });
  try {
    for (const text of ["/skill:review focus on tests", "/skill:unknown x", "/skill:shadow x", "/template", "/skill:review"]) {
      await f.request({ kind: "send-message", text, delivery: text === "/skill:review" ? "followUp" : "steer" });
    }
    commands = [];
    await f.request({ kind: "send-message", text: "/skill:review later", delivery: "steer" });
    assert.deepEqual(sent, [
      { text: "/skill:review focus on tests", options: { deliverAs: "steer", expandPromptTemplates: true } },
      { text: "/skill:unknown x", options: { deliverAs: "steer", expandPromptTemplates: false } },
      { text: "/skill:shadow x", options: { deliverAs: "steer", expandPromptTemplates: false } },
      { text: "/template", options: { deliverAs: "steer", expandPromptTemplates: false } },
      { text: "/skill:review", options: { deliverAs: "followUp", expandPromptTemplates: true } },
      { text: "/skill:review later", options: { deliverAs: "steer", expandPromptTemplates: false } },
    ]);
  } finally { await f.close(); }
});

const model = (provider: string, id: string, extra: Partial<PiModelInfo> = {}): PiModelInfo => ({ provider, id, reasoning: true, ...extra });

test("a model's thinking levels mirror Pi's: off only without reasoning, null removes, xhigh and max need a mapping", () => {
  assert.deepEqual(thinkingLevels(model("p", "plain", { reasoning: false })), ["off"]);
  assert.deepEqual(thinkingLevels(model("p", "default")), ["off", "minimal", "low", "medium", "high"]);
  assert.deepEqual(thinkingLevels(model("p", "mapped", { thinkingLevelMap: { minimal: null, xhigh: "max-effort" } })), ["off", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(thinkingLevels(model("p", "top", { thinkingLevelMap: { max: "max" } })), ["off", "minimal", "low", "medium", "high", "max"]);
});

test("models lists a bounded set with each model's levels, always with the current one, and drops overlong ids", async () => {
  const many = Array.from({ length: MODEL_LIST_MAX + 20 }, (_, index) => model("prov", `m${index}`, { name: `Model ${index}` }));
  const current = many[MODEL_LIST_MAX + 10]!;
  const long = model("prov", "x".repeat(200));
  const f = await fixture({ listModels: () => ({ current, thinking: "high", models: [long, ...many] }) });
  try {
    const result = await f.request({ kind: "models" }) as SessionModels;
    assert.equal(result.models.length, MODEL_LIST_MAX);
    assert.deepEqual(result.current, { provider: "prov", id: current.id });
    assert.equal(result.more, 20, "it says how many it left out");
    assert.equal(result.thinking, "high");
    assert.ok(result.models.some((entry) => entry.id === current.id), "the current model is listed");
    assert.ok(!result.models.some((entry) => entry.id.startsWith("xxx")), "an overlong id is left out, never cut");
    assert.deepEqual(result.models[0], { provider: "prov", id: "m0", name: "Model 0", levels: ["off", "minimal", "low", "medium", "high"] });
  } finally { await f.close(); }
});

test("models lists every model of a large catalog, and stays inside one frame when names are long", async () => {
  const catalog = Array.from({ length: 108 }, (_, index) => model(index < 97 ? "openai" : "openai-codex", `gpt-${index}`));
  let models = catalog;
  const f = await fixture({ listModels: () => ({ current: models.at(-1), models }) });
  try {
    const whole = await f.request({ kind: "models" }) as SessionModels;
    assert.deepEqual(whole.models.map((entry) => entry.id), catalog.map((entry) => entry.id));
    assert.equal(whole.more, undefined);
    models = Array.from({ length: MODEL_LIST_MAX }, (_, index) => model("界".repeat(MODEL_ID_CHARS), `${index}`.padEnd(MODEL_ID_CHARS, "界"), { name: "界".repeat(80) }));
    const cut = await f.request({ kind: "models" }) as SessionModels;
    assert.ok(cut.models.length > 1 && cut.models.length < MODEL_LIST_MAX);
    assert.equal(cut.more, MODEL_LIST_MAX - cut.models.length);
    assert.equal(cut.models.at(-1)!.id, models.at(-1)!.id, "the current model is kept");
  } finally { await f.close(); }
});

test("set-model validates the model and level first, applies once per request id, and works while Pi is busy", async () => {
  const calls: string[] = [];
  const models = [model("anthropic", "opus", { thinkingLevelMap: { xhigh: "x" } }), model("openai", "plain", { reasoning: false }), model("nokey", "m")];
  let current = models[0]!;
  const f = await fixture({
    isIdle: () => false,
    listModels: () => ({ current, thinking: "medium", models }),
    async setModel(next) {
      calls.push(`model:${next.provider}/${next.id}`);
      if (next.provider === "nokey") return false;
      current = next;
      return true;
    },
    setThinkingLevel(level) { calls.push(`thinking:${level}`); },
  });
  try {
    await Promise.all([f.request({ kind: "set-model", provider: "openai", model: "plain", thinking: "off" }, "once"), f.request({ kind: "set-model", provider: "openai", model: "plain", thinking: "off" }, "once")]);
    assert.deepEqual(calls, ["model:openai/plain", "thinking:off"]);
    // The same model: only the level changes.
    current = models[0]!;
    await f.request({ kind: "set-model", provider: "anthropic", model: "opus", thinking: "xhigh" });
    assert.deepEqual(calls.slice(2), ["thinking:xhigh"]);
    calls.length = 0;
    await assert.rejects(f.request({ kind: "set-model", provider: "anthropic", model: "gone" }), /not available/);
    await assert.rejects(f.request({ kind: "set-model", provider: "openai", model: "plain", thinking: "high" }), /does not support thinking high/);
    assert.deepEqual(calls, [], "nothing changes before validation passes");
    await assert.rejects(f.request({ kind: "set-model", provider: "nokey", model: "m" }, "nokey"), /No credentials for nokey/);
    assert.deepEqual(calls, ["model:nokey/m"]);
    // A replay returns the stored receipt and calls nothing again.
    await assert.rejects(f.request({ kind: "set-model", provider: "nokey", model: "m" }, "nokey"), /No credentials for nokey/);
    assert.equal(calls.length, 1);
  } finally { await f.close(); }
});

test("set-model reports a thrown switch as missing credentials and never sets the level", async () => {
  const calls: string[] = [];
  const f = await fixture({
    listModels: () => ({ models: [model("p", "m")] }),
    async setModel() { throw new Error("No API key for p/m"); },
    setThinkingLevel(level) { calls.push(level); },
  });
  try {
    await assert.rejects(f.request({ kind: "set-model", provider: "p", model: "m", thinking: "low" }), /No credentials for p/);
    assert.deepEqual(calls, []);
  } finally { await f.close(); }
});

test("model request parsing bounds provider, model and level", () => {
  assert.ok(parseInteractionRequest({ version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "models" }));
  const ok = { version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "set-model", provider: "anthropic", model: "claude-opus-4-5", thinking: "high" };
  assert.ok(parseInteractionRequest(ok));
  for (const changes of [{ provider: "" }, { model: "x".repeat(MODEL_ID_CHARS + 1) }, { thinking: "huge" }, { model: 3 }]) assert.equal(parseInteractionRequest({ ...ok, ...changes }), undefined);
});

test("identify names only the managed id and returns the bridge's identity and nothing else", async () => {
  const f = await fixture();
  try {
    const identity = await requestSessionInteraction({ version: 1, id: "who", managedId: "managed", kind: "identify" }, f.env);
    assert.deepEqual(identity, { piSessionId: "pi", instanceId: f.server.target.instanceId });
    await assert.rejects(requestSessionInteraction({ version: 1, id: "who", managedId: "other", kind: "identify" }, f.env), /unavailable|ENOENT|socket/i);
    assert.equal(parseInteractionRequest({ version: 1, id: "who", managedId: "managed", kind: "identify", piSessionId: "pi", instanceId: "x" }), undefined, "identify carries no target");
  } finally { await f.close(); }
});

test("every item shape the conversation reader produces passes the request path, including a compaction", async () => {
  const at = "2026-11-28T18:00:00.000Z";
  const question = { question: "Which?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] };
  const branch = [
    { type: "message", id: "u1", timestamp: at, message: { role: "user", content: [{ type: "text", text: "start" }] } },
    { type: "message", id: "a1", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "on the way" }, { type: "toolCall", id: "t1", name: "bash", arguments: {} }] } },
    { type: "message", id: "a2", timestamp: at, message: { role: "assistant", content: [{ type: "toolCall", id: "q1", name: "ask_user_question", arguments: { questions: [question] } }] } },
    { type: "message", id: "r1", timestamp: at, message: { role: "toolResult", toolName: "ask_user_question", toolCallId: "q1", details: { cancelled: false, answers: [{ questionIndex: 0, question: "Which?", kind: "option", answer: "A" }] } } },
    { type: "compaction", id: "c1", timestamp: at, tokensBefore: 152_000 },
    { type: "message", id: "a3", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "x".repeat(70 * 1024) }] } },
  ];
  const f = await fixture({ getBranch: () => branch });
  try {
    const page = await f.request({ kind: "read", limit: 20 }) as { items: { id: string; role: string; interim?: true; truncated?: boolean; toolCallId?: string }[] };
    assert.deepEqual(page.items.map((item) => [item.id, item.role]), [["u1", "user"], ["a1", "assistant"], ["a2:question:q1", "question"], ["r1", "answer"], ["c1", "compaction"], ["a3", "assistant"]]);
    assert.equal(page.items[1]!.interim, true);
    assert.equal(page.items[2]!.toolCallId, "q1");
    assert.equal(page.items[5]!.truncated, true);
    // The card's SAID at its cap, with the ellipsis the reader adds.
    const state = await f.request({ kind: "state" }) as SessionInteractionState;
    assert.equal([...state.lastMessage!].length, LAST_MESSAGE_CHARS + 1);
  } finally { await f.close(); }
});

test("a read whose since names the newest page answers unchanged without items, and any change returns the page", async () => {
  const at = "2026-11-28T18:00:00.000Z";
  const branch: unknown[] = [{ type: "message", id: "u1", timestamp: at, message: { role: "user", content: "start" } }];
  const f = await fixture({ getBranch: () => branch });
  type Read = { branchId: string; revision: string; unchanged?: true; items?: unknown[] };
  try {
    const first = await f.request({ kind: "read", limit: 20 }) as Read;
    const since = `${first.branchId}:${first.revision}`;
    assert.deepEqual(await f.request({ kind: "read", limit: 20, since }), { branchId: first.branchId, revision: first.revision, unchanged: true });
    branch.push({ type: "message", id: "a1", timestamp: at, message: { role: "assistant", content: "reply" } });
    const changed = await f.request({ kind: "read", limit: 20, since }) as Read;
    assert.equal(changed.unchanged, undefined);
    assert.deepEqual(changed.items!.map((item) => (item as { id: string }).id), ["u1", "a1"]);
    // A token from a branch the session has left is answered with the newest page, not refused.
    f.server.branchChanged();
    const moved = await f.request({ kind: "read", limit: 20, since: `${changed.branchId}:${changed.revision}` }) as Read;
    assert.notEqual(moved.branchId, changed.branchId);
    assert.equal(moved.items!.length, 2);
    // since names the newest page only: it never travels with an older-page cursor.
    assert.equal(parseInteractionRequest({ ...f.server.target, version: 1, id: "r", kind: "read", before: "u1", since }), undefined);
  } finally { await f.close(); }
});

test("a subagent's bridge takes the writes its page has, for its own target only, and refuses every other kind without calling Pi", async () => {
  const calls: string[] = [];
  let idle = false;
  const held = heldMessages({ hasPending: () => false, takesAll: () => true, send() {}, toEditor() {} });
  held.requested(new AbortController().signal);
  const f = await fixture({ subagent: true, forkVersion: "1.11.0", held, isIdle: () => idle, abort: () => { calls.push("abort"); },
    queued: () => held.list().map(({ id, text, delivery }) => ({ id, text, delivery, images: 0 })),
    listModels: () => ({ current: { ...model("p", "a"), input: ["image"] }, models: [model("p", "a"), model("p", "b")] }), async setModel(next) { calls.push(`model:${next.id}`); return true; } });
  try {
    // First: another subagent's, a replaced conversation's or an earlier bridge's request reaches nothing here.
    for (const wrong of [{ managedId: "sibling" }, { piSessionId: "pi-old" }, { instanceId: "old" }]) for (const body of [{ kind: "send-message", text: "hi", delivery: "steer" }, { kind: "stop" }]) {
      await assert.rejects(requestSessionInteraction({ ...f.server.target, version: 1, id: crypto.randomUUID(), ...body, ...wrong } as InteractionRequest, wrong.managedId ? { PI_AGENT_HUB_DIR: f.dir } : f.env));
    }
    assert.deepEqual([calls, held.list().length], [[], 0]);
    const state = await f.request({ kind: "state" }) as SessionInteractionState;
    assert.deepEqual([state.takesWrites, state.imageInput, state.queued], [true, undefined, { messages: [] }]);
    assert.ok(Array.isArray((await f.request({ kind: "read", limit: 20 }) as { items: unknown[] }).items));
    assert.deepEqual(await requestSessionInteraction({ version: 1, id: "who", managedId: "managed", kind: "identify" }, f.env), { piSessionId: "pi", instanceId: f.server.target.instanceId });
    for (const body of [
      { kind: "run-shortcut", key: "c", expectedSend: "/x" }, { kind: "send-images", text: "x", delivery: "steer", images: [{ mimeType: "image/png", data: PNG }] }, { kind: "picture", entryId: "e", index: 0 },
      { kind: "check-fork", branchId: "b", entryId: "e", forkToken: "0".repeat(64) }, { kind: "prepare-fork", branchId: "b", entryId: "e", forkToken: "0".repeat(64), submissionId: crypto.randomUUID(), childId: crypto.randomUUID() },
      { kind: "publish-fork", handle: crypto.randomUUID() }, { kind: "deliver-fork", token: crypto.randomUUID(), text: "x" },
    ]) await assert.rejects(f.request(body), /Not available for a subagent/, body.kind);
    assert.deepEqual(calls, []);

    const { message } = await f.request({ kind: "send-message", text: "first", delivery: "followUp" }) as { message: string };
    assert.equal((await f.request({ kind: "read-queued", message }) as { text: string }).text, "first");
    await f.request({ kind: "change-queued", message, change: "edit", text: "changed" });
    assert.deepEqual((await f.request({ kind: "state" }) as SessionInteractionState).queued?.messages.map(({ text }) => text), ["changed"]);
    assert.equal((await f.request({ kind: "models" }) as SessionModels).models.length, 2);
    await f.request({ kind: "set-model", provider: "p", model: "b" });
    await f.request({ kind: "stop" });
    assert.deepEqual(calls, ["model:b", "abort"]);
    idle = true;
    await assert.rejects(f.request({ kind: "stop" }), /not working/);
  } finally { await f.close(); }
});

test("text for an idle subagent stays text: only a loaded skill expands, /compact runs and /reload is refused", async () => {
  const sent: unknown[] = [], compacted: unknown[] = [], branch: unknown[] = [];
  const f = await fixture({ subagent: true, getBranch: () => branch, getCommands: () => [{ name: "skill:review", source: "skill" }, { name: "deploy", source: "extension" }, { name: "compact", source: "extension" }],
    sendUserMessage: (text, { expandPromptTemplates }) => { sent.push([text, expandPromptTemplates]); branch.push({ type: "message", id: String(branch.length), message: { role: "user", content: text } }); },
    compact: (instructions, done) => { compacted.push(instructions); done.onComplete(); } });
  try {
    await Promise.all(["/skill:review now", "/deploy", "plain"].map((text) => f.request({ kind: "send-message", text, delivery: "send" })));
    assert.deepEqual(sent, [["/skill:review now", true], ["/deploy", false], ["plain", false]]);
    await f.request({ kind: "send-message", text: "/compact keep the plan", delivery: "send" });
    assert.deepEqual(compacted, ["keep the plan"]);
    await assert.rejects(f.request({ kind: "send-message", text: "/reload", delivery: "send" }), /reload.*in Pi/i);
    assert.equal(sent.length, 3);
  } finally { await f.close(); }
});

test("a message an idle subagent never took, or that closes while it takes it, is not confirmed", async () => {
  const sent: unknown[] = [], branch: unknown[] = [];
  const f = await fixture({ subagent: true, getBranch: () => branch, sendUserMessage: (text) => { sent.push(text); } });
  try {
    await assert.rejects(f.request({ kind: "send-message", text: "lost", delivery: "send" }), /Delivery not confirmed/);
    // Pi can still start a run for it while the subagent is on its way out.
    const late = assert.rejects(f.request({ kind: "send-message", text: "late", delivery: "send" }), /Delivery not confirmed/);
    while (sent.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
    branch.push({ type: "message", id: "u", message: { role: "user", content: "late" } });
    await f.server.close();
    await late;
    assert.deepEqual(sent, ["lost", "late"], "sent once each");
  } finally { await f.close(); }
});

test("a subagent's question is answered from Hub; a prompt Hub cannot answer says so", async () => {
  let open = false;
  const f = await fixture({ subagent: true, isIdle: () => false, uiPromptOpen: () => open });
  const state = async () => await f.request({ kind: "state" }) as SessionInteractionState;
  f.bus.on("rpiv:ask-user:answer", ({ requestId }) => f.bus.emit("rpiv:ask-user:answer-result", { requestId, ok: true }));
  try {
    prompt(f);
    assert.equal((await state()).pending.length, 1);
    await f.request({ kind: "submit-answer", toolCallId: "call", answers: [{ questionIndex: 0, kind: "option", optionIndex: 0 }] });
    assert.deepEqual([(await state()).pending, (await state()).questionUnavailableReason], [[], undefined]);
    open = true;
    assert.match((await state()).questionUnavailableReason!, /only be answered in Pi/);
  } finally { await f.close(); }
});

test("set-model accepts the current model outside the scoped list, and reports a model switched under it as unconfirmed", async () => {
  const calls: string[] = [];
  const scoped = [model("p", "a"), model("p", "b")];
  let current = model("p", "outside", { thinkingLevelMap: { xhigh: "x" } });
  let hijack = false;
  const f = await fixture({
    listModels: () => ({ current, models: scoped }),
    async setModel(next) { calls.push(`model:${next.id}`); current = hijack ? scoped[0]! : next; return true; },
    setThinkingLevel(level) { calls.push(`thinking:${level}`); },
  });
  try {
    await f.request({ kind: "set-model", provider: "p", model: "outside", thinking: "xhigh" });
    assert.deepEqual(calls, ["thinking:xhigh"]);
    hijack = true;
    await assert.rejects(f.request({ kind: "set-model", provider: "p", model: "b", thinking: "high" }), /Delivery not confirmed/);
    assert.deepEqual(calls.slice(1), ["model:b"], "no effort applied to another model");
  } finally { await f.close(); }
});

test("tool lines travel only on a read that asks for them, fit the page and frame at their bounds, and never carry output", async () => {
  const at = "2026-11-28T18:00:00.000Z";
  // Escaping doubles the size of a quote: the worst case for the page and frame bounds.
  const long = "\"".repeat(400);
  const calls = Array.from({ length: 41 }, (_, index) => ({ type: "toolCall", id: `c${index}`, name: `mcp__srv__${"\"".repeat(60)}`, arguments: { command: long } }));
  const branch: unknown[] = Array.from({ length: 20 }, (_, index) => ({ type: "message", id: `a${index}`, timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "\"".repeat(300) }, ...calls.map((c) => ({ ...c, id: `${c.id}-${index}` }))] } }));
  branch.push({ type: "message", id: "r1", timestamp: at, message: { role: "toolResult", toolName: "bash", toolCallId: "c0-19", content: [{ type: "text", text: "SENTINEL-RESULT" }], details: { stdout: "SENTINEL-RESULT" } } });
  const f = await fixture({ getBranch: () => branch, cwd: "/repo", toolSoFar: (id) => id === "o1" ? { at: 5 } : undefined });
  type Item = { id: string; tools?: { tool: string; detail?: string }[]; moreTools?: number };
  type Read = { branchId: string; revision: string; unchanged?: true; items?: Item[]; before?: string };
  try {
    const plain = await f.request({ kind: "read", limit: 20 }) as Read;
    assert.equal(JSON.stringify(plain).includes("\"tools\""), false, "a read without the flag is today's page");
    const page = await f.request({ kind: "read", limit: 20, tools: true }) as Read;
    assert.ok(page.items!.length > 0);
    // Past thirty the calls go on in an item of their own, so each keeps its line.
    assert.deepEqual(page.items!.slice(-2).map((item) => [item.tools!.length, item.moreTools]), [[30, undefined], [11, undefined]]);
    const json = JSON.stringify(page);
    assert.ok(Buffer.byteLength(json) <= 240 * 1024 + 1024, "the page stays inside its bound");
    assert.equal(json.includes("SENTINEL-RESULT"), false);
    // A tool-only change answers a held since with a new page.
    const since = `${page.branchId}:${page.revision}`;
    assert.deepEqual(await f.request({ kind: "read", limit: 20, tools: true, since }), { branchId: page.branchId, revision: page.revision, unchanged: true });
    (branch[19] as { message: { content: unknown[] } }).message.content.push({ type: "toolCall", id: "late", name: "read", arguments: { path: "/repo/late.ts" } });
    const changed = await f.request({ kind: "read", limit: 20, tools: true, since }) as Read;
    assert.equal(changed.unchanged, undefined);
    assert.equal(changed.items!.at(-1)!.tools!.length, 12);
    assert.equal(parseInteractionRequest({ ...f.server.target, version: 1, id: "r", kind: "read", tools: false }), undefined);
    // A tool named like an Object property is still a plain name.
    branch.splice(0, branch.length, { type: "message", id: "odd", timestamp: at, message: { role: "assistant", content: [{ type: "toolCall", id: "o1", name: "constructor", arguments: {} }] } });
    const odd = await f.request({ kind: "read", limit: 20, tools: true }) as Read;
    assert.deepEqual(odd.items!.at(-1)!.tools, [{ tool: "constructor", call: "odd:0", pending: true, at: 5 }]);
    // Its start is the same at every read, so a poll while it runs stays small.
    assert.equal((await f.request({ kind: "read", limit: 20, tools: true, since: `${odd.branchId}:${odd.revision}` }) as Read).unchanged, true);
  } finally { await f.close(); }
});

test("the read check accepts tool lines and pages without them, and refuses wrong shapes", async () => {
  const dir = await mkdtemp("/tmp/hc14.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const path = interactionSocketPath("managed", env);
  await import("node:fs/promises").then((fs) => fs.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true }));
  let answer: unknown;
  const { createServer } = await import("node:net");
  const server = createServer((socket) => socket.once("data", (chunk) => {
    const request = JSON.parse(chunk.toString()) as { id: string };
    socket.end(JSON.stringify({ version: 1, id: request.id, managedId: "managed", piSessionId: "pi", instanceId: "inst", ok: true, result: answer }) + "\n");
  }));
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const read = (items: unknown[]) => { answer = { branchId: "b", revision: "r", items }; return requestSessionInteraction({ version: 1, id: "r", managedId: "managed", piSessionId: "pi", instanceId: "inst", kind: "read", tools: true }, env); };
  const note = { id: "a", role: "assistant", text: "", interim: true };
  try {
    await read([{ ...note, tools: [{ tool: "bash", detail: "npm test", pending: true, at: 1 }, { tool: "read" }], moreTools: 3 }]);
    await read([{ id: "a", role: "assistant", text: "older bridge" }]);
    // Tool lines never answer a read that did not ask for them.
    answer = { branchId: "b", revision: "r", items: [{ ...note, tools: [{ tool: "bash" }] }] };
    await assert.rejects(requestSessionInteraction({ version: 1, id: "r", managedId: "managed", piSessionId: "pi", instanceId: "inst", kind: "read" }, env), /Invalid interaction response/);
    for (const bad of [
      { tools: "bash" }, { tools: [{ detail: "x" }] }, { tools: [{ tool: "" }] }, { tools: [{ tool: "x".repeat(41) }] },
      { tools: [{ tool: "bash", detail: "x".repeat(101) }] }, { tools: Array.from({ length: 31 }, () => ({ tool: "bash" })) },
      { tools: [{ tool: "bash", call: "../x" }] }, { tools: [{ tool: "bash", ms: -1 }] }, { tools: [{ tool: "bash", pending: true, at: "1" }] }, { tools: [{ tool: "bash", failed: "yes" }] },
      { moreTools: 0 }, { moreTools: 1.5 }, { moreTools: "2" },
    ]) await assert.rejects(read([{ ...note, ...bad }]), /Invalid interaction response/, JSON.stringify(bad).slice(0, 60));
  } finally { await new Promise((resolve) => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});

test("an earlier entry changed in place while the leaf stays is read, not answered unchanged", async () => {
  // Pi stores message objects by reference and lets extensions and tools change them after the append, without a
  // new leaf entry, so a read must project the branch it is given.
  const at = "2026-11-28T18:00:00.000Z";
  const note = { role: "assistant", content: [{ type: "text", text: "first note" }] };
  const branch: unknown[] = [
    { type: "message", id: "a1", timestamp: at, message: note },
    { type: "message", id: "r1", timestamp: at, message: { role: "toolResult", toolName: "bash", toolCallId: "c1", content: [] } },
  ];
  const f = await fixture({ getBranch: () => branch });
  type Read = { branchId: string; revision: string; unchanged?: true; items?: { text: string }[] };
  try {
    const page = await f.request({ kind: "read", limit: 20 }) as Read;
    note.content[0]!.text = "edited note";
    const after = await f.request({ kind: "read", limit: 20, since: `${page.branchId}:${page.revision}` }) as Read;
    assert.equal(after.unchanged, undefined);
    assert.equal(after.items![0]!.text, "edited note");
  } finally { await f.close(); }
});

test("state carries your latest prompt on the live branch as one bounded line, before any reply and never a draft", async () => {
  const at = "2026-12-23T10:00:00.000Z";
  const message = (id: string, role: string, content: unknown) => ({ type: "message", id, timestamp: at, message: { role, content } });
  const skill = '<skill name="review" location="/s/review/SKILL.md">\nSECRET skill body\n</skill>';
  let branch: unknown[] = [message("u1", "user", "Older prompt"), message("a1", "assistant", [{ type: "text", text: "Older answer" }]),
    message("u2", "user", [{ type: "text", text: `${skill}\n\nfocus on   tests` }])];
  let draft = "a draft in the Pi editor";
  const f = await fixture({ getBranch: () => branch, getEditorText: () => draft });
  try {
    const state = () => f.request({ kind: "state" }) as Promise<SessionInteractionState>;
    // A fresh prompt before the agent's first reply: the prompt shows, the old answer does not.
    let read = await state();
    assert.equal(read.lastPrompt, "/review focus on tests");
    assert.equal(read.lastMessage, undefined);
    assert.equal(JSON.stringify(read).includes("SECRET"), false);
    assert.equal(JSON.stringify(read).includes(draft), false);
    // Tool results, shell output and extension messages are not prompts.
    branch = [...branch, message("a2", "assistant", [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }]),
      message("r1", "toolResult", [{ type: "text", text: "output" }]), message("x1", "bashExecution", "npm test"), { type: "custom_message", id: "c1", content: "extension note" }];
    assert.equal((await state()).lastPrompt, "/review focus on tests");
    // Another branch is read whole: its own latest prompt, never the one it left.
    f.server.branchChanged();
    branch = [message("u1", "user", "Older prompt")];
    assert.equal((await state()).lastPrompt, "Older prompt");
    // Markup that cannot be read safely gives no line rather than an older prompt.
    branch = [...branch, message("u3", "user", '<skill name="x" location="/s">\nSECRET never closed')];
    read = await state();
    assert.equal(read.lastPrompt, undefined);
    assert.equal(JSON.stringify(read).includes("SECRET"), false);
    branch = [];
    draft = "";
    assert.equal("lastPrompt" in await state(), false);
    // Another session's state is refused, prompt and all.
    await assert.rejects(requestSessionInteraction({ ...f.server.target, piSessionId: "other", version: 1, id: "wrong", kind: "state" }, f.env), /unavailable/i);
  } finally { await f.close(); }
});

test("a subagent's bridge sends no prompt line", async () => {
  const branch = [{ type: "message", id: "u1", timestamp: "2026-12-23T10:00:00.000Z", message: { role: "user", content: "Parent task text" } }];
  const f = await fixture({ getBranch: () => branch, subagent: true });
  try {
    assert.equal("lastPrompt" in (await f.request({ kind: "state" }) as SessionInteractionState), false);
    branch.push({ type: "message", id: "a1", timestamp: "2026-12-23T10:01:00.000Z", message: { role: "assistant", content: "Mapped." } });
    const { lastMessage, lastMessageAt, turn } = await f.request({ kind: "state" }) as SessionInteractionState;
    assert.deepEqual([lastMessage, lastMessageAt, turn?.messages], ["Mapped.", Date.parse("2026-12-23T10:01:00.000Z"), 1]);
  } finally { await f.close(); }
});

test("live text: both reads carry the message being written, and stop once the branch holds it", async () => {
  const at = "2026-12-25T10:00:00.000Z";
  const entry = (id: string, message: Record<string, unknown>) => ({ type: "message", id, timestamp: at, message });
  const branch: unknown[] = [entry("u1", { role: "user", content: "go" }), entry("a1", { role: "assistant", timestamp: 1, content: [{ type: "text", text: "Earlier note" }, { type: "toolCall", id: "t1", name: "bash", arguments: {} }] })];
  let writing: unknown;
  const message = (timestamp: number, ...content: unknown[]) => { writing = { role: "assistant", timestamp, stopReason: "pending", content }; };
  const text = (value: string) => ({ type: "text", text: value });
  const thinking = { type: "thinking", thinking: "SECRET thought" };
  const f = await fixture({ getBranch: () => branch, writing: () => writing, isIdle: () => false });
  type Read = { branchId: string; revision: string; unchanged?: true; live?: { at: number; text: string; truncated?: true }; items?: { id: string; text: string; started?: number }[] };
  const read = (extra: Record<string, unknown> = {}) => f.request({ kind: "read", limit: 20, tools: true, live: true, ...extra }) as Promise<Read>;
  const state = (extra: Record<string, unknown> = { live: true }) => f.request({ kind: "state", ...extra }) as Promise<SessionInteractionState>;
  try {
    const first = await read();
    const since = `${first.branchId}:${first.revision}`;
    assert.equal(first.live, undefined);
    assert.equal(first.items![1]!.started, 1);

    message(2, thinking);
    assert.equal((await read({ since })).live, undefined, "thinking alone shows nothing");
    assert.equal((await state()).lastMessage, "Earlier note");

    message(2, thinking, text("Hel"));
    assert.deepEqual(await read({ since }), { branchId: first.branchId, revision: first.revision, unchanged: true, live: { at: 2, text: "Hel" } });
    message(2, thinking, text("Hello \u001b[31mthere"));
    assert.deepEqual((await read()).live, { at: 2, text: "Hello there" }, "it grows, and terminal commands never travel");
    const now = await state();
    assert.deepEqual([now.lastMessage, now.writing], ["Hello there", true]);
    // A reader that did not ask, such as an older Hub process, gets the answer it knows.
    assert.deepEqual(await f.request({ kind: "read", limit: 20, tools: true, since: `${first.branchId}:${(await read({ live: undefined }) as Read).revision}` }), { branchId: first.branchId, revision: (await read({ live: undefined }) as Read).revision, unchanged: true });
    assert.deepEqual([(await state({})).lastMessage, (await state({})).writing], ["Earlier note", undefined]);
    assert.equal((await read({ before: "a1", since: undefined })).live, undefined, "an older page has none");

    // A tool call: the text before it stays, its arguments never show, and text after it is the newest part.
    const call = { type: "toolCall", id: "t2", name: "bash", arguments: { command: "SECRET command" } };
    message(2, thinking, text("Hello there"), call);
    assert.equal((await read()).live!.text, "Hello there");
    message(2, thinking, text("Hello there"), call, text("And more"));
    assert.equal((await read()).live!.text, "And more");
    const counted = await state();
    assert.equal(counted.lastMessage, "And more", "the newest part, as the conversation shows it");
    assert.deepEqual([counted.lastMessageAt, counted.turn], [2, { branchId: first.branchId, user: "u1", messages: 2 }], "the text being written counts once and has no entry yet");
    assert.equal(JSON.stringify([await read(), await state()]).includes("SECRET"), false);

    // Written but not in the branch yet: still live, so no read finds neither. Then the recorded items name it.
    branch.push(entry("a2", writing as Record<string, unknown>));
    (writing as { stopReason: string }).stopReason = "aborted";
    const done = await read({ since });
    assert.equal(done.live, undefined);
    assert.deepEqual(done.items!.slice(2).map((item) => [item.id, item.text, item.started]), [["a2", "Hello there", 2], ["a2:t1", "And more", 2]]);
    const recorded = await state();
    assert.equal(recorded.writing, undefined);
    assert.deepEqual([recorded.lastMessageAt, recorded.turn], [Date.parse(at), { branchId: first.branchId, user: "u1", messages: 3, latest: "a2:t1" }]);
  } finally { await f.close(); }
});

test("a live state read says that the model is thinking, for a subagent too, and never what it thinks", async () => {
  const writing = { role: "assistant", timestamp: 2, content: [{ type: "thinking", thinking: "SECRET thought" }] };
  for (const subagent of [false, true]) {
    let thinking = true;
    const f = await fixture({ writing: () => writing, thinking: () => thinking, isIdle: () => false, ...(subagent ? { subagent } : {}) });
    try {
      const live = await f.request({ kind: "state", live: true }) as SessionInteractionState;
      assert.equal(live.thinking, true);
      assert.equal(JSON.stringify(live).includes("SECRET"), false);
      assert.equal("thinking" in (await f.request({ kind: "state" })), false, "only for a reader that asked for live facts");
      assert.equal("thinking" in (await f.request({ kind: "read", limit: 20, live: true })), false, "a conversation read stays as it was");
      thinking = false;
      assert.equal("thinking" in (await f.request({ kind: "state", live: true })), false);
    } finally { await f.close(); }
  }
});

test("live text fits what the frame has left, and says when it was cut", async () => {
  const at = "2026-12-25T10:00:00.000Z";
  let branch: unknown[] = [];
  let writing: unknown = { role: "assistant", timestamp: 5, content: [{ type: "text", text: "\"界\n".repeat(60_000) }] };
  const f = await fixture({ getBranch: () => branch, writing: () => writing });
  type Read = { items: { text: string }[]; live?: { text: string; truncated?: true } };
  try {
    const alone = await f.request({ kind: "read", limit: 20, live: true }) as Read;
    assert.equal(alone.live!.truncated, true);
    assert.ok(Buffer.byteLength(alone.live!.text) > 30_000 && Buffer.byteLength(alone.live!.text) <= 64 * 1024);
    // A page near its own cap leaves little: it comes whole, and the live text takes the rest or gives way.
    for (const last of [40_000, 60_000]) {
      branch = [60_000, 60_000, 60_000, last].map((size, index) => ({ type: "message", id: `m${index}`, timestamp: at, message: { role: "assistant", timestamp: index, content: "x".repeat(size) } }));
      const full = await f.request({ kind: "read", limit: 20, live: true }) as Read;
      assert.equal(full.items.length, 4);
      assert.ok(Buffer.byteLength(JSON.stringify({ version: 1, id: "x".repeat(36), ...f.server.target, ok: true, result: full })) + 1 <= INTERACTION_BYTE_CAP);
      assert.equal(full.live?.truncated, true);
    }
    writing = { role: "assistant", timestamp: 5, content: [{ type: "text", text: "y".repeat(LAST_MESSAGE_CHARS * 2) }] };
    assert.equal([...(await f.request({ kind: "state", live: true }) as SessionInteractionState).lastMessage!].length, LAST_MESSAGE_CHARS + 1);
  } finally { await f.close(); }
});

test("only a helper's bridge tells its whole task, without the contract its producer adds", async () => {
  const task = "Review the address diff.\n\n- only high-impact problems\n\nContext:\nsee the plan";
  const contract = "\n\nContext:\n- Parent session id: p\n- Child session id: c\n\nOutput:\n- Direct answer.\n";
  const sent = `<file name="/jobs/c/task.md">\nTask: ${task}${contract}\n</file>\n`;
  assert.equal(helperTask(sent), task);
  assert.equal(helperTask("Task: typed by hand"), "Task: typed by hand", "another shape stays as it is");
  assert.equal([...helperTask("x".repeat(20_000))!].length, HELPER_TASK_CHARS + 1);
  const branch = [{ type: "message", id: "1", message: { role: "user", content: [{ type: "text", text: sent }] } }, { type: "message", id: "2", message: { role: "user", content: "Now the tests" } }];
  for (const subagent of [true, false]) {
    const f = await fixture({ getBranch: () => branch, subagent });
    try { assert.equal((await f.request({ kind: "state" }) as SessionInteractionState).task, subagent ? task : undefined); } finally { await f.close(); }
  }
});

test("state carries the messages waiting in Pi's queue, bounded, one line each; not from an older extension", async () => {
  let waiting = [{ text: "Then update\n the  docs", delivery: "steer" as const, images: 0 }, { text: "/skill:review the card", delivery: "followUp" as const, images: 2 }];
  const f = await fixture({ queued: () => waiting });
  const state = async () => (await f.request({ kind: "state" }) as SessionInteractionState).queued;
  try {
    assert.deepEqual(await state(), { messages: [{ text: "Then update the docs", delivery: "steer" }, { text: "/review the card", delivery: "followUp", images: 2 }] });
    waiting = Array.from({ length: 11 }, (_, index) => ({ text: `${index} ${"é".repeat(400)}`, delivery: "followUp" as const, images: 0 }));
    const many = (await state())!;
    assert.deepEqual([many.messages.length, many.more, [...many.messages[0]!.text].length], [8, 3, 161]);
    // An expanded body never shows; it is only counted.
    waiting = [{ text: '<skill name="x" location="/s">\nSECRET never closed', delivery: "steer", images: 0 }];
    assert.deepEqual(await state(), { messages: [], more: 1 });
    waiting = [];
    assert.deepEqual(await state(), { messages: [] }, "known to be empty");
  } finally { await f.close(); }
  const other = await fixture();
  try { assert.equal("queued" in (await other.request({ kind: "state" }) as SessionInteractionState), false); } finally { await other.close(); }
});

test("state carries the running call's text and the last event for the page, not from a subagent or an older extension", async () => {
  const call = { at: 5, text: "set -e\nnpm test" };
  for (const [overrides, expected] of [[{ runningCall: () => call, eventAt: () => 9 }, [call, 9]], [{ runningCall: () => undefined, eventAt: () => undefined }, [undefined, undefined]],
    [{ runningCall: () => call, eventAt: () => 9, subagent: true }, [undefined, undefined]], [{}, [undefined, undefined]]] as const) {
    const f = await fixture(overrides);
    try { const state = await f.request({ kind: "state" }) as SessionInteractionState; assert.deepEqual([state.call, state.eventAt], expected); } finally { await f.close(); }
  }
});

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
test("a message sent to a working agent is held, and can be read, edited, moved, deleted and brought back until Pi takes it", async () => {
  let idle = false, manual = false;
  const passed: string[] = [];
  const held = heldMessages({ hasPending: () => false, takesAll: () => true, send: ({ text }) => { passed.push(text); }, toEditor() {} });
  const run = new AbortController();
  const sent: unknown[] = [];
  const f = await fixture({ held, isIdle: () => idle, compacting: () => manual, sendUserMessage: (text) => { sent.push(text); }, listModels: () => ({ current: { provider: "p", id: "m", input: ["image"] }, models: [] }),
    queued: () => held.list().map(({ id, text, delivery, images }) => ({ id, text, delivery, images: images.length })) });
  try {
    // Between two polls Pi takes it at once: no id, so no key.
    assert.deepEqual(await f.request({ kind: "send-message", text: "at once", delivery: "steer" }), { accepted: true });
    assert.deepEqual(sent, ["at once"]);
    held.requested(run.signal);
    const long = "\"\n".repeat(40_000);
    const { message: a } = await f.request({ kind: "send-message", text: long, delivery: "steer" }, "once") as { message: string };
    assert.deepEqual(await f.request({ kind: "send-message", text: long, delivery: "steer" }, "once"), { accepted: true, message: a }, "one request, one message");
    const { message: b } = await f.request({ kind: "send-images", text: "look", delivery: "followUp", images: [{ mimeType: "image/png", data: PNG }] }) as { message: string };
    assert.deepEqual((await f.request({ kind: "state" }) as SessionInteractionState).queued?.messages.map(({ id, images }) => [id, images]), [[a, undefined], [b, 1]]);
    assert.deepEqual(await f.request({ kind: "read-queued", message: a }), { text: long }, "whole");
    await f.request({ kind: "change-queued", message: b, change: "edit", text: "look here" });
    for (const [text, why] of [["/compact", /slash command/], ["x".repeat(65 * 1024), /64 KiB/]] as const) await assert.rejects(f.request({ kind: "change-queued", message: b, change: "edit", text }), why, "a caption keeps its rules");
    await f.request({ kind: "change-queued", message: b, change: "move", delivery: "steer" });
    assert.deepEqual(held.list().map(({ text, delivery, images }) => [text, delivery, images.length]).at(-1), ["look here", "steer", 1]);
    assert.deepEqual(await f.request({ kind: "change-queued", message: a, change: "delete" }), { accepted: true, text: long });
    await assert.rejects(f.request({ kind: "change-queued", message: a, change: "edit", text: "x" }), /^Error: This message was deleted$/);
    manual = true;
    await assert.rejects(f.request({ kind: "change-queued", message: a, change: "restore" }), /already finished/);
    manual = false;
    await f.request({ kind: "change-queued", message: a, change: "restore" });
    assert.equal(held.list().length, 2);
    await f.request({ kind: "change-queued", message: a, change: "delete" });
    await held.runEnded();
    assert.deepEqual(passed, ["look here"]);
    for (const change of [{ change: "edit", text: "late" }, { change: "move", delivery: "followUp" }, { change: "delete" }]) await assert.rejects(f.request({ kind: "change-queued", message: b, ...change }), /^Error: Already sent to the agent$/);
    idle = true;
    await assert.rejects(f.request({ kind: "change-queued", message: a, change: "restore" }), /already finished/, "an Undo never starts a run");
    assert.deepEqual([passed, sent], [["look here"], ["at once"]]);
    for (const bad of [{ change: "edit" }, { change: "edit", text: " " }, { change: "move" }, { change: "other" }, {}]) assert.equal(parseInteractionRequest({ ...f.server.target, version: 1, id: "x", kind: "change-queued", message: a, ...bad }), undefined);
  } finally { await f.close(); }
});

test("a state whose waiting messages are malformed or past their bounds is refused", async () => {
  const dir = await mkdtemp("/tmp/hcq.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const target = { managedId: "managed", piSessionId: "pi", instanceId: "i" };
  let queued: unknown;
  const path = interactionSocketPath("managed", env);
  await mkdir(dirname(path), { recursive: true });
  const server = createServer((socket) => socket.once("data", (data) => {
    const { id } = JSON.parse(String(data));
    socket.end(`${JSON.stringify({ version: 1, id, ...target, ok: true, result: { questionProtocol: true, pending: [], queued } })}\n`);
  }));
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const read = () => requestSessionInteraction({ ...target, version: 1, id: crypto.randomUUID(), kind: "state" }, env);
  const one = { text: "x", delivery: "steer" };
  try {
    for (const good of [undefined, { messages: [] }, { messages: [one, { ...one, images: 2 }], more: 1 }]) { queued = good; await read(); }
    for (const bad of [null, [], {}, { messages: "x" }, { messages: Array(9).fill(one) }, { messages: [], more: 0 }, { messages: [], more: 1.5 }, { messages: [{ ...one, delivery: "send" }] },
      { messages: [{ ...one, text: "" }] }, { messages: [{ ...one, text: "x".repeat(162) }] }, { messages: [{ ...one, images: 0 }] }, { messages: ["x"] }]) {
      queued = bad;
      await assert.rejects(read(), /Invalid interaction response/, JSON.stringify(bad).slice(0, 60));
    }
  } finally { await new Promise((resolve) => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
