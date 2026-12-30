import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { brotliDecompressSync, createBrotliDecompress, createGunzip, gunzipSync } from "node:zlib";
import { join } from "node:path";
import { createWebServer, expectedOrigin, type WebServerDeps } from "../src/web/server.js";
import { buildDashboardCommands } from "../src/tui/dashboard-commands.js";
import type { ConversationItem, LiveText } from "../src/core/conversation.js";
import { DELIVERY_UNCONFIRMED, IMAGE_REPLY_TYPE, type MoveResult, type ReturnedMessages, type SessionInteractionState } from "../src/core/session-interaction.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import type { RegistryChange, RemovedHelpers, SessionUndo } from "../src/core/session-undo.js";
import type { UsageData } from "../src/core/usage.js";
import { FolderError } from "../src/core/folders.js";
import { managedSession } from "./helpers.js";

function asking(overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return managedSession("ask", { title: "Ask", status: "waiting", piSessionId: "pi-1", interaction: { version: 1, instanceId: "inst-1" },
    context: { version: 1, updatedAt: 10, attention: { requestId: "req-1", kind: "question", text: "Which one?" } }, ...overrides });
}

const STATE: SessionInteractionState = {
  answerChannel: "rpiv-events", questionProtocol: true, messageDelivery: "idle", lastMessage: "Tests pass.", lastPrompt: "Post the writers",
  pending: [{ toolCallId: "call-1", params: { questions: [{ question: "Context first. Which one?", header: "Pick", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }] }] } }],
};

interface Harness {
  checkedOutBranch?: WebServerDeps["checkedOutBranch"];
  held?: string;
  base: string;
  origin: string;
  calls: string[];
  sessions: RuntimeSession[];
  staticDir: string;
  fail?: Error;
  identifyFail?: Error;
  /** Runs once a bridge has said who it is. */
  identified?: () => void;
  state?: SessionInteractionState;
  stateFail?: Error;
  shortcuts?: { key: string; send: string; label?: string }[];
  usage?: UsageData;
  theme?: { css: string; key: string };
  /** What the lifecycle and group writes resolve with, for undo. */
  change?: RegistryChange;
  forkResult?: { id: string; note?: string };
  /** The message fork engine's answers; absent, the server has no such dependency. */
  messageFork?: WebServerDeps["messageFork"];
  messageEdit?: WebServerDeps["messageEdit"];
  /** The items every conversation read returns, instead of the defaults. */
  items?: ConversationItem[];
  undone: (SessionUndo | RemovedHelpers)[];
  /** What an undo could not bring back. */
  undoNote?: string;
  returned?: ReturnedMessages;
  marks?: { projectColors: boolean; modelIcons: boolean };
  /** A start waits for this before it answers. */
  starting?: Promise<void>;
  publish(): void;
  post(path: string, body: unknown, headers?: Record<string, string>): Promise<Response>;
}

async function withServer(fn: (h: Harness) => Promise<void>, sessions: RuntimeSession[] = [asking()], clock: () => number = () => 1_000, push?: WebServerDeps["push"]): Promise<void> {
  const staticDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-web-"));
  await writeFile(join(staticDir, "index.html"), "<!doctype html><title>Hub</title>");
  const h = { calls: [] as string[], sessions, staticDir, undone: [] } as unknown as Harness;
  const deps: WebServerDeps = {
    staticDir,
    sessions: () => h.sessions,
    now: clock,
    loadState: async () => { if (h.stateFail) throw h.stateFail; return h.state ?? STATE; },
    async loadConversation(target, options) {
      h.calls.push(`read:${target.instanceId}:${JSON.stringify(options ?? {})}`);
      if (h.fail) throw h.fail;
      if (h.items) return { branchId: "b", revision: "r", items: h.items };
      const { live, unchanged } = h as unknown as { live?: LiveText; unchanged?: boolean };
      if (options && "since" in options && unchanged) return { branchId: "b", revision: "r", unchanged: true as const, ...(live ? { live } : {}) };
      if (live) return { branchId: "b", revision: "r", items: [], live };
      return options && "before" in options
        ? { branchId: "b", revision: "r", items: [{ id: "0", role: "user", text: "Earlier" }] }
        : { branchId: "b", revision: "r", before: "1", items: [{ id: "1", role: "assistant", text: "Hello", toolCallId: "x", at: 1_700_000_000_000 }, { id: "2", role: "user", text: "Long", truncated: true },
          // The route copies a tool line's name and short argument only.
          { id: "3", role: "assistant", text: "", interim: true, tools: [{ tool: "bash", detail: "npm test", output: "SECRET" } as never, { tool: "read" }], moreTools: 4 }] };
    },
    async submitAnswer(target, toolCallId, answers) {
      h.calls.push(`answer:${target.instanceId}:${toolCallId}:${JSON.stringify(answers)}`);
      if (h.fail) throw h.fail;
    },
    async sendMessage(target, text, delivery, _images, branchId) {
      h.calls.push(`send:${target.instanceId}:${delivery}:${text}${branchId ? `:on ${branchId}` : ""}`);
      if (h.fail) throw h.fail;
      return { accepted: true, ...(h.held ? { message: h.held } : {}) };
    },
    async acknowledge(id, requestId, dismiss, expected) { h.calls.push(`ack:${id}:${requestId}:${dismiss}:${expected.piSessionId}`); return h.change; },
    async touch(id) { h.calls.push(`touch:${id}`); },
    async open(id, expected) { h.calls.push(`open:${id}:${expected.piSessionId}`); },
    get shortcuts() { return h.shortcuts ?? [{ key: "c", send: "/skill:commit", label: "Commit" }]; },
    async runShortcut(target, key, send) { h.calls.push(`shortcut:${target.instanceId}:${key}:${send}`); if (h.fail) throw h.fail; },
    async stop(target) { h.calls.push(`stop:${target.instanceId}`); if (h.fail) throw h.fail; return { accepted: true, ...(h.returned ? { returned: h.returned } : {}) }; },
    async readQueued() { if (h.fail) throw h.fail; return "whole"; },
    async changeQueued(target, _message, change) { h.calls.push(`queued:${target.instanceId}:${change.change}`); if (h.fail) throw h.fail; return { accepted: true, ...(change.change === "delete" ? { text: "whole" } : {}) }; },
    async takeBack(target, token, claim) { h.calls.push(`take-back:${target.instanceId}:${token}:${claim}`); if (h.fail) throw h.fail; return { accepted: true, text: "later" }; },
    async loadModels(target) {
      h.calls.push(`models:${target.instanceId}`);
      return { current: { provider: "anthropic", id: "opus" }, thinking: "high", models: Array.from({ length: 60 }, (_, index) => ({ provider: "anthropic", id: index ? `m${index}` : "opus", levels: ["off", "high"] })) };
    },
    async identify(managedId) {
      h.calls.push(`identify:${managedId}`);
      if (h.identifyFail) throw h.identifyFail;
      h.identified?.();
      return { piSessionId: `pi-${managedId}`, instanceId: `inst-${managedId}` };
    },
    keepHelperTask(id, task) { h.calls.push(`task:${id}`); h.sessions = h.sessions.map((row) => row.id === id ? { ...row, task } : row); },
    async setModel(target, choice) { h.calls.push(`model:${target.instanceId}:${choice.provider}/${choice.model}:${choice.thinking}`); if (h.fail) throw h.fail; },
    async resume(id, expected) { h.calls.push(`resume:${id}:${expected.piSessionId}`); if (h.fail) throw h.fail; },
    async restart(id, mode, expected) { h.calls.push(`restart:${id}:${mode}:${expected.piSessionId}`); if (h.fail) throw h.fail; },
    async fork(id, input, expected) { h.calls.push(`fork:${id}:${JSON.stringify(input)}:${expected.piSessionId}`); if (h.fail) throw h.fail; return h.forkResult ?? { id: "forked" }; },
    get messageFork() { return h.messageFork; },
    get messageEdit() { return h.messageEdit; },
    get checkedOutBranch() { return h.checkedOutBranch; },
    async rename(id, title, expected) { h.calls.push(`rename:${id}:${title}:${expected.piSessionId}`); if (h.fail) throw h.fail; },
    async moveGroup(id, group, expected) { h.calls.push(`group:${id}:${group}:${expected.piSessionId}`); if (h.fail) throw h.fail; return h.change; },
    async deleteSession(id, title, expected) { h.calls.push(`delete:${id}:${title}:${expected.piSessionId}`); if (h.fail) throw h.fail; },
    async undo(take) { const undo = take(); h.calls.push(`undo:${undo.label}`); if (h.fail) throw h.fail; h.undone.push(undo); return h.undoNote; },
    async removeHelpers(endings) { h.calls.push(`remove:${endings.map(({ id, at }) => `${id}@${at}`).join()}`); if (h.fail) throw h.fail; return [...endings]; },
    newSession: {
      options: async () => ({
        repos: ["/tmp/repo-a", "/tmp/repo-b"], groups: ["default", "ui"], worktree: false, missing: ["/tmp/gone"],
        favorites: [{ id: "f1", name: "hub", cwds: ["/tmp/repo-b", "/tmp/fav-only"], workspaceInstructions: "SECRET" }, { id: "f2", name: "old", cwds: ["/tmp/repo-a", "/tmp/gone"] }],
      }),
      async folders(path) {
        h.calls.push(`folders:${path}`);
        if (h.fail) throw h.fail;
        return { path: "/tmp", shown: "/tmp", name: "tmp", parent: "/", repo: false, folders: [{ name: "a", repo: true }], more: 0 };
      },
      async create(input) {
        h.calls.push(`create:${JSON.stringify(input)}`);
        await h.starting;
        if (h.fail) throw h.fail;
        return `new-${h.calls.length}`;
      },
      async saveFavorite(name, cwds, instructions) {
        h.calls.push(`favorite:${name}:${cwds.join(",")}:${instructions}`);
        if (h.fail) throw h.fail;
        return { id: "f3", name, cwds, ...(instructions ? { workspaceInstructions: instructions } : {}) };
      },
    },
    lifecycle: {
      async archive(id, closure, expected) { h.calls.push(`archive:${id}:${closure}:${expected.piSessionId}:${expected.section}`); if (h.fail) throw h.fail; return h.change; },
      async backlog(id, expected) { h.calls.push(`backlog:${id}:${expected.piSessionId}:${expected.section}`); if (h.fail) throw h.fail; return h.change; },
      async restore(id, expected) { h.calls.push(`restore:${id}:${expected.piSessionId}:${expected.bucket}:${expected.closure}`); if (h.fail) throw h.fail; return h.change; },
    },
    usage: () => h.usage,
    theme: () => h.theme ?? { css: "", key: "none" },
    marks: () => h.marks ?? { projectColors: true, modelIcons: false },
    projectSlot: () => 3,
    themes: {
      choices: async () => ({ themes: [{ name: "dark" }, { name: "nord", marks: ["#111111"] }], setting: "nord", syncPi: true, pair: { lightTheme: "dark", darkTheme: "dark" }, projectColors: true, modelIcons: false }),
      async preview(setting) { h.calls.push(`preview:${setting}`); return setting === "nord" ? { css: ":root { --page: #111111; }" } : undefined; },
      async save({ setting, syncPi, ...marks }) {
        if (setting !== undefined) h.calls.push(`theme:${setting}:${syncPi}`);
        if (Object.keys(marks).length) h.calls.push(`marks:${JSON.stringify(marks)}`);
        if (h.fail) throw h.fail;
        h.theme = { css: "x", key: "t9" };
        return syncPi ? undefined : "a note";
      },
    },
    instanceId: "instance-1",
    ...(push ? { push } : {}),
  };
  const web = createWebServer(deps);
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const port = (web.server.address() as AddressInfo).port;
  h.base = `http://127.0.0.1:${port}`;
  h.origin = h.base;
  h.publish = () => web.publish();
  h.post = (path, body, headers = {}) => fetch(`${h.base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: h.origin, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
  });
  try { await fn(h); } finally { await web.close(); await rm(staticDir, { recursive: true, force: true }); }
}

const TARGET = { piSessionId: "pi-1", instanceId: "inst-1" };

test("expected origin accepts loopback over http and tailnet names over https only", () => {
  assert.equal(expectedOrigin("127.0.0.1:4747"), "http://127.0.0.1:4747");
  assert.equal(expectedOrigin("localhost:4747"), "http://localhost:4747");
  assert.equal(expectedOrigin("mac.tail1234.ts.net"), "https://mac.tail1234.ts.net");
  assert.equal(expectedOrigin("evil.example.com"), undefined);
  assert.equal(expectedOrigin("ts.net.evil.com"), undefined);
  assert.equal(expectedOrigin("127.0.0.1@evil.com"), undefined);
  assert.equal(expectedOrigin(undefined), undefined);
});

test("serves the page with a strict content security policy and rejects foreign hosts", async () => {
  await withServer(async (h) => {
    const page = await fetch(`${h.base}/`);
    assert.equal(page.status, 200);
    // frame-ancestors blocks another page from framing the inbox and steering taps onto its buttons.
    assert.equal(page.headers.get("content-security-policy"), "default-src 'self'; frame-ancestors 'none'");
    assert.match(await page.text(), /Hub/);
    assert.equal((await fetch(`${h.base}/../package.json`)).status, 404);
    // The page's own modules are served by name; nothing else in the directory is.
    for (const name of ["markdown.js", "chat.js"]) {
      await writeFile(join(h.staticDir, name), "export {};");
      const module = await fetch(`${h.base}/${name}`);
      assert.equal(module.status, 200, name);
      assert.match(module.headers.get("content-type") ?? "", /^text\/javascript/u);
    }
    // The transcript merge is shared with the dashboard and served compiled, not from the page folder.
    const shared = await fetch(`${h.base}/transcript.js`);
    assert.equal(shared.status, 200);
    assert.match(shared.headers.get("content-type") ?? "", /^text\/javascript/u);
    assert.match(await shared.text(), /export function acceptPage/u);
    const earlier = await fetch(`${h.base}/earlier.js`);
    assert.match(await earlier.text(), /export function messageTitle/u);
    // So is the prompt parser, which the bridge also uses for the overview's prompt line.
    const parser = await fetch(`${h.base}/prompt.js`);
    assert.equal(parser.status, 200);
    assert.match(await parser.text(), /export function splitPrompt/u);
    await writeFile(join(h.staticDir, "other.js"), "export {};");
    assert.equal((await fetch(`${h.base}/other.js`)).status, 404);
    // fetch() cannot forge Host; a rebinding browser sends the attacker's name here.
    const status = await new Promise<number>((done, fail) => {
      request(`${h.base}/`, { headers: { Host: "evil.example.com" } }, (res) => { res.resume(); done(res.statusCode ?? 0); }).on("error", fail).end();
    });
    assert.equal(status, 403);
  });
});

test("instance route names this process and refuses foreign hosts", async () => {
  await withServer(async (h) => {
    const response = await fetch(`${h.base}/api/instance`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { instanceId: "instance-1" });
    const status = await new Promise<number>((done, fail) => {
      request(`${h.base}/api/instance`, { headers: { Host: "evil.example.com" } }, (res) => { res.resume(); done(res.statusCode ?? 0); }).on("error", fail).end();
    });
    assert.equal(status, 403);
  });
});

test("event stream sends a snapshot on connect and again only after a change", async () => {
  await withServer(async (h) => {
    const response = await fetch(`${h.base}/api/events`);
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const next = async () => JSON.parse(/data: (.*)\n/u.exec(decoder.decode((await reader.read()).value))![1]!);
    const first = await next();
    assert.equal(first.requestCount, 1);
    assert.equal(first.tiers[0].sessions[0].attention.requestId, "req-1");
    h.publish();
    h.publish();
    h.sessions = [asking({ title: "Renamed" })];
    h.publish();
    const second = await next();
    assert.equal(second.tiers[0].sessions[0].title, "Renamed");
    await reader.cancel();
  });
});

test("the theme picker's routes list, preview without a write, and save only a well-formed choice", async () => {
  await withServer(async (h) => {
    assert.equal((await (await fetch(`${h.base}/api/themes`)).json() as { setting: string }).setting, "nord");
    const preview = await fetch(`${h.base}/theme-preview.css?theme=nord`);
    assert.deepEqual([preview.status, preview.headers.get("content-type"), preview.headers.get("cache-control")], [200, "text/css; charset=utf-8", "no-store"]);
    assert.equal((await fetch(`${h.base}/theme-preview.css?theme=other`)).status, 404);
    assert.equal((await fetch(`${h.base}/theme-preview.css`)).status, 404);
    h.calls.length = 0;
    for (const body of [{}, { theme: "nord" }, { theme: "", syncPi: true }, { theme: 4, syncPi: true }, { theme: "nord", syncPi: "yes" }, { theme: "nord", syncPi: true, path: "/x" }, { syncPi: true }, { modelIcons: "yes" }, { projectColors: true, theme: "nord" }, { projectColors: true, path: "/x" }]) assert.equal((await h.post("/api/theme", body)).status, 400, JSON.stringify(body));
    assert.equal((await h.post("/api/theme", { theme: "nord", syncPi: true }, { Origin: "https://evil.example" })).status, 403);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(await (await h.post("/api/theme", { theme: "nord", syncPi: true })).json(), { status: "accepted", look: "t9" });
    assert.deepEqual(await (await h.post("/api/theme", { theme: "nord/dark", syncPi: false })).json(), { status: "accepted", look: "t9", note: "a note" });
    h.calls.length = 0;
    assert.equal((await h.post("/api/theme", { projectColors: false })).status, 200);
    assert.equal((await h.post("/api/theme", { theme: "nord", syncPi: true, modelIcons: true })).status, 200);
    assert.deepEqual(h.calls, ['marks:{"projectColors":false}', "theme:nord:true", 'marks:{"modelIcons":true}']);
    h.fail = new Error("global settings: disk full, write timed out");
    const failed = await h.post("/api/theme", { theme: "nord", syncPi: true });
    assert.deepEqual([failed.status, await failed.json()], [409, { status: "rejected", error: "global settings: disk full, write timed out" }], "a refusal is certain, whatever its words");
  });
});

test("the snapshot carries the switches, and project tiles only while they are on and there is more than one project", async () => {
  await withServer(async (h) => {
    const first = async () => { const response = await fetch(`${h.base}/api/events`), reader = response.body!.getReader(); const text = new TextDecoder().decode((await reader.read()).value); await reader.cancel(); return JSON.parse(/data: (.*)\n/u.exec(text)![1]!); };
    h.sessions = [managedSession("a", { group: "one" }), managedSession("b", { group: "two" })] as typeof h.sessions;
    assert.deepEqual([(await first()).marks, (await first()).projects], [{ projectColors: true, modelIcons: false }, [["one", 3], ["two", 3]]]);
    h.marks = { projectColors: false, modelIcons: true };
    assert.deepEqual([(await first()).marks, (await first()).projects], [h.marks, undefined]);
    h.marks = { projectColors: true, modelIcons: false };
    h.sessions = h.sessions.slice(0, 1);
    assert.equal((await first()).projects, undefined);
  });
});

test("the theme sheet is served uncached and its key rides the snapshot, so a theme-only change publishes", async () => {
  await withServer(async (h) => {
    // Without a theme source the sheet is empty and the snapshot carries no key.
    const empty = await fetch(`${h.base}/theme.css`);
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get("content-type"), "text/css; charset=utf-8");
    assert.equal(empty.headers.get("cache-control"), "no-cache");
    assert.equal(await empty.text(), "");
    h.theme = { css: ":root { --page: #172016; }\n", key: "t1" };
    assert.equal(await (await fetch(`${h.base}/theme.css?v=t1`)).text(), ":root { --page: #172016; }\n");
    // A request for a sheet that is no longer current is refused, so it cannot land under the old key.
    const stale = await fetch(`${h.base}/theme.css?v=t0`);
    assert.equal(stale.status, 404);
    assert.equal(stale.headers.get("cache-control"), "no-store");
    const response = await fetch(`${h.base}/api/events`);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const next = async () => JSON.parse(/data: (.*)\n/u.exec(decoder.decode((await reader.read()).value))![1]!);
    assert.equal((await next()).look, "t1");
    h.publish();
    h.theme = { css: ":root { --page: #fafbef; }\n", key: "t2" };
    h.publish();
    assert.equal((await next()).look, "t2");
    await reader.cancel();
  });
});

test("workspace detail reads the live last message without opening, touching or fetching chat history", async () => {
  await withServer(async (h) => {
    const preview = await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any;
    assert.equal(preview.interaction.lastMessage, "Tests pass.");
    assert.equal(preview.interaction.lastPrompt, "Post the writers");
    assert.equal(preview.conversation, undefined);
    // A bridge that predates the prompt line sends none, and the detail has none.
    const { lastPrompt: _, ...older } = STATE;
    h.state = older;
    assert.equal("lastPrompt" in (await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction, false);
    assert.equal("queued" in preview.interaction, false);
    // The times, the count and the message before yours go to the page, on the preview's read only.
    const facts = { lastPromptAt: 5, lastMessageAt: 7, turn: { branchId: "b1", user: "u1", messages: 3, latest: "a3" } };
    h.state = { ...STATE, ...facts };
    const { lastPromptAt, lastMessageAt, turn } = (await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction;
    assert.deepEqual({ lastPromptAt, lastMessageAt, turn }, facts);
    const { lastMessage: __, ...answered } = STATE;
    h.state = { ...answered, previousMessage: { text: "Before.", at: 3 } };
    assert.deepEqual((await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction.previousMessage, { text: "Before.", at: 3 });
    // What waits in Pi's queue goes to the page.
    const queued = { messages: [{ text: "Then the docs", delivery: "followUp" as const }], more: 1 };
    h.state = { ...STATE, queued };
    assert.deepEqual((await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction.queued, queued);
    h.state = undefined;
    assert.equal(preview.session.attention.title, "Post writers updated to GPT-6.3 Astra");
    assert.equal(preview.session.evidence.kind, "file");
    assert.deepEqual(h.calls, []);
  }, [asking({ context: { version: 1, updatedAt: 20, attention: {
    kind: "ready", requestId: "r", text: "All 82 targeted tests passed.", title: "Post writers updated to GPT-6.3 Astra", artifact: "config/models.py",
  } } })]);
});

test("session detail returns formatted questions and the newest page of the conversation", async () => {
  await withServer(async (h) => {
    const body = await (await fetch(`${h.base}/api/sessions/ask`)).json() as any;
    assert.equal(body.session.id, "ask");
    assert.equal(body.interaction.canAnswer, true);
    // Chat already has the message; only the workspace needs it separately.
    assert.equal("lastMessage" in body.interaction, false);
    assert.equal("lastPrompt" in body.interaction, false);
    assert.equal("turn" in body.interaction, false);
    assert.equal(body.interaction.pending[0].toolCallId, "call-1");
    assert.equal(body.interaction.pending[0].questions[0].ask, "Which one?");
    assert.equal(body.interaction.pending[0].questions[0].context, "Context first.");
    assert.deepEqual(body.conversation, { branchId: "b", revision: "r", before: "1", items: [
      { id: "1", role: "assistant", text: "Hello", toolCallId: "x", at: 1_700_000_000_000 }, { id: "2", role: "user", text: "Long", truncated: true },
      { id: "3", role: "assistant", text: "", interim: true, tools: [{ tool: "bash", detail: "npm test" }, { tool: "read" }], moreTools: 4 },
    ] });
    assert.equal((await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).conversation, undefined);
    assert.equal((await fetch(`${h.base}/api/sessions/missing`)).status, 404);
  });
});

test("pending options drop explicit Recommended markers and flag a single trailing catch-all as the dashboard does", async () => {
  await withServer(async (h) => {
    const question = (options: { label: string; description: string; preview?: string }[], multiSelect?: boolean) =>
      ({ question: "Which?", header: "Pick", options, ...(multiSelect === undefined ? {} : { multiSelect }) });
    const catchAll = { label: "Tell me what to change", description: "" };
    h.state = { ...STATE, pending: [{ toolCallId: "call-1", params: { questions: [
      question([{ label: "Integration (Recommended)", description: "serial" }, { label: "Main", description: "direct [Recommended]" }, catchAll]),
      question([{ label: "A", description: "a" }, catchAll], true),
      question([{ label: "A", description: "a" }, { ...catchAll, preview: "p" }]),
      question([{ label: "A", description: "a" }, { label: "B", description: "b" }]),
    ] } }] };
    const [first, multi, previewed, plain] = (await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction.pending[0].questions;
    assert.deepEqual(first.options, [
      { label: "Integration", description: "serial", recommended: true },
      { label: "Main", description: "direct", recommended: true },
      { label: "Tell me what to change", description: "" },
    ]);
    assert.equal(first.catchAll, true);
    for (const other of [multi, previewed, plain]) assert.equal("catchAll" in other, false);
    assert.equal(plain.options[0].recommended, undefined);
  });
});

test("an open chat's poll forwards since, and an unchanged conversation comes back without items", async () => {
  await withServer(async (h) => {
    const deps = h as unknown as { unchanged?: boolean };
    deps.unchanged = true;
    const body = await (await fetch(`${h.base}/api/sessions/ask?since=b%3Ar`)).json() as any;
    assert.deepEqual(h.calls, ['read:inst-1:{"since":"b:r"}']);
    assert.deepEqual(body.conversation, { branchId: "b", revision: "r", unchanged: true });
    assert.ok(Buffer.byteLength(JSON.stringify(body.conversation)) < 1024);
    // The rest of the detail still comes fresh: the pending question and delivery state.
    assert.equal(body.interaction.pending[0].toolCallId, "call-1");
    // A changed conversation, or an extension that ignores since, answers with the page.
    deps.unchanged = false;
    assert.equal((await (await fetch(`${h.base}/api/sessions/ask?since=b%3Ar`)).json() as any).conversation.items.length, 3);
    // A child view forwards it too.
    h.calls.length = 0;
    h.sessions = [asking(), CHILD];
    await fetch(`${h.base}/api/sessions/ask/agents/kid?since=b%3Ar`);
    assert.ok(h.calls.includes('read:inst-kid:{"since":"b:r"}'), h.calls.join("\n"));
    // An overlong token is refused before any read.
    h.calls.length = 0;
    assert.equal((await fetch(`${h.base}/api/sessions/ask?since=${"x".repeat(257)}`)).status, 400);
    assert.deepEqual(h.calls, []);
  });
});

test("earlier messages are read from the displayed branch and cursor only", async () => {
  await withServer(async (h) => {
    const earlier = await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=b`);
    assert.equal(earlier.status, 200);
    assert.deepEqual(await earlier.json(), { branchId: "b", revision: "r", items: [{ id: "0", role: "user", text: "Earlier" }] });
    assert.deepEqual(h.calls, ['read:inst-1:{"before":"1","branchId":"b"}']);
    h.calls.length = 0;

    for (const query of ["", "?before=1", "?branch=b", "?before=&branch=b", `?before=${"x".repeat(257)}&branch=b`, `?before=1&branch=${"x".repeat(257)}`]) {
      assert.equal((await fetch(`${h.base}/api/sessions/ask/conversation${query}`)).status, 400, query);
    }
    assert.deepEqual(h.calls, []);
    assert.equal((await fetch(`${h.base}/api/sessions/missing/conversation?before=1&branch=b`)).status, 404);

    // The extension rejects a cursor from a branch the session has left.
    h.fail = new Error("Conversation branch changed");
    const moved = await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=old`);
    assert.equal(moved.status, 409);
    assert.deepEqual(await moved.json(), { error: "Conversation branch changed" });
    h.fail = new Error("Conversation cursor is no longer on the current branch");
    assert.equal((await fetch(`${h.base}/api/sessions/ask/conversation?before=gone&branch=b`)).status, 409);

    // Only a moved branch or cursor is a 409: the page drops its history on one, and must not for a read that merely failed.
    for (const message of ["Session interaction timed out", "Session interaction unavailable", "Interaction response too large"]) {
      h.fail = new Error(message);
      const failed = await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=b`);
      assert.equal(failed.status, 503, message);
      assert.deepEqual(await failed.json(), { error: message });
    }
    h.fail = undefined;

    h.sessions = [asking({ status: "stopped" })];
    const stopped = await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=b`);
    assert.equal(stopped.status, 503);
    assert.deepEqual(await stopped.json(), { error: "Session is not running" });

    // Reading is not activity, and it is not a write route.
    assert.doesNotMatch(h.calls.join("\n"), /touch|ack|send|answer/u);
    assert.equal((await h.post("/api/sessions/ask/conversation?before=1&branch=b", {})).status, 404);
    const status = await new Promise<number>((done, fail) => {
      request(`${h.base}/api/sessions/ask/conversation?before=1&branch=b`, { headers: { Host: "evil.example.com" } }, (res) => { res.resume(); done(res.statusCode ?? 0); }).on("error", fail).end();
    });
    assert.equal(status, 403);
  });
});

test("the push routes subscribe with a choice, read back this device's choice only, and refuse a bad one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-push-route-"));
  const path = join(dir, "web-push.json");
  const { createPushSender } = await import("../src/web/push.js");
  const { createECDH } = await import("node:crypto");
  const keys = () => { const ecdh = createECDH("prime256v1"); ecdh.generateKeys(); return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") }; };
  const recipients: string[] = [];
  const sender = createPushSender({ path, fetch: async (url) => { recipients.push(String(url)); return new Response(null, { status: 201 }); } });
  try {
    await withServer(async (h) => {
      const phone = { endpoint: "https://push.example.net/send/phone", keys: keys() };
      const laptop = { endpoint: "https://push.example.net/send/laptop", keys: keys() };
      const status = async (endpoint: string) => ((await (await h.post("/api/push/status", { endpoint })).json()) as { mode: string }).mode;
      assert.equal(await status(phone.endpoint), "off");
      assert.equal((await h.post("/api/push/subscribe", { ...phone, mode: "asks" })).status, 200);
      // An older page sends no choice: the device gets every request.
      assert.equal((await h.post("/api/push/subscribe", laptop)).status, 200);
      assert.equal((await h.post("/api/push/subscribe", { ...laptop, mode: "loud" })).status, 400);
      assert.equal(await status(phone.endpoint), "asks");
      assert.equal(await status(laptop.endpoint), "all");
      // The read is a POST from the page's own origin: an endpoint never rides a URL.
      assert.equal((await h.post("/api/push/status", { endpoint: phone.endpoint }, { Origin: "https://evil.example.com" })).status, 403);
      assert.equal((await h.post("/api/push/status", {})).status, 400);
      const answer = await (await h.post("/api/push/status", { endpoint: phone.endpoint })).json();
      assert.deepEqual(answer, { mode: "asks" }, "no other device or key is returned");
      await sender.notify({ title: "T", body: "B", tag: "t", url: "/#/" }, "ready");
      assert.deepEqual(recipients, [laptop.endpoint]);
      assert.equal((await h.post("/api/push/unsubscribe", { endpoint: laptop.endpoint })).status, 200);
      assert.equal(await status(laptop.endpoint), "off");
    }, undefined, undefined, sender);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("writes require a JSON body from the page's own origin", async () => {
  await withServer(async (h) => {
    const reply = { ...TARGET, text: "hi", delivery: "send" };
    const port = new URL(h.base).port;
    for (const origin of ["https://evil.example.com", `https://127.0.0.1:${port}`, "http://127.0.0.1:1", `http://localhost:${port}`]) {
      assert.equal((await h.post("/api/sessions/ask/reply", reply, { Origin: origin })).status, 403, origin);
    }
    assert.equal((await fetch(`${h.base}/api/sessions/ask/reply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reply) })).status, 403);
    assert.equal((await h.post("/api/sessions/ask/reply", reply, { "Content-Type": "text/plain" })).status, 403);
    assert.equal((await h.post("/api/sessions/ask/reply", JSON.stringify({ ...reply, text: "x".repeat(70_000) }))).status, 413);
    assert.deepEqual(h.calls, []);
  });
});

test("an accepted answer dismisses that request and counts as activity", async () => {
  await withServer(async (h) => {
    const answers = [{ questionIndex: 0, kind: "option", optionIndex: 1, notes: "because" }];
    const response = await h.post("/api/sessions/ask/answer", { ...TARGET, toolCallId: "call-1", answers, requestId: "req-1" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "accepted" });
    assert.deepEqual(h.calls, [`answer:inst-1:call-1:${JSON.stringify(answers)}`, "ack:ask:req-1:true:pi-1", "touch:ask"]);
  });
});

test("a stale target or malformed answer is rejected without a send", async () => {
  await withServer(async (h) => {
    const answers = [{ questionIndex: 0, kind: "option", optionIndex: 0 }];
    assert.equal((await h.post("/api/sessions/ask/answer", { piSessionId: "pi-1", instanceId: "inst-old", toolCallId: "call-1", answers })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/reply", { piSessionId: "pi-old", instanceId: "inst-1", text: "hi", delivery: "send" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/answer", { ...TARGET, toolCallId: "call-1", answers: [{ questionIndex: 0, kind: "custom", text: " " }] })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/reply", { ...TARGET, text: "hi", delivery: "shout" })).status, 400);
    h.sessions = [asking({ status: "stopped" })];
    assert.equal((await h.post("/api/sessions/ask/reply", { ...TARGET, text: "hi", delivery: "send" })).status, 409);
    assert.deepEqual(h.calls, []);
  });
});

test("replies report accepted, unknown or rejected and never acknowledge on failure", async () => {
  await withServer(async (h) => {
    const reply = { ...TARGET, text: "go on", delivery: "steer" };
    assert.deepEqual(await (await h.post("/api/sessions/ask/reply", reply)).json(), { status: "accepted" });
    assert.deepEqual(h.calls, ["send:inst-1:steer:go on", "touch:ask"]);

    h.calls.length = 0;
    h.fail = new Error(DELIVERY_UNCONFIRMED);
    const unknown = await h.post("/api/sessions/ask/reply", reply);
    assert.equal(unknown.status, 504);
    assert.deepEqual(await unknown.json(), { status: "unknown", error: DELIVERY_UNCONFIRMED });

    h.fail = new Error("Question was answered elsewhere");
    const rejected = await h.post("/api/sessions/ask/answer", { ...TARGET, toolCallId: "call-1", answers: [{ questionIndex: 0, kind: "option", optionIndex: 0 }], requestId: "req-1" });
    assert.equal(rejected.status, 409);
    assert.deepEqual(await rejected.json(), { status: "rejected", error: "Question was answered elsewhere" });
    assert.equal(h.calls.some((call) => call.startsWith("ack") || call.startsWith("touch")), false);
  });
});

test("open stamps only the parent and conversation the page displayed", async () => {
  const child = asking({ id: "kid", kind: "subagent", parentId: "ask", piSessionId: "pi-kid" });
  await withServer(async (h) => {
    const opened = await h.post("/api/sessions/ask/open", { piSessionId: "pi-1" });
    assert.equal(opened.status, 200);
    assert.deepEqual(await opened.json(), { status: "accepted" });
    assert.deepEqual(h.calls, ["open:ask:pi-1"]);
    h.calls.length = 0;

    assert.equal((await h.post("/api/sessions/ask/open", { piSessionId: "pi-old" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/open", {})).status, 409);
    assert.equal((await h.post("/api/sessions/ask/open", { piSessionId: 7 })).status, 400);
    assert.equal((await h.post("/api/sessions/kid/open", { piSessionId: "pi-kid" })).status, 404);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/open`)).status, 404);
    // Reading the session is never activity.
    await (await fetch(`${h.base}/api/sessions/ask`)).json();
    assert.deepEqual(h.calls, ["read:inst-1:{}"]);

    // A session with no Pi conversation yet matches only an absent displayed id.
    h.calls.length = 0;
    h.sessions = [asking({ piSessionId: undefined })];
    assert.equal((await h.post("/api/sessions/ask/open", {})).status, 200);
    assert.equal((await h.post("/api/sessions/ask/open", { piSessionId: "pi-1" })).status, 409);
    assert.deepEqual(h.calls, ["open:ask:undefined"]);
  }, [asking(), child]);
});

test("mark read dismisses only the request and conversation the card displayed", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1", requestId: "req-old" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-old", requestId: "req-1" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1" })).status, 409);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1", requestId: "req-1" })).status, 200);
    assert.deepEqual(h.calls, ["ack:ask:req-1:true:pi-1"]);

    h.calls.length = 0;
    h.sessions = [asking({ context: undefined })];
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1" })).status, 200);
    assert.deepEqual(h.calls, ["ack:ask:undefined:true:pi-1"]);
  });
});

test("mark read follows the dashboard rule: it refuses a row already read and accepts a new blocker on a row read before", async () => {
  await withServer(async (h) => {
    h.sessions = [asking({ status: "idle", acknowledgedAt: 50, context: undefined })];
    const read = await h.post("/api/sessions/ask/read", { piSessionId: "pi-1" });
    assert.equal(read.status, 409);
    assert.match(((await read.json()) as { error: string }).error, /no unread attention/);
    assert.deepEqual(h.calls, []);

    h.sessions = [asking({ status: "idle", acknowledgedAt: 50, context: { version: 1, updatedAt: 10, attention: { requestId: "req-b", kind: "blocked", text: "Need access" } } })];
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1", requestId: "req-b" })).status, 200);
    assert.deepEqual(h.calls, ["ack:ask:req-b:true:pi-1"]);

    // A snoozed request on an idle row is still unread, so its card can mark it read by its ID.
    h.calls.length = 0;
    h.sessions = [asking({ status: "idle", deferred: true, snooze: { piSessionId: "pi-1", requestId: "req-c", revision: "r1", until: Date.now() + 60_000 },
      context: { version: 1, updatedAt: 10, attention: { requestId: "req-c", kind: "blocked", text: "Later" } } })];
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/read", { piSessionId: "pi-1", requestId: "req-c" })).status, 200);
    assert.deepEqual(h.calls, ["ack:ask:req-c:true:pi-1"]);
  });
});

const WORKFLOW = { steps: [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1 };
const IDLE: SessionInteractionState = { answerChannel: "rpiv-events", questionProtocol: true, messageDelivery: "idle", pending: [], skills: [{ name: "review", description: "r" }] };

test("detail offers the next skill and the configured shortcuts", async () => {
  await withServer(async (h) => {
    h.state = IDLE;
    const body = await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any;
    assert.equal(body.interaction.nextSkill, "review");
    assert.deepEqual(body.interaction.shortcuts, [{ index: 0, label: "Commit", send: "/skill:commit" }]);
    h.state = { ...IDLE, messageDelivery: "busy" };
    assert.equal((await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any).interaction.nextSkill, undefined);
    h.state = STATE;
    const pending = await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any;
    assert.equal(pending.interaction.nextSkill, undefined);
    assert.equal(pending.interaction.shortcuts[0].disabled, "Answer the pending question first");
  }, [asking({ workflow: WORKFLOW })]);
});

test("next sends exactly the displayed skill and rejects a stale one", async () => {
  await withServer(async (h) => {
    h.state = IDLE;
    assert.equal((await h.post("/api/sessions/ask/next", { ...TARGET, skill: "commit" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/next", { piSessionId: "pi-1", instanceId: "old", skill: "review" })).status, 409);
    h.state = { ...IDLE, messageDelivery: "busy" };
    assert.equal((await h.post("/api/sessions/ask/next", { ...TARGET, skill: "review" })).status, 409);
    assert.deepEqual(h.calls, []);
    h.state = IDLE;
    const sent = await h.post("/api/sessions/ask/next", { ...TARGET, skill: "review" });
    assert.deepEqual(await sent.json(), { status: "accepted" });
    assert.deepEqual(h.calls, ["send:inst-1:send:/skill:review", "touch:ask"]);
  }, [asking({ workflow: WORKFLOW })]);
});

test("a waiting message is read and changed only through the bridge the page displayed, and a late change says why", async () => {
  await withServer(async (h) => {
    const id = randomUUID();
    const query = (more: object = {}) => `${h.base}/api/sessions/ask/queued?${new URLSearchParams({ ...TARGET, message: id, ...more })}`;
    assert.deepEqual(await (await fetch(query())).json(), { text: "whole" });
    assert.equal((await fetch(query({ instanceId: "old" }))).status, 409);
    assert.equal((await fetch(query({ message: "x" }))).status, 400);
    h.calls.length = 0;
    const post = (change: object) => h.post("/api/sessions/ask/queued", { ...TARGET, message: id, ...change });
    for (const bad of [{ change: "edit", text: " " }, { change: "move", delivery: "send" }, { change: "drop" }, { change: "delete", instanceId: "old" }]) assert.ok((await post(bad)).status >= 400);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(await (await post({ change: "delete" })).json(), { status: "accepted", text: "whole" });
    // Longer than an ordinary body, as its message was.
    assert.deepEqual(await (await post({ change: "edit", text: "é".repeat(50_000) })).json(), { status: "accepted" });
    assert.equal(h.calls.filter((call) => call.startsWith("queued:")).length, 2);
    h.fail = new Error("Already sent to the agent");
    const late = await post({ change: "move", delivery: "steer" });
    assert.deepEqual([late.status, await late.json()], [409, { status: "rejected", error: "Already sent to the agent", gone: true }]);
    const read = await fetch(query());
    assert.deepEqual([read.status, await read.json()], [409, { error: "Already sent to the agent", gone: true }]);
    h.fail = new Error("Session interaction unavailable");
    assert.equal((await fetch(query())).status, 503, "no claim about the message");
    h.fail = undefined;
    h.held = id;
    assert.deepEqual(await (await h.post("/api/sessions/ask/reply", { ...TARGET, text: "later", delivery: "followUp" })).json(), { status: "accepted", message: id });
  });
});

test("stop reaches only the conversation the page displayed", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/stop", { ...TARGET, instanceId: "old" })).status, 409);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/stop", TARGET)).status, 200);
    assert.deepEqual(h.calls, ["stop:inst-1", "touch:ask"]);
    // Messages Pi kept back come with their words; taking them back names that Stop.
    h.returned = { token: randomUUID(), text: "later", images: 2 };
    assert.deepEqual(await (await h.post("/api/sessions/ask/stop", TARGET)).json(), { status: "accepted",
      returned: { ...h.returned, note: "Stopped · Queued messages were not sent; Pi put them back in its own editor · 2 pictures were dropped" } });
    h.calls.length = 0;
    assert.equal((await h.post("/api/sessions/ask/take-back", { ...TARGET, token: "x" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/take-back", { ...TARGET, instanceId: "old", token: h.returned.token })).status, 409);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/take-back", { ...TARGET, token: h.returned.token })).status, 400, "no claim");
    const claim = randomUUID();
    assert.deepEqual(await (await h.post("/api/sessions/ask/take-back", { ...TARGET, token: h.returned.token, claim })).json(), { status: "accepted", text: "later" });
    assert.deepEqual(h.calls, [`take-back:inst-1:${h.returned.token}:${claim}`, "touch:ask"]);
    // Only the bridge's own refusal ends a claim.
    h.fail = new Error("Pi's editor changed; the messages stay there");
    assert.equal((await (await h.post("/api/sessions/ask/take-back", { ...TARGET, token: h.returned.token, claim })).json() as any).claimRefused, true);
    h.fail = new Error("Session interaction unavailable");
    assert.equal("claimRefused" in (await (await h.post("/api/sessions/ask/take-back", { ...TARGET, token: h.returned.token, claim })).json() as any), false);
    h.fail = undefined;
    assert.equal("claimRefused" in (await (await h.post("/api/sessions/ask/take-back", { ...TARGET, instanceId: "old", token: h.returned.token, claim })).json() as any), false);
    // Every reader sees the offer, without the text.
    h.state = { ...STATE, returned: { token: h.returned.token, movable: true } };
    const { interaction } = await (await fetch(`${h.base}/api/sessions/ask`)).json() as any;
    assert.deepEqual(interaction.returned, { token: h.returned.token, movable: true, note: "Stopped · Queued messages were not sent; Pi put them back in its own editor" });
  });
});

test("the model list loads on demand for the displayed target, bounded, and never in the snapshot or detail", async () => {
  await withServer(async (h) => {
    const list = await fetch(`${h.base}/api/sessions/ask/models?piSessionId=pi-1&instanceId=inst-1`);
    assert.equal(list.status, 200);
    const body = await list.json() as { current: unknown; thinking: string; models: unknown[] };
    assert.deepEqual(body.current, { provider: "anthropic", id: "opus" });
    assert.equal(body.models.length, 60);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/models?piSessionId=pi-1&instanceId=old`)).status, 409);
    assert.deepEqual(h.calls, ["models:inst-1"]);
    const detail = await (await fetch(`${h.base}/api/sessions/ask`)).json() as Record<string, unknown>;
    assert.equal(JSON.stringify(detail).includes("m59"), false, "detail carries no model list");
    assert.deepEqual(h.calls.filter((call) => call.startsWith("models:")), ["models:inst-1"]);
  });
});

test("the model list ranks each provider's model by its messages in the last 30 days, and only what was used", async () => {
  const now = Date.UTC(2026, 11, 26, 3);
  const row = (day: string, provider: string, model: string, messages: number) => ({ day, provider, model, messages, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, estimatedCost: 0 });
  const history = (source: string, daily: ReturnType<typeof row>[]) => ({ generatedAt: 1, source, timeZone: "America/New_York", providers: [], hourly: [], projects: [], daily });
  await withServer(async (h) => {
    const ranks = async () => ((await (await fetch(`${h.base}/api/sessions/ask/models?piSessionId=pi-1&instanceId=inst-1`)).json()) as { models: { id: string; rank?: number }[] }).models
      .filter((model) => model.rank !== undefined).map((model) => [model.id, model.rank]);
    assert.deepEqual(await ranks(), [], "no usage data");
    // It is still December 25 in the producer's time zone, so its 30 days start on November 26.
    h.usage = { accounts: [], producers: ["p"], hiddenTimeZones: 0, histories: [
      history("one", [row("2026-12-25", "anthropic", "m3", 4), row("2026-11-26", "anthropic", "m5", 9), row("2026-11-25", "anthropic", "m1", 99),
        row("2026-12-25", "other", "m2", 50), row("2026-12-20", "anthropic", "opus", 6), row("2026-12-20", "anthropic", "m7", 0)]),
      history("two", [row("2026-12-01", "anthropic", "m3", 2), row("2026-12-24", "anthropic", "m9", 7)]),
    ] };
    // m3 and opus tie at 6 and keep the order Pi lists them in.
    assert.deepEqual(await ranks(), [["opus", 2], ["m3", 3], ["m5", 0], ["m9", 1]]);
    h.usage = { accounts: [], producers: ["p"], hiddenTimeZones: 0, histories: [history("one", [row("2026-12-25", "other", "m2", 50)])] };
    assert.deepEqual(await ranks(), [], "only another provider's model was used");
  }, [asking()], () => now);
});

test("a model change needs the bound target and reports accepted, rejected or unknown", async () => {
  await withServer(async (h) => {
    const choice = { provider: "anthropic", model: "m2", thinking: "high" };
    assert.equal((await h.post("/api/sessions/ask/model", { ...TARGET, instanceId: "old", ...choice })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/model", { ...TARGET, provider: "anthropic" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/model", { ...TARGET, ...choice, thinking: "huge" })).status, 400);
    assert.deepEqual(h.calls, []);
    const accepted = await h.post("/api/sessions/ask/model", { ...TARGET, ...choice });
    assert.equal(accepted.status, 200);
    assert.deepEqual(h.calls, ["model:inst-1:anthropic/m2:high", "touch:ask"]);
    h.fail = new Error("No credentials for anthropic");
    const refused = await h.post("/api/sessions/ask/model", { ...TARGET, provider: "anthropic", model: "m2" });
    assert.equal(refused.status, 409);
    assert.deepEqual(await refused.json(), { status: "rejected", error: "No credentials for anthropic" });
    h.fail = new Error(DELIVERY_UNCONFIRMED);
    assert.equal((await h.post("/api/sessions/ask/model", { ...TARGET, ...choice })).status, 504);
  });
});

const CHILD = { id: "kid", title: "kid", cwd: "/tmp/ask", group: "default", tmuxSession: "pi-agent-hub-kid", status: "running" as const, createdAt: 1, updatedAt: 1,
  kind: "subagent" as const, parentId: "ask", agentName: "critic", taskPreview: "review app.css", piSessionId: "pi-kid" };

const KID = { piSessionId: "pi-kid", instanceId: "inst-kid" };
const GRANDKID = { piSessionId: "pi-grandkid", instanceId: "inst-grandkid" };
const MESSAGE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
/** Every write a subagent's page has, with a body its route accepts. */
const CHILD_WRITES = {
  reply: { text: "also the phone", delivery: "steer" }, stop: {}, "take-back": { token: MESSAGE, claim: MESSAGE }, queued: { message: MESSAGE, change: "delete" },
  model: { provider: "anthropic", model: "m2", thinking: "high" }, answer: { toolCallId: "call-1", answers: [{ questionIndex: 0, kind: "option", optionIndex: 1 }] },
};

test("a write reaches only the exact subagent its page showed: never its parent, a sibling, a replaced or an ended one", async () => {
  await withServer(async (h) => {
    const writes = () => h.calls.filter((call) => !call.startsWith("identify:"));
    const refused = async (path: string, body: object, status: number, why: string) => {
      for (const [action, fields] of Object.entries(CHILD_WRITES)) assert.equal((await h.post(`${path}/${action}`, { ...body, ...fields })).status, status, `${action}: ${why}`);
      assert.deepEqual(writes(), [], why);
    };
    const kid = "/api/sessions/ask/agents/kid";
    const nested = "/api/sessions/ask/agents/grandkid";
    await refused(nested, { ...GRANDKID, instanceId: "old" }, 409, "a nested one's replaced bridge");
    await refused(nested, { ...GRANDKID, piSessionId: "pi-old" }, 409, "a nested one's replaced conversation");
    await refused(nested, {}, 409, "no target for a nested one");
    await refused(nested, KID, 409, "the target of the one that started it");
    await refused(nested, TARGET, 409, "the main session's target");
    await refused(nested, { piSessionId: "pi-grandkid2", instanceId: "inst-grandkid2" }, 409, "a nested sibling's target");
    await refused(kid, GRANDKID, 409, "a nested one's target on the page of the one that started it");
    await refused("/api/sessions/ask", GRANDKID, 409, "a nested one's target on the main session's route");
    await refused("/api/sessions/kid/agents/grandkid", GRANDKID, 404, "the one that started it as its owner");
    await refused("/api/sessions/other/agents/grandkid", GRANDKID, 404, "a nested one under another main session");
    await refused("/api/sessions/grandkid", GRANDKID, 404, "a nested one's session route");
    await refused(kid, { ...KID, instanceId: "old" }, 409, "a replaced bridge");
    await refused(kid, { ...KID, piSessionId: "pi-old" }, 409, "a replaced conversation");
    await refused(kid, {}, 409, "no target");
    await refused(kid, TARGET, 409, "the parent's own target");
    await refused(kid, { piSessionId: "pi-kid2", instanceId: "inst-kid2" }, 409, "a sibling's target");
    await refused("/api/sessions/ask", KID, 409, "a subagent's target on its parent's route");
    await refused("/api/sessions/kid", KID, 404, "a session route");
    await refused("/api/sessions/other/agents/kid", KID, 404, "another parent");
    await refused("/api/sessions/kid/agents/ask", TARGET, 404, "the parent as its own child's subagent");
    await refused("/api/sessions/ask/agents/none", KID, 404, "not listed");
    for (const action of ["rename", "group", "archive", "backlog", "restore", "restart", "resume", "fork", "fork-from-message", "delete", "read", "later", "next", "shortcut", "picture"])
      for (const path of [kid, "/api/sessions/kid"]) assert.equal((await h.post(`${path}/${action}`, { ...KID, title: "x", text: "x" })).status, 404, `${path}/${action}`);
    for (const path of [kid, "/api/sessions/kid"]) {
      const images = await h.post(`${path}/reply`, { ...KID, text: "x", delivery: "send", images: [{ mimeType: "image/png", data: "AAAA" }] }, { "Content-Type": IMAGE_REPLY_TYPE });
      assert.ok([403, 404, 415].includes(images.status), `${path}: images ${images.status}`);
      assert.ok((await h.post(`${path}/reply`, { ...KID, text: "x", delivery: "send", images: [] })).status >= 400);
    }
    assert.equal((await h.post(`${kid}/reply`, { ...KID, ...CHILD_WRITES.reply }, { Origin: "https://evil.example.com" })).status, 403);
    assert.equal((await h.post(`${kid}/reply`, { ...KID, ...CHILD_WRITES.reply }, { "Content-Type": "text/plain" })).status, 403);
    const sessions = h.sessions;
    h.sessions = sessions.map((row) => row.id === "kid" ? { ...row, status: "stopped", ended: { how: "finished", at: 900 } } : row);
    await refused(kid, KID, 409, "an ended one, though its bridge still answers");
    h.sessions = sessions.map((row) => row.id === "ask" ? { ...row, bucket: "archived" } : row);
    await refused(kid, KID, 404, "an archived parent");
    await refused(nested, GRANDKID, 404, "a nested one of an archived session");
    const changed = (id: string, change: Partial<RuntimeSession>) => sessions.map((row) => row.id === id ? { ...row, ...change } : row);
    h.sessions = changed("grandkid", { status: "stopped", ended: { how: "finished", at: 900 } });
    await refused(nested, GRANDKID, 409, "a nested one that ended");
    h.sessions = sessions.filter((row) => row.id !== "kid");
    await refused(nested, GRANDKID, 404, "a missing link");
    h.sessions = changed("kid", { parentId: "grandkid" });
    await refused(nested, GRANDKID, 404, "a cycle");
    h.sessions = changed("kid", { parentId: "other" });
    await refused(nested, GRANDKID, 404, "a chain that leads to another main session");
    // One Pi conversation id in two places: the bridge still tells them apart.
    h.sessions = sessions.map((row) => row.id === "ask" ? { ...row, piSessionId: "pi-kid" } : row);
    await refused("/api/sessions/ask", KID, 409, "a parent that shares the conversation id");
    h.sessions = sessions;
    for (const [action, fields] of Object.entries(CHILD_WRITES)) assert.equal((await h.post(`${kid}/${action}`, { ...KID, ...fields, pad: "x".repeat(600_000) })).status, 413, action);
    for (const action of ["reply", "stop", "take-back", "model", "answer"]) assert.equal((await fetch(`${h.base}${kid}/${action}?piSessionId=pi-kid&instanceId=inst-kid`)).status, 404, `GET ${action}`);
    for (const action of ["", "/conversation", "/tool", "/models"]) assert.equal((await h.post(`${kid}${action}`, KID)).status, 404, `POST ${action}`);
    for (const method of ["PUT", "DELETE", "PATCH"]) assert.equal((await fetch(`${h.base}${kid}/reply`, { method, headers: { Origin: h.base } })).status, 404, method);
    assert.deepEqual(writes(), []);
    h.identifyFail = new Error("gone");
    await refused(kid, KID, 503, "its bridge does not answer");
    h.identifyFail = undefined;
    // It ends while its bridge is asked who it is.
    h.identified = () => { h.sessions = sessions.map((row) => row.id === "kid" ? { ...row, status: "stopped", ended: { how: "finished", at: 900 } } : row); };
    for (const [action, fields] of Object.entries(CHILD_WRITES)) { h.sessions = sessions; assert.equal((await h.post(`${kid}/${action}`, { ...KID, ...fields })).status, 409, action); }
    // The link to its main session goes while a nested one's bridge is asked.
    h.identified = () => { h.sessions = sessions.filter((row) => row.id !== "kid"); };
    for (const [action, fields] of Object.entries(CHILD_WRITES)) { h.sessions = sessions; assert.equal((await h.post(`${nested}/${action}`, { ...GRANDKID, ...fields })).status, 404, action); }
    assert.deepEqual(writes(), []);
  }, [asking(), asking({ id: "other", piSessionId: "pi-other" }), CHILD, { ...CHILD, id: "kid2", agentName: "scout", piSessionId: "pi-kid2" },
    { ...CHILD, id: "grandkid", parentId: "kid", piSessionId: "pi-grandkid" }, { ...CHILD, id: "grandkid2", parentId: "kid", piSessionId: "pi-grandkid2" }]);
});

test("a subagent's page sends, stops, changes and answers as a session's does, and no row is touched for it", async () => {
  await withServer(async (h) => {
    const kid = "/api/sessions/ask/agents/kid";
    const expected: Record<string, [string, object]> = {
      reply: ["send:inst-kid:steer:also the phone", { status: "accepted", message: MESSAGE }], stop: ["stop:inst-kid", { status: "accepted" }],
      "take-back": [`take-back:inst-kid:${MESSAGE}:${MESSAGE}`, { status: "accepted", text: "later" }], queued: ["queued:inst-kid:delete", { status: "accepted", text: "whole" }],
      model: ["model:inst-kid:anthropic/m2:high", { status: "accepted" }], answer: ['answer:inst-kid:call-1:[{"questionIndex":0,"kind":"option","optionIndex":1}]', { status: "accepted" }],
    };
    h.held = MESSAGE;
    for (const id of ["kid", "grandkid"]) for (const [action, fields] of Object.entries(CHILD_WRITES)) {
      h.calls.length = 0;
      // A request id of the fleet, whatever the page sends, is never acknowledged.
      const answer = await h.post(`/api/sessions/ask/agents/${id}/${action}`, { piSessionId: `pi-${id}`, instanceId: `inst-${id}`, ...fields, requestId: "req-1" });
      assert.deepEqual([answer.status, await answer.json()], [200, expected[action]![1]], action);
      assert.deepEqual(h.calls, [`identify:${id}`, expected[action]![0].replace("inst-kid", `inst-${id}`)], `${id}: ${action}`);
    }
    // Its parent's Pi can be gone while it still works.
    h.calls.length = 0;
    const rows = h.sessions;
    h.sessions = rows.map((row) => row.id === "ask" ? { ...row, status: "stopped" } : row);
    assert.equal((await h.post(`${kid}/stop`, KID)).status, 200);
    assert.deepEqual(h.calls, ["identify:kid", "stop:inst-kid"]);
    h.sessions = rows;
    const query = `piSessionId=pi-kid&instanceId=inst-kid`;
    assert.equal((await (await fetch(`${h.base}${kid}/models?${query}`)).json() as any).models.length, 60);
    assert.deepEqual(await (await fetch(`${h.base}${kid}/queued?${query}&message=${MESSAGE}`)).json(), { text: "whole" });
    for (const read of ["models?", `queued?message=${MESSAGE}&`]) assert.equal((await fetch(`${h.base}${kid}/${read}piSessionId=pi-kid&instanceId=old`)).status, 409, read);

    h.fail = new Error(DELIVERY_UNCONFIRMED);
    assert.deepEqual([(await h.post(`${kid}/reply`, { ...KID, text: "late", delivery: "send" })).status], [504]);
    // An older extension's bridge refuses for itself.
    h.fail = new Error("Subagents are read only");
    const older = await h.post(`${kid}/reply`, { ...KID, text: "x", delivery: "send" });
    assert.deepEqual([older.status, await older.json()], [409, { status: "rejected", error: "Subagents are read only" }]);
    assert.equal((await h.post(`${kid}/reply`, { ...KID, text: " ", delivery: "send" })).status, 400);
    assert.equal((await h.post(`${kid}/reply`, { ...KID, text: "x", delivery: "send", images: [] })).status, 400);
    assert.equal((await h.post(`${kid}/reply`, { ...KID, text: "x", images: [], delivery: "send" }, { "Content-Type": IMAGE_REPLY_TYPE })).status, 403);
  }, [asking(), CHILD, { ...CHILD, id: "grandkid", parentId: "kid", piSessionId: "pi-grandkid" }]);
});

test("a child's view: its row, card and conversation, through identify, and what its page can do", async () => {
  await withServer(async (h) => {
    const view = await (await fetch(`${h.base}/api/sessions/ask/agents/kid`)).json() as any;
    assert.equal(view.session.id, "kid");
    assert.equal(view.parent.id, "ask");
    assert.deepEqual(view.identity, { piSessionId: "pi-kid", instanceId: "inst-kid" });
    assert.equal(view.conversation.items[0].text, "Hello");
    // Its bridge predates writing: the page stays read only and says why.
    assert.deepEqual([view.interaction, view.readOnly, view.session.canInteract], [undefined, true, false]);
    assert.deepEqual(h.calls, ["identify:kid", "read:inst-kid:{}"]);
    h.state = { ...STATE, takesWrites: true, queued: { messages: [{ id: MESSAGE, text: "then the docs", delivery: "followUp" }] }, skills: [{ name: "review" }], lastMessageAt: 900, imageInput: true, shortcutDisabledReason: "x" } as never;
    const writable = await (await fetch(`${h.base}/api/sessions/ask/agents/kid`)).json() as any;
    assert.deepEqual([writable.readOnly, writable.session.canInteract, writable.session.parentId, writable.session.piSessionId, writable.session.instanceId], [undefined, true, "ask", "pi-kid", "inst-kid"]);
    assert.deepEqual(Object.keys(writable.interaction).sort(), ["canAnswer", "lastMessage", "lastMessageAt", "messageDelivery", "pending", "queued", "skills"]);
    assert.equal(writable.interaction.pending[0].questions[0].ask, "Which one?");
    h.calls.length = 0;
    // Paging carries the identity the page was given; a replaced bridge is refused.
    const page = await fetch(`${h.base}/api/sessions/ask/agents/kid/conversation?before=1&branch=b&piSessionId=pi-kid&instanceId=inst-kid`);
    assert.equal(page.status, 200);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/agents/kid/conversation?before=1&branch=b&piSessionId=pi-kid&instanceId=old`)).status, 409);
    assert.equal((await fetch(`${h.base}/api/sessions/other/agents/kid`)).status, 404);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/agents/none`)).status, 404);
    h.sessions = [asking({ bucket: "archived" }), CHILD];
    assert.equal((await fetch(`${h.base}/api/sessions/ask/agents/kid`)).status, 404);
  }, [asking(), CHILD]);
});

test("a helper's page carries its facts, its neighbours and its whole task", async () => {
  await withServer(async (h) => {
    const task = "Review the address diff.\n\n- only high-impact problems";
    h.items = [{ id: "1", role: "user", text: `<file name="/jobs/kid/task.md">\nTask: ${task}\n\nContext:\n- Parent session id: ask\n\n</file>\n` }, { id: "2", role: "assistant", text: "Working" }];
    const read = async (id: string) => await (await fetch(`${h.base}/api/sessions/ask/agents/${id}`)).json() as any;
    assert.deepEqual((await read("kid")).card.helper, { startedAt: 1, startedBy: "Ask", agent: "code-critic", task: { text: task, whole: true }, run: { since: 500 }, spend: { cost: 0.42, tokens: 61_000 },
      place: { at: 1, of: 3, next: { id: "kid2", name: "scout" } } });
    assert.deepEqual(h.calls, ["identify:kid", "read:inst-kid:{}", "task:kid"], "kept once, without another read");
    // A later page has no first prompt: the bridge is asked once for the task, and one that predates it is not asked again.
    h.items = undefined;
    h.state = { ...STATE, task: "From the bridge" } as never;
    assert.deepEqual((await read("kid2")).card.helper.task, { text: "From the bridge", whole: true });
    assert.deepEqual((await read("old")).card.helper.place, { at: 3, of: 3, previous: { id: "kid2", name: "scout" } });
  }, [asking(), { ...CHILD, agentType: "code-critic", lastRun: { since: 500 }, spend: { cost: 0.42, tokens: 61_000 } }, { ...CHILD, id: "kid2", agentName: "scout", createdAt: 2 }, { ...CHILD, id: "old", status: "stopped", ended: { how: "stopped", at: 700 } }]);
});

test("a helper that ended shows its saved answer, or says that none was saved; no write reaches it", async () => {
  const id = "ended-1";
  const dir = join(await mkdtemp(join(tmpdir(), "pi-agent-hub-job-")), id);
  await mkdir(dir);
  const resultPath = join(dir, "result.md");
  await withServer(async (h) => {
    const read = async (query = "") => await (await fetch(`${h.base}/api/sessions/ask/agents/${id}${query}`)).json() as any;
    let view = await read();
    assert.deepEqual([view.unavailable, view.result, view.session.ended], ["No answer was saved", undefined, "finished"]);
    await writeFile(resultPath, "**Two** findings.\n");
    view = await read();
    const { at } = view.result;
    assert.deepEqual(view.result, { text: "**Two** findings.", at, final: true });
    assert.equal(view.unavailable, undefined);
    assert.deepEqual((await read(`?saved=${at}`)).result, { at, unchanged: true, final: true }, "an answer the page holds is not sent again");
    assert.deepEqual(h.calls, [], "its bridge is gone: nothing is asked");
    h.sessions = h.sessions.map((row) => row.id === id ? { ...row, ended: { how: "failed", at: 900 }, error: "Out of quota" } : row);
    view = await read();
    assert.deepEqual([view.result.final, view.card.error], [undefined, "Out of quota"], "an earlier answer is not called final");
    for (const action of ["reply", "delete", "archive", "resume", "stop"]) assert.equal((await h.post(`/api/sessions/${id}/${action}`, { piSessionId: "pi-kid", text: "x" })).status, 404, action);
    // A live helper whose bridge fails shows what it saved, and still says the conversation is missing.
    h.identifyFail = new Error("gone");
    h.sessions = h.sessions.map((row) => row.id === id ? { ...row, status: "running", ended: undefined } : row);
    view = await read();
    assert.deepEqual([view.result.text, view.unavailable], ["**Two** findings.", "Conversation not available"]);
  }, [asking(), { ...CHILD, id, status: "stopped", resultPath, lastRun: { since: 500, until: 800 }, ended: { how: "finished", at: 800 } }]);
});

test("a child without a bridge shows its card and says the conversation is not available", async () => {
  await withServer(async (h) => {
    h.identifyFail = new Error("Session interaction unavailable");
    // A failed identify while paging is not a replacement: 503 keeps the page's history.
    assert.equal((await fetch(`${h.base}/api/sessions/ask/agents/kid/conversation?before=1&branch=b&piSessionId=pi-kid&instanceId=inst-kid`)).status, 503);
    const view = await (await fetch(`${h.base}/api/sessions/ask/agents/kid`)).json() as any;
    assert.equal(view.session.id, "kid");
    assert.equal(view.unavailable, "Conversation not available");
    assert.equal(view.conversation, undefined);
  }, [asking(), CHILD]);
});

test("no write route and no parent read accepts a child id", async () => {
  await withServer(async (h) => {
    for (const action of ["answer", "reply", "read", "next", "shortcut", "stop", "resume", "restart", "fork", "fork-from-message", "fork-selection", "fork-check", "edit-here", "show-version", "rename", "group", "delete", "archive", "backlog", "restore", "model"]) {
      assert.equal((await h.post(`/api/sessions/kid/${action}`, { piSessionId: "pi-kid", instanceId: "inst-kid", text: "x", delivery: "send", mode: "resume", title: "Kid", group: "g" })).status, 404, action);
    }
    assert.equal((await fetch(`${h.base}/api/sessions/kid`)).status, 404);
    assert.equal((await fetch(`${h.base}/api/sessions/kid/models?piSessionId=pi-kid&instanceId=inst-kid`)).status, 404);
    for (const action of ["", "/read", "/open", "/next", "/shortcut", "/resume", "/restart", "/fork", "/fork-from-message", "/fork-selection", "/fork-check", "/edit-here", "/show-version", "/rename", "/group", "/delete", "/archive", "/backlog", "/restore", "/later", "/wake", "/diff", "/changes", "/models", "/conversation", "/tool"]) {
      assert.equal((await h.post(`/api/sessions/ask/agents/kid${action}`, { ...KID, text: "x", delivery: "send", mode: "resume", title: "Kid", group: "g" })).status, 404, `child ${action}`);
    }
    for (const read of ["picture", "site"]) assert.equal((await fetch(`${h.base}/api/sessions/ask/agents/kid/${read}?piSessionId=pi-kid&instanceId=inst-kid`)).status, 404);
    assert.deepEqual(h.calls, []);
  }, [asking(), CHILD]);
});

test("a shortcut runs only when its index and text match the configuration", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/shortcut", { ...TARGET, index: 0, send: "/skill:other" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/shortcut", { ...TARGET, index: 3, send: "/skill:commit" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/shortcut", { ...TARGET, index: "0", send: "/skill:commit" })).status, 400);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/shortcut", { ...TARGET, index: 0, send: "/skill:commit" })).status, 200);
    assert.deepEqual(h.calls, ["shortcut:inst-1:c:/skill:commit", "touch:ask"]);
  });
});

test("resume restarts only a stopped or failed session the page displayed", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/resume", { piSessionId: "pi-1" })).status, 409);
    h.sessions = [asking({ status: "stopped" })];
    assert.equal((await h.post("/api/sessions/ask/resume", { piSessionId: "pi-old" })).status, 409);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/resume", { piSessionId: "pi-1" })).status, 200);
    h.sessions = [asking({ status: "error", piSessionId: undefined })];
    assert.equal((await h.post("/api/sessions/ask/resume", {})).status, 200);
    assert.deepEqual(h.calls, ["resume:ask:pi-1", "touch:ask", "resume:ask:undefined", "touch:ask"]);
    h.fail = new Error("Session changed; reload the page");
    const rejected = await h.post("/api/sessions/ask/resume", {});
    assert.equal(rejected.status, 409);
    assert.deepEqual(await rejected.json(), { status: "rejected", error: "Session changed; reload the page" });
  });
});

const START = { submissionId: "7c9e6679-7425-40de-944b-e07fc1f90ae7", cwds: ["/tmp/repo-a"], group: "ui" };

test("the form's options name each favorite's directories, and never its instructions", async () => {
  await withServer(async (h) => {
    assert.deepEqual(await (await fetch(`${h.base}/api/new`)).json(), {
      repos: ["/tmp/repo-a", "/tmp/repo-b"], groups: ["default", "ui"], worktree: false, missing: ["/tmp/gone"], instanceId: "instance-1",
      favorites: [{ id: "f1", name: "hub", cwds: ["/tmp/repo-b", "/tmp/fav-only"], instructions: true }, { id: "f2", name: "old", cwds: ["/tmp/repo-a", "/tmp/gone"] }],
    });
  });
});

test("a new session starts in full folder paths, each once", async () => {
  await withServer(async (h) => {
    for (const [body, error] of [
      [{ cwds: [] }, /Choose a repository/],
      [{ cwds: "/tmp/repo-a" }, /Choose a repository/],
      [{ cwds: ["repo-a"] }, /Not a full folder path/],
      [{ cwds: ["/tmp/repo-a", "~/b"] }, /Not a full folder path/],
      [{ cwds: ["/tmp/a\0b"] }, /Not a full folder path/],
      [{ cwds: [7] }, /Not a full folder path/],
      [{ cwds: ["/tmp/repo-a", "/tmp/x/../repo-a/"] }, /listed twice/],
      [{ favorite: "nope" }, /favorite no longer exists/],
      [{ group: "  " }, /Group/], [{ group: "g".repeat(121) }, /Group/],
      [{ branch: " " }, /branch/], [{ branch: 4 }, /branch/], [{ branch: "a\nb" }, /branch/],
      [{ submissionId: undefined }, /Invalid start/],
    ] as const) {
      const refused = await h.post("/api/sessions", { ...START, ...body });
      assert.ok([400, 409].includes(refused.status), JSON.stringify(body));
      assert.match((await refused.json() as any).error, error);
    }
    assert.equal((await h.post("/api/sessions", START, { Origin: "https://evil.example.com" })).status, 403);
    assert.deepEqual(h.calls, []);
    // A refused start leaves its id free, so the corrected form can use it.
    const created = await h.post("/api/sessions", { ...START, group: " ui " });
    assert.deepEqual(await created.json(), { status: "accepted", id: "new-1" });
    // A folder the form did not list is as good as one it did, in its resolved spelling.
    await h.post("/api/sessions", { ...START, submissionId: START.submissionId.replace(/^7/u, "8"), cwds: ["/elsewhere/x/../y/"] });
    assert.deepEqual(h.calls, ['create:{"cwd":"/tmp/repo-a","group":"ui"}', 'create:{"cwd":"/elsewhere/y","group":"ui"}']);
  });
});

test("folders are listed only for the page itself, by a path in the body", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/folders", { path: "/tmp" }, { Origin: "https://evil.example.com" })).status, 403);
    assert.equal((await h.post("/api/folders", { path: "/tmp" }, { "Content-Type": "text/plain" })).status, 403);
    assert.equal((await fetch(`${h.base}/api/folders`)).status, 404);
    for (const path of [4, "/".repeat(5000)]) assert.equal((await h.post("/api/folders", { path })).status, 400);
    assert.deepEqual(h.calls, []);
    assert.equal((await (await h.post("/api/folders", {})).json() as any).name, "tmp");
    await h.post("/api/folders", { path: "~/x" });
    assert.deepEqual(h.calls, ["folders:undefined", "folders:~/x"]);
    h.fail = new FolderError("No permission to read: ~/x");
    const refused = await h.post("/api/folders", { path: "~/x" });
    assert.deepEqual([refused.status, await refused.json()], [409, { error: "No permission to read: ~/x" }]);
  });
});

test("a favorite gives a start its stored instructions, only while several directories are chosen", async () => {
  await withServer(async (h) => {
    const start = async (n: number, body: object) => {
      assert.equal((await h.post("/api/sessions", { ...START, submissionId: START.submissionId.replace(/^7/u, String(n)), favorite: "f1", ...body })).status, 200);
      return JSON.parse(h.calls.at(-1)!.slice("create:".length));
    };
    assert.deepEqual(await start(1, { cwds: ["/tmp/repo-b", "/tmp/fav-only"], branch: " topic ", workspaceInstructions: "injected" }),
      { cwd: "/tmp/repo-b", group: "ui", additionalCwds: ["/tmp/fav-only"], workspaceInstructions: "SECRET", worktree: { branch: "topic" } });
    // The directories shown win over the favorite's own; its instructions stay after an edit.
    assert.deepEqual(await start(2, { cwds: ["/tmp/repo-b", "/tmp/repo-a"] }), { cwd: "/tmp/repo-b", group: "ui", additionalCwds: ["/tmp/repo-a"], workspaceInstructions: "SECRET" });
    assert.deepEqual(await start(3, { cwds: ["/tmp/repo-b"] }), { cwd: "/tmp/repo-b", group: "ui" });
  });
});

test("a repeated submission joins its start, running or done, and never makes a second session", async () => {
  await withServer(async (h) => {
    let release!: () => void;
    h.starting = new Promise((done) => { release = done; });
    const both = [h.post("/api/sessions", START), h.post("/api/sessions", START)];
    while (!h.calls.length) await new Promise((done) => setTimeout(done, 5));
    const changed = await h.post("/api/sessions", { ...START, group: "other" });
    assert.equal(changed.status, 409);
    assert.match((await changed.json() as any).error, /already sent with other choices/);
    release();
    for (const answer of await Promise.all(both)) assert.deepEqual(await answer.json(), { status: "accepted", id: "new-1" });
    assert.deepEqual(await (await h.post("/api/sessions", START)).json(), { status: "accepted", id: "new-1" });
    assert.equal(h.calls.length, 1);

    // A retry of a start another server process took is refused: this one cannot know what became of it.
    const fresh = { ...START, submissionId: START.submissionId.replace(/^7/u, "8") };
    const restarted = await h.post("/api/sessions", { ...fresh, retryOf: "instance-0" });
    assert.equal(restarted.status, 409);
    assert.match((await restarted.json() as any).error, /Hub restarted/);
    assert.equal(h.calls.length, 1);
    // One that never arrived starts now.
    assert.equal((await h.post("/api/sessions", { ...fresh, retryOf: "instance-1" })).status, 200);
    assert.equal(h.calls.length, 2);
  });
});

test("a refused start is certain, whatever its text says", async () => {
  await withServer(async (h) => {
    h.fail = new Error("Branch already exists in /tmp/repo-a: fix-timeout");
    const refused = await h.post("/api/sessions", { ...START, branch: "fix-timeout" });
    assert.equal(refused.status, 409);
    assert.deepEqual(await refused.json(), { status: "rejected", error: "Branch already exists in /tmp/repo-a: fix-timeout" });
  });
});

test("saving a favorite takes full folder paths, each once, and copies the instructions of the one it came from", async () => {
  await withServer(async (h) => {
    for (const body of [{ cwds: ["repo-a"] }, { cwds: ["/tmp/repo-a", "~/b"] }, { cwds: ["/tmp/repo-a", "/tmp/repo-a"] }, { cwds: [] }, { name: " " }, { favorite: "nope" }]) {
      const refused = await h.post("/api/favorites", { name: "mine", cwds: ["/tmp/repo-a"], ...body });
      assert.ok([400, 409].includes(refused.status), JSON.stringify(body));
    }
    assert.deepEqual(h.calls, []);
    const saved = await h.post("/api/favorites", { name: " mine ", cwds: ["/tmp/repo-b", "/tmp/repo-a"], favorite: "f1" });
    assert.deepEqual(await saved.json(), { status: "accepted", favorite: { id: "f3", name: "mine", cwds: ["/tmp/repo-b", "/tmp/repo-a"], instructions: true } });
    assert.deepEqual(h.calls, ["favorite:mine:/tmp/repo-b,/tmp/repo-a:SECRET"]);
  });
});

test("the snapshot carries account limits and archived parents can be opened", async () => {
  await withServer(async (h) => {
    h.usage = { accounts: [{ producer: "p", id: "a", provider: "x", label: "Claude", fetchedAt: 1_000, windows: [{ id: "5h", label: "5h", remainingPercent: 41, resetAt: 9_000 }] }], histories: [], producers: ["p"], hiddenTimeZones: 0 };
    const response = await fetch(`${h.base}/api/events`);
    const reader = response.body!.getReader();
    const snapshot = JSON.parse(/data: (.*)\n/u.exec(new TextDecoder().decode((await reader.read()).value))![1]!);
    await reader.cancel();
    assert.deepEqual(snapshot.limits, [{ label: "Claude", stale: false, windows: [{ label: "5h", left: 41, resetAt: 9_000 }] }]);
    assert.deepEqual(snapshot.archived.map((row: any) => row.id), ["old"]);
    const detail = await (await fetch(`${h.base}/api/sessions/old?conversation=0`)).json() as any;
    assert.equal(detail.session.id, "old");
  }, [asking(), asking({ id: "old", tmuxSession: "pi-agent-hub-old", status: "stopped", bucket: "archived", bucketChangedAt: 500, context: undefined })]);
});

test("detail carries the card even when the session cannot interact, plus loaded skills and step chips", async () => {
  await withServer(async (h) => {
    h.state = { ...STATE, pending: [], skills: [{ name: "plan-md", description: "Plan" }, { name: "execute", description: `<b>${"d".repeat(300)}` }] };
    const live = await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any;
    assert.equal(live.card.doing, "Wiring");
    assert.deepEqual(live.interaction.skills.map((skill: any) => skill.name), ["plan-md", "execute"]);
    assert.equal(live.interaction.skills[1].description.startsWith("<b>d"), true);
    assert.equal([...live.interaction.skills[1].description].length, 160);
    assert.deepEqual(live.interaction.steps, { ids: ["plan-md", "execute"], pick: 1 });
    const stopped = await (await fetch(`${h.base}/api/sessions/off?conversation=0`)).json() as any;
    assert.equal(stopped.unavailable, "Session is not running");
    assert.equal(stopped.card.section, "backlog");
    assert.equal(stopped.session.id, "off");
    // A session that is still starting has no bridge yet: it says so, not that it needs a restart.
    const starting = await (await fetch(`${h.base}/api/sessions/new?conversation=0`)).json() as any;
    assert.equal(starting.unavailable, "Session is starting");
    const script = await fetch(`${h.base}/skill-reply.js`);
    assert.equal(script.status, 200);
    assert.match(await script.text(), /export function skillMatches/u);
  }, [
    asking({ workflow: { steps: [{ id: "plan-md", short: "pl" }, { id: "execute", short: "exe" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1, lens: { doing: "Wiring" } } }),
    asking({ id: "off", tmuxSession: "pi-agent-hub-off", status: "stopped", bucket: "backlog", bucketChangedAt: 5, interaction: undefined, context: undefined }),
    asking({ id: "new", tmuxSession: "pi-agent-hub-new", status: "starting", piSessionId: undefined, interaction: undefined, context: undefined }),
  ]);
});

test("archive, backlog and restore act only on the displayed conversation", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1", section: "active", closure: "done" })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1", section: "backlog" })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/backlog", { piSessionId: "pi-1", section: "active" })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/restore", { piSessionId: "pi-1", bucket: "archived", closure: "abandoned" })).status, 200);
    assert.deepEqual(h.calls, ["archive:ask:done:pi-1:active", "archive:ask:undefined:pi-1:backlog", "backlog:ask:pi-1:active", "restore:ask:pi-1:archived:abandoned"]);
    h.calls.length = 0;
    // A replaced conversation, a missing identity, a bad outcome, a Restore without its bucket, a subagent, a foreign origin.
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-old" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/backlog", {})).status, 409);
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1", section: "active", closure: "maybe" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/backlog", { piSessionId: "pi-1", section: "backlog" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/restore", { piSessionId: "pi-1" })).status, 400);
    assert.equal((await h.post("/api/sessions/kid/archive", { piSessionId: "pi-kid" })).status, 404);
    assert.equal((await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1" }, { Origin: "http://evil.test" })).status, 403);
    assert.deepEqual(h.calls, []);
    h.fail = new Error("session is closed; Reopen it first");
    const rejected = await h.post("/api/sessions/ask/backlog", { piSessionId: "pi-1", section: "active" });
    assert.equal(rejected.status, 409);
    assert.equal((await rejected.json() as any).error, "session is closed; Reopen it first");
  }, [asking(), asking({ id: "kid", tmuxSession: "pi-agent-hub-kid", kind: "subagent", parentId: "ask", piSessionId: "pi-kid" })]);
});

const actionsOf = async (h: Harness, id = "ask") => {
  const response = await fetch(`${h.base}/api/commands?session=${id}`);
  return { status: response.status, actions: response.ok ? (await response.json() as any).actions as any[] : [] };
};
const IDLE_PARENT = (overrides: Partial<RuntimeSession> = {}) => asking({ status: "idle", context: undefined, workflow: WORKFLOW, ...overrides });

function handoff(artifact: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return asking({ context: { version: 1, updatedAt: 10, attention: { requestId: "ready-1", kind: "ready", text: "Check this", artifact } }, ...overrides });
}

async function evidenceToken(h: Harness, label: string): Promise<string> {
  const entry = (await actionsOf(h)).actions.find((action) => action.name === "evidence");
  assert.equal(entry?.label, label);
  assert.equal(entry.enabled, true);
  const detail = await fetch(`${h.base}/api/sessions/ask?conversation=0`);
  const { session } = await detail.json() as { session: { evidence: { token: string } } };
  assert.equal(entry.token, session.evidence.token);
  return entry.token;
}

test("site redirects only to the exact visible handoff, without a read, stamp or referrer", async () => {
  const url = "https://www.mg3.dev/records?q=Tainy#asks";
  await withServer(async (h) => {
    const token = await evidenceToken(h, "Open www.mg3.dev");
    const path = `/api/sessions/ask/site?token=${token}`;
    const site = (suffix = path) => fetch(h.base + suffix, { redirect: "manual" });
    const ok = await site();
    assert.equal(ok.status, 302);
    assert.equal(ok.headers.get("location"), url);
    assert.equal(ok.headers.get("referrer-policy"), "no-referrer");
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal((await h.post("/api/sessions/ask/diff", { token })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/site", { token })).status, 404);
    for (const query of ["", "?token=old", `?token=${token}&url=https://other.test`, `?token=${token}&token=other`]) {
      const res = await site(`/api/sessions/ask/site${query}`);
      assert.ok(res.status >= 400);
      assert.equal(res.headers.has("location"), false);
    }
    for (const changed of [handoff("https://other.test/"), handoff("javascript:alert(1)"), handoff("file:///tmp/artifact"), handoff("https://u:p@host/"),
      handoff(url, { dismissedRequestId: "ready-1" }), handoff(url, { status: "running" }), handoff(url, { piSessionId: "replaced" }),
      handoff(url, { interaction: { version: 1, instanceId: "restart" } }), handoff(url, { piSessionId: undefined }), asking()]) {
      h.sessions = [changed];
      const res = await site();
      assert.equal(res.status, 409);
      assert.equal(res.headers.has("location"), false);
      assert.match((await res.json() as { error: string }).error, /handoff/i);
    }
    h.sessions = [handoff(url, { kind: "subagent", parentId: "owner" })];
    assert.equal((await site()).status, 404);
    assert.equal((await h.post("/api/sessions/ask/diff", { token })).status, 404);
    h.sessions = [];
    assert.equal((await site()).status, 404);
    assert.deepEqual(h.calls, []);
  }, [handoff(url)]);
});

test("diff reads only the bound working file against HEAD, without a bridge, mutation or stale result", async () => {
  await withServer(async (h) => {
    const cwd = h.staticDir;
    const git = (...args: string[]) => execFileSync("git", args, { cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    const file = join(cwd, "models.py");
    git("init", "-q");
    await writeFile(file, "old\n");
    git("add", "models.py", "index.html");
    git("-c", "user.name=Hub", "-c", "user.email=hub@example.test", "commit", "-qm", "baseline");
    h.sessions = [handoff("models.py", { cwd, interaction: undefined })];
    const token = await evidenceToken(h, "Review diff");
    const path = "/api/sessions/ask/diff";
    assert.deepEqual(await (await h.post(path, { token })).json(), { patch: "" });
    await writeFile(file, "staged\n");
    git("add", "models.py");
    await writeFile(file, "staged\nunstaged\n");
    await writeFile(join(cwd, "index.html"), "unrelated change\n");
    const indexPath = join(cwd, ".git", "index");
    const index = await readFile(indexPath);
    const result = await h.post(path, { token });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    const { patch } = await result.json() as { patch: string };
    assert.match(patch, /models\.py[\s\S]*-old\n\+staged\n\+unstaged/u);
    assert.doesNotMatch(patch, /unrelated|index\.html/u);
    assert.deepEqual(await readFile(indexPath), index);
    assert.equal((await h.post(path, { token }, { Origin: "https://other.test" })).status, 403);
    assert.equal((await h.post(path, { token }, { "Content-Type": "text/plain" })).status, 403);
    assert.equal((await h.post(path, { token, path: "index.html" })).status, 400);
    assert.equal((await fetch(`${h.base}${path}?token=${token}`)).status, 404);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/site?token=${token}`, { redirect: "manual" })).status, 409);
    const changed = handoff("index.html", { cwd, interaction: undefined });
    // Swap the request after dispatch, before the async Git read can settle.
    const initial = h.sessions;
    Object.defineProperty(h, "sessions", { configurable: true, get() {
      queueMicrotask(() => Object.defineProperty(h, "sessions", { configurable: true, writable: true, value: [changed] }));
      return initial;
    } });
    const late = await h.post(path, { token });
    assert.equal(late.status, 409);
    assert.doesNotMatch(await late.text(), /staged|unrelated/u);
    assert.equal((await h.post(path, { token })).status, 409);
    await writeFile(join(cwd, "plan.md"), "# Plan\n");
    h.sessions = [handoff("plan.md", { cwd })];
    assert.deepEqual(await (await h.post(path, { token: await evidenceToken(h, "Open file") })).json(), { text: "# Plan\n", path: "plan.md", added: true });
    h.sessions = [handoff("missing.md", { cwd })];
    const missing = await h.post(path, { token: await evidenceToken(h, "Open file") });
    assert.equal(missing.status, 409);
    assert.ok((await missing.json() as { error: string }).error);
    assert.deepEqual(h.calls, []);
  });
});

test("changes lists the session's own repositories and opens a file by its token only", async () => {
  await withServer(async (h) => {
    const cwd = h.staticDir;
    const git = (...args: string[]) => execFileSync("git", args, { cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    git("init", "-q");
    await writeFile(join(cwd, "models.py"), "old\n");
    git("add", ".");
    git("-c", "user.name=Hub", "-c", "user.email=hub@example.test", "commit", "-qm", "baseline");
    await writeFile(join(cwd, "models.py"), "new\n");
    // A stopped session with no conversation: only its folder is needed.
    h.sessions = [asking({ cwd, status: "stopped", interaction: undefined, piSessionId: undefined, context: undefined }), asking({ id: "kid", kind: "subagent", parentId: "ask", cwd })];
    const path = "/api/sessions/ask/changes";
    const listed = await h.post(path, {});
    assert.equal(listed.status, 200);
    assert.equal(listed.headers.get("cache-control"), "no-store");
    const { repos } = await listed.json() as any;
    assert.deepEqual(repos.map((repo: any) => repo.files.map((file: any) => [file.status, file.path, file.added, file.removed])), [[["M", "models.py", 1, 1]]]);
    // The answer names no folder of this machine.
    assert.doesNotMatch(JSON.stringify(repos), new RegExp(cwd));
    const { token } = repos[0].files[0];
    assert.match((await (await h.post(path, { token })).json() as any).patch, /-old\n\+new/u);
    for (const [body, status] of [[{ token: "models.py" }, 409], [{ token: "../models.py" }, 409], [{ path: "models.py" }, 400], [{ token, path: "x" }, 400], [{ token: 1 }, 400], [{ token: "x".repeat(65) }, 400]] as const) {
      assert.equal((await h.post(path, body)).status, status, JSON.stringify(body));
    }
    assert.equal((await h.post(path, {}, { Origin: "https://other.test" })).status, 403);
    assert.equal((await fetch(h.base + path)).status, 404);
    assert.equal((await h.post("/api/sessions/kid/changes", {})).status, 404);
    assert.deepEqual(h.calls, []);
  });
});

test("the commands route lists only the web's actions, in the table's order, with catalog labels", async () => {
  await withServer(async (h) => {
    h.state = IDLE;
    const { actions } = await actionsOf(h);
    assert.deepEqual(actions.map((action) => action.name), ["send", "next-skill", "changes", "shortcut", "rename", "move-group", "restart", "fork", "fork-compact", "mark-read", "later", "wake", "archive", "backlog", "restore", "web:compact", "web:reload", "delete"]);
    const by = (name: string) => actions.find((action) => action.name === name);
    assert.deepEqual(by("send"), { name: "send", label: "Reply", hint: "send, steer now, or queue for later from this card", key: "p", enabled: true });
    assert.deepEqual(by("next-skill"), { name: "next-skill", label: "Next: /review", hint: by("next-skill").hint, key: ">", enabled: true, skill: "review" });
    // No key: a configured shortcut's binding is a terminal key the page does not have.
    assert.deepEqual(by("shortcut"), { name: "shortcut", label: "Commit", hint: "send /skill:commit", enabled: true, index: 0, send: "/skill:commit" });
    // The terminal's ellipsis reaches the page as one character.
    assert.equal(by("archive").label, "Archive…");
    assert.equal(by("restore").reason, "session already active");
    assert.equal(by("mark-read").reason, "session has no unread attention");
    assert.equal(by("web:compact").enabled, true);
    // Session actions with the dashboard's keys; Restart has no "restart all" on the web.
    assert.deepEqual(["rename", "move-group", "restart", "fork", "fork-compact", "delete"].map((name) => [by(name).label, by(name).key]),
      [["Rename…", "R"], ["Move group…", "g"], ["Restart…", "r"], ["Fork…", "f"], ["Fork and compact…", "F"], ["Delete…", "d"]]);
    // Never on the web: pins, open in Pi, pickers, views and filters.
    const names = new Set(actions.map((action) => action.name));
    for (const name of ["open", "sync-name", "rename-group", "finish-worktree", "skills", "mcp", "pin", "slot-1", "close-pin", "size-increase", "info", "message", "copy-path", "reorder-up", "focus-follow", "stop-turn", "compact"]) {
      assert.equal(names.has(name), false, name);
    }
    assert.equal(actions.some((action) => /^(filter|view|session):/u.test(action.name)), false);
  }, [IDLE_PARENT()]);
});

test("the commands route offers Answer only for a pending questionnaire, and Compact and Reload only while idle", async () => {
  await withServer(async (h) => {
    h.state = STATE;
    const pending = (await actionsOf(h)).actions;
    assert.equal(pending[0].name, "answer");
    assert.equal(pending[0].key, "Tab");
    h.state = { ...IDLE, messageDelivery: "busy" };
    const busy = (await actionsOf(h)).actions;
    assert.equal(busy.some((action) => action.name === "answer"), false);
    // The dashboard's own Stop turn and Compact never reach the page: it has its Stop button and web:compact.
    assert.equal(busy.some((action) => action.name === "stop-turn" || action.name === "compact"), false);
    for (const name of ["web:compact", "web:reload"]) {
      const action = busy.find((item) => item.name === name);
      assert.equal(action.enabled, false, name);
      assert.equal(action.reason, "Pi is busy; wait until the agent is idle");
    }
  }, [IDLE_PARENT()]);
});

test("Next skill and its route refuse a pending question with the same reason", async () => {
  await withServer(async (h) => {
    h.state = { ...IDLE, pending: STATE.pending };
    const next = (await actionsOf(h)).actions.find((action) => action.name === "next-skill");
    assert.equal(next.enabled, false);
    assert.equal(next.reason, "Answer the pending question first");
    const refused = await h.post("/api/sessions/ask/next", { ...TARGET, skill: "review" });
    assert.equal(refused.status, 409);
    assert.equal((await refused.json() as any).error, "Answer the pending question first");
    assert.deepEqual(h.calls, []);
  }, [IDLE_PARENT()]);
});

test("Archive and its route refuse an archived session with the same reason", async () => {
  await withServer(async (h) => {
    const archive = (await actionsOf(h)).actions.find((action) => action.name === "archive");
    assert.equal(archive.enabled, false);
    assert.equal(archive.reason, "Session is already archived");
    const refused = await h.post("/api/sessions/ask/archive", { piSessionId: "pi-1", section: "active", closure: "done" });
    assert.equal(refused.status, 409);
    assert.equal((await refused.json() as any).error, "Session is already archived");
    assert.deepEqual(h.calls, []);
    // Restore is still offered.
    assert.equal((await actionsOf(h)).actions.find((action) => action.name === "restore").enabled, true);
  }, [IDLE_PARENT({ bucket: "archived", bucketChangedAt: 5 })]);
});

test("when the bridge cannot be read, bridge actions say why and registry actions stay", async () => {
  await withServer(async (h) => {
    h.stateFail = new Error("Session interaction unavailable");
    const { actions } = await actionsOf(h);
    for (const name of ["send", "next-skill", "shortcut", "web:compact", "web:reload"]) {
      const action = actions.find((item) => item.name === name);
      assert.equal(action.enabled, false, name);
      assert.equal(action.reason, "Session interaction unavailable", name);
    }
    for (const name of ["mark-read", "archive", "backlog"]) assert.equal(actions.find((item) => item.name === name).enabled, true, name);
    assert.ok(actions.some((item) => item.name === "restore"));
  }, [asking({ workflow: WORKFLOW })]);
  // A stopped session has no bridge: the detail's own reason.
  await withServer(async (h) => {
    const send = (await actionsOf(h)).actions.find((action) => action.name === "send");
    assert.equal(send.reason, "Session is not running");
  }, [IDLE_PARENT({ status: "stopped" })]);
});

test("the commands route refuses a subagent or an unknown id and bounds its strings", async () => {
  await withServer(async (h) => {
    assert.equal((await actionsOf(h, "kid")).status, 404);
    assert.equal((await actionsOf(h, "nobody")).status, 404);
    assert.equal((await fetch(`${h.base}/api/commands`)).status, 404);
    h.state = IDLE;
    h.shortcuts = [{ key: "c", send: "/skill:commit", label: `\u001b[31m${"x".repeat(400)}` }];
    const shortcut = (await actionsOf(h)).actions.find((action) => action.name === "shortcut");
    assert.ok([...shortcut.label].length <= 80, shortcut.label);
    assert.equal(shortcut.label.includes("\u001b"), false);
    assert.ok(shortcut.label.endsWith("…"));
  }, [IDLE_PARENT(), CHILD]);
});

test("a reply that is not a palette action is accepted as before", async () => {
  await withServer(async (h) => {
    h.state = { ...IDLE, messageDelivery: "busy" };
    // Compact and Reload are advice in the palette; the bridge's own refusal stays authoritative.
    assert.equal((await h.post("/api/sessions/ask/reply", { ...TARGET, text: "/compact", delivery: "send" })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/reply", { ...TARGET, text: "keep going", delivery: "steer" })).status, 200);
    assert.deepEqual(h.calls, ["send:inst-1:send:/compact", "touch:ask", "send:inst-1:steer:keep going", "touch:ask"]);
  }, [IDLE_PARENT()]);
});

test("the allowlist matches the exact action name each catalog command carries", () => {
  const commands = buildDashboardCommands({ sessions: [asking()], selectedId: "ask", interactionState: STATE, configuredShortcuts: [{ key: "c", send: "/c" }], capabilities: { answerQuestion: true } });
  const ids = (action: string) => commands.filter((command) => command.action === action).map((command) => command.id);
  assert.deepEqual(ids("send"), ["action:ask:send"]);
  assert.deepEqual(ids("answer"), ["action:ask:answer:pi-1:inst-1:call-1"]);
  assert.deepEqual(ids("shortcut"), ["shortcut:ask:0:c:pi-1:inst-1"]);
  // Fleet-wide commands whose ids share the `action:` prefix are not session actions.
  assert.equal(commands.find((command) => command.id === "action:close-idle-subagents-all")?.action, undefined);
  assert.equal(commands.find((command) => command.id === "view:next-request")?.action, undefined);
});

const managed = (overrides: Partial<ManagedSession> = {}): ManagedSession => ({
  id: "ask", title: "Ask", cwd: "/tmp/ask", group: "default", tmuxSession: "pi-agent-hub-ask", status: "waiting", createdAt: 1, updatedAt: 1, piSessionId: "pi-1", ...overrides,
});

test("rename and move group take one bounded nonblank line for the displayed conversation", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/rename", { piSessionId: "pi-1", title: "  Better name " })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/group", { piSessionId: "pi-1", group: "ui" })).status, 200);
    assert.deepEqual(h.calls, ["rename:ask:Better name:pi-1", "touch:ask", "group:ask:ui:pi-1"]);
    h.calls.length = 0;
    for (const [action, field] of [["rename", "title"], ["group", "group"]] as const) {
      for (const value of ["", "   ", "two\nlines", "x".repeat(121), 7]) {
        assert.equal((await h.post(`/api/sessions/ask/${action}`, { piSessionId: "pi-1", [field]: value })).status, 400, `${action} ${JSON.stringify(value)}`);
      }
      assert.equal((await h.post(`/api/sessions/ask/${action}`, { piSessionId: "pi-1", [field]: "x".repeat(120) })).status, 200);
      assert.equal((await h.post(`/api/sessions/ask/${action}`, { piSessionId: "pi-old", [field]: "Fine" })).status, 409);
      assert.equal((await h.post(`/api/sessions/kid/${action}`, { piSessionId: "pi-kid", [field]: "Fine" })).status, 404);
    }
    assert.deepEqual(h.calls, [`rename:ask:${"x".repeat(120)}:pi-1`, "touch:ask", `group:ask:${"x".repeat(120)}:pi-1`]);
  }, [asking(), asking({ id: "kid", tmuxSession: "pi-agent-hub-kid", kind: "subagent", parentId: "ask", piSessionId: "pi-kid" })]);
});

test("rename's refusals are rejected, an unconfirmed rename is Delivery unknown, and the palette gives the catalog's reasons", async () => {
  await withServer(async (h) => {
    h.fail = new Error("linked ticket owns the session name");
    assert.deepEqual(await (await h.post("/api/sessions/ask/rename", { piSessionId: "pi-1", title: "New" })).json(), { status: "rejected", error: "linked ticket owns the session name" });
    h.fail = new Error("Rename was not confirmed; reload the Hub extension in Pi and retry");
    const unknown = await h.post("/api/sessions/ask/rename", { piSessionId: "pi-1", title: "New" });
    assert.equal(unknown.status, 504);
    assert.equal((await unknown.json() as any).status, "unknown");
    h.fail = undefined;
    h.calls.length = 0;
    // A linked ticket and a stopped session: the palette entry and the route give the same reason, before any call.
    h.sessions = [asking({ context: { version: 1, updatedAt: 10, ticket: { id: "web-parity-008" } } })];
    const linked = (await actionsOf(h)).actions.find((action) => action.name === "rename");
    assert.equal(linked.reason, "linked ticket owns the session name");
    assert.deepEqual(await (await h.post("/api/sessions/ask/rename", { piSessionId: "pi-1", title: "New" })).json(), { error: "linked ticket owns the session name" });
    h.sessions = [asking({ status: "stopped", interaction: undefined })];
    assert.equal((await actionsOf(h)).actions.find((action) => action.name === "rename").reason, "restart the Pi session before renaming");
    assert.equal((await (await h.post("/api/sessions/ask/rename", { piSessionId: "pi-1", title: "New" })).json() as any).error, "restart the Pi session before renaming");
    assert.equal((await actionsOf(h)).actions.find((action) => action.name === "move-group").enabled, true);
    assert.deepEqual(h.calls, []);
  });
});

test("restart takes a known mode for the displayed conversation and reports the dispatcher's refusal", async () => {
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/restart", { piSessionId: "pi-1", mode: "fresh" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/restart", { piSessionId: "pi-1" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/restart", { piSessionId: "pi-old", mode: "resume" })).status, 409);
    assert.deepEqual(h.calls, []);
    assert.equal((await h.post("/api/sessions/ask/restart", { piSessionId: "pi-1", mode: "resume" })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/restart", { piSessionId: "pi-1", mode: "new" })).status, 200);
    assert.deepEqual(h.calls, ["restart:ask:resume:pi-1", "touch:ask", "restart:ask:new:pi-1", "touch:ask"]);
    h.fail = new Error("Session is starting; try again in a minute");
    assert.deepEqual(await (await h.post("/api/sessions/ask/restart", { piSessionId: "pi-1", mode: "new" })).json(), { status: "rejected", error: "Session is starting; try again in a minute" });
  });
});

test("fork returns the new id, refuses a worktree session with the dashboard's reason, and carries a late step's note", async () => {
  const worktree = { worktreeOwnedByHub: true, worktreePath: "/tmp/wt", worktreeRepoRoot: "/tmp/src", worktreeBranch: "b", worktreeBaseBranch: "main" };
  await withServer(async (h) => {
    assert.deepEqual(await (await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1" })).json(), { status: "accepted", id: "forked" });
    assert.equal((await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1", group: "ui", compact: true })).status, 200);
    assert.equal((await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1", compact: "yes" })).status, 400);
    assert.equal((await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1", group: "a\nb" })).status, 400);
    assert.deepEqual(h.calls, ['fork:ask:{}:pi-1', 'fork:ask:{"group":"ui","compact":true}:pi-1']);
    h.forkResult = { id: "forked", note: "Forked; compaction did not finish: timed out" };
    assert.deepEqual(await (await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1", compact: true })).json(), { status: "accepted", id: "forked", note: "Forked; compaction did not finish: timed out" });
    // A definite refusal stays Rejected even when it carries words like "timeout" (a title, for example).
    h.fail = new Error("Cannot fork Fix timeout handling: Pi session history is not saved yet");
    assert.equal((await (await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1" })).json() as any).status, "rejected");
    h.fail = new Error("Cannot fork source: Pi session history is not saved yet");
    assert.equal((await (await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1" })).json() as any).status, "rejected");
    h.fail = undefined;
    h.calls.length = 0;
    h.sessions = [asking(worktree)];
    const reason = (await actionsOf(h)).actions.find((action) => action.name === "fork").reason;
    assert.equal(reason, "Hub-owned worktree sessions cannot be forked");
    assert.deepEqual(await (await h.post("/api/sessions/ask/fork", { piSessionId: "pi-1" })).json(), { error: reason });
    assert.deepEqual(h.calls, []);
  });
});

test("delete refuses a wrong title, a stale conversation, a worktree session, a subagent and an id prefix before any call", async () => {
  const long = `${"L".repeat(130)}`;
  await withServer(async (h) => {
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1", title: "Other" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-old", title: "Ask" })).status, 409);
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1" })).status, 400);
    assert.equal((await h.post("/api/sessions/as/delete", { piSessionId: "pi-1", title: "Ask" })).status, 404);
    assert.equal((await h.post("/api/sessions/kid/delete", { piSessionId: "pi-kid", title: "Ask" })).status, 404);
    h.sessions = [asking({ worktreeOwnedByHub: true, worktreePath: "/tmp/wt", worktreeRepoRoot: "/tmp/src", worktreeBranch: "b", worktreeBaseBranch: "main" })];
    assert.equal((await actionsOf(h)).actions.find((action) => action.name === "delete").reason, "Finish or discard its worktree in the dashboard first");
    assert.deepEqual(await (await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1", title: "Ask" })).json(), { error: "Finish or discard its worktree in the dashboard first" });
    assert.deepEqual(h.calls, []);
    h.sessions = [asking()];
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1", title: "Ask" })).status, 200);
    assert.deepEqual(h.calls, ["delete:ask:Ask:pi-1"]);
    // A title longer than the display bound is confirmed in its displayed form, never the raw one.
    h.calls.length = 0;
    h.sessions = [asking({ title: long })];
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1", title: long })).status, 409);
    const shown = `${"L".repeat(119)}…`;
    assert.equal((await h.post("/api/sessions/ask/delete", { piSessionId: "pi-1", title: shown })).status, 200);
    assert.deepEqual(h.calls, [`delete:ask:${shown}:pi-1`]);
  }, [asking(), asking({ id: "kid", tmuxSession: "pi-agent-hub-kid", kind: "subagent", parentId: "ask", piSessionId: "pi-kid" })]);
});

test("archive, backlog, restore, group and mark read answer with an undo token; a no-op change mints none", async () => {
  await withServer(async (h) => {
    const changed = (field: keyof ManagedSession, before: unknown, after: unknown): RegistryChange => ({ before: [managed({ [field]: before })], after: [managed({ [field]: after })] });
    const cases: [string, unknown, RegistryChange, string, string][] = [
      ["archive", { piSessionId: "pi-1", section: "active", closure: "done" }, changed("bucket", undefined, "archived"), "Archived · Done", "Archive undone"],
      ["backlog", { piSessionId: "pi-1", section: "active" }, changed("bucket", undefined, "backlog"), "Backlog", "Backlog undone"],
      ["restore", { piSessionId: "pi-1", bucket: "backlog" }, changed("bucket", "backlog", undefined), "Active", "Restore undone"],
      ["group", { piSessionId: "pi-1", group: "ui" }, changed("group", "default", "ui"), "Group ui", "Move undone"],
      ["read", { piSessionId: "pi-1", requestId: "req-1" }, changed("acknowledgedAt", undefined, 5), "Marked read", "Mark read undone"],
    ];
    for (const [action, body, change, label, undone] of cases) {
      h.change = change;
      const answer = await (await h.post(`/api/sessions/ask/${action}`, body)).json() as any;
      assert.equal(answer.status, "accepted", action);
      assert.equal(answer.undo.label, label, action);
      assert.equal(answer.undo.undone, undone, action);
      assert.match(answer.undo.token, /^[0-9a-f-]{36}$/u);
      h.change = { before: change.before, after: change.before };
      assert.deepEqual(await (await h.post(`/api/sessions/ask/${action}`, body)).json(), { status: "accepted" }, `${action} no-op`);
    }
  });
});

test("an undo applies once, then Nothing to undo; a refused undo spends its token; one token raced twice applies once", async () => {
  await withServer(async (h) => {
    const mint = async () => {
      h.change = { before: [managed()], after: [managed({ bucket: "backlog" })] };
      return ((await (await h.post("/api/sessions/ask/backlog", { piSessionId: "pi-1", section: "active" })).json()) as any).undo.token as string;
    };
    const token = await mint();
    assert.deepEqual(await (await h.post("/api/undo", { token })).json(), { status: "accepted", sessionId: "ask", label: "Backlog" });
    assert.deepEqual(await (await h.post("/api/undo", { token })).json(), { status: "rejected", error: "Nothing to undo" });
    assert.deepEqual(await (await h.post("/api/undo", { token: "unknown" })).json(), { status: "rejected", error: "Nothing to undo" });
    assert.equal((await h.post("/api/undo", {})).status, 400);
    const spent = await mint();
    h.fail = new Error("Ask changed since; nothing undone");
    assert.deepEqual(await (await h.post("/api/undo", { token: spent })).json(), { status: "rejected", error: "Ask changed since; nothing undone" });
    h.fail = undefined;
    assert.deepEqual(await (await h.post("/api/undo", { token: spent })).json(), { status: "rejected", error: "Nothing to undo" });
    // A title that reads like a timeout is still a definite refusal.
    const titled = await mint();
    h.fail = new Error("Fix timeout handling changed since; nothing undone");
    assert.deepEqual(await (await h.post("/api/undo", { token: titled })).json(), { status: "rejected", error: "Fix timeout handling changed since; nothing undone" });
    h.fail = undefined;
    const raced = await mint();
    const answers = await Promise.all([h.post("/api/undo", { token: raced }), h.post("/api/undo", { token: raced })].map(async (response) => (await (await response).json() as any).status));
    assert.deepEqual(answers.sort(), ["accepted", "rejected"]);
    assert.equal(h.undone.length, 2);
  });
});

test("an undo token expires after ten minutes", async () => {
  let clock = 1_000;
  await withServer(async (h) => {
    h.change = { before: [managed()], after: [managed({ bucket: "backlog" })] };
    const { undo } = await (await h.post("/api/sessions/ask/backlog", { piSessionId: "pi-1", section: "active" })).json() as any;
    clock += 10 * 60_000;
    assert.deepEqual(await (await h.post("/api/undo", { token: undo.token })).json(), { status: "rejected", error: "Nothing to undo" });
    assert.equal(h.undone.length, 0);
  }, [asking()], () => clock);
});

test("usage returns the dashboard's aggregation for each period, bounded, with limits and pace", async () => {
  const { aggregateUsage, mergeUsageSnapshots, parseUsageSnapshot, mergeUsageBuckets, usagePace, USAGE_PERIODS } = await import("../src/core/usage.js");
  const { usageFixture, USAGE_NOW } = await import("./usage-fixture.js");
  const data = mergeUsageSnapshots([parseUsageSnapshot(usageFixture(), USAGE_NOW)!]);
  await withServer(async (h) => {
    h.usage = data;
    for (const period of USAGE_PERIODS) {
      const body = await (await fetch(`${h.base}/api/usage?period=${period}`)).json() as any;
      const models = aggregateUsage(data, period, "cost", "models", USAGE_NOW);
      const projects = aggregateUsage(data, period, "cost", "projects", USAGE_NOW);
      assert.equal(body.period, period);
      assert.equal(body.total.cost, models.total.estimated);
      assert.equal(body.total.tokens, models.total.tokens);
      assert.equal(body.total.savings, models.total.savings);
      assert.deepEqual(body.buckets.map((bucket: any) => bucket.cost), mergeUsageBuckets(models.buckets, 30).map((bucket) => bucket.total));
      assert.ok(body.buckets.length <= 30);
      assert.ok(body.models.length <= 12);
      const first = models.breakdown[0]!;
      assert.deepEqual(body.models[0], { name: first.name, messages: first.messages, input: first.input, output: first.output, cache: first.cacheRead + first.cacheWrite, cost: first.unpriced ? null : first.estimated });
      if (period === "24h") {
        assert.equal(body.projects, undefined);
        assert.equal(body.projectsUnavailable, true);
      } else {
        assert.deepEqual(body.projects[0], { name: "pi-agent-hub", sessions: projects.breakdown[0]!.sessions, tokens: projects.breakdown[0]!.tokens, cost: projects.breakdown[0]!.estimated });
      }
    }
    const all = await (await fetch(`${h.base}/api/usage?period=90d`)).json() as any;
    assert.ok(all.models.some((row: any) => row.cost === null), "an unpriced model has no cost");
    assert.equal(all.producers[0], "pi-accounts");
    assert.equal(all.updatedAt, USAGE_NOW);
    const codex = all.limits.find((account: any) => account.label === "Codex 1");
    assert.deepEqual(codex.windows[0], { label: "5h", left: 72, resetAt: USAGE_NOW + 5_400_000, pace: usagePace(data.accounts[0]!.windows[0]!, USAGE_NOW)!.kind });
    assert.equal(all.limits.find((account: any) => account.label === "Claude 2").windows.length, 0);
  }, [asking()], () => USAGE_NOW);
});

test("usage caps its rows and buckets, rejects an unknown period and is empty without data", async () => {
  await withServer(async (h) => {
    assert.deepEqual(await (await fetch(`${h.base}/api/usage?period=24h`)).json(), {});
    const day = (n: number) => new Date(Date.UTC(2026, 10, 2) - n * 86_400_000).toISOString().slice(0, 10);
    h.usage = { accounts: [], producers: ["p"], hiddenTimeZones: 0, histories: [{ generatedAt: 1, source: "s", timeZone: "UTC", providers: [], hourly: [],
      daily: Array.from({ length: 40 }, (_, n) => ({ day: day(n), provider: "x", model: `m${n}`, messages: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0, estimatedCost: n })),
      projects: [...Array.from({ length: 40 }, (_, n) => ({ day: day(0), project: `/p/${n}`, sessions: 1, messages: 1, tokens: n, cost: 0, estimatedCost: n })),
        { day: day(0), project: "C:\\work\\win-repo", sessions: 1, messages: 1, tokens: 1, cost: 0, estimatedCost: 100 }] }] };
    const body = await (await fetch(`${h.base}/api/usage?period=90d`)).json() as any;
    assert.equal(body.models.length, 12);
    assert.equal(body.projects.length, 12);
    assert.equal(body.projects[0].name, "win-repo", "the last folder only, for either separator");
    assert.ok(body.projects.every((row: any) => !/[\\/]/u.test(row.name)));
    assert.equal(body.buckets.length, 30);
    assert.equal(body.limits, undefined);
    assert.equal((await fetch(`${h.base}/api/usage?period=1y`)).status, 400);
    assert.equal((await fetch(`${h.base}/api/usage`)).status, 400);
  }, [asking()], () => Date.UTC(2026, 10, 2, 12));
});

test("the snapshot's limits carry no pace, which moves with the clock", async () => {
  await withServer(async (h) => {
    h.usage = { accounts: [{ producer: "p", id: "a", provider: "x", label: "C", fetchedAt: 1_000, windows: [{ id: "5h", label: "5h", remainingPercent: 41, resetAt: 9_000, durationMs: 18_000 }] }], histories: [], producers: ["p"], hiddenTimeZones: 0 };
    const response = await fetch(`${h.base}/api/events`);
    const reader = response.body!.getReader();
    const snapshot = JSON.parse(/data: (.*)\n/u.exec(new TextDecoder().decode((await reader.read()).value))![1]!);
    await reader.cancel();
    assert.equal("pace" in snapshot.limits[0].windows[0], false);
  });
});

/** A GET with exactly these headers (fetch adds its own Accept-Encoding and decodes), its body left encoded. */
function rawGet(base: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((done, fail) => {
    request(`${base}${path}`, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on("error", fail).end();
  });
}

test("a missing static file answers 404 no-store, never an empty 200, also for a font cached for good", async () => {
  await withServer(async (h) => {
    for (const path of ["/app.js", "/fonts/hub-mono-400.v2.woff2"]) {
      const response = await rawGet(h.base, path, { "Accept-Encoding": "gzip" });
      assert.equal(response.status, 404, path);
      assert.equal(response.headers["cache-control"], "no-store", path);
      assert.equal(response.headers.etag, undefined, path);
    }
  });
});

test("static files revalidate by ETag, compress when accepted, and a changed file is served fresh", async () => {
  await withServer(async (h) => {
    const script = `export const value = "${"page ".repeat(400)}";\n`;
    await writeFile(join(h.staticDir, "app.js"), script);
    const plain = await rawGet(h.base, "/app.js");
    assert.equal(plain.status, 200);
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.body.toString(), script);
    assert.equal(plain.headers["cache-control"], "no-cache");
    assert.equal(plain.headers.vary, "Accept-Encoding");
    const tag = plain.headers.etag as string;
    assert.match(tag, /^W\/"/u);
    const gzipped = await rawGet(h.base, "/app.js", { "Accept-Encoding": "gzip, deflate" });
    assert.equal(gzipped.headers["content-encoding"], "gzip");
    assert.equal(gunzipSync(gzipped.body).toString(), script);
    assert.ok(gzipped.body.length < script.length / 10);
    const brotli = await rawGet(h.base, "/app.js", { "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(brotli.headers["content-encoding"], "br");
    assert.equal(brotliDecompressSync(brotli.body).toString(), script);
    // One tag names the bytes, whatever the encoding.
    assert.equal(gzipped.headers.etag, tag);
    assert.equal(brotli.headers.etag, tag);
    const unchanged = await rawGet(h.base, "/app.js", { "Accept-Encoding": "gzip", "If-None-Match": tag });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.body.length, 0);
    assert.equal(unchanged.headers.etag, tag);
    await writeFile(join(h.staticDir, "app.js"), "export const value = 2;\n");
    const changed = await rawGet(h.base, "/app.js", { "If-None-Match": tag });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.toString(), "export const value = 2;\n");
    assert.notEqual(changed.headers.etag, tag);
  });
});

test("fonts keep their lasting cache and are never recompressed", async () => {
  await withServer(async (h) => {
    await mkdir(join(h.staticDir, "fonts"));
    const font = Buffer.alloc(4096, 7);
    await writeFile(join(h.staticDir, "fonts", "hub-mono-400.v2.woff2"), font);
    const response = await rawGet(h.base, "/fonts/hub-mono-400.v2.woff2", { "Accept-Encoding": "gzip, br" });
    assert.equal(response.status, 200);
    assert.equal(response.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(response.headers["content-encoding"], undefined);
    assert.deepEqual(response.body, font);
  });
});

test("a compressed stream delivers each event as it is sent, and a client without compression gets the plain stream", async () => {
  await withServer(async (h) => {
    const plain = await rawStream(h.base, {});
    assert.equal(plain.res.headers["content-encoding"], undefined);
    assert.equal((await plain.next()).tiers[0].sessions[0].title, "Ask");
    const zipped = await rawStream(h.base, { "Accept-Encoding": "gzip, deflate, br;q=0" });
    assert.equal(zipped.res.headers["content-encoding"], "gzip");
    const brotli = await rawStream(h.base, { "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(brotli.res.headers["content-encoding"], "br");
    for (const stream of [zipped, brotli]) assert.equal((await stream.next()).tiers[0].sessions[0].title, "Ask");
    // The second frame decodes before anything else is sent: nothing waits in the compressor.
    h.sessions = [asking({ title: "Renamed" })];
    h.publish();
    for (const stream of [zipped, brotli, plain]) {
      assert.equal((await stream.next()).tiers[0].sessions[0].title, "Renamed");
      stream.res.destroy();
    }
  });
});

test("one changed row costs a browser little, also when the snapshot is far larger than gzip's 32 KB window", async () => {
  await withServer(async (h) => {
    // Titles that do not repeat within a frame: only the frame before it can make the next one small.
    const rows = Array.from({ length: 300 }, (_, index) => asking({ id: `s${index}`, title: randomBytes(60).toString("hex") }));
    h.sessions = rows;
    const stream = await rawStream(h.base, { "Accept-Encoding": "gzip, deflate, br" });
    let bytes = 0;
    stream.res.on("data", (chunk: Buffer) => { bytes += chunk.length; });
    assert.ok(JSON.stringify(await stream.next()).length > 100_000);
    const first = bytes;
    h.sessions = rows.map((row, index) => index === 150 ? { ...row, title: "Renamed" } : row);
    h.publish();
    assert.match(JSON.stringify(await stream.next()), /"Renamed"/u);
    assert.ok(bytes - first < 2_000, `${bytes - first} bytes after a first frame of ${first}`);
    stream.res.destroy();
  });
});

/**
 * The event stream read frame by frame, decoded as a browser does. A frame must arrive well inside the ping interval:
 * one held back in the compressor fails rather than waits for the next write.
 */
async function rawStream(base: string, headers: Record<string, string>) {
  const res = await new Promise<IncomingMessage>((done, fail) => { request(`${base}/api/events`, { headers }, done).on("error", fail).end(); });
  const coding = res.headers["content-encoding"];
  const body = coding === "br" ? res.pipe(createBrotliDecompress()) : coding === "gzip" ? res.pipe(createGunzip()) : res;
  let text = "";
  let ended = false;
  const waiting: (() => void)[] = [];
  const wakeAll = () => { for (const wake of waiting.splice(0)) wake(); };
  body.on("data", (chunk: Buffer) => { text += chunk.toString(); wakeAll(); });
  for (const event of ["end", "close", "error"]) body.on(event, () => { ended = true; wakeAll(); });
  const next = async (): Promise<any> => {
    const deadline = Date.now() + 1_000;
    for (;;) {
      const match = /event: snapshot\ndata: (.*)\n\n/u.exec(text);
      if (match) { text = text.slice(match.index + match[0].length); return JSON.parse(match[1]!); }
      if (ended) throw new Error("Stream ended before a snapshot");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("No snapshot within 1 s");
      await new Promise<void>((wake) => { waiting.push(wake); setTimeout(wake, left); });
    }
  };
  return { res, next };
}

test("a client that stops reading is dropped before its stream holds more than the bound", async () => {
  for (const encoding of ["identity", "gzip", "br"]) {
    // Titles that do not repeat, so even the compressed stream grows.
    let tick = 0;
    const fleet = () => Array.from({ length: 300 }, (_, index) => asking({ id: `s${index}`, title: randomBytes(60).toString("hex"), piSessionId: `pi-${index}-${tick}` }));
    const web = createWebServer({ staticDir: tmpdir(), sessions: fleet, loadState: async () => STATE, loadConversation: async () => ({ branchId: "b", revision: "r", items: [] }),
      submitAnswer: async () => {}, sendMessage: async () => {}, acknowledge: async () => {}, touch: async () => {}, open: async () => {} });
    await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
    const port = (web.server.address() as AddressInfo).port;
    const socket = connect(port, "127.0.0.1");
    socket.write(`GET /api/events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept-Encoding: ${encoding}\r\n\r\n`);
    socket.pause();
    const connections = () => new Promise<number>((done, fail) => web.server.getConnections((error, count) => error ? fail(error) : done(count)));
    try {
      await new Promise((done) => setTimeout(done, 50));
      assert.equal(await connections(), 1, encoding);
      let frames = 0;
      while (await connections() && frames < 2_000) {
        tick += 1;
        web.publish();
        frames += 1;
        await new Promise((done) => setImmediate(done));
      }
      assert.equal(await connections(), 0, `${encoding}: dropped after ${frames} frames`);
    } finally {
      socket.destroy();
      await web.close();
    }
  }
});

test("a frame larger than the bound still reaches a reader with nothing queued", async () => {
  await withServer(async (h) => {
    h.theme = { css: "", key: "k".repeat(1_200_000) };
    for (const headers of [{}, { "Accept-Encoding": "gzip" }, { "Accept-Encoding": "br" }] as Record<string, string>[]) {
      const stream = await rawStream(h.base, headers);
      assert.equal((await stream.next()).look.length, 1_200_000);
      stream.res.destroy();
    }
  });
});

const PROMPT_TOKEN = "a".repeat(64);
const PICK = { branchId: "b", entryId: "m1", forkToken: PROMPT_TOKEN };
const SUBMISSION = "11111111-1111-4111-8111-111111111111";
const EDIT = { ...TARGET, ...PICK, submissionId: SUBMISSION, text: "Use DuckDB" };
const saved = (overrides: Partial<RuntimeSession> = {}) => asking({ sessionFile: "/tmp/ask.jsonl", ...overrides });
const FORK_PATH = "/api/sessions/ask/fork-from-message";

/** The engine as the routes see it: each call is logged with its exact input. */
function forkEngine(h: Harness, overrides: Partial<NonNullable<WebServerDeps["messageFork"]>> = {}) {
  h.messageFork = {
    async check(target, selection) { h.calls.push(`check:${target.instanceId}:${JSON.stringify(selection)}`); },
    async create(input) { h.calls.push(`message-fork:${JSON.stringify(input)}`); return { status: "accepted", forkId: "fork-1" }; },
    async find(id, attempt) { h.calls.push(`find:${id}:${JSON.stringify(attempt)}`); return { status: "found", forkId: "fork-1", forkPiSessionId: "pi-fork" }; },
    ...overrides,
  };
}

test("both parent reads carry a prompt's fork token; children and previews never do", async () => {
  await withServer(async (h) => {
    forkEngine(h);
    h.items = [{ id: "m1", role: "user", text: "Use SQLite", forkToken: PROMPT_TOKEN }];
    const detail = await (await fetch(`${h.base}/api/sessions/ask`)).json() as any;
    assert.equal(detail.conversation.items[0].forkToken, PROMPT_TOKEN);
    assert.equal(detail.interaction.messageFork, true);
    const older = await (await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=b`)).json() as any;
    assert.equal(older.items[0].forkToken, PROMPT_TOKEN);
    const preview = await (await fetch(`${h.base}/api/sessions/ask?conversation=0`)).json() as any;
    assert.equal("messageFork" in preview.interaction, false);
    const child = await (await fetch(`${h.base}/api/sessions/ask/agents/kid`)).json() as any;
    assert.equal("forkToken" in child.conversation.items[0], false);
    const childOlder = await (await fetch(`${h.base}/api/sessions/ask/agents/kid/conversation?before=1&branch=b&piSessionId=pi-kid&instanceId=inst-kid`)).json() as any;
    assert.equal("forkToken" in childOlder.items[0], false);
  }, [saved(), CHILD]);
});

test("detail says whether earlier prompts can be edited now, also when the conversation did not change", async () => {
  await withServer(async (h) => {
    const read = async () => (await (await fetch(`${h.base}/api/sessions/ask?since=b%3Ar`)).json() as any).interaction;
    (h as unknown as { unchanged: boolean }).unchanged = true;
    assert.equal("messageFork" in await read(), false, "no engine");
    forkEngine(h);
    assert.equal((await read()).messageFork, true);
    h.sessions = [asking()];
    assert.deepEqual([(await read()).messageFork, (await read()).messageForkUnavailable], [undefined, "Pi has not saved this conversation yet"]);
    h.sessions = [saved({ worktreeOwnedByHub: true, worktreePath: "/tmp/wt" })];
    assert.equal((await read()).messageForkUnavailable, "Hub-owned worktree sessions cannot be forked");
  }, [saved()]);
});

test("an edit reaches the engine once with its exact text, and its outcome is answered as it is", async () => {
  await withServer(async (h) => {
    const text = '  Use "DuckDB"\n\n@file and \u00e9  \n';
    forkEngine(h);
    let response = await h.post(FORK_PATH, { ...EDIT, text });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { status: "accepted", forkId: "fork-1", forkPiSessionId: "pi-fork" });
    assert.deepEqual(h.calls, [
      `message-fork:${JSON.stringify({ source: { managedId: "ask", ...TARGET }, selection: PICK, submissionId: SUBMISSION, text })}`,
      `find:ask:${JSON.stringify({ piSessionId: "pi-1", entryId: "m1", submissionId: SUBMISSION })}`,
    ], "no touch, read or reply");
    // The fork's identity is only named once its row is verified.
    forkEngine(h, { create: async () => ({ status: "saved-not-sent", forkId: "fork-1", reason: "ENOENT: /Users/me/secret.jsonl" }), find: async () => ({ status: "pending" }) });
    assert.deepEqual(await (await h.post(FORK_PATH, EDIT)).json(), { status: "saved-not-sent", forkId: "fork-1" });
    // A lookup that fails cannot change what the engine reported.
    forkEngine(h, { create: async () => ({ status: "unconfirmed", forkId: "fork-1" }), find: async () => { throw new Error("registry busy"); } });
    assert.deepEqual(await (await h.post(FORK_PATH, EDIT)).json(), { status: "unconfirmed", forkId: "fork-1" });
    for (const [reason, error, stale] of [
      ["Editing earlier prompts requires Pi 1.11.0 or newer", "Editing earlier prompts requires Pi 1.11.0 or newer", undefined],
      ["The selected prompt changed", "Conversation changed; choose the message again", true],
      ["Conversation branch changed", "Conversation changed; choose the message again", true],
      ["Cannot fork Ask: Pi session history is not saved yet", "Pi has not saved this conversation yet", undefined],
      ["EACCES: permission denied, open '/Users/me/secret.jsonl'", "Could not create the session", undefined],
    ] as const) {
      forkEngine(h, { create: async () => ({ status: "refused", reason }) });
      response = await h.post(FORK_PATH, EDIT);
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { status: "refused", error, ...(stale ? { stale } : {}) });
    }
    // Nothing is known after a failure the engine did not report.
    forkEngine(h, { create: async () => { throw new Error("socket /tmp/x closed"); } });
    response = await h.post(FORK_PATH, EDIT);
    assert.deepEqual([response.status, await response.json()], [504, { status: "unknown" }]);
  }, [saved()]);
});

test("pre-engine edit refusals identify changed targets and distinguish correctable input from lost answers", async () => {
  await withServer(async (h) => {
    forkEngine(h);
    const refused = async (body: unknown, code: number, reason: string, stale = false) => {
      const response = await h.post(FORK_PATH, body);
      assert.equal(response.status, code);
      assert.deepEqual(await response.json(), { status: "refused", error: reason, ...(stale ? { stale: true } : {}) });
    };
    await refused({ ...EDIT, text: "a".repeat(256 * 1024) }, 413, "Request too large");
    await refused({ ...EDIT, text: " " }, 400, "Invalid edit");
    await refused({ ...EDIT, group: "other" }, 400, "Invalid selection");
    h.sessions = [asking()];
    await refused(EDIT, 409, "Pi has not saved this conversation yet");
    h.sessions = [];
    await refused(EDIT, 404, "Session not found", true);
    assert.deepEqual(h.calls, []);
  }, [saved()]);
});

test("a malformed, stale or unsafe edit never reaches the engine or the original session", async () => {
  await withServer(async (h) => {
    forkEngine(h);
    const status = async (body: unknown, headers?: Record<string, string>) => (await h.post(FORK_PATH, body, headers)).status;
    assert.equal(await status(EDIT, { Origin: "http://evil.example" }), 403);
    assert.equal(await status(EDIT, { "Content-Type": "text/plain" }), 403);
    for (const change of [{ piSessionId: "pi-2" }, { instanceId: "inst-2" }]) {
      const response = await h.post(FORK_PATH, { ...EDIT, ...change });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { status: "refused", error: "Conversation changed; choose the message again", stale: true });
    }
    for (const change of [
      { forkToken: "short" }, { entryId: "../x" }, { branchId: 4 }, { submissionId: "not-a-uuid" }, { submissionId: undefined }, { text: 4 }, { text: " \n " },
      { text: "/compact" }, { text: " /skill:review" }, { text: '<skill name="x">' }, { images: [] }, { delivery: "send" }, { group: "other" }, { title: "Mine" },
    ]) assert.equal(await status({ ...EDIT, ...change }), 400, JSON.stringify(change));
    assert.deepEqual(h.calls, []);
    // The limit is the text's own bytes, whatever its JSON escaping costs.
    for (const text of ['"'.repeat(65_536), "\u00e9".repeat(32_768)]) {
      h.calls.length = 0;
      assert.equal(await status({ ...EDIT, text }), 200);
      assert.equal(await status({ ...EDIT, text: `${text}a` }), 400);
      assert.equal((h.calls as string[]).filter((call) => call.startsWith("message-fork:")).length, 1);
    }
    h.calls.length = 0;
    // Every other route keeps its own limit.
    assert.equal((await h.post("/api/sessions/ask/reply", { ...TARGET, text: "a".repeat(65_000), delivery: "send", pad: "b".repeat(1_000) })).status, 413);
    for (const session of [asking(), saved({ worktreeOwnedByHub: true, worktreePath: "/tmp/wt" }), saved({ status: "stopped" })]) {
      h.sessions = [session];
      assert.equal(await status(EDIT), 409);
    }
    h.sessions = [saved(), CHILD];
    assert.equal((await h.post("/api/sessions/kid/fork-from-message", { ...EDIT, piSessionId: "pi-kid", instanceId: "inst-kid" })).status, 404);
    h.messageFork = undefined;
    for (const [action, body] of [["fork-from-message", EDIT], ["fork-selection", { ...TARGET, ...PICK }], ["fork-check", { piSessionId: "pi-1", entryId: "m1", submissionId: SUBMISSION }]] as const) {
      assert.equal((await h.post(`/api/sessions/ask/${action}`, body)).status, 404, "never the reply route");
      assert.equal((await fetch(`${h.base}/api/sessions/ask/${action}`)).status, 404);
    }
    assert.deepEqual(h.calls, []);
  }, [saved()]);
});

test("a kept selection is checked against the live bridge, without its text", async () => {
  await withServer(async (h) => {
    const check = async (body: unknown) => { const response = await h.post("/api/sessions/ask/fork-selection", body); return [response.status, await response.json()]; };
    forkEngine(h);
    assert.deepEqual(await check({ ...TARGET, ...PICK }), [200, { status: "current" }]);
    assert.deepEqual(h.calls, [`check:inst-1:${JSON.stringify(PICK)}`]);
    forkEngine(h, { check: async () => { throw new Error("The selected prompt changed"); } });
    assert.deepEqual(await check({ ...TARGET, ...PICK }), [200, { status: "changed" }]);
    // A failed read is not a change: the edit stays bound.
    forkEngine(h, { check: async () => { throw new Error("Session interaction timed out"); } });
    assert.equal((await check({ ...TARGET, ...PICK }))[0], 503);
    assert.equal((await check({ ...TARGET, ...PICK, instanceId: "old" }))[0], 409);
    assert.equal((await check({ ...TARGET, ...PICK, text: "x" }))[0], 400);
    // An edit in place needs no copy, so what only stops a fork does not stop the check.
    forkEngine(h);
    h.sessions = [saved({ worktreeOwnedByHub: true, worktreePath: "/tmp/wt" })];
    assert.deepEqual(await check({ ...TARGET, ...PICK }), [200, { status: "current" }]);
  }, [saved()]);
});

const HERE = { ...TARGET, ...PICK, text: "Use DuckDB" };
const VERSION = { ...TARGET, branchId: "b", entryId: "m0" };
function moves(h: Harness, answer: () => Promise<MoveResult> = async () => ({ delivery: "accepted" })) {
  h.messageEdit = {
    async send(target, selection, text) { h.calls.push(`here:${target.instanceId}:${JSON.stringify(selection)}:${text}`); return answer(); },
    async show(target, branchId, entryId) { h.calls.push(`show:${target.instanceId}:${branchId}:${entryId}`); return answer(); },
  };
}

test("a full parent read says whether a message can be edited here and shows its versions, also in a worktree; no other read does", async () => {
  await withServer(async (h) => {
    forkEngine(h);
    moves(h);
    h.items = [{ id: "m1", role: "user", text: "Use DuckDB", forkToken: PROMPT_TOKEN, versions: { index: 2, count: 3, previous: "m0" } }];
    const read = async (path: string) => await (await fetch(`${h.base}/api/sessions/${path}`)).json() as any;
    assert.equal("editHere" in (await read("ask")).interaction, false, "a bridge from before it");
    h.state = { ...STATE, editHere: {} };
    let detail = await read("ask");
    assert.deepEqual([detail.interaction.editHere, detail.conversation.items[0].versions], [{}, { index: 2, count: 3, previous: "m0" }]);
    h.state = { ...STATE, editHere: { unavailable: "Agent is working." } };
    detail = await read("ask");
    assert.equal(detail.interaction.editHere.unavailable, "Agent is working.");
    assert.equal("editHere" in (await read("ask?conversation=0")).interaction, false);
    assert.equal("versions" in (await read("ask/agents/kid")).conversation.items[0], false);
    h.sessions = [saved({ worktreeOwnedByHub: true, worktreePath: "/tmp/wt" })];
    detail = await read("ask");
    assert.equal(detail.interaction.messageFork, undefined);
    assert.ok(detail.interaction.editHere);
    assert.equal((await h.post("/api/sessions/ask/edit-here", HERE)).status, 200);
  }, [saved(), CHILD]);
});

test("a reply names the version it was written under", async () => {
  await withServer(async (h) => {
    const send = (more: object) => h.post("/api/sessions/ask/reply", { piSessionId: "pi-1", instanceId: "inst-1", text: "Go on", delivery: "send", ...more });
    assert.equal((await send({ branchId: "b" })).status, 200);
    assert.ok(h.calls.includes("send:inst-1:send:Go on:on b"), h.calls.join());
    assert.equal((await send({ branchId: "" })).status, 400);
  }, [saved()]);
});

test("an edit here and a version reach the bridge once, and their outcome is answered as it is", async () => {
  await withServer(async (h) => {
    const send = async (action: string, body: unknown) => { const response = await h.post(`/api/sessions/ask/${action}`, body); return [response.status, await response.json()]; };
    moves(h);
    const text = '  Use "DuckDB"\n@file \n';
    assert.deepEqual(await send("edit-here", { ...HERE, text }), [200, { status: "accepted" }]);
    assert.deepEqual(h.calls, [`here:inst-1:${JSON.stringify(PICK)}:${text}`, "touch:ask"]);
    h.calls.length = 0;
    assert.deepEqual(await send("show-version", VERSION), [200, { status: "accepted" }]);
    assert.deepEqual(h.calls, ["show:inst-1:b:m0"], "looking at a version is no message");
    for (const [reason, error, stale] of [
      ["Agent is working", "Agent is working", undefined],
      ["The selected prompt changed", "Conversation changed; choose the message again", true],
      ["Session interaction unavailable", "Pi did not answer; reload Pi in this session and try again", undefined],
    ] as const) {
      moves(h, async () => ({ delivery: "refused", reason }));
      for (const [action, body] of [["edit-here", HERE], ["show-version", VERSION]] as const) assert.deepEqual(await send(action, body), [409, { status: "refused", error, ...(stale ? { stale } : {}) }]);
    }
    moves(h, async () => ({ delivery: "unconfirmed" }));
    assert.deepEqual(await send("edit-here", HERE), [200, { status: "unconfirmed" }]);
    moves(h, async () => { throw new Error("socket closed"); });
    assert.deepEqual(await send("edit-here", HERE), [200, { status: "unconfirmed" }]);
  }, [saved()]);
});

test("a malformed or stale edit here never reaches the bridge", async () => {
  await withServer(async (h) => {
    moves(h);
    const post = (action: string, body: unknown) => h.post(`/api/sessions/ask/${action}`, body);
    for (const change of [{ forkToken: "short" }, { entryId: "../x" }, { branchId: 4 }, { text: " " }, { text: "/compact" }, { submissionId: SUBMISSION }]) assert.equal((await post("edit-here", { ...HERE, ...change })).status, 400, JSON.stringify(change));
    for (const change of [{ entryId: "" }, { branchId: undefined }, { text: "x" }]) assert.equal((await post("show-version", { ...VERSION, ...change })).status, 400, JSON.stringify(change));
    for (const [action, body] of [["edit-here", HERE], ["show-version", VERSION]] as const) {
      const response = await post(action, { ...body, instanceId: "inst-2" });
      assert.deepEqual([response.status, await response.json()], [409, { status: "refused", error: "Conversation changed; choose the message again", stale: true }]);
    }
    h.messageEdit = undefined;
    assert.equal((await post("edit-here", HERE)).status, 404, "never the reply route");
    assert.deepEqual(h.calls, []);
  }, [saved()]);
});

test("a lost answer is looked up by its exact attempt, also when the source's bridge is gone", async () => {
  await withServer(async (h) => {
    const attempt = { piSessionId: "pi-1", entryId: "m1", submissionId: SUBMISSION };
    const check = (body: unknown) => h.post("/api/sessions/ask/fork-check", body);
    forkEngine(h);
    h.sessions = [saved({ status: "stopped", interaction: undefined })];
    assert.deepEqual(await (await check(attempt)).json(), { status: "found", forkId: "fork-1", forkPiSessionId: "pi-fork" });
    assert.deepEqual(h.calls, [`find:ask:${JSON.stringify(attempt)}`]);
    h.calls.length = 0;
    assert.equal((await check({ ...attempt, piSessionId: "pi-2" })).status, 409);
    for (const change of [{ entryId: "" }, { submissionId: "x" }, { text: "Use DuckDB" }]) assert.equal((await check({ ...attempt, ...change })).status, 400);
    assert.deepEqual(h.calls, []);
  }, [saved()]);
});

test("a detail read that names a Pi conversation is refused for any other", async () => {
  await withServer(async (h) => {
    assert.equal((await fetch(`${h.base}/api/sessions/ask?expectedPi=pi-1`)).status, 200);
    h.calls.length = 0;
    assert.equal((await fetch(`${h.base}/api/sessions/ask?expectedPi=pi-2`)).status, 409);
    assert.equal((await fetch(`${h.base}/api/sessions/ask/conversation?before=1&branch=b&expectedPi=pi-2`)).status, 409);
    assert.deepEqual(h.calls, []);
  });
});

test("a bound detail read is checked again after the bridge answers, with current fork links", async () => {
  const forkOrigin = { sourceId: "src", sourcePiSessionId: "pi-src", entryId: "e", piSessionId: "pi-1", submissionId: "s" };
  const fork = saved({ forkOrigin });
  const source = managedSession("src", { title: "Storage", piSessionId: "pi-src" });
  await withServer(async (h) => {
    const read = async (after: RuntimeSession[]) => {
      h.sessions = [fork, source];
      Object.defineProperty(h, "state", { configurable: true, get: () => { h.sessions = after; return undefined; } });
      return fetch(`${h.base}/api/sessions/ask?expectedPi=pi-1`);
    };
    const original = async (after: RuntimeSession[]) => ((await (await read(after)).json()) as { card: { forkOf?: { id: string } } }).card.forkOf?.id;
    assert.equal(await original([fork, source]), "src");
    assert.equal((await read([source])).status, 404);
    assert.equal((await read([{ ...fork, piSessionId: "pi-2" }, source])).status, 409);
    for (const after of [[fork], [fork, { ...source, piSessionId: "pi-new" }]]) assert.equal(await original(after), undefined);
  }, [fork, source]);
});

test("a preview says where a session works only while nothing was said in it", async () => {
  await withServer(async (h) => {
    const start = async (query = "?conversation=0") => (await (await fetch(`${h.base}/api/sessions/ask${query}`)).json() as any).start;
    const asked: string[] = [];
    let branch: string | undefined = "main";
    h.checkedOutBranch = async (cwd) => { asked.push(cwd); return branch; };
    const quiet: SessionInteractionState = { answerChannel: "rpiv-events", questionProtocol: true, messageDelivery: "idle", pending: [] };
    h.state = quiet;
    const row = h.sessions.find((item) => item.id === "ask")!;
    const set = (fields: Partial<typeof row>) => { h.sessions = h.sessions.map((item) => item.id === "ask" ? { ...item, ...fields } : item); };
    set({ cwd: join(homedir(), "Code") });
    assert.deepEqual(await start(), { folders: ["~/Code"], branch: "main" });
    branch = undefined;
    set({ additionalCwds: ["/src/b"] });
    assert.deepEqual(await start(), { folders: ["~/Code", "/src/b"] });
    asked.length = 0;
    assert.equal(await start(""), undefined, "the conversation read never asks");
    for (const said of [{ lastPrompt: "Go" }, { lastMessage: "Done" }, { previousMessage: { text: "Before" } }, { messageDelivery: "busy" as const }, { eventAt: 5 }, { pending: STATE.pending }]) {
      h.state = { ...quiet, ...said };
      assert.equal(await start(), undefined, JSON.stringify(said));
    }
    assert.deepEqual(asked, [], "no folder is read once something was said");
  });
});

test("live text passes to the page with the conversation, also an unchanged one, and as the preview's message", async () => {
  await withServer(async (h) => {
    const deps = h as unknown as { unchanged?: boolean; live?: LiveText };
    deps.live = { at: 7, text: "So far", truncated: true };
    const get = async (query = "") => (await (await fetch(`${h.base}/api/sessions/ask${query}`)).json() as any);
    assert.deepEqual((await get()).conversation.live, { at: 7, text: "So far", truncated: true });
    deps.unchanged = true;
    assert.deepEqual((await get("?since=b%3Ar")).conversation, { branchId: "b", revision: "r", unchanged: true, live: { at: 7, text: "So far", truncated: true } });
    h.items = [{ id: "a1", role: "assistant", text: "Done", started: 7 }];
    assert.deepEqual((await get()).conversation.items, h.items);
    h.state = { ...STATE, lastMessage: "So far", writing: true };
    const preview = await get("?conversation=0");
    assert.deepEqual([preview.interaction.lastMessage, preview.interaction.writing], ["So far", true]);
    assert.equal("writing" in (await get()).interaction, false);
    h.state = { ...STATE, thinking: true };
    for (const query of ["", "?conversation=0"]) assert.equal((await get(query)).interaction.thinking, true, "both screens say what happens now");
    h.state = STATE;
    assert.equal("thinking" in (await get()).interaction, false);
  });
});

test("a long conversation read is compressed for a browser that takes it, and plain for one that does not", async () => {
  await withServer(async (h) => {
    const text = "Words the agent wrote so far. ".repeat(2_000);
    (h as unknown as { live?: LiveText }).live = { at: 7, text };
    const zipped = await rawGet(h.base, "/api/sessions/ask", { "Accept-Encoding": "gzip" });
    assert.equal(zipped.headers["content-encoding"], "gzip");
    assert.ok(zipped.body.length < text.length / 4);
    assert.equal(JSON.parse(gunzipSync(zipped.body).toString()).conversation.live.text, text);
    const plain = await rawGet(h.base, "/api/sessions/ask", {});
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(JSON.parse(plain.body.toString()).conversation.live.text, text);
  });
});

test("ended helpers are removed by their exact endings under their own main session, nested ones too, and the answer offers Undo", async () => {
  const over = (id: string, at: number, parentId = "ask"): RuntimeSession => ({ ...CHILD, id, agentName: id, parentId, status: "stopped", ended: { how: "finished", at } });
  await withServer(async (h) => {
    const path = "/api/sessions/ask/remove-agents";
    const send = async (body: unknown, at = path) => { const response = await h.post(at, body); return [response.status, await response.json() as any] as const; };
    const [, one] = await send({ endings: [{ id: "scout", at: 700 }] });
    assert.deepEqual([one.status, one.undo.label, one.undo.undone], ["accepted", "Removed scout", "Subagent restored"]);
    h.undoNote = "Restored 1 of 2; the others run again or are gone";
    assert.deepEqual((await send({ token: one.undo.token }, "/api/undo"))[1], { status: "accepted", sessionId: "ask", label: "Removed scout", note: h.undoNote });
    assert.deepEqual(h.undone, [{ sessionId: "ask", label: "Removed scout", removed: [{ id: "scout", at: 700 }] }]);
    // Another ending, another parent's and a working one are left out.
    const [, many] = await send({ endings: [{ id: "scout", at: 700 }, { id: "mapper", at: 800 }, { id: "planner", at: 1 }, { id: "theirs", at: 900 }, { id: "kid", at: 1 }] });
    assert.equal(many.undo.label, "Removed 2 subagents");
    assert.deepEqual(h.calls, ["remove:scout@700", "undo:Removed scout", "remove:scout@700,mapper@800"]);
    const [, nested] = await send({ endings: [{ id: "deep", at: 950 }, { id: "deep-theirs", at: 960 }, { id: "lost", at: 970 }] });
    assert.equal(nested.undo.label, "Removed deep");
    assert.equal(h.calls.pop(), "remove:deep@950", "not one below another session, nor one without an owner");
    assert.equal((await send({ endings: [{ id: "deep", at: 1 }] }))[0], 409, "another ending of a nested one");
    assert.equal((await send({ endings: [{ id: "deep", at: 950 }] }, "/api/sessions/other/remove-agents"))[0], 409, "another main session");
    assert.equal((await send({ endings: [{ id: "deep", at: 950 }] }, "/api/sessions/scout/remove-agents"))[0], 404, "the one that started it");
    assert.deepEqual(await send({ endings: [{ id: "theirs", at: 900 }] }), [409, { error: "No longer in the list" }]);
    for (const body of [{}, { endings: [] }, { endings: "scout" }, { endings: [{ id: "scout" }] }, { endings: [{ id: 1, at: 1 }] }, { endings: [null] }, { endings: [{ id: "scout", at: 700 }], all: true }]) assert.equal((await send(body))[0], 400, JSON.stringify(body));
    assert.equal((await h.post(path, { endings: [{ id: "scout", at: 700 }] }, { Origin: "http://evil.example" })).status, 403);
    assert.equal((await send({ endings: [{ id: "scout", at: 700 }] }, "/api/sessions/scout/remove-agents"))[0], 404, "a subagent is no target");
    assert.equal((await fetch(`${h.base}${path}`)).status, 404, "never by GET");
    assert.equal(h.calls.length, 3);
  }, [asking(), { ...CHILD }, over("scout", 700), over("mapper", 800), over("planner", 850), over("theirs", 900, "other"),
    asking({ id: "other", piSessionId: "pi-other" }), over("deep", 950, "scout"), over("deep-theirs", 960, "theirs"), over("lost", 970, "gone")]);
});
