import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { hyperlink, setCapabilityOverrides } from "@earendil-works/pi-tui";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import piAgentHubExtension from "../src/extension/index.js";
import { showWidgetTool } from "../src/extension/show-widget.js";
import { startSessionInteraction } from "../src/extension/session-interaction.js";
import { lastWords, readConversation, toolDetail, type ConversationPage } from "../src/core/conversation.js";
import { DRAWING_BYTES, drawingLink } from "../src/core/drawing.js";
import { KIND_ENV, SESSION_ID_ENV } from "../src/core/names.js";
import { INTERACTION_BYTE_CAP, isWriteRequest, parseInteractionRequest, requestSessionInteraction, type InteractionRequest } from "../src/core/session-interaction.js";
import { actionDetail, actionTool, callText } from "../src/core/tool-action.js";
import { createWebServer, type WebServerDeps } from "../src/web/server.js";
import { managedSession, overrideEnv } from "./helpers.js";

const SVG = "<svg viewBox='0 0 9 9'><title>MARKUP</title></svg>";
const entry = (id: string, message: unknown) => ({ type: "message", id, timestamp: "2026-12-30T10:00:00.000Z", message });
const draw = (id: string, markup: unknown = SVG, name = "show_widget") => ({ type: "toolCall", id, name, arguments: { widget_code: markup, title: "How it works" } });
const says = (id: string, ...content: unknown[]) => entry(id, { role: "assistant", content });
const result = (toolCallId: string, over: Record<string, unknown> = {}) => entry(`r-${toolCallId}`, { role: "toolResult", toolCallId, toolName: "show_widget", content: [{ type: "text", text: "shown" }], isError: false, ...over });
const lines = (branch: unknown[]) => readConversation(branch, { branchId: "b", tools: true }).items.flatMap((item) => item.tools ?? []);

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");
function registered(env: Record<string, string | undefined>): string[] {
  const restore = overrideEnv({ [SESSION_ID_ENV]: "own", [KIND_ENV]: undefined, PI_TMUX_SUBAGENTS_JOB_ID: undefined, ...env });
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const names: string[] = [];
  try { piAgentHubExtension({ on() {}, registerTool: (tool: { name: string }) => { names.push(tool.name); } } as unknown as Parameters<typeof piAgentHubExtension>[0]); }
  finally { restore(); delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY]; }
  return names;
}

test("only a managed main agent can draw", () => {
  assert.ok(registered({}).includes("show_widget"));
  for (const env of [{ [KIND_ENV]: "subagent" }, { PI_TMUX_SUBAGENTS_JOB_ID: "job" }, { [SESSION_ID_ENV]: undefined }]) assert.ok(!registered(env).includes("show_widget"));
});

const run = (web: string | undefined, branch: unknown[], markup = SVG) => showWidgetTool("own", async () => web ? { address: web, published: true, port: 1 } : undefined)
  .execute("c", { title: "How it works", widget_code: markup }, undefined, undefined, { sessionManager: { getBranch: () => branch } } as never);

test("the tool links to its own call as the conversation names it, else to the conversation, else says no web app runs", async () => {
  const branch = [says("old", draw("c")), says("a", { type: "text", text: "Look" }, draw("other"), draw("c"))];
  const place = lines([...branch, result("c")]).at(-1)!.call;
  assert.equal(place, "a:2");
  const shown = await run("https://mac.ts.net", branch);
  assert.deepEqual(shown.details, { title: "How it works", link: "https://mac.ts.net/#/s/own/w/a:2" });
  assert.deepEqual((await run("http://127.0.0.1:4747", [])).details, { title: "How it works", link: "http://127.0.0.1:4747/#/s/own" });
  const without = await run(undefined, branch);
  assert.deepEqual(without.details, { title: "How it works" });
  assert.match(JSON.stringify(without.content), /web app is not running/u);
});

test("a drawing over the limit, or empty, is refused in words the agent can act on", async () => {
  assert.ok(await run(undefined, [], "é".repeat(DRAWING_BYTES / 2)));
  await assert.rejects(run(undefined, [], "é".repeat(DRAWING_BYTES / 2) + "x"), /65 KB and the limit is 64 KB\. Simplify it or split it/u);
  await assert.rejects(run(undefined, [], " \n"), /empty/u);
});

test("Pi shows the title and a link, or the address, or what to run, and never the markup", () => {
  const tool = showWidgetTool("own") as Required<Pick<ToolDefinition, "renderCall" | "renderResult">>;
  const theme = { fg: (_: string, text: string) => text, bold: (text: string) => text } as never;
  const link = "https://mac.ts.net/#/s/own/w/a:2";
  const rendered = (details: unknown, isError = false) => tool.renderResult({ content: [{ type: "text", text: "said" }], details } as never, { isPartial: false, expanded: true } as never, theme, { isError } as never).render(80).join("\n").trimEnd();
  assert.equal(tool.renderCall({ title: "How\u001b[31m it works", widget_code: SVG } as never, theme, {} as never).render(80).join("\n").trimEnd(), "Drawing · How it works");
  // The arguments arrive piece by piece.
  assert.equal(tool.renderCall({} as never, theme, {} as never).render(80).join("\n").trimEnd(), "Drawing");
  try {
    setCapabilityOverrides({ hyperlinks: true });
    assert.equal(rendered({ link }), hyperlink("Open in browser", link));
    setCapabilityOverrides({ hyperlinks: false });
    assert.equal(rendered({ link }), link);
  } finally { setCapabilityOverrides({}); }
  assert.equal(rendered({}), "Run pi-hub web to see it");
  assert.equal(rendered({ link: "javascript:alert(1)" }), "Run pi-hub web to see it");
  assert.equal(rendered(undefined, true), "said");
});

test("lines, activity and the opened call name a drawing by its title and never carry its markup", () => {
  for (const name of ["show_widget", "mcp__pi__show_widget"]) {
    const { arguments: args } = draw("c", SVG, name);
    assert.deepEqual([actionTool(name), actionDetail(name, args, undefined), callText(name, args, undefined)], ["drawing", "How it works", "How it works"]);
    assert.equal(actionDetail(name, { widget_code: SVG }, undefined), undefined);
    const branch = [says("a", draw("c", SVG, name)), result("c", { details: { link: "https://mac.ts.net/#/s/own/w/a:0" } })];
    assert.deepEqual(lines(branch), [{ tool: "drawing", detail: "How it works", call: "a:0", widget: true, ms: 0 }]);
    const detail = toolDetail(branch, "a:0")!;
    assert.equal(detail.link, "https://mac.ts.net/#/s/own/w/a:0");
    assert.doesNotMatch(JSON.stringify([detail, readConversation(branch, { branchId: "b", tools: true })]), /MARKUP/u);
  }
  assert.equal(actionTool("show_widget_list"), "show_widget_list");
  for (const link of ["javascript:x", "file:///etc", "https://a b", 5, undefined]) assert.equal(drawingLink({ link }), undefined);
});

test("a call Pi refuses shows why, without the markup Pi repeats", () => {
  const tool = showWidgetTool("own") as Required<Pick<ToolDefinition, "renderResult">>;
  const block = { ...draw("c"), arguments: { title: "x".repeat(81), widget_code: SVG } };
  // As Pi's own argument check words it.
  const text = `Validation failed for tool "show_widget":\n  - title: must not have more than 80 characters\n\nReceived arguments:\n${JSON.stringify(block.arguments, null, 2)}`;
  const theme = { fg: (_: string, words: string) => words, bold: (words: string) => words } as never;
  const inPi = tool.renderResult({ content: [{ type: "text", text }], details: undefined } as never, { isPartial: false, expanded: true } as never, theme, { isError: true } as never).render(80).join("\n");
  const opened = JSON.stringify(toolDetail([says("a", block), result("c", { isError: true, content: [{ type: "text", text }] })], "a:0"));
  for (const shown of [inPi, opened]) { assert.match(shown, /title/u); assert.doesNotMatch(shown, /MARKUP|Received arguments/u); }
});

test("only a drawing that succeeded and fits is marked", () => {
  const marked = (block: unknown, ...after: unknown[]) => lines([says("a", block), ...after])[0]!.widget;
  assert.equal(marked(draw("c"), result("c")), true);
  assert.equal(marked(draw("c")), undefined, "still running");
  assert.equal(marked(draw("c"), result("c", { isError: true })), undefined);
  assert.equal(marked(draw("c", "x".repeat(DRAWING_BYTES + 1)), result("c")), undefined);
  assert.equal(marked(draw("c", " "), result("c")), undefined);
  assert.equal(marked(draw("c", 5), result("c")), undefined);
  assert.equal(marked(draw("c", SVG, "render_canvas"), result("c")), undefined);
});

test("the last words name the newest three drawings since your prompt, by the calls the conversation marks", () => {
  const you = (id: string) => entry(id, { role: "user", content: "Draw it" });
  const branch = [you("u1"), says("old", draw("c0")), result("c0"), you("u2"), says("a", draw("c1"), draw("bad")), result("c1"), result("bad", { isError: true }),
    says("b", { type: "text", text: "Look" }, draw("c2"), draw("c3")), result("c2"), result("c3"), says("c", { ...draw("c4"), arguments: { widget_code: SVG } }, draw("runs")), result("c4")];
  const { drawings } = lastWords(branch, "b1", 100);
  assert.deepEqual(drawings, { branchId: "b1", calls: [{ call: "b:1", title: "How it works" }, { call: "b:2", title: "How it works" }, { call: "c:0" }] });
  const marked = readConversation(branch, { branchId: "b1", tools: true }).items.flatMap((item) => item.tools ?? []).filter((line) => line.widget).map((line) => line.call);
  assert.deepEqual(marked.slice(-3), drawings!.calls.map(({ call }) => call));
  assert.equal(lastWords([...branch, you("u3")], "b1", 100).drawings, undefined, "a new prompt starts without them");
  const asked = (details: unknown, over = {}) => result("q", { toolName: "ask_user_question", details, ...over });
  const asks = [you("u1"), says("a", draw("c1"), { type: "toolCall", id: "q", name: "ask_user_question", arguments: {} }), result("c1")];
  const shown = (...after: unknown[]) => lastWords([...asks, ...after], "b1", 100).drawings?.calls.map(({ call }) => call);
  assert.deepEqual(shown(), ["a:0"], "it stays while the question waits");
  assert.equal(shown(asked({ cancelled: false, answers: [] }), says("b", { type: "text", text: "Fixed it is" })), undefined, "your answer closes it");
  assert.deepEqual(shown(asked({ cancelled: false, answers: [] }), says("b", draw("c2")), result("c2")), ["b:0"], "one drawn after it shows");
  assert.deepEqual(shown(asked({ cancelled: true, answers: [] })), ["a:0"]);
  assert.deepEqual(shown(asked(undefined, { isError: true })), ["a:0"]);
  // What it leaves out is counted for the list of earlier messages: here an answered one and one past the newest three.
  const many = ["d1", "d2", "d3", "d4"].flatMap((id) => [says(`s-${id}`, draw(id)), result(id)]);
  assert.equal(lastWords([...asks, asked({ cancelled: false, answers: [] }), ...many, says("z", { type: "text", text: "Done" })], "b1", 100).turn?.drawings, 2);
  assert.equal(lastWords([...asks, says("z", { type: "text", text: "Done" })], "b1", 100).turn?.drawings, undefined);
});

test("the last words count the turn's questions that you answered or cancelled", () => {
  const ask = (id: string) => ({ type: "toolCall", id, name: "ask_user_question", arguments: { questions: [{ question: "Which?", header: "H", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }] }] } });
  const told = (id: string, details: unknown, over = {}) => result(id, { toolName: "ask_user_question", details, ...over });
  const answered = { cancelled: false, answers: [{ questionIndex: 0, question: "Which?", kind: "option", answer: "A" }] };
  const you = entry("u", { role: "user", content: "Go" });
  const branch = [entry("u0", { role: "user", content: "Before" }), says("o", ask("q0")), told("q0", answered), you, says("a", { type: "text", text: "Pick" }, ask("q1")), told("q1", answered), says("b", ask("q2")), told("q2", { cancelled: true, answers: [] }),
    says("c", ask("q3")), told("q3", undefined, { isError: true }), says("d", ask("open"))];
  assert.equal(lastWords(branch, "b1", 100).turn?.questions, 2);
  const listed = readConversation(branch, { branchId: "b1" }).items;
  assert.equal(listed.slice(listed.findIndex((item) => item.id === "u")).filter((item) => item.exchange).length, 2, "as many as the conversation shows");
  assert.equal(lastWords([you, says("a", { type: "text", text: "Pick" }, ask("q1"))], "b1", 100).turn?.questions, undefined);
});

test("the bridge gives one drawing exactly, only on the shown branch and only for a parent", async () => {
  const dir = await mkdtemp("/tmp/hc-draw.");
  const env = { PI_AGENT_HUB_DIR: dir };
  // A control character takes six bytes as JSON: the worst case for the frame.
  const worst = "\u0001".repeat(DRAWING_BYTES);
  const branch = [says("a", draw("c", worst), draw("no"), { type: "toolCall", id: "sh", name: "bash", arguments: { command: "x" } }), result("c"), result("no", { isError: true }), result("sh")];
  const bus = new EventEmitter();
  for (const subagent of [false, true]) {
    const server = await startSessionInteraction({
      managedId: "managed", piSessionId: "pi", env, subagent,
      events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
      getPiSessionId: () => "pi", getBranch: () => branch, isIdle: () => true, hasPendingMessages: () => false,
      getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [], sendUserMessage() {},
      abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {},
    });
    const request = (body: Record<string, unknown>) => requestSessionInteraction({ ...server.target, version: 1, id: crypto.randomUUID(), ...body } as InteractionRequest, env);
    try {
      const { branchId } = await request({ kind: "read", tools: true }) as ConversationPage;
      const { drawings } = await request({ kind: "state" }) as { drawings?: unknown };
      assert.deepEqual(drawings, subagent ? undefined : { branchId, calls: [{ call: "a:0", title: "How it works" }] });
      if (subagent) { await assert.rejects(request({ kind: "widget", branchId, call: "a:0" }), /Not available for a subagent/u); continue; }
      const read = await request({ kind: "widget", branchId, call: "a:0" }) as { markup: string };
      assert.equal(read.markup, worst);
      assert.ok(JSON.stringify(read).length > INTERACTION_BYTE_CAP);
      for (const call of ["a:1", "a:2", "a:9", "gone:0"]) await assert.rejects(request({ kind: "widget", branchId, call }), /Drawing unavailable/u);
      server.branchChanged();
      await assert.rejects(request({ kind: "widget", branchId, call: "a:0" }), /Conversation branch changed/u);
    } finally { await server.close(); }
  }
  await rm(dir, { recursive: true, force: true });
  const base = { version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "widget", branchId: "b", call: "e:0" };
  assert.equal(isWriteRequest(parseInteractionRequest(base)!), false);
  for (const bad of [{ call: "../x:0" }, { branchId: undefined }]) assert.equal(parseInteractionRequest({ ...base, ...bad }), undefined);
});

test("the web serves a drawing only to its conversation's frame, confined, and no frame anything else", async () => {
  let fail: string | undefined;
  const asked: unknown[] = [];
  const row = managedSession("a", { piSessionId: "pi-a", status: "running", interaction: { version: 1, instanceId: "i-a" } });
  const branch = [says("a", draw("c")), result("c")];
  const web = createWebServer({
    staticDir: ".", sessions: () => [row, managedSession("kid", { kind: "subagent", parentId: "a", status: "running", agentName: "critic" })],
    theme: () => ({ css: ":root { --text: #123456; }", key: "t1" }), identify: async () => ({ piSessionId: "pi-k", instanceId: "i-k" }),
    loadState: async () => ({ questionProtocol: true, answerChannel: "rpiv-events", pending: [], drawings: { branchId: "b", calls: [{ call: "a:0" }] } }), loadConversation: async () => readConversation(branch, { branchId: "b", tools: true }),
    async loadDrawing(...args: unknown[]) { asked.push(args); if (fail) throw new Error(fail); return SVG; },
  } as unknown as WebServerDeps);
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const { port } = web.server.address() as AddressInfo;
  // `fetch` does not let a caller set Sec-Fetch-Dest or Host.
  const ask = (path: string, headers: Record<string, string> = { "sec-fetch-dest": "iframe" }, method = "GET") => new Promise<{ status: number; type: string; policy: string; headers: Record<string, unknown>; body: string }>((done, reject) => {
    get({ port, host: "127.0.0.1", path, headers, method }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part) => { body += part; }).on("end", () => done({ status: res.statusCode!, type: res.headers["content-type"]!, policy: String(res.headers["content-security-policy"]), headers: res.headers, body }));
    }).on("error", reject);
  });
  const root = "/api/sessions/a/widget?instanceId=i-a&piSessionId=pi-a&branch=b";
  try {
    const shown = await ask(`${root}&call=a:0`);
    assert.equal(shown.status, 200);
    assert.equal(shown.policy, "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    assert.deepEqual(["content-type", "referrer-policy", "x-content-type-options", "cache-control", "cross-origin-resource-policy"].map((name) => shown.headers[name]), ["text/html; charset=utf-8", "no-referrer", "nosniff", "no-store", "same-origin"]);
    assert.ok(shown.body.includes(SVG) && shown.body.includes("--text: #123456") && shown.body.indexOf("RTCPeerConnection") < shown.body.indexOf(SVG));
    assert.deepEqual(asked, [[{ managedId: "a", piSessionId: "pi-a", instanceId: "i-a" }, "b", "a:0"]]);

    for (const headers of [{}, { "sec-fetch-dest": "document" }, { "sec-fetch-dest": "empty" }] as Record<string, string>[]) {
      const refused = await ask(`${root}&call=a:0`, headers);
      assert.deepEqual([refused.status, refused.type, refused.body.includes("MARKUP")], [403, "text/plain; charset=utf-8", false]);
    }
    assert.equal((await ask(`${root}&call=a:0`, { "sec-fetch-dest": "iframe", host: "evil.example" })).status, 403);
    assert.equal((await ask(`${root}&call=../x`)).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions/a/widget`, { method: "POST", headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: "{}" })).status, 404);
    for (const path of ["/api/sessions/a/agents/kid/widget", "/api/sessions/kid/widget"]) assert.notEqual((await ask(`${path}?piSessionId=pi-k&instanceId=i-k&branch=b&call=a:0`)).status, 200);
    assert.equal(asked.length, 1);

    const why = async (path = `${root}&call=a:0`) => {
      const { status, policy, body } = await ask(path);
      assert.ok(status === 200 && policy === shown.policy && !body.includes("MARKUP"));
      return /reason: "(\w+)"/u.exec(body)?.[1];
    };
    assert.equal(await why("/api/sessions/a/widget?instanceId=old&piSessionId=pi-a&branch=b&call=a:0"), "changed");
    for (const [message, reason] of [["Conversation branch changed", "changed"], ["Drawing unavailable", "gone"], ["Session interaction timed out </script>", "failed"]]) { fail = message; assert.equal(await why(), reason); }
    row.status = "stopped";
    assert.equal(await why(), "stopped");
    row.status = "running";

    for (const path of ["/", "/app.js", "/theme.css", "/api/sessions/a", "/api/events", "/api/sessions/a/tool?x"]) assert.equal((await ask(path)).status, 403, path);
    const json = await ask("/api/sessions/a", {});
    assert.equal(json.policy, "default-src 'self'; frame-ancestors 'none'");
    assert.equal(json.body.includes("MARKUP"), false);
    assert.equal((JSON.parse(json.body) as { conversation: ConversationPage }).conversation.items[0]!.tools![0]!.widget, true);
    assert.deepEqual(JSON.parse((await ask("/api/sessions/a?conversation=0", {})).body).interaction.drawings, { branchId: "b", calls: [{ call: "a:0" }] });
    for (const path of ["/api/sessions/a/agents/kid", "/api/sessions/a/agents/kid?conversation=0"]) assert.doesNotMatch((await ask(path, {})).body, /widget|drawings/u);
  } finally { await web.close(); }
});
