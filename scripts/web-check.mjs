#!/usr/bin/env node
// Browser checks for the web app page (`web/`), run by `npm run test:web`.
// The page is served by the built web server over an in-memory fleet: no registry, tmux or Pi.
// Usage: node scripts/web-check.mjs [name filter]
// WEB_CHECK_WORKERS=<n> sets how many processes share the checks; 1 runs them in file order in this process.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const VIEWPORT = { width: 390, height: 844 };
/** The tablet step (`TABLET` in web/app.js): a portrait iPad mini is 768 wide, so checks for the tablet layout run at the step itself. */
const TABLET = 760;

/** Processes that share the checks, each with its own browser: half the cores, to leave room for other work and for checks that depend on timing. */
const WORKERS = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
/** A helper process of a run: this same file, forked by the run at the end of it. */
const HELPER = process.argv[2] === "--helper" && process.send !== undefined;

function skip(reason) {
  // Only the first process may skip a run: a helper that cannot start is a failure.
  if (HELPER) throw new Error(reason);
  console.error(`WARNING: web check skipped: ${reason}`);
  process.exit(0);
}

/** No dependency: use PLAYWRIGHT_PATH when set, else a Playwright already on this machine. */
async function loadPlaywright() {
  const candidates = process.env.PLAYWRIGHT_PATH ? [process.env.PLAYWRIGHT_PATH] : [
    join(repo, "node_modules", "playwright"),
    join(repo, "node_modules", "playwright-core"),
    join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "npm", "node_modules", "playwright"),
  ];
  const dir = candidates.find((candidate) => existsSync(join(candidate, "index.mjs")));
  if (!dir) skip(`no Playwright found in ${candidates.join(", ")}. Set PLAYWRIGHT_PATH to a playwright package directory.`);
  // Helpers inherit it: the isolation below hides the directory it was found through.
  process.env.PLAYWRIGHT_PATH = dir;
  return (await import(pathToFileURL(join(dir, "index.mjs")).href)).chromium;
}

const chromium = await loadPlaywright();
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : { channel: "chrome" })
  .catch((error) => skip(`no browser: ${String(error.message).split("\n")[0]}. Set PLAYWRIGHT_CHROME to a Chrome executable.`));
// Chrome can outlive a killed helper, so the run learns which one to end.
if (HELPER) process.send({ chrome: Number(execFileSync("pgrep", ["-P", String(process.pid)], { encoding: "utf8" }).split("\n")[0]) });

// Same isolation as npm test, after Playwright resolves through PI_CODING_AGENT_DIR: inherited Hub
// variables would change glyphs or reach live state. Every dist import must come after this line.
await import(pathToFileURL(join(repo, "dist/test/setup-env.js")).href);
const { FolderError } = await import(pathToFileURL(join(repo, "dist/src/core/folders.js")).href);
const { createWebServer } = await import(pathToFileURL(join(repo, "dist/src/web/server.js")).href);
const { buildInboxSnapshot } = await import(pathToFileURL(join(repo, "dist/src/web/inbox.js")).href);
const { conversationPicture, liveText, readConversation, toolDetail } = await import(pathToFileURL(join(repo, "dist/src/core/conversation.js")).href);
const { DELIVERY_UNCONFIRMED } = await import(pathToFileURL(join(repo, "dist/src/core/session-interaction.js")).href);
const { ORCHESTRATION_RUN_ENTRY } = await import(pathToFileURL(join(repo, "dist/test/fixtures/orchestration.js")).href);
const { applySessionUndo } = await import(pathToFileURL(join(repo, "dist/src/core/session-undo.js")).href);
const { nerd, nerdIcons, webIcons } = await import(pathToFileURL(join(repo, "dist/src/core/glyph-sets.js")).href);
const { themeMarks, webTheme, webThemeSheet } = await import(pathToFileURL(join(repo, "dist/src/web/theme.js")).href);
const { createPushSender } = await import(pathToFileURL(join(repo, "dist/src/web/push.js")).href);

// ---- in-memory fleet ----

let world;
let web;

function session(id, overrides = {}) {
  return {
    id, title: `Session ${id}`, cwd: "/tmp", group: "default", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: 1, updatedAt: 1,
    piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: `inst-${id}` }, ...overrides,
  };
}
const attention = (kind, requestId, text) => ({ context: { version: 1, updatedAt: 10, attention: { requestId, kind, text } } });
const QUESTION = { toolCallId: "call-1", params: { questions: [{ question: "Which layout?", header: "Layout", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style" }] }] } };

function reset(sessions) {
  world = {
    sessions, branches: new Map(), pending: new Map(), busy: new Set(), calls: [], opens: [], hold: undefined, fail: undefined, extraItems: [],
    skills: [], noShortcuts: false, reads: [], usage: undefined, record: false, said: new Map(), prompts: new Map(), modelError: undefined, bridges: new Map(),
    models: [
      { provider: "anthropic", id: "claude-opus-4-5", name: "Claude Opus 4.5", levels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
      { provider: "anthropic", id: "claude-sonnet-5", levels: ["off", "low", "medium", "high"] },
      { provider: "openai", id: "gpt-plain", levels: ["off"] },
    ], failEarlier: undefined, oldBridge: false, readDelayMs: 0, openReads: 0, maxOpenReads: 0, next: 0, undoable: false, forkNote: undefined, actionError: undefined,
    detailStatus: 0, detailHold: false, detailHeld: [], stateError: undefined, theme: undefined, imageInput: false, images: [], pushFail: undefined, pictures: [], tools: [], toolError: undefined, holdTool: undefined, pictureError: undefined, holdPicture: undefined, writing: new Map(),
  };
  rmSync(pushPath, { force: true });
  pushed.length = 0;
  web?.publish();
}

/** Append a message to a session's branch, as Pi would record it. */
function say(id, role, text, at = Date.now()) {
  const branch = world.branches.get(id) ?? [];
  world.branches.set(id, branch);
  const entry = { type: "message", id: `m${world.next += 1}`, timestamp: new Date(at).toISOString(), message: { role, content: [{ type: "text", text }] } };
  branch.push(entry);
  return entry;
}

/**
 * An agent message on the way to tool calls, as Pi records it: its text (may be empty), then each `[name, args]` call.
 * The page sees each call as a tool line unless `world.oldBridge` reads the page as an extension that predates them.
 * Each call's result follows: `result` as a third value gives its text, error and details, null leaves it running.
 */
function work(id, text, calls = [["bash", { command: "npm test" }]], at = Date.now()) {
  const branch = world.branches.get(id) ?? [];
  world.branches.set(id, branch);
  const number = world.next += 1;
  const entry = { type: "message", id: `m${number}`, timestamp: new Date(at).toISOString(), message: { role: "assistant",
    content: [...text ? [{ type: "text", text }] : [], ...calls.map(([name, args], index) => ({ type: "toolCall", id: `c${number}-${index}`, name, arguments: args }))] } };
  branch.push(entry);
  calls.forEach(([name, , result = {}], index) => { if (result && name !== "ask_user_question") ended(id, `c${number}-${index}`, name, result, at); });
  return entry;
}

/** The result of a call, `seconds` after `at`. */
function ended(id, call, name, { text = "done", failed = false, details, content, seconds = 0 } = {}, at = Date.now()) {
  world.branches.get(id).push({ type: "message", id: `r-${call}`, timestamp: new Date(at + seconds * 1000).toISOString(),
    message: { role: "toolResult", toolCallId: call, toolName: name, content: content ?? [{ type: "text", text }], details, isError: failed } });
}

/** `count` three-line messages, so a page of them is taller than the phone. */
function fill(id, count, at) {
  for (let index = 1; index <= count; index += 1) say(id, index % 2 ? "user" : "assistant", `Message ${index}\nsecond line\nthird line`, at);
}

function change(mutate) { mutate(); web.publish(); }
/** Change the fleet as a registry write would, answering with the rows before and after when `world.undoable` is set. */
function written(mutate) {
  const before = world.sessions;
  change(mutate);
  return world.undoable ? { before, after: world.sessions } : undefined;
}
const failing = () => { if (world.actionError) throw new Error(world.actionError); };
const held = () => new Promise((resolve) => { world.hold = resolve; });

// Push: the real sender and its store in a throwaway directory; its transport records recipients and sends nothing.
const pushDir = mkdtempSync(join(tmpdir(), "pi-agent-hub-web-push-"));
process.on("exit", () => rmSync(pushDir, { recursive: true, force: true }));
const pushPath = join(pushDir, "web-push.json");
const pushed = [];
const pushSender = createPushSender({ path: pushPath, fetch: async (url) => { pushed.push(String(url)); return new Response(null, { status: 201 }); } });

web = createWebServer({
  staticDir: join(repo, "web"),
  sessions: () => world.sessions,
  async loadState(target) {
    if (world.stateError) throw new Error(world.stateError);
    const live = liveText(world.branches.get(target.managedId) ?? [], world.writing.get(target.managedId), true);
    return { answerChannel: "rpiv-events", questionProtocol: true, pending: world.pending.get(target.managedId) ?? [], messageDelivery: world.busy.has(target.managedId) ? "busy" : "idle", skills: world.skills, ...(world.imageInput ? { imageInput: true } : {}), ...(world.offer ? { returned: world.offer } : {}),
      ...(live ? { lastMessage: live.text, writing: true } : world.said.has(target.managedId) ? { lastMessage: world.said.get(target.managedId) } : {}),
      ...(world.prompts.has(target.managedId) ? { lastPrompt: world.prompts.get(target.managedId) } : {}) };
  },
  async loadConversation(target, options = {}) {
    world.openReads += 1;
    world.maxOpenReads = Math.max(world.maxOpenReads, world.openReads);
    try {
      if (world.readDelayMs) await new Promise((resolve) => setTimeout(resolve, world.readDelayMs));
      if (options.before && world.failEarlier) throw world.failEarlier;
      if (options.branchId !== undefined && options.branchId !== (world.branchId ?? "branch")) throw new Error("Conversation branch changed");
      const read = readConversation(world.branches.get(target.managedId) ?? [], { branchId: world.branchId ?? "branch", before: options.before, limit: 20, forks: Boolean(world.forks), live: true, ...(world.oldBridge ? {} : { tools: true, cwd: "/repo" }) });
      if (world.oldTools) for (const item of read.items) if (item.tools) item.tools = item.tools.map(({ tool, detail }) => ({ tool, detail }));
      const page = options.before ? read : { ...read, items: [...read.items, ...world.extraItems] };
      // As the bridge does: the newest page the reader already holds comes back without items.
      const result = options.since !== undefined && options.since === `${page.branchId}:${page.revision}` ? { branchId: page.branchId, revision: page.revision, unchanged: true } : { ...page };
      const live = options.before ? undefined : liveText(world.branches.get(target.managedId) ?? [], world.writing.get(target.managedId));
      if (live) result.live = live;
      world.reads.push({ id: target.managedId, options, result });
      return result;
    } finally { world.openReads -= 1; }
  },
  async loadPicture(target, entryId, index) {
    world.pictures.push(`${target.managedId}:${entryId}:${index}`);
    if (world.holdPicture) await world.holdPicture;
    const picture = !world.pictureError && conversationPicture(world.branches.get(target.managedId) ?? [], entryId, index);
    if (!picture) throw new Error("Picture unavailable");
    return picture;
  },
  async loadTool(target, branchId, call) {
    world.tools.push(`${target.managedId}:${call}`);
    if (world.holdTool) await world.holdTool;
    if (world.toolError) throw new Error(world.toolError);
    if (branchId !== (world.branchId ?? "branch")) throw new Error("Conversation branch changed");
    const detail = toolDetail(world.branches.get(target.managedId) ?? [], call);
    if (!detail) throw new Error("Tool call unavailable");
    return detail;
  },
  async submitAnswer(target, toolCallId, answers) {
    world.calls.push(`answer:${target.managedId}:${toolCallId}:${JSON.stringify(answers)}`);
    world.pending.delete(target.managedId);
    // What the session does next, before the answer's response: its heartbeat, another question.
    world.onAnswer?.(target.managedId, toolCallId);
  },
  async sendMessage(target, text, delivery, images) {
    world.calls.push(`send:${target.managedId}:${delivery}:${text}${images ? `:${images.length} images` : ""}`);
    if (images) world.images.push({ id: target.managedId, images });
    if (world.hold === null) await held();
    if (world.fail) throw world.fail;
    // Pi records a message to an idle agent at once; a steered or queued one later.
    if (world.record && delivery === "send") say(target.managedId, "user", text).message.content.push(...(images ?? []).map((image) => ({ type: "image", ...image })));
  },
  async stop(target) { world.calls.push(`stop:${target.managedId}`); if (world.hold === null) await held(); failing(); if (world.returned) { const { token, text, images } = world.returned; world.offer = { token, ...(text ? { movable: true } : {}), ...(images ? { images } : {}) }; } return { accepted: true, ...(world.returned ? { returned: world.returned } : {}) }; },
  async takeBack(target, token, claim) {
    world.calls.push(`take-back:${target.managedId}:${token}`);
    if (world.taken && world.taken !== claim) throw new Error("Already moved to another reply box");
    // `world.lost`: Pi let go of the messages, but the answer never arrives.
    if (world.fail && !world.lost) throw world.fail;
    world.taken = claim;
    world.offer = undefined;
    if (world.fail) throw world.fail;
    return { accepted: true, text: world.returned.text };
  },
  async loadModels(target) {
    world.calls.push(`models:${target.managedId}`);
    // As Pi does: the model and level the session's own heartbeat reports, else the harness default.
    const model = world.sessions.find((row) => row.id === target.managedId)?.model;
    return { current: { provider: model?.provider ?? "anthropic", id: model?.id ?? "claude-opus-4-5" }, thinking: model?.thinking ?? "high", models: world.models };
  },
  async identify(managedId) {
    world.calls.push(`identify:${managedId}`);
    if (!world.bridges.has(managedId)) throw new Error("Session interaction unavailable");
    return { piSessionId: `pi-${managedId}`, instanceId: world.bridges.get(managedId) };
  },
  keepHelperTask(id, task) { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, task } : row); },
  async setModel(target, choice) {
    world.calls.push(`model:${target.managedId}:${choice.provider}/${choice.model}:${choice.thinking ?? ""}`);
    if (world.modelError) throw new Error(world.modelError);
  },
  async acknowledge(id, requestId) {
    world.calls.push(`ack:${id}:${requestId}`);
    // The older checks keep a request on screen after Mark read; only an undo check applies it.
    if (!world.undoable) return undefined;
    return written(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, acknowledgedAt: Date.now(), ...(requestId ? { dismissedRequestId: requestId } : {}) } : row); });
  },
  async touch() {},
  // Kept apart from `calls`: the user's own opens stamp quietly beside every other check's writes.
  async open(id, expected) { world.opens.push(`${id}:${expected.piSessionId}`); },
  // Read at each detail, so a check can run without one.
  get shortcuts() { return world.noShortcuts ? [] : [{ key: "c", send: "/skill:commit", label: "Commit" }]; },
  async runShortcut(target, key, send) { world.calls.push(`shortcut:${target.managedId}:${key}:${send}`); },
  async resume(id) {
    world.calls.push(`resume:${id}`);
    change(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, status: "idle" } : row); });
  },
  async restart(id, mode, expected) {
    world.calls.push(`restart:${id}:${mode}:${expected.piSessionId}`);
    failing();
    change(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, status: "idle", ...(mode === "new" ? { piSessionId: `pi-${id}-new`, interaction: { version: 1, instanceId: `inst-${id}-new` } } : {}) } : row); });
  },
  async fork(id, input, expected) {
    world.calls.push(`fork:${id}:${input.group}:${input.compact ?? false}:${expected.piSessionId}`);
    if (world.hold === null) await held();
    failing();
    const source = world.sessions.find((row) => row.id === id);
    const forkId = `fork${world.next += 1}`;
    change(() => { world.sessions = [...world.sessions, session(forkId, { title: `Fork · ${source.title}`, group: input.group ?? source.group })]; });
    return { id: forkId, ...(world.forkNote ? { note: world.forkNote } : {}) };
  },
  // Edit an earlier message in a new session, only for a check that sets `world.forks` (see `editable()`).
  get messageFork() {
    const forks = world.forks;
    return forks && {
      async check(target, selection) {
        world.calls.push(`fork-selection:${target.managedId}:${selection.entryId}`);
        if (forks.changed) throw new Error("The selected prompt changed");
      },
      async create(input) {
        world.calls.push(`fork-from:${input.source.managedId}`);
        forks.edits.push(input);
        if (world.hold === null) await held();
        return forks.outcome(input);
      },
      async find(id, attempt) {
        const { submissionId } = attempt;
        world.calls.push(`fork-check:${id}`);
        return forks.found ?? (forks.made.has(submissionId) ? { status: "found", ...forks.made.get(submissionId) } : { status: "not-confirmed" });
      },
    };
  },
  async rename(id, title, expected) {
    world.calls.push(`rename:${id}:${title}:${expected.piSessionId}`);
    failing();
    change(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, title } : row); });
  },
  async moveGroup(id, group, expected) {
    world.calls.push(`group:${id}:${group}:${expected.piSessionId}`);
    failing();
    return written(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, group } : row); });
  },
  async deleteSession(id, title, expected) {
    world.calls.push(`delete:${id}:${title}:${expected.piSessionId}`);
    if (world.hold === null) await held();
    failing();
    change(() => { world.sessions = world.sessions.filter((row) => row.id !== id && row.parentId !== id); });
  },
  async undo(take) {
    const undo = take();
    world.calls.push(`undo:${undo.label}`);
    failing();
    change(() => { world.sessions = applySessionUndo(world.sessions, undo, Date.now()); });
  },
  newSession: {
    // `world.newOptions` adds favorites, more repositories, a missing folder or the worktree default.
    options: async () => ({ repos: ["/src/alpha", "/src/beta"], favorites: [], missing: [], worktree: false, groups: ["default", "ui"], ...world.newOptions }),
    async create(input) {
      const { cwd, group, ...more } = input;
      world.calls.push(`create:${cwd}:${group}${Object.keys(more).length ? `:${JSON.stringify(more)}` : ""}`);
      if (world.hold === null) await held();
      failing();
      change(() => { world.sessions = [...world.sessions, session("fresh", { title: "New · beta", group: input.group, status: "starting", piSessionId: undefined, interaction: undefined })]; });
      return "fresh";
    },
    // `world.tree`: each folder's sub-folders by path; a name ending in `*` is a Git repository, and an absent path is not there.
    async folders(path = "~") {
      const dir = path.trim().replace(/^~/u, "/Users/me").replace(/(.)\/$/u, "$1");
      world.calls.push(`folders:${dir}`);
      const names = world.tree?.[dir];
      const shown = dir.replace(/^\/Users\/me/u, "~");
      if (!names) throw new FolderError(`Folder not found: ${shown}`);
      return { path: dir, shown, name: dir.split("/").at(-1) || "/", ...(dir === "/" ? {} : { parent: dir.replace(/\/[^/]*$/u, "") || "/" }), repo: Boolean(names.repo),
        folders: names.map((name) => ({ name: name.replace("*", ""), repo: name.endsWith("*") })), more: names.more ?? 0 };
    },
    async saveFavorite(name, cwds, workspaceInstructions) {
      world.calls.push(`favorite:${name}:${cwds.join(",")}:${workspaceInstructions ?? ""}`);
      failing();
      return { id: "saved", name, cwds, ...(workspaceInstructions ? { workspaceInstructions } : {}) };
    },
  },
  // Lifecycle labels, applied to the in-memory fleet the way the controller applies them to the registry.
  lifecycle: {
    async archive(id, closure, expected) {
      world.calls.push(`archive:${id}:${closure}:${expected.piSessionId}`);
      return written(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, bucket: "archived", bucketChangedAt: Date.now(), ...(closure ? { closure } : {}) } : row); });
    },
    async backlog(id, expected) {
      world.calls.push(`backlog:${id}:${expected.piSessionId}`);
      return written(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, bucket: "backlog", bucketChangedAt: Date.now() } : row); });
    },
    async restore(id, expected) {
      world.calls.push(`restore:${id}:${expected.piSessionId}:${expected.bucket}:${expected.closure}`);
      if (world.hold === null) await held();
      return written(() => { world.sessions = world.sessions.map((row) => { if (row.id !== id) return row; const { bucket, bucketChangedAt, closure, ...rest } = row; return rest; }); });
    },
  },
  // Later and Wake, applied to the in-memory fleet as the controller applies them: only the snooze changes.
  snooze: {
    async later(id, until, expected) {
      world.calls.push(`later:${id}:${until}:${expected.requestId}:${expected.revision ?? ""}`);
      failing();
      change(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, snooze: { piSessionId: expected.piSessionId, requestId: expected.requestId, revision: `rev${world.next += 1}`, until }, deferred: true } : row); });
    },
    async wake(id, expected) {
      world.calls.push(`wake:${id}:${expected.requestId}:${expected.revision}`);
      failing();
      change(() => { world.sessions = world.sessions.map((row) => { if (row.id !== id) return row; const { snooze, deferred, ...rest } = row; return rest; }); });
    },
  },
  usage: () => world.usage,
  theme: () => world.theme ?? { css: "", key: "none" },
  // The picker over the fixture themes; `world.saved` is the setting both surfaces share.
  themes: {
    async choices() {
      return { themes: Object.entries(PI_THEMES()).map(([name, source]) => ({ name, ...(source ? { marks: themeMarks(webTheme(source)) } : {}) })), pair: { lightTheme: "pi-light", darkTheme: "pi-dark" }, ...(world.saved ?? { setting: "pi-dark", syncPi: true }) };
    },
    async preview(setting) { world.calls.push(`preview:${setting}`); return piSheet(setting); },
    async save(setting, syncPi) {
      world.calls.push(`theme:${setting}:${syncPi}`);
      if (world.hold === null) await held();
      failing();
      world.saved = { setting, syncPi };
      change(() => { world.theme = piSheet(setting); });
      return world.themeNote;
    },
  },
  push: {
    publicKey: () => pushSender.publicKey(),
    async subscribe(subscription, mode) { if (world.pushFail) throw new Error(world.pushFail); await pushSender.subscribe(subscription, mode); },
    unsubscribe: (endpoint) => pushSender.unsubscribe(endpoint),
    status: (endpoint) => pushSender.status(endpoint),
  },
});
// A slow usage read, as a large history makes one: the route aggregates synchronously, so the check delays the response.
const serveUsage = web.server.listeners("request")[0];
web.server.removeAllListeners("request");
web.server.on("request", (req, res) => {
  // Different origin (serverPort, not the proxy port); the test site never leaves loopback.
  if (req.url === "/records?chart=owned") { res.end("Owned chart"); return; }
  // A session's detail read: refused with `world.detailStatus`, or held while `world.detailHold` is set until
  // `releaseDetail(fail)` answers it (a failed late answer shows whether the page used it).
  if (/^\/api\/sessions\/[^/?]+(\?|$)/u.test(req.url ?? "") && req.method === "GET") {
    if (world.detailStatus) { res.writeHead(world.detailStatus, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "Bridge read failed" })); return; }
    if (world.detailHold) { world.detailHeld.push((fail) => { if (fail) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "late" })); } else serveUsage(req, res); }); return; }
  }
  if (req.url?.startsWith("/api/usage") && world.usageStatus) { res.writeHead(world.usageStatus, { "Content-Type": "application/json" }); res.end("{}"); return; }
  if (req.url?.startsWith("/api/usage") && world.usageDelayMs) setTimeout(() => serveUsage(req, res), world.usageDelayMs);
  else serveUsage(req, res);
});
reset([]);
const serverPort = await new Promise((resolve) => web.server.listen(0, "127.0.0.1", () => resolve(web.server.address().port)));

// ---- proxy that can silence event streams, as a suspended phone does ----

const pairs = new Set();
let silenceStreams = false;
const proxy = createServer((client) => {
  const upstream = createConnection(serverPort, "127.0.0.1");
  const pair = { client, upstream, stream: false, silent: false };
  pairs.add(pair);
  client.on("data", (data) => { if (!pair.silent) upstream.write(data); });
  upstream.on("data", (data) => {
    if (data.includes("text/event-stream")) { pair.stream = true; pair.silent = silenceStreams; }
    if (!pair.silent) client.write(data);
  });
  const end = () => { pairs.delete(pair); client.destroy(); upstream.destroy(); };
  for (const socket of [client, upstream]) { socket.on("close", end); socket.on("error", end); }
});
const stall = () => { silenceStreams = true; for (const pair of pairs) if (pair.stream) pair.silent = true; };
const resume = () => { silenceStreams = false; for (const pair of pairs) if (pair.silent) pair.client.destroy(); };
const port = await new Promise((resolve) => proxy.listen(0, "127.0.0.1", () => resolve(proxy.address().port)));
const base = `http://127.0.0.1:${port}`;

// ---- checks ----

const checks = [];
const check = (name, fn) => checks.push({ name, fn });
const reply = (page) => page.getByLabel("Reply");
const sends = () => world.calls.filter((call) => call.startsWith("send:"));
const palette = (page) => page.locator("dialog[open] .palette");
const palField = (page) => page.locator("dialog[open] .pal-input");
const palItem = (page, name) => palette(page).getByRole("option", { name, exact: typeof name === "string" });
/** Apply typed text as a filter chip, as Enter on the palette's "Filter sessions by" row does, and close the palette. */
async function searchFor(page, text) {
  await page.getByRole("button", { name: "Search" }).first().click();
  await palField(page).fill(text);
  await palItem(page, `Filter sessions by “${text}”`).click();
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
}
const removeChip = (page, label) => page.locator(".fleet-row").getByRole("button", { name: `Remove ${label}` }).click();

async function open(page, path = "/") {
  // A sheet just closed steps back off its history entry a moment later: let that land before navigating away.
  if (page.url().startsWith(base)) await page.waitForFunction(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.querySelector("dialog[open]") || !history.state?.sheet))))).catch(() => {});
  await page.goto("about:blank");
  await page.goto(`${base}${path}`);
}

check("list shows requests first, in the Status tiers", async (page) => {
  reset([session("run", { status: "running" }), session("ask", { status: "waiting", ...attention("ready", "r1", "Plan is ready") })]);
  await open(page);
  await page.getByText("Plan is ready").waitFor();
  assert.deepEqual(await page.locator(".tier-head").evaluateAll((heads) => heads.map((head) => head.textContent.trim())), ["For you1", "Working1"]);
});

check("control room lists outcomes, identities and cues before activity and resting sessions", async (page) => {
  const handoff = (id, title, group, headline, artifact) => session(id, { title, group, status: "waiting",
    context: { version: 1, updatedAt: 10, attention: { requestId: id, kind: "ready", title: headline, text: "Details belong in the workspace", artifact } } });
  reset([
    handoff("writers", "Workflow Models", "llmpedia_social", "Post writers updated to GPT-6.3 Astra", "config/models.py"),
    handoff("chart", "Price Engine Workflow", "records", "Owned chart now matches wanted chart", "https://www.mg3.dev/records"),
    session("hub", { status: "running" }), session("map", { status: "running" }),
    ...Array.from({ length: 4 }, (_, i) => session(`rest${i}`, { context: { version: 1, updatedAt: 1, progress: { goal: "Review outcomes", updatedAt: 1 } } })),
    ...Array.from({ length: 35 }, (_, i) => session(`arch${i}`, { bucket: "archived", archivedAt: Date.now() })),
  ]);
  await open(page);
  const list = page.locator("main.list");
  await list.locator(".row").first().waitFor();
  assert.deepEqual(await list.locator(".tier-head .tier-count").allTextContents(), ["2", "2", "4", "35"]);
  await list.getByRole("button", { name: /^Resting/u }).click();
  for (const [name, headline, cue] of [["Workflow Models", "Post writers updated to GPT-6.3 Astra", "Review diff · config/models.py"],
    ["Price Engine Workflow", "Owned chart now matches wanted chart", "Open site · www.mg3.dev"]]) {
    const row = rowOf(page, name);
    const content = await row.innerText();
    assert.ok(content.includes(headline) && content.indexOf(headline) < content.indexOf(name), content);
    assert.ok(content.includes(cue) && !content.includes("Details belong"), content);
  }
  assert.equal(await rowOf(page, "Session rest0").locator(".status-line").count(), 0);
  assert.equal(await rowOf(page, "Session hub").locator(".status-line").count(), 1);
  assert.deepEqual(world.opens, []);
});

check("list rows name their group once the fleet has more than one", async (page) => {
  reset([session("a", { title: "Same", group: "alpha", status: "running" }), session("b", { title: "Same", group: "beta", status: "running" })]);
  await open(page);
  await page.locator(".row .title").first().waitFor();
  assert.deepEqual(await page.locator(".row .head .group").allTextContents(), ["alpha", "beta"]);
  change(() => { world.sessions = world.sessions.map((row) => ({ ...row, group: "alpha" })); });
  await assertSoon(async () => assert.equal(await page.locator(".row .head .group").count(), 0));
});

check("a question row is a compact ask: no form in the list, an Answer key and the question count", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") }), session("one", { status: "waiting", ...attention("question", "r2", "One question") })]);
  world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  world.pending.set("one", [QUESTION]);
  await open(page);
  const row = rowOf(page, "Session ask");
  await row.getByText("3 questions").waitFor();
  assert.equal(await page.locator("#app .list").locator("input, textarea, .option, .qform").count(), 0, "the list holds no form controls");
  assert.deepEqual(await stateOf(row), { word: "Asks", value: "Three questions" });
  assert.ok(await row.locator(".row-main > .outcome:first-child").count(), "the question leads the row");
  assert.equal(await row.getByRole("button", { name: "Answer Session ask" }).count(), 1);
  // One question: the key, and no count.
  await rowOf(page, "Session one").getByRole("button", { name: "Answer Session one" }).waitFor();
  assert.equal(await rowOf(page, "Session one").locator(".ask-count").count(), 0);
  // Answer selects the preview without an open stamp and focuses the form's first choice.
  await row.getByRole("button", { name: "Answer Session ask" }).click();
  await page.waitForURL(/#\/preview\/ask$/u);
  await page.locator(".qform").waitFor();
  await assertSoon(async () => assert.equal(await page.evaluate(() => document.activeElement?.closest(".option") !== null), true));
  assert.deepEqual(world.opens, []);
});

check("the session's form shows one question at a time and sends the same answers as before", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") })]);
  world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await open(page, "/#/s/ask");
  const form = page.locator("#app :is(.qform, .dock-form)");
  await form.getByText("Question 1 of 3 Layout").waitFor();
  assert.equal(await form.locator(".question").count(), 1, "one question at a time");
  assert.equal(await page.locator(".block-head, .ro-state").count(), 0);
  assert.deepEqual(await page.getByText(/\d+ answered$/u).allTextContents(), ["0 answered"]);
  // Full option labels and descriptions; choosing does not move on.
  await form.getByText("Messenger style").waitFor();
  assert.equal(await form.getByRole("button", { name: "Back" }).count(), 0, "no Back on the first question");
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await page.waitForTimeout(150);
  await form.getByText("Question 1 of 3 Layout").waitFor();
  await form.locator(".q-head").getByText("1 answered").waitFor();
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByText("Question 2 of 3 Extras").waitFor();
  assert.equal(await form.locator(".q-count").textContent(), "1 answered");
  await form.getByRole("checkbox", { name: /Times/u }).check();
  await form.getByRole("checkbox", { name: /Avatars/u }).check();
  // A note survives paging.
  await form.getByRole("button", { name: "Add a note" }).click();
  await form.getByLabel("Note").fill("both please");
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByText("Question 3 of 3 Notes").waitFor();
  assert.equal(await form.getByRole("button", { name: "Send answers" }).isDisabled(), true);
  // A typed catch-all answer keeps focus through live updates and survives paging.
  await form.getByLabel("Type an answer").click();
  await page.keyboard.type("Ship it");
  change(() => { world.sessions = [{ ...world.sessions[0], title: "Renamed" }]; });
  await page.locator(".band-name", { hasText: "Renamed" }).waitFor();
  await page.keyboard.type(" today");
  assert.equal(await form.getByLabel("Type an answer").inputValue(), "Ship it today");
  // Back returns with the choice kept.
  await form.getByRole("button", { name: "Back" }).click();
  await form.getByText("Question 2 of 3 Extras").waitFor();
  assert.equal(await form.getByRole("checkbox", { name: /Avatars/u }).isChecked(), true);
  assert.equal(await form.getByLabel("Note").inputValue(), "both please");
  await form.getByRole("button", { name: "Back" }).click();
  assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).isChecked(), true);
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByRole("button", { name: "Next question" }).click();
  assert.equal(await form.getByLabel("Type an answer").inputValue(), "Ship it today");
  assert.deepEqual(world.calls, []);
  await form.getByRole("button", { name: "Send answers" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ['answer:ask:call-3:[{"questionIndex":0,"kind":"option","optionIndex":1},{"questionIndex":1,"kind":"multi","optionIndices":[0,1],"notes":"both please"},{"questionIndex":2,"kind":"custom","text":"Ship it today"}]', "ack:ask:r1"]);
});

check("a single question has no pager, only Send answer, which needs a choice first", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  world.pending.set("ask", [QUESTION]);
  await open(page, "/#/s/ask");
  const form = page.locator("#app :is(.qform, .dock-form)");
  const send = form.getByRole("button", { name: "Send answer" });
  await send.waitFor();
  assert.equal(await form.locator(".q-count").count(), 0, "no tally for one question");
  assert.equal(await form.getByText(/Question 1 of/u).count(), 0);
  assert.equal(await form.getByRole("button", { name: "Next question" }).count(), 0);
  assert.equal(await send.isDisabled(), true);
  await form.getByRole("radio", { name: /Transcript/u }).check();
  assert.equal(await send.isDisabled(), false);
  assert.deepEqual(world.calls, []);
  await send.click();
  await page.getByText(/^Accepted/u).waitFor();
  // An accepted answer also dismisses the request it answered.
  assert.deepEqual(world.calls, ['answer:ask:call-1:[{"questionIndex":0,"kind":"option","optionIndex":0}]', "ack:ask:r1"]);
});

check("the form shows conditions; several pending questionnaires keep one open and the others one key each", async (page) => {
  const ask = { question: "Can I proceed: (1) delete every backup (2) restart production?", header: "Proceed", options: [{ label: "Yes", description: "" }, { label: "No", description: "" }] };
  reset([session("two", { status: "waiting", ...attention("question", "r2", "Two forms") })]);
  world.pending.set("two", [{ toolCallId: "c1", params: { questions: [ask] } }, { toolCallId: "c2", params: { questions: [ask, { ...ask, header: "Again" }] } }]);
  await open(page, "/#/s/two");
  await page.locator(".qform").getByText(/delete every backup/u).waitFor();
  assert.equal(await page.locator(".qform").count(), 1, "one form open");
  const other = page.getByRole("button", { name: "Another questionnaire · 2 questions" });
  await other.click();
  await page.locator(".qform").getByText("Question 1 of 2 Proceed").waitFor();
  await page.getByRole("button", { name: "Another questionnaire · 1 question" }).waitFor();
});

check("a reply posts once, shows Accepted and clears the draft", async (page) => {
  reset([session("a")]);
  await open(page, "/#/s/a");
  await reply(page).fill("hello agent");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:hello agent"]);
  assert.equal(await reply(page).getAttribute("autocomplete"), "off", "no contact AutoFill in the reply box");
  assert.equal(await reply(page).inputValue(), "");
});

check("text typed while a reply is in flight survives", async (page) => {
  reset([session("a")]);
  world.hold = null;
  await open(page, "/#/s/a");
  await reply(page).fill("first");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Submitting…").waitFor();
  await reply(page).fill("second thought");
  world.hold();
  await page.getByText(/^Accepted/u).waitFor();
  assert.equal(await reply(page).inputValue(), "second thought");
  assert.equal(sends().length, 1);
});

check("Mark read sends the request shown after it changed", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Ready one") })]);
  await open(page, "/#/s/a");
  await page.getByText("Ready one").waitFor();
  change(() => { world.sessions = [session("a", { status: "waiting", ...attention("ready", "r2", "Ready two") })]; });
  await page.getByText("Ready two").waitFor();
  await page.getByRole("button", { name: "Mark read" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["ack:a:r2"]);
});

check("the request card is the turn's footer: head, Recommends, Evidence and its keys, without repeating the reply", async (page) => {
  const ready = (text) => session("a", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r1", kind: "ready", text,
    recommendation: "Press q in the dashboard, run pi-hub, then /reload.", artifact: "/Users/me/.local/share/agent-worktrees/x/hub/agent-work/workflow-display-install.md" } } });
  reset([ready("Hub and Rules are installed from the branch.")]);
  say("a", "user", "install it so I can test");
  say("a", "assistant", "**Hub and Rules** are installed from the branch.\n\nTo test, press q.");
  await page.addInitScript(() => { window.copied = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied.push(text); } } }); });
  await openChat(page);
  const block = page.locator(".block");
  await block.locator(".block-head", { hasText: "Ready for you" }).waitFor();
  // The reply above already says it: the card leaves it out.
  assert.equal(await block.getByText("Hub and Rules are installed from the branch.").count(), 0);
  assert.match(await block.locator(".rec").textContent(), /^Recommends: Press q/u);
  // Evidence: the last two segments, the whole path in the title; Copy writes the whole path.
  const path = block.locator(".ev .path");
  assert.equal(await path.textContent(), "…/agent-work/workflow-display-install.md");
  assert.equal(await path.getAttribute("title"), "/Users/me/.local/share/agent-worktrees/x/hub/agent-work/workflow-display-install.md");
  assert.equal(await block.locator(".ev a").count(), 0, "a file path is not a link");
  await block.getByRole("button", { name: /^Copy/u }).click();
  assert.deepEqual(await page.evaluate(() => window.copied), ["/Users/me/.local/share/agent-worktrees/x/hub/agent-work/workflow-display-install.md"]);
  // Use as reply and Mark read in one row at the card's end.
  const acts = await block.locator(".block-acts button").allTextContents();
  assert.deepEqual(acts, ["Use as reply", "Mark read", "Later…"]);
  const tops = await block.locator(".block-acts button").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, "one row");
  await block.getByRole("button", { name: "Use as reply" }).click();
  assert.equal(await reply(page).inputValue(), "Press q in the dashboard, run pi-hub, then /reload.");
  // Different words: the card shows them, also when the reply holds them only inside a longer sentence.
  change(() => { world.sessions = [ready("Something the reply never said.")]; });
  await block.getByText("Something the reply never said.").waitFor();
  change(() => { world.sessions = [ready("Press q")]; });
  await block.getByText("Press q", { exact: true }).waitFor();
  // A destination is readable but never a direct link.
  change(() => { world.sessions = [{ ...ready("x"), context: { version: 1, updatedAt: 11, attention: { requestId: "r2", kind: "ready", text: "x", artifact: "https://example.com/runs/42/report" } } }]; });
  await block.locator(".ev .path", { hasText: "https://example.com/runs/42/report" }).waitFor();
  assert.equal(await block.locator(".ev a").count(), 0);
});

check("Mark read on the card sends the same write as before and shows Undo; an unread session without a request gets a Mark read footer", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Ready one") })]);
  world.undoable = true;
  say("a", "assistant", "Done.");
  await openChat(page);
  await page.locator(".block").getByRole("button", { name: "Mark read" }).click();
  await page.locator(".receipt").getByRole("button", { name: "Undo" }).waitFor();
  assert.deepEqual(world.calls, ["ack:a:r1"]);
  assert.equal(await page.locator(".strip").count(), 0, "no strip above the composer");
  // Unread, no request, no question, no fault: a footer with only Mark read, bound to the displayed conversation.
  reset([session("b", { status: "waiting", acknowledgedAt: 1, lastActivityAt: 50 })]);
  say("b", "assistant", "Finished the turn.");
  await openChat(page, "b");
  const footer = page.locator(".block.read");
  await footer.waitFor();
  assert.deepEqual(await footer.locator("button").allTextContents(), ["Mark read"]);
  assert.equal(await footer.locator(".block-head").count(), 0);
  await footer.getByRole("button", { name: "Mark read" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["ack:b:undefined"]);
});

check("Inbox rows: long outcomes stop at two lines; on desktop the status column aligns the text and Answer", async (page) => {
  const long = "Which of these session groups should the dashboard show when the user returns to the list after opening a conversation?";
  reset([session("q", { status: "waiting", ...attention("question", "rq", long) }), ...WORDS_FLEET().filter((s) => s.id !== "q")]);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const row = rowOf(page, "Session q");
    await row.locator(".answer-key").waitFor();
    await hubFonts(page);
    const outcome = row.locator(".outcome");
    assert.equal(await outcome.locator(".line-text").textContent(), long);
    const clamp = await outcome.evaluate((el) => {
      const box = [el, el.querySelector(".line-text")].find((node) => getComputedStyle(node).webkitLineClamp === "2");
      return box && box.scrollHeight > box.clientHeight && Math.abs(box.clientHeight - 2 * parseFloat(getComputedStyle(box).lineHeight)) < 1;
    });
    assert.ok(clamp, `two visible lines with a clamped ellipsis at ${width}`);
    const x = async (item) => (await item.boundingBox()).x;
    const left = await x(outcome.locator(".state-word"));
    const edge = await x(outcome.locator(".line-text"));
    if (width === 390) {
      const first = await outcome.locator(".line-text").evaluate((el) => el.getClientRects()[0].left);
      assert.ok(first > left && first < left + 50, "inline Asks");
    } else {
      assert.ok(Math.abs(edge - left - 67.2) < 1, "eight characters at 14px");
      const aligned = page.locator(".list .outcome .line-text, .list .outcome + .head .title, .list .row-main > .rec, .list .answer-key .key-face");
      for (const item of await aligned.all()) assert.ok(Math.abs(await x(item) - edge) < 1, await item.textContent());
    }
    const ready = rowOf(page, "Ready row").locator(".line-text");
    assert.equal(await ready.evaluate((el) => getComputedStyle(el).color), await resolved(page, width === 390 ? "--ink" : "--text"));
  }
});

/** The page's URL hash. */
const hashOf = (page) => page.evaluate(() => location.hash);
/** The open entry was reached through the queue (Next request or an advance), as `history.state.queue` records it. */
const markQueued = (page) => page.evaluate(() => history.replaceState({ ...history.state, queue: true }, "", location.href));
const queuedNow = (page) => page.evaluate(() => Boolean(history.state?.queue));
/** Open a path as if Next request had brought the reader there. */
async function openQueued(page, path) {
  await open(page, path);
  await markQueued(page);
}
const WIDE_1200 = { width: 1200, height: 820 };

check("with nothing open the right pane shows the first request and its form, stamps nothing, and shows the next after an answer", async (page) => {
  reset([session("r", { status: "waiting", lastActivityAt: 30, ...attention("ready", "rr", "Plan is ready"), context: { version: 1, updatedAt: 10, attention: { requestId: "rr", kind: "ready", text: "Plan is ready", recommendation: "Run execute" } } }),
    ASK("q", "Asker"), session("w", { status: "running" })]);
  world.pending.set("q", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator("#app");
  // Questions come before ready handoffs: the question shows first, with its form.
  await pane.locator(".band-name", { hasText: "Asker" }).waitFor();
  await pane.locator(".qform").getByText("Question 1 of 3 Layout").waitFor();
  assert.equal(await pane.locator(".preview-band .ro-state").count(), 0);
  assert.equal(await hashOf(page), "");
  await page.waitForTimeout(300);
  assert.deepEqual(world.opens, [], "showing it is not an open");
  assert.deepEqual(world.calls, [], "and not a read");
  // Answer it from the pane: the answer goes to that session, and the pane shows the next request without opening it.
  const form = pane.locator(".qform");
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByRole("checkbox", { name: /Times/u }).check();
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByRole("radio", { name: /Yes/u }).check();
  await form.getByRole("button", { name: "Send answers" }).click();
  // The request stays in the snapshot for a moment (the ack does not clear it here): the pane moves on anyway.
  await pane.locator(".band-name", { hasText: "Session r" }).waitFor();
  assert.deepEqual(answers(), ['answer:q:call-3:[{"questionIndex":0,"kind":"option","optionIndex":1},{"questionIndex":1,"kind":"multi","optionIndices":[0]},{"questionIndex":2,"kind":"option","optionIndex":1}]']);
  await pane.getByText("Asker · Accepted", { exact: false }).waitFor();
  await pane.getByText("Run execute").waitFor();
  await pane.getByRole("button", { name: "Mark read" }).waitFor();
  assert.equal(await hashOf(page), "");
  assert.deepEqual(world.opens, []);
  // A later snapshot does not bring the answered request back.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "w" ? { ...row, title: "Renamed w" } : row); });
  await page.locator("#side").getByText("Renamed w").waitFor();
  assert.equal(await pane.locator(".band-name").textContent(), "Session r");
  // Conversation is the explicit user open.
  await pane.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/r$/u);
  assert.deepEqual(world.opens, ["r:pi-r"]);
});

check("workspace: only the displayed request is plated; opening its conversation keeps the staged answer", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [QUESTION]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const pane = page.locator("#app");
  await pane.getByRole("radio", { name: /Bubbles/u }).check();
  const plated = async () => page.locator("#side .row").evaluateAll((rows, chosen) => rows.filter((row) => getComputedStyle(row).backgroundColor === chosen).map((row) => row.querySelector(".title").textContent), await resolved(page, "--chosen"));
  assert.deepEqual(await plated(), ["Asker"]);
  assert.equal(await page.locator('#side [aria-current="page"].row-main').count(), 0, "preview is not a navigation");
  change(() => { world.sessions = [ASK("n", "Newer", { lastActivityAt: Date.now() }), ...world.sessions]; });
  await rowOf(page, "Newer").waitFor();
  assert.deepEqual(await plated(), ["Asker"], "the highlight follows the held form, not the top row");
  assert.deepEqual(world.opens, []);
  assert.equal(await page.locator('#side [aria-details="request-pane"]').count(), 1);
  assert.equal(await pane.locator("#request-pane .qform").count(), 1);
  await pane.getByRole("button", { name: "Conversation" }).click();
  await pane.locator(".transcript").getByRole("radio", { name: /Bubbles/u }).waitFor();
  assert.equal(await pane.getByRole("radio", { name: /Bubbles/u }).isChecked(), true);
  assert.deepEqual(world.opens, ["q:pi-q"]);
  await rowOf(page, "Session r").locator(".row-main").click();
  await pane.locator(".band-name", { hasText: "Session r" }).waitFor();
  assert.deepEqual(await plated(), ["Session r"]);
  assert.deepEqual(world.calls, [], "nothing was sent or dismissed");
});

check("the right pane keeps the request the reader is working on when a new question sorts above it", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  world.pending.set("n", [ONE_Q("n")]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator("#app");
  const form = pane.locator(".qform");
  await form.getByText("Question 1 of 3 Layout").waitFor();
  // Untouched, the pane follows the list: a newer question above takes it.
  change(() => { world.sessions = [ASK("n", "Newer", { lastActivityAt: Date.now() }), ...world.sessions]; });
  await pane.locator(".band-name", { hasText: "Newer" }).waitFor();
  change(() => { world.sessions = world.sessions.filter((row) => row.id !== "n"); });
  await pane.locator(".band-name", { hasText: "Asker" }).waitFor();
  // Chosen, paged and typed: a newer question above does not swap the pane, and the form keeps its state.
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByText("Question 2 of 3 Extras").waitFor();
  await form.getByRole("button", { name: "Add a note" }).click();
  await form.getByLabel("Note").fill("careful");
  change(() => { world.sessions = [ASK("n", "Newer", { lastActivityAt: Date.now() }), ...world.sessions]; });
  await rowOf(page, "Newer").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await pane.locator(".band-name").textContent(), "Asker");
  await form.getByText("Question 2 of 3 Extras").waitFor();
  assert.equal(await form.getByLabel("Note").inputValue(), "careful");
  // A live change to the request's words keeps the form, its focus and caret.
  await form.getByLabel("Note").focus();
  await form.getByLabel("Note").evaluate((input) => { input.hubTag = true; input.setSelectionRange(2, 2); });
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? { ...row, context: { version: 1, updatedAt: 11, attention: { requestId: "r-q", kind: "question", text: "Asker?", recommendation: "Pick Bubbles" } } } : row); });
  await pane.getByText("Pick Bubbles").waitFor();
  assert.deepEqual(await form.getByLabel("Note").evaluate((input) => [input.hubTag, document.activeElement === input, input.selectionStart]), [true, true, 2]);
  // Sent, the pane lets go and shows the first open request.
  await form.getByRole("checkbox", { name: /Times/u }).check();
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByRole("radio", { name: /Yes/u }).check();
  await form.getByRole("button", { name: "Send answers" }).click();
  await pane.locator(".band-name", { hasText: "Newer" }).waitFor();
  assert.equal(answers().length, 1);
  // Focus alone holds too; the request going away lets go.
  await pane.getByRole("radio").first().focus();
  change(() => { world.sessions = [ASK("z", "Newest", { lastActivityAt: Date.now() + 1 }), ...world.sessions]; });
  await rowOf(page, "Newest").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await pane.locator(".band-name").textContent(), "Newer");
  change(() => { world.sessions = world.sessions.filter((row) => row.id !== "n"); });
  await pane.locator(".band-name", { hasText: "Newest" }).waitFor();
  assert.deepEqual(world.opens, [], "no open from the pane");
});

check("a hidden tab draws no snapshot but keeps its title count, and when shown draws the latest and leaves a preview removed meanwhile", async (page) => {
  reset([session("w", { title: "Watched", status: "running" }), session("b", { title: "Other", status: "running" })]);
  const encodings = [];
  page.on("response", (response) => { if (response.url().endsWith("/api/events")) encodings.push(response.headers()["content-encoding"]); });
  await page.setViewportSize({ width: 1000, height: 820 });
  await open(page, "/#/preview/w");
  await page.locator("#side").getByText("Other").waitFor();
  // The browser asks for gzip and the stream arrives compressed, yet each frame lands live.
  assert.deepEqual(encodings, ["gzip"]);
  change(() => { world.sessions = [world.sessions[0], session("b", { title: "Other live", status: "running" })]; });
  await page.locator("#side").getByText("Other live").waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // The previewed row leaves and comes back unchanged: as a visible tab would, the hidden one leaves the preview.
  const watched = world.sessions[0];
  change(() => { world.sessions = [session("b", { title: "Other hidden", status: "waiting", ...attention("ready", "r1", "Plan is ready") })]; });
  await page.waitForFunction(() => document.title === "(1) Hub");
  change(() => { world.sessions = [watched, ...world.sessions]; });
  await page.waitForTimeout(300);
  // The route changed, but nothing was drawn.
  assert.equal(await hashOf(page), "#/");
  assert.equal(await page.locator("#side").getByText("Other hidden").count(), 0);
  assert.equal(await page.locator("#side").getByText("Other live").count(), 1);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.locator("#side").getByText("Other hidden").waitFor();
  assert.equal(await hashOf(page), "#/");
  assert.doesNotMatch(await page.locator("#app").innerText(), /Watched/u);
  assert.deepEqual(world.opens, []);
});

check("a held request that goes and comes back while the tab is hidden lets go, so a newer request owns the pane when shown", async (page) => {
  reset([ASK("q", "Asker")]);
  world.pending.set("q", [ONE_Q("q")]);
  world.pending.set("n", [ONE_Q("n")]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator("#app");
  await pane.locator(".qform").getByRole("radio", { name: /Beta/u }).check();
  const asker = world.sessions[0];
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // Hidden: the held request goes, a newer one comes above, and the held one comes back unchanged.
  change(() => { world.sessions = []; });
  await page.waitForFunction(() => document.title === "Hub");
  change(() => { world.sessions = [ASK("n", "Newer", { lastActivityAt: Date.now() })]; });
  await page.waitForFunction(() => document.title === "(1) Hub");
  change(() => { world.sessions = [...world.sessions, asker]; });
  await page.waitForFunction(() => document.title === "(2) Hub");
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await rowOf(page, "Newer").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await pane.locator(".band-name").textContent(), "Newer");
});

check("workspace preview keeps selection across 899/900 but leaves a replaced conversation", async (page) => {
  reset([session("w", { status: "running", activity: { current: { tool: "edit", detail: "config/models.py", at: Date.now() }, recent: [{ tool: "read", detail: "notes.md", at: Date.now() }] },
    ...attention("ready", "previous", "Earlier handoff") }), session("b")]);
  await open(page, "/#/preview/w");
  const body = page.locator(".preview-body");
  await body.getByText(/edit.*config\/models\.py/iu).waitFor();
  assert.doesNotMatch(await body.innerText(), /Earlier handoff/u);
  // The finished call shows under Recent, with no key to open first.
  await body.getByText(/notes\.md/u).waitFor();
  await reply(page).fill("check this");
  for (const width of [900, 899, 900]) {
    await page.setViewportSize({ width, height: 820 });
    await assertSoon(async () => assert.equal(await page.locator("#side .list").isVisible(), width === 900));
    assert.equal(await reply(page).inputValue(), "check this");
    assert.equal(await hashOf(page), "#/preview/w");
  }
  change(() => { world.sessions = [session("w", { piSessionId: "new-conversation", title: "Replacement" }), session("b")]; });
  await page.waitForURL(/#\/$/u);
  await page.getByRole("button", { name: /^Resting/u }).click();
  await rowOf(page, "Replacement").waitFor();
  assert.equal(await body.count(), 0);
  assert.equal(await hashOf(page), "#/");
  assert.deepEqual(world.opens, []);
  assert.deepEqual(world.reads, []);
});

check("workspace preview shows last resting outcome and recorded closure without reviving actions", async (page) => {
  reset([session("r", { dismissedRequestId: "old", ...attention("ready", "old", "Earlier handoff") }),
    session("b", { bucket: "archived", bucketChangedAt: 5, closure: "abandoned" })]);
  await open(page, "/#/preview/r");
  await page.locator(".preview-headline", { hasText: "Earlier handoff" }).waitFor();
  assert.equal(await page.locator(".preview-body .block, .preview-body .card-quiet").count(), 0);
  await page.goto(`${new URL(page.url()).origin}/#/preview/b`);
  await page.locator(".preview-body .card-lifecycle", { hasText: "Archived · Abandoned" }).waitFor();
  assert.deepEqual(world.calls, []);
  assert.deepEqual(world.opens, []);
});

const handoffSession = (artifact, overrides) => session("a", { status: "waiting", title: "Price Engine Workflow", group: "records",
  context: { version: 1, updatedAt: 10, attention: { requestId: "ra", kind: "ready", title: "Owned chart now matches wanted chart",
    text: "Owned charts show current asks.", recommendation: "Open Tainy – Data and try show all pressings.", artifact } }, ...overrides });

check("handoff evidence: real separate tab from passive split, phone and chat; stale and unsafe destinations", async (page) => {
  const site = `http://127.0.0.1:${serverPort}/records?chart=owned`;
  reset([handoffSession(site)]);
  const context = page.context();
  const visits = [];
  context.on("request", (req) => { if (req.url().includes("/site?") || req.url() === site) visits.push(req.url()); });
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    window.open = (...args) => { window.launch = args; return open(...args); };
  });
  const launch = async (act) => {
    const [tab] = await Promise.all([context.waitForEvent("page", { timeout: 4000 }), act()]);
    await tab.waitForLoadState();
    assert.equal(tab.url(), site);
    assert.deepEqual(await tab.evaluate(() => [window.opener, document.referrer]), [null, ""]);
    const [, target, features] = await page.evaluate(() => window.launch);
    assert.equal(target, "_blank");
    assert.match(features, /noopener/u);
    assert.match(features, /noreferrer/u);
    assert.match(visits.shift(), /\/api\/sessions\/a\/site\?token=[\w-]+$/u);
    assert.equal(visits.shift(), site);
    await tab.close();
  };
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const button = page.getByRole("button", { name: "Open site", exact: true });
  await page.getByText(site, { exact: true }).waitFor();
  await button.waitFor();
  assert.deepEqual(visits, []);
  await assertSoon(async () => assert.deepEqual(await filled(page), ["Open site"]));
  await launch(() => page.keyboard.press("V"));
  await page.keyboard.press(":");
  await palItem(page, /Open site/u).waitFor();
  assert.equal(await palItem(page, /Mark read/u).count(), 0, "passive preview does not expose writes");
  await launch(() => palItem(page, /Open site/u).click());
  assert.equal(await hashOf(page), "");
  await rowOf(page, "Price Engine Workflow").click();
  await page.setViewportSize(VIEWPORT);
  await page.locator(".preview-band .back").waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "site-390.png") });
  await launch(() => button.click());
  await page.keyboard.press(":");
  await launch(() => palItem(page, /Open site/u).click());
  assert.deepEqual([...world.opens, ...world.calls], []);
  await open(page, "/#/s/a");
  await page.locator(".block .path", { hasText: site }).waitFor();
  await launch(() => button.click());
  await page.keyboard.press(":");
  await palItem(page, /Open site/u).waitFor();
  const unsafe = "https://user:secret@localhost/records";
  change(() => { world.sessions = [handoffSession(unsafe)]; });
  await page.locator(".block .path", { hasText: unsafe }).waitFor();
  await palItem(page, /Open site/u).waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".ev a").count(), 0);
  await page.getByRole("button", { name: `Copy ${unsafe}` }).waitFor();
  assert.equal(await button.count(), 0);
  await page.keyboard.press("V");
  assert.deepEqual(visits, []);
  assert.deepEqual([...world.opens, ...world.calls], []);
  reset([handoffSession(site)]);
  world.pending.set("a", [QUESTION]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  await page.locator("#app").getByRole("radio").first().check();
  await assertSoon(async () => assert.deepEqual(await filled(page), ["Send answer"], "an enabled answer takes precedence"));
});

check("handoff evidence: tracked file review uses collapsible text hunks; late reads never follow a replacement", async (page) => {
  const cwd = mkdtempSync(join(tmpdir(), "hub-browser-diff-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" } });
    const file = "config/models.py";
    mkdirSync(join(cwd, "config"));
    const write = (first, last) => writeFileSync(join(cwd, file), `${first}\n${"context\n".repeat(10)}${last}\n`);
    git("init", "-q");
    write("old", "last");
    writeFileSync(join(cwd, "other.txt"), "original");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-qm", "initial");
    write("staged", "last");
    git("add", file);
    write("staged", "<script>unstaged</script>");
    writeFileSync(join(cwd, "other.txt"), "not for display");
    const before = git("status", "--porcelain");
    const row = handoffSession(file, { cwd, title: "Workflow Models", group: "llmpedia_social", interaction: undefined });
    Object.assign(row.context.attention, { title: "Post writers updated to GPT-6.3 Astra", recommendation: "Review changes before committing.", text: "Updated Social Agent, Paper Post and shared post-writing defaults." });
    reset([row]);
    const reads = [];
    page.on("request", (req) => { if (req.url().endsWith("/diff")) reads.push(req.postDataJSON()); });
    await page.setViewportSize(WIDE_1200);
    await open(page);
    const review = page.getByRole("button", { name: "Review diff", exact: true });
    await review.waitFor();
    assert.deepEqual(reads, []);
    await review.click();
    const hunks = page.locator("details", { has: page.locator("summary", { hasText: "@@" }) });
    await hunks.nth(1).waitFor();
    assert.deepEqual(reads.map(Object.keys), [["token"]]);
    await page.getByText("Current working tree vs HEAD", { exact: true }).waitFor();
    assert.match(await hunks.first().textContent(), /-old\n\+staged/u);
    assert.match(await hunks.last().textContent(), /\+<script>unstaged<\/script>/u);
    assert.equal(await hunks.locator("script").count(), 0);
    assert.equal(await page.getByText("not for display").count(), 0);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "review-1200.png") });
    await hunks.first().locator("summary").press("Enter");
    assert.equal(await hunks.first().evaluate((el) => el.open), false);
    assert.equal(git("status", "--porcelain"), before);
    await open(page, "/#/preview/a");
    await page.setViewportSize(VIEWPORT);
    await review.waitFor();
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route("**/diff", async (route) => {
      const response = await route.fetch();
      held.resolve();
      await release.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.keyboard.press("V");
    await Promise.race([held.promise, page.waitForTimeout(4000).then(() => assert.fail("diff response not held"))]);
    assert.equal(reads.length, 2);
    change(() => { row.context.attention.artifact = "missing.txt"; });
    await page.locator(".path", { hasText: "missing.txt" }).waitFor();
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await page.keyboard.press(":");
    await palItem(page, /Review diff/u).click();
    await page.locator('[role="alert"]').waitFor();
    assert.notEqual(reads[1].token, reads[2].token);
    assert.equal(await hunks.count(), 0);
    write("old", "last");
    change(() => { row.context.attention.artifact = file; });
    await page.locator(".path", { hasText: file }).waitFor();
    await review.click();
    await page.getByText("No changes.", { exact: true }).waitFor();
    change(() => { row.dismissedRequestId = "ra"; });
    await review.waitFor({ state: "detached" });
    assert.equal(await page.getByText("No changes.").count(), 0);
    assert.deepEqual([...world.opens, ...world.calls], []);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

check("desktop handoff groups actions, folds completed work and sends the exact next skill once", async (page) => {
  const list = { label: "FOUND", before: 0, after: 0, progress: { completed: 4, total: 4 },
    items: ["Keep ticket names", "Preserve progress", "Show the latest reply", "Check the result"].map((text) => ({ state: "done", text })) };
  reset([session("a", { status: "waiting", title: "Rules Hub Review", group: "hub",
    context: { version: 1, updatedAt: 1, attention: { requestId: "ready-a", kind: "ready", title: "Review complete: all four findings fixed",
      text: "The final review found no remaining issues.", recommendation: "Run /reflect to update the docs.", artifact: "https://example.org/review" } },
    workflow: { steps: [{ id: "review", short: "RV" }, { id: "reflect", short: "RF" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1, lens: { list } } })]);
  world.skills = [{ name: "reflect", description: "" }];
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator(".preview-body");
  const run = pane.getByRole("button", { name: "Run /reflect" });
  await run.waitFor();
  assert.equal(await page.locator(".dock .chip.primary").count(), 0);
  const proof = pane.locator(".handoff .evidence-key");
  const copy = pane.locator(".handoff .copy-key");
  assert.ok((await copy.boundingBox()).y < (await run.boundingBox()).y, "evidence above its actions");
  await copy.focus();
  await page.keyboard.press("Tab");
  assert.ok(await run.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Tab");
  assert.equal(await proof.evaluate((button) => document.activeElement === button && !button.classList.contains("primary")), true);
  const done = pane.locator("details.preview-completed");
  assert.match(await done.locator("summary").innerText(), /4 of 4/);
  assert.equal(await done.locator("ul").isVisible(), false);
  for (const width of [900, 1274]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `handoff-${width}.png`) });
  }
  await done.locator("summary").click();
  assert.equal(await done.locator("li:visible").count(), 4);
  // A producer can list all the items without reporting a separate total.
  change(() => { delete list.progress; list.items.pop(); });
  await done.locator("summary", { hasText: "3 of 3" }).waitFor();
  change(() => { list.before = 1; });
  await pane.locator(".preview-summary .card-list").waitFor();
  assert.equal(await done.count(), 0);
  change(() => { list.before = 0; list.progress = { completed: 3, total: 3 }; list.items[0].state = "attention"; });
  await pane.locator(".preview-summary .card-list .is-attention").waitFor();
  assert.equal(await done.count(), 0);
  assert.deepEqual(sends(), []);
  await run.click();
  await assertSoon(() => assert.deepEqual(sends(), ["send:a:send:/skill:reflect"]));
});

check("preview desktop holds the selected request, shows bounded context and never opens it", async (page) => {
  const handoff = session("a", { title: "Price Engine Workflow", group: "records", status: "waiting", lastActivityAt: 30, context: { version: 1, updatedAt: 10,
    attention: { requestId: "ra", kind: "ready", title: "Owned chart now matches wanted chart", text: "Owned charts show current asks.", recommendation: "Open Tainy – Data and try show all pressings.", artifact: "https://www.mg3.dev/records" } } });
  reset([handoff, session("b", { title: "Other handoff", status: "waiting", lastActivityAt: 1, ...attention("ready", "rb", "Other done") })]);
  world.said.set("a", "Live; tests 191/191 and 90/90.");
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator("#app");
  await pane.getByRole("heading", { name: "Owned chart now matches wanted chart" }).waitFor();
  await pane.locator(".preview-identity", { hasText: "records" }).waitFor();
  await pane.locator(".preview-message summary").click();
  await pane.getByText("Live; tests 191/191 and 90/90.").waitFor();
  await pane.getByText("https://www.mg3.dev/records").waitFor();
  assert.equal(await pane.locator('.handoff a').count(), 0, "destinations are not direct links");
  await pane.locator(".handoff .evidence-key.primary").waitFor();
  assert.equal(await hashOf(page), "");
  assert.deepEqual(world.opens, []);
  assert.deepEqual(world.calls, []);
  // Engagement holds this request while a newer one sorts above it.
  await pane.getByLabel("Reply").fill("checking");
  change(() => { world.sessions = [session("n", { title: "Newest", status: "waiting", lastActivityAt: Date.now(), ...attention("ready", "rn", "New done") }), ...world.sessions]; });
  await rowOf(page, "Newest").waitFor();
  assert.equal(await pane.locator(".band-name").textContent(), "Price Engine Workflow");
  assert.equal(await pane.getByLabel("Reply").inputValue(), "checking");
  world.said.set("a", "Updated while held");
  await pane.getByText("Updated while held").waitFor();
  assert.equal(await pane.getByLabel("Reply").inputValue(), "checking");
  assert.deepEqual(world.reads, [], "bounded refresh never loads history");
  await pane.getByRole("button", { name: "Send", exact: true }).click();
  await pane.locator(".band-name", { hasText: "Other handoff" }).waitFor();
  await pane.locator(".receipt", { hasText: "Price Engine Workflow · Accepted" }).waitFor();
  assert.deepEqual(sends(), ["send:a:send:checking"]);
  assert.deepEqual(world.opens, []);
});

check("preview uses one outcome for a run, a ticket and a regular session", async (page) => {
  const progress = { goal: "Compare the artwork", done: "Old result", next: "Old prediction", updatedAt: 1 };
  const context = { version: 1, updatedAt: 1, progress, ticket: { id: "art-039", subtitle: "Capture the baseline" } };
  const run = { ticketIds: ["art-039", "art-040", "art-041"], goal: "Choose a direction for the pilot" };
  reset([session("a", { title: "Map Art Epic", group: "map", context, orchestration: run })]);
  await open(page, "/#/preview/a");
  const pane = page.locator("#app");
  await pane.locator(".card-context").waitFor();
  assert.match(await pane.locator(".preview-identity").textContent(), /3 tickets/);
  assert.doesNotMatch(await pane.innerText(), /art-039|Capture the baseline|Old result|Old prediction|Compare the artwork/);
  const outcome = async (text) => assertSoon(async () => {
    assert.equal((await pane.innerText()).split(text).length, 2);
  });
  await outcome(run.goal);
  change(() => { world.sessions[0].orchestration = { ticketIds: ["art-040"], goal: "Build the pilot" }; });
  await outcome("Build the pilot");
  assert.match(await pane.locator(".preview-identity").textContent(), /1 ticket\b/);
  change(() => { delete world.sessions[0].orchestration; });
  await outcome(context.ticket.subtitle);
  assert.match(await pane.locator(".preview-identity").textContent(), /art-039/);
  change(() => { world.sessions[0].context = { version: 1, updatedAt: 2, progress }; });
  await outcome(progress.goal);
  assert.deepEqual(world.opens, []);
});

check("preview header fits the model picker, readings and Next request together", async (page) => {
  reset([{ ...MODEL(), status: "waiting", ...attention("ready", "r1", "Ready for review.") }, ...READOUT_KIDS,
    session("b", { status: "waiting", ...attention("ready", "r2", "Second handoff") })]);
  for (const width of [360, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/preview/a");
    const band = page.locator(".preview-band");
    const model = band.locator("button.ro-model");
    await model.waitFor();
    await hubFonts(page);
    const next = band.locator(width < TABLET ? ".readout .next-key" : ".band-row .next-request");
    await next.waitFor();
    assert.equal(await band.locator(".readout").evaluate((el) => el.offsetHeight), 44, `one line at ${width}`);
    for (const key of [model, next, band.locator(".ro-state")]) {
      assert.ok(await key.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), `visible at ${width}`);
    }
    await model.click();
    await page.locator(".model-apply").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".model-apply").waitFor({ state: "hidden" });
    await next.click();
    await page.waitForURL(/#\/preview\/b$/u);
  }
  assert.deepEqual(world.opens, []);
});

check("preview model picker stays bound to the passive request and closes when it leaves", async (page) => {
  reset([session("a", { model: MODEL().model, status: "waiting", ...attention("ready", "ra", "First handoff") })]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  await page.locator(".preview-readout button.ro-model").click();
  await page.locator(".model-apply").waitFor();
  change(() => { world.sessions = [session("b", { model: MODEL().model, status: "waiting", ...attention("ready", "rb", "Second handoff") })]; });
  await page.locator(".preview-headline", { hasText: "Second handoff" }).waitFor();
  await page.locator(".model-apply").waitFor({ state: "hidden" });
  assert.deepEqual(world.opens, []);
});

check("preview consolidates run tickets and keeps message, log and details independent", async (page) => {
  const tickets = [{ id: "art-039", title: "Baseline gallery", state: "running", step: "EX", since: 1 },
    { id: "art-040", title: "District portraits", state: "queued", since: 1 }];
  const run = { label: "RUN", tickets, pr: { label: "#36", state: "open" }, stepOrder: ["EX", "RV"], nodes: [{ label: "039 EX", state: "active" }, { label: "040", state: "pending" }] };
  reset([session("a", { status: "running", model: MODEL().model, orchestration: { ticketIds: tickets.map(t => t.id), goal: "Choose the art" },
    lens: { run, doing: "Waiting on the gallery", list: { label: "TIX", items: [{ state: "active", text: "Baseline gallery" }], before: 0, after: 0 } },
    contextUsage: { tokens: 30, window: 100 }, activity: { current: { tool: "agent", detail: "wait", at: Date.now() }, recent: [{ tool: "read", detail: "result.md", at: Date.now() }] } }),
    session("child", { parentId: "a", kind: "subagent", agentName: "gallery worker", status: "running", workflow: { ...FLOW(2), updatedAt: 2, ticketId: "art-039" } })]);
  world.said.set("a", "Planning complete");
  await open(page, "/#/preview/a");
  const body = page.locator(".preview-body");
  await body.locator(".preview-message summary").waitFor();
  assert.match(await page.locator(".preview-readout").innerText(), /1 helper active/);
  assert.equal(await page.locator(".preview-readout .ro-model").textContent(), "opus4.5 high");
  await page.locator(".preview-readout button.ro-model").click();
  await panel(page).getByRole("button", { name: "medium" }).click();
  await page.locator(".model-apply").click();
  await assertSoon(() => assert.deepEqual(models(), ["model:a:anthropic/claude-opus-4-5:medium"]));
  assert.match(await body.innerText(), /PR #36 open/);
  const text = await body.innerText();
  assert.match(text, /0\/2 committed/);
  assert.match(text, /Baseline gallery\s*Review/);
  assert.equal(text.split("Baseline gallery").length, 2);
  assert.match(text, /District portraits\s*Queued/);
  assert.doesNotMatch(text, /Planning complete|agent wait|TIX|result.md|Waiting on the gallery/);
  // An orchestrator's Now and Recent stay in Details, as Now does.
  await body.locator(".preview-message summary").click();
  await body.locator(".details-key").click();
  assert.match(await body.innerText(), /agent wait/);
  assert.match(await body.innerText(), /result.md/);
  assert.match(await body.innerText(), /30%/);
  assert.match(await body.innerText(), /Planning complete/);
  assert.deepEqual(world.opens, []);
});

check("preview tickets mark a stalled step and a waiting runner, and fit a phone", async (page) => {
  const ago = (minutes) => Date.now() - minutes * 60_000 - 5_000;
  const tickets = [{ id: "w-008", title: "Inbox rows", state: "committed", commit: "b00b116", since: ago(90) }, { id: "w-009", title: "Decisions and replies", state: "running", step: "CM", since: ago(47) },
    { id: "w-010", title: "Dialogs and views", state: "running", step: "CM", since: ago(5) }, { id: "w-002", title: "Flow study", state: "queued", since: ago(90) }];
  const runner = (ticketId, status) => session(`run-${ticketId}`, { parentId: "a", kind: "subagent", status, workflow: { steps: [{ id: "commit", short: "CM", label: "Commit" }], activeIndex: 0, updatedAt: ago(60), ticketId } });
  reset([session("a", { orchestration: { ticketIds: tickets.map((ticket) => ticket.id) }, lens: { run: { label: "RUN", tickets, stepOrder: ["CM"], nodes: [] } } }), runner("w-009", "running"), runner("w-010", "waiting")]);
  for (const width of [340, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/preview/a");
    const row = (title) => page.locator(".preview-run li", { hasText: title });
    await row("Decisions").waitFor();
    assert.match(await row("Decisions").innerText(), /Commit\s+47m/);
    assert.equal(await row("Decisions").getByRole("img", { name: "Stalled" }).count(), 1);
    assert.match(await row("Dialogs").innerText(), /Commit\s+5m\s+Runner waiting/);
    assert.equal(await row("Dialogs").getByRole("img", { name: "Stalled" }).count(), 0);
    assert.match(await row("Inbox rows").innerText(), /b00b116\s+Committed$/);
    assert.match(await row("Flow study").innerText(), /Queued$/);
    assert.equal(await page.locator(".preview-run").evaluate((el) => el.scrollWidth > el.clientWidth), false, `fits at ${width}`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${width}.png` });
  }
});

check("preview keeps an answer, highlights planning and prioritizes a blocker", async (page) => {
  const progress = { goal: "Explain the view", done: "Compared screenshots", next: "Try closing the legend", updatedAt: 1 };
  reset([session("a", { context: { version: 1, updatedAt: 1, progress } })]);
  world.said.set("a", "The legend covers the pier.");
  await open(page, "/#/preview/a");
  const body = page.locator(".preview-body");
  await body.getByText("The legend covers the pier.").waitFor();
  assert.doesNotMatch(await body.innerText(), /Compared screenshots|Try closing/);
  change(() => { Object.assign(world.sessions[0], { status: "running", workflow: { ...FLOW(0), lens: { doing: "Writing plan",
    stages: [{ label: "inspect", state: "done" }, { label: "draft", state: "active" }] } } }); });
  await body.getByText(/Stage 2 of 2/).waitFor();
  assert.match(await body.innerText(), /Writing plan/);
  assert.doesNotMatch(await body.innerText(), /inspect|covers the pier/);
  change(() => { world.sessions[0] = session("a", { status: "waiting", ...attention("blocked", "r1", "Missing phone view") }); });
  await body.locator(".preview-headline").waitFor();
  await body.locator(".preview-message summary").waitFor();
  assert.doesNotMatch(await body.innerText(), /covers the pier/);
  assert.deepEqual(world.opens, []);
});

check("preview phone keeps the reading position through a failed bridge poll and recovery", async (page) => {
  reset([session("a")]);
  const message = "Long paragraph for the phone reader.\n\n".repeat(80);
  world.said.set("a", message);
  await open(page, "/#/preview/a");
  const latest = page.locator(".preview-message");
  await latest.waitFor();
  const y = await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 700); return window.scrollY; });
  assert.ok(y > 0);
  world.stateError = "Bridge interrupted";
  await page.locator(".preview-dock", { hasText: world.stateError }).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), y);
  assert.equal(await latest.count(), 1);
  assert.equal(await page.locator(".preview-dock textarea").count(), 0);
  world.stateError = undefined;
  world.said.set("a", message + "Recovered");
  await latest.getByText("Recovered").waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), y);
});

check("preview phone Back and Conversation are distinct and the composer advances without opening the destination", async (page) => {
  reset([session("a", { title: "First", status: "waiting", lastActivityAt: 20, ...attention("ready", "ra", "First done") }),
    session("b", { title: "Second", status: "waiting", lastActivityAt: 10, ...attention("ready", "rb", "Second done") })]);
  await open(page);
  // Next request enters the queue: an accepted reply there advances.
  await page.getByRole("button", { name: /^Next request/u }).click();
  await assertSoon(async () => assert.equal(await hashOf(page), "#/preview/a"));
  await page.getByRole("button", { name: "Conversation" }).waitFor();
  assert.deepEqual(world.opens, [], "preview is not an open");
  await page.getByLabel("Reply").fill("looks good");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await assertSoon(async () => assert.equal(await hashOf(page), "#/preview/b"));
  assert.deepEqual(sends(), ["send:a:send:looks good"]);
  assert.deepEqual(world.opens, [], "advance selects a preview");
  await page.getByRole("button", { name: "Conversation" }).click();
  await assertSoon(async () => assert.equal(await hashOf(page), "#/s/b"));
  await assertSoon(() => assert.deepEqual(world.opens, ["b:pi-b"]));
  await page.getByLabel("Back to inbox").click();
  await assertSoon(async () => assert.equal(await hashOf(page), ""));
});

check("preview question, Next request and palette search navigate without open stamps", async (page) => {
  reset([ASK("q", "Question owner"), session("r", { title: "Ready owner", status: "waiting", ...attention("ready", "rr", "Ready done") }), session("x", { title: "Search target" })]);
  world.pending.set("q", [ONE_Q("q")]);
  await open(page);
  await rowOf(page, "Question owner").getByRole("button", { name: "Answer Question owner" }).click();
  await page.waitForURL(/#\/preview\/q$/u);
  await page.getByRole("radio").first().check();
  await sessionBar(page).getByRole("button", { name: "Reply instead" }).click();
  await reply(page).fill("draft");
  await blurReply(page);
  await sessionBar(page).getByRole("button", { name: "Answer instead" }).click();
  assert.equal(await page.getByRole("radio").first().isChecked(), true);
  await page.getByRole("button", { name: "Search" }).click();
  await palField(page).fill("Search target");
  await palItem(page, "Search target default").click();
  await page.waitForURL(/#\/preview\/x$/u);
  await page.keyboard.press("]");
  await page.waitForURL(/#\/preview\/q$|#\/preview\/r$/u);
  assert.deepEqual(world.opens, []);
});

check("the passive pane sends no open, read or dismiss, also when its request changes by itself and after a reload", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") }), session("b", { status: "waiting", ...attention("blocked", "rb", "Need access") })]);
  world.pending.set("q", [ONE_Q("q")]);
  await page.setViewportSize(WIDE_1200);
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST") posts.push(request.url()); });
  await open(page);
  await page.locator("#app .band-name", { hasText: "Asker" }).waitFor();
  // The request leaves on its own: the pane moves to the next, still passive.
  change(() => { world.sessions = world.sessions.filter((row) => row.id !== "q"); });
  await page.locator("#app .band-name", { hasText: "Session b" }).waitFor();
  change(() => { world.sessions = world.sessions.filter((row) => row.id !== "b"); });
  await page.locator("#app .band-name", { hasText: "Session r" }).waitFor();
  await page.reload();
  await page.locator("#app .band-name", { hasText: "Session r" }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await hashOf(page), "");
  assert.deepEqual(posts, []);
  assert.deepEqual(world.opens, []);
  assert.deepEqual(world.calls, []);
});

check("act and advance never fires after the reader left, for a palette action elsewhere, for Undo, or on a late snapshot", async (page) => {
  // Left: Mark read accepted after the reader opened another session; the page stays where they went.
  reset([session("a", { status: "waiting", lastActivityAt: 30, ...attention("ready", "ra", "A done") }), session("b", { status: "waiting", lastActivityAt: 20, ...attention("ready", "rb", "B done") }),
    session("c", { status: "waiting", lastActivityAt: 10, ...attention("ready", "rc", "C done") })]);
  world.undoable = true;
  await page.setViewportSize(WIDE_1200);
  await openQueued(page, "/#/s/a");
  await page.locator(".block").getByRole("button", { name: "Mark read" }).waitFor();
  await page.route("**/api/sessions/a/read", async (route) => { await new Promise((resolve) => setTimeout(resolve, 600)); await route.continue(); });
  await page.locator(".block").getByRole("button", { name: "Mark read" }).click();
  await page.locator("#side").getByText("Session c", { exact: true }).click();
  await page.waitForURL(/#\/preview\/c$/u);
  await assertSoon(() => assert.ok(world.calls.includes("ack:a:ra")));
  await page.waitForTimeout(400);
  assert.equal(await hashOf(page), "#/preview/c", "an accepted write after leaving does not move the reader");
  // Left and came back to the same address while the write was in flight: still no advance.
  await page.unroute("**/api/sessions/a/read");
  await page.route("**/api/sessions/c/read", async (route) => { await new Promise((resolve) => setTimeout(resolve, 600)); await route.continue(); });
  await page.locator("#request-pane").getByRole("button", { name: "Mark read" }).click();
  await page.locator("#side").getByText("Session b", { exact: true }).click();
  await page.locator("#side").getByText("Session c", { exact: true }).click();
  await assertSoon(() => assert.ok(world.calls.includes("ack:c:rc")));
  await page.waitForTimeout(400);
  assert.equal(await hashOf(page), "#/preview/c", "back on the same address is another view");
  await page.unroute("**/api/sessions/c/read");
  // Undo: no navigation.
  await page.locator(".receipt").getByRole("button", { name: "Undo" }).click();
  await assertSoon(() => assert.ok(world.calls.includes("undo:Marked read")));
  await page.waitForTimeout(400);
  assert.equal(await hashOf(page), "#/preview/c");
  // A late snapshot alone: a request that arrives or leaves never navigates.
  change(() => { world.sessions = [...world.sessions, session("d", { status: "waiting", ...attention("ready", "rd", "D done") })]; });
  await rowOf(page, "Session d").waitFor();
  change(() => { world.sessions = world.sessions.map((row) => row.id === "c" ? { ...row, context: undefined } : row); });
  await page.waitForTimeout(400);
  assert.equal(await hashOf(page), "#/preview/c");
  // A palette Mark read on the open session advances; on a session the reader does not show, it cannot (the palette binds the open one).
  reset([session("e", { status: "waiting", lastActivityAt: 30, ...attention("ready", "re", "E done") }), session("f", { status: "waiting", lastActivityAt: 20, ...attention("ready", "rf", "F done") })]);
  world.undoable = true;
  await openQueued(page, "/#/s/f");
  await page.locator(".block").getByRole("button", { name: "Mark read" }).waitFor();
  await page.keyboard.press(`${MOD_KEY}+k`);
  await palItem(page, /^Mark read/u).click();
  await page.waitForURL(/#\/preview\/e$/u);
});

check("with no request the right pane shows a one-line digest of the fleet", async (page) => {
  reset([session("w", { status: "running" }), session("x"), session("y")]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  await page.locator("#app").getByText("Nothing needs you · 1 working · 2 resting").waitFor();
  assert.equal(await page.locator("#app kbd", { hasText: "]" }).count(), 1);
});

check("after Mark read the next request opens, with the receipt and Undo bound to the first; with none left the page stays", async (page) => {
  reset([session("a", { status: "waiting", lastActivityAt: 30, ...attention("ready", "ra", "First done") }), session("b", { status: "waiting", lastActivityAt: 20, ...attention("ready", "rb", "Second done") })]);
  world.undoable = true;
  await openQueued(page, "/#/s/a");
  await page.locator(".block").getByRole("button", { name: "Mark read" }).click();
  await page.waitForURL(/#\/preview\/b$/u);
  await page.locator(".band-name", { hasText: "Session b" }).waitFor();
  const receipt = page.locator(".dock .receipt", { hasText: "Session a · Marked read" });
  await receipt.getByRole("button", { name: "Undo" }).waitFor();
  assert.deepEqual(world.calls, ["ack:a:ra"]);
  assert.deepEqual(world.opens, [], "the next request is only previewed");
  // Undo acts on the first session and does not navigate back.
  await receipt.getByRole("button", { name: "Undo" }).click();
  await assertSoon(() => assert.ok(world.calls.includes("undo:Marked read")));
  // It says plainly what was reversed.
  await page.locator(".dock .receipt", { hasText: "Session a · Mark read undone" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), "#/preview/b");
  // The last request: Mark read stays on the page.
  change(() => { world.sessions = world.sessions.filter((row) => row.id === "b"); });
  await page.locator(".block").getByRole("button", { name: "Mark read" }).click();
  // The new receipt, not the "Mark read undone" one that can still be on screen.
  await page.locator(".dock .receipt", { hasText: /^Marked read/u }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), "#/preview/b");
});

check("after Send answers or an accepted reply the next request opens, also when the snapshot is late", async (page) => {
  // The request stays in the snapshot after the answer: the page must not reopen it, nor lose the receipt.
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [QUESTION]);
  await openQueued(page, "/#/s/q");
  await page.getByRole("radio", { name: /Transcript/u }).check();
  await page.getByRole("button", { name: "Send answer" }).click();
  await page.waitForURL(/#\/preview\/r$/u);
  await page.locator(".dock .receipt", { hasText: "Asker · Accepted · Transcript" }).waitFor();
  // The late snapshot clears it; the receipt stays on this screen.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? { ...row, context: undefined } : row); });
  await rowOf(page, "Asker").waitFor({ state: "detached" }).catch(() => {});
  await page.locator(".dock .receipt", { hasText: "Asker · Accepted · Transcript" }).waitFor();
  // A reply to a session with a request: back to the first one, which asks again.
  change(() => { world.sessions = [ASK("q", "Asker", attention("question", "r-q2", "Again?")), ...world.sessions.filter((row) => row.id !== "q")]; });
  await reply(page).fill("go ahead");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/#\/preview\/q$/u);
  await page.locator(".dock .receipt", { hasText: "Session r · Accepted" }).waitFor();
  assert.deepEqual(sends(), ["send:r:send:go ahead"]);
  // A reply to a session without a request stays put.
  reset([session("a"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  await open(page, "/#/s/a");
  await reply(page).fill("hello");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText(/^Accepted/u).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), "#/s/a");
});

/** Record, from now on, every DOM state the answer form passes through: its tool call, tally and whether a receipt says Accepted. */
const recordForms = (page) => page.evaluate(() => {
  window.formStates = [];
  const note = () => window.formStates.push({ tool: document.querySelector("#app .qform")?.dataset.tool ?? "", tally: document.querySelector("#app .qform .q-count")?.textContent ?? "",
    accepted: Boolean([...document.querySelectorAll("#app .receipt")].some((el) => /Accepted/u.test(el.textContent))) });
  new MutationObserver(note).observe(document.getElementById("app"), { subtree: true, childList: true, characterData: true, attributes: true });
  note();
});
const formStates = (page) => page.evaluate(() => window.formStates);

check("after Send answers no frame shows the answered form again, though the heartbeat moves on and the old question is still read", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await open(page, "/#/s/q");
  const form = page.locator("#app .qform");
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await page.locator("#app").getByRole("button", { name: "Next question" }).click();
  await form.getByRole("checkbox", { name: /Times/u }).check();
  await page.locator("#app").getByRole("button", { name: "Next question" }).click();
  await form.getByRole("radio", { name: /Yes/u }).check();
  await form.getByText("3 answered").waitFor();
  // Before the answer's response: the heartbeat says running and drops the request, while Pi still lists the question for a moment.
  world.onAnswer = (id, call) => {
    world.pending.set(id, [{ toolCallId: call, params: { questions: THREE } }]);
    change(() => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, status: "running", context: undefined } : row); });
    setTimeout(() => world.pending.delete(id), 2_000);
  };
  world.readDelayMs = 400;
  await recordForms(page);
  await page.getByRole("button", { name: "Send answers" }).click();
  await page.locator(".dock .receipt", { hasText: /^Accepted · 3 answers · /u }).waitFor();
  // Two more polls: the first still lists the call, the later one does not.
  await page.waitForTimeout(3_500);
  const states = await formStates(page);
  assert.ok(states.length > 3, "the recorder saw the page change");
  assert.deepEqual(states.filter((item) => item.tally === "0 answered"), [], "no frame resets the tally");
  assert.deepEqual(states.filter((item) => item.accepted && item.tool), [], "no frame after acceptance shows the form");
  assert.equal(await hashOf(page), "#/s/q", "a session the reader opened stays");
  assert.equal(answers().length, 1);
});

check("a refused or unknown answer keeps the choices; a second questionnaire and a new question in the same session still show", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [{ toolCallId: "call-3", params: { questions: THREE } }, ONE_Q("q2")]);
  await open(page, "/#/s/q");
  const form = page.locator("#app .qform");
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await page.locator("#app").getByRole("button", { name: "Next question" }).click();
  await form.getByRole("checkbox", { name: /Times/u }).check();
  await page.locator("#app").getByRole("button", { name: "Next question" }).click();
  await form.getByRole("radio", { name: /Yes/u }).check();
  for (const [how, answer] of [["refused", (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Request changed; reload the page" }) })], ["unknown", (route) => route.abort()]]) {
    await page.route("**/api/sessions/q/answer", answer);
    await page.locator("#app").getByRole("button", { name: "Send answers" }).click();
    await page.locator(".dock .receipt", { hasText: how === "refused" ? /^Rejected/u : /^Delivery unknown/u }).waitFor();
    await page.unroute("**/api/sessions/q/answer");
    assert.equal(await form.getByRole("radio", { name: /Yes/u }).isChecked(), true, `${how}: the choice stays`);
    await form.getByText("3 answered").waitFor();
  }
  // Accepted: the other questionnaire takes its place, and the answered one does not come back.
  world.onAnswer = (id) => world.pending.set(id, [ONE_Q("q2")]);
  await recordForms(page);
  await page.locator("#app").getByRole("button", { name: "Send answers" }).click();
  await page.locator(".dock .receipt", { hasText: /^Accepted · 3 answers/u }).waitFor();
  // The snapshot still names the request: the other questionnaire shows at once, and no frame after acceptance is without a form.
  await form.getByText("Question for q2").waitFor();
  const after = (await formStates(page)).filter((item) => item.accepted);
  assert.deepEqual(after.filter((item) => item.tool !== "call-q2"), [], "after acceptance only the other questionnaire shows");
  // The answer dismissed the request; the late snapshot changes nothing.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? { ...row, context: undefined } : row); });
  await page.waitForTimeout(300);
  await form.getByText("Question for q2").waitFor();
  // A new question in the same session, under a new request: it appears.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? ASK("q", "Asker", attention("question", "r-q-new", "Again?")) : row); });
  world.pending.set("q", [ONE_Q("q2"), ONE_Q("q3", "Again")]);
  await page.locator("#app").getByRole("button", { name: /Another questionnaire/u }).click();
  await form.getByText("Question for q3").waitFor();
  assert.equal(answers().length, 1);
});

check("an answer to an earlier question does not keep a later question's form open after Mark read", async (page) => {
  reset([ASK("q", "Asker")]);
  world.pending.set("q", [ONE_Q("q1")]);
  world.onAnswer = (id) => world.pending.set(id, []);
  await open(page, "/#/s/q");
  const form = page.locator("#app .qform");
  await form.getByRole("radio", { name: /Alpha/u }).check();
  await page.locator("#app").getByRole("button", { name: "Send answer" }).click();
  await page.locator(".dock .receipt", { hasText: /^Accepted · Alpha/u }).waitFor();
  // The agent asks again under a new request.
  world.pending.set("q", [ONE_Q("q2")]);
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? ASK("q", "Asker", attention("question", "r-q2", "Again?")) : row); });
  await form.getByText("Question for q2").waitFor();
  await markReadKey(page).click();
  await form.waitFor({ state: "detached" });
  assert.equal(answers().length, 1);
});

check("a form shows only for the bridge on screen, and the note keeps what is typed while an answer is sent", async (page) => {
  reset([ASK("q", "Asker")]);
  world.pending.set("q", [QUESTION]);
  await open(page, "/#/s/q");
  const form = page.locator("#app .qform");
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  // The bridge is replaced while the detail read is held: the old questionnaire cannot be sent to the new bridge.
  world.detailHold = true;
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? { ...row, interaction: { version: 1, instanceId: "inst-q-2" } } : row); });
  await form.waitFor({ state: "detached" });
  assert.equal(await page.getByText(/Direct answering unavailable/u).count(), 0, "waiting for a read is not a refusal");
  world.detailHold = false;
  releaseDetail();
  await form.getByRole("radio", { name: /Bubbles/u }).waitFor();
  // A slow send: the note and its key are disabled with the choices, so nothing typed is lost.
  await form.getByRole("button", { name: "Add a note" }).click();
  await form.getByLabel("Note").fill("keep me");
  let release;
  await page.route("**/api/sessions/q/answer", async (route) => { await new Promise((resolve) => { release = resolve; }); await route.continue(); });
  await page.locator("#app").getByRole("button", { name: "Send answer" }).click();
  await assertSoon(async () => assert.equal(await form.getByLabel("Note").isDisabled(), true));
  assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).isDisabled(), true);
  release();
  await page.locator(".dock .receipt", { hasText: /^Accepted · Bubbles/u }).waitFor();
  assert.deepEqual(answers(), ['answer:q:call-1:[{"questionIndex":0,"kind":"option","optionIndex":1,"notes":"keep me"}]']);
});

/** Three requests, in list order a, b, c. */
const QUEUE = () => [session("a", { title: "First", status: "waiting", lastActivityAt: 30, ...attention("ready", "ra", "First done") }),
  session("b", { title: "Second", status: "waiting", lastActivityAt: 20, ...attention("ready", "rb", "Second done") }),
  session("c", { title: "Third", status: "waiting", lastActivityAt: 10, ...attention("ready", "rc", "Third done") })];
const markReadKey = (page) => page.locator("#app .read-key");
const nextKey = (page) => page.locator("#app").getByRole("button", { name: /^Next request/u });
/** Mark read, then the page is at `hash` with its receipt and still offers Next request. */
async function markReadStays(page, hash, what) {
  await markReadKey(page).click();
  await page.locator("#app .receipt", { hasText: /^Marked read/u }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), hash, `${what}: stays`);
  await nextKey(page).first().waitFor();
}

check("a session the reader picked stays after Mark read or an answer and shows what was accepted; Next request advances, at 390, 820 and 1440", async (page) => {
  for (const viewport of [VIEWPORT, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    const at = `${viewport.width}`;
    // A row.
    reset(QUEUE());
    world.undoable = true;
    await open(page);
    await rowOf(page, "Second").locator(".row-main").click();
    await page.waitForURL(/#\/preview\/b$/u);
    await markReadStays(page, "#/preview/b", `${at} row`);
    assert.equal(await queuedNow(page), false);
    // Answer on a row: the receipt names the choice, the reply box is there, Next request counts the others.
    reset([ASK("q", "Asker", { lastActivityAt: 40 }), ...QUEUE()]);
    world.undoable = true;
    world.pending.set("q", [QUESTION]);
    await open(page);
    await rowOf(page, "Asker").getByRole("button", { name: "Answer Asker" }).click();
    await page.waitForURL(/#\/preview\/q$/u);
    await page.locator("#app .qform").getByRole("radio", { name: /Bubbles/u }).check();
    await page.locator("#app").getByRole("button", { name: "Send answer" }).click();
    await page.locator("#app .receipt", { hasText: /^Accepted · Bubbles · /u }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await hashOf(page), "#/preview/q", `${at} Answer: stays`);
    assert.equal(await page.locator("#app .qform").count(), 0);
    await reply(page).waitFor();
    assert.match(await nextKey(page).first().getAttribute("aria-label"), /Next request, 3 waiting/u);
    // Next request enters the queue: the next three advance with no extra step.
    await nextKey(page).first().click();
    await page.waitForURL(/#\/preview\/a$/u);
    for (const [from, to] of [["a", "b"], ["b", "c"]]) {
      await markReadKey(page).click();
      await page.waitForURL(new RegExp(`#/preview/${to}$`, "u"));
      await page.locator("#app .receipt", { hasText: `${({ a: "First", b: "Second" })[from]} · Marked read` }).waitFor();
    }
    // The last request: the page stays.
    await markReadKey(page).click();
    await page.locator("#app .receipt", { hasText: /^Marked read/u }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await hashOf(page), "#/preview/c", `${at}: the last request stays`);
    assert.deepEqual(world.opens, [], `${at}: advancing records no open`);
  }
});

check("a preview that stays after an answer or Mark read keeps its content, never shows Loading or the answered form, and starts with no empty rule", async (page) => {
  /** Every state of the preview body from now on, as its parts' classes. */
  const watch = () => page.evaluate(() => {
    window.hubFrames = [];
    const snap = () => { const body = document.querySelector("#app .preview-body"); if (body) window.hubFrames.push([...body.children].map((el) => `${el.className}${el.classList.contains("notice") ? `:${el.textContent}` : ""}`).join("|")); };
    new MutationObserver(snap).observe(document.querySelector("#app"), { subtree: true, childList: true });
  });
  const frames = () => page.evaluate(() => window.hubFrames);
  const firstRule = () => page.evaluate(() => getComputedStyle(document.querySelector("#app .preview-body > :not(.preview-open)")).borderTopWidth);
  for (const viewport of [VIEWPORT, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    reset(QUEUE());
    world.undoable = true;
    await open(page);
    await rowOf(page, "Second").locator(".row-main").click();
    await page.waitForURL(/#\/preview\/b$/u);
    await markReadKey(page).waitFor();
    await watch();
    await markReadKey(page).click();
    await page.locator("#app .receipt", { hasText: /^Marked read/u }).waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual((await frames()).filter((frame) => !frame.includes("preview-headline")), [], `${viewport.width} Mark read`);
    reset([ASK("q", "Asker", { lastActivityAt: 40 }), ...QUEUE()]);
    world.undoable = true;
    world.pending.set("q", [QUESTION]);
    await open(page);
    await rowOf(page, "Asker").getByRole("button", { name: "Answer Asker" }).click();
    await page.waitForURL(/#\/preview\/q$/u);
    await page.locator("#app .qform").getByRole("radio", { name: /Bubbles/u }).check();
    await watch();
    await page.locator("#app").getByRole("button", { name: "Send answer" }).click();
    await page.locator("#app .receipt", { hasText: /^Accepted · Bubbles · /u }).waitFor();
    await page.waitForTimeout(500);
    const seen = await frames();
    assert.ok(seen.length && seen.every((frame) => frame.includes("block") && !frame.includes("Loading")), `${viewport.width} answer: ${seen.join(" / ")}`);
    assert.equal(await page.locator("#app .qform").count(), 0);
    assert.equal(await firstRule(), "0px", `${viewport.width}: the band already rules off the top`);
  }
  // A preview whose first part is the summary does not rule it off from the band.
  reset([session("z", { title: "Plain", status: "idle" })]);
  await open(page, "/#/preview/z");
  await page.locator("#app .preview-summary").waitFor();
  assert.equal(await firstRule(), "0px");
});

check("Markdown list numbers and bullets start at the text column's edge on a phone, and wrapped lines hang under the text", async (page) => {
  reset([session("m", { title: "Lists" })]);
  say("m", "user", "Show lists");
  say("m", "assistant", `Steps:\n\n${Array.from({ length: 10 }, (_, index) => `${index + 1}. Step ${index + 1}${index === 1 ? " with a long tail that wraps onto another line on a phone" : ""}`).join("\n")}\n\nThen:\n\n- A bullet\n  - A nested one\n\nPlain paragraph after.`);
  await open(page, "/#/s/m");
  await page.getByText("Plain paragraph after.").waitFor();
  const read = await page.evaluate(() => {
    const md = [...document.querySelectorAll(".turn.is-assistant .md")].at(-1);
    const edge = [...md.querySelectorAll(":scope > p")].at(-1).getBoundingClientRect().left;
    const items = [...md.querySelectorAll(":scope > :is(ol, ul) > li")].map((li) => {
      const text = document.createRange();
      text.selectNodeContents(li.firstChild);
      const lines = [...text.getClientRects()].map((rect) => Math.round(rect.left));
      return { marker: Math.round(li.getBoundingClientRect().left - edge), lines: [...new Set(lines)] };
    });
    const nested = md.querySelector("li li").getBoundingClientRect().left - md.querySelector("li").getBoundingClientRect().left;
    return { items, nested, scroll: document.documentElement.scrollWidth - innerWidth };
  });
  assert.ok(read.items.every((item) => item.marker === 0), JSON.stringify(read.items));
  // Each item's lines, wrapped ones included, start at one place right of its marker, the same for 1 and 10.
  const ordered = read.items.slice(0, 10);
  assert.equal(new Set(ordered.flatMap((item) => item.lines)).size, 1, JSON.stringify(ordered));
  assert.ok(ordered[1].lines.length === 1 && ordered[0].lines[0] > 0);
  assert.ok(read.nested > 0, "a nested list keeps its indent");
  assert.equal(read.scroll, 0);
});

check("five requests in a row from Next request take one action each, and ] does the same", async (page) => {
  reset(["a", "b", "c", "d", "e"].map((id, index) => session(id, { title: `Q ${id}`, status: "waiting", lastActivityAt: 50 - index, ...attention("ready", `r${id}`, `${id} done`) })));
  world.undoable = true;
  await open(page);
  await page.getByRole("button", { name: /^Next request/u }).click();
  for (const id of ["a", "b", "c", "d"]) {
    await page.waitForURL(new RegExp(`#/preview/${id}$`, "u"));
    await markReadKey(page).click();
  }
  await page.waitForURL(/#\/preview\/e$/u);
  await markReadKey(page).click();
  await page.locator("#app .receipt", { hasText: /^Marked read/u }).waitFor();
  assert.deepEqual(world.calls.filter((call) => call.startsWith("ack:")), ["ack:a:ra", "ack:b:rb", "ack:c:rc", "ack:d:rd", "ack:e:re"]);
  // `]` and the palette's Next request are the same queue.
  await desktop(page, async (wide) => {
    reset(QUEUE());
    world.undoable = true;
    await open(wide, "/#/s/c");
    await reply(wide).waitFor();
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("]");
    await wide.waitForURL(/#\/preview\/a$/u);
    await markReadKey(wide).click();
    await wide.waitForURL(/#\/preview\/b$/u);
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Next request/u).click();
    await wide.waitForURL(/#\/preview\/c$/u);
    await markReadKey(wide).click();
    await wide.waitForURL(/#\/preview\/b$/u);
  });
});

check("a palette session, a link, a notification, a board card and Open parent are picks: the page stays", async (page) => {
  // A link.
  reset(QUEUE());
  world.undoable = true;
  await open(page, "/#/preview/b");
  await markReadStays(page, "#/preview/b", "link");
  // A palette session, from a queued preview.
  reset(QUEUE());
  world.undoable = true;
  await open(page);
  await page.getByRole("button", { name: /^Next request/u }).click();
  await page.waitForURL(/#\/preview\/a$/u);
  await page.locator("#app").getByRole("button", { name: "Search" }).first().click();
  await palField(page).fill("Third");
  await palItem(page, /^Third/u).click();
  await page.waitForURL(/#\/preview\/c$/u);
  await markReadStays(page, "#/preview/c", "palette session");
  // A notification tap.
  reset(QUEUE());
  world.undoable = true;
  await open(page);
  await tap(page, alertUrl("b", "pi-b", "rb"));
  await page.waitForURL(/#\/preview\/b$/u);
  await markReadStays(page, "#/preview/b", "notification");
  // A board card opens the conversation.
  reset([...QUEUE(), ...BOARD_FLEET().map((row) => row.id === "notes" ? { ...row, status: "waiting", ...attention("ready", "rn", "Notes done") } : row)]);
  world.undoable = true;
  await page.setViewportSize({ width: 810, height: 900 });
  await open(page, "/#/board");
  await lanes(page).nth(1).getByText("Project Notes").click();
  await page.waitForURL(/#\/s\/notes$/u);
  await markReadStays(page, "#/s/notes", "board card");
  // Open parent, from a subagent reached from a queued conversation: Back's entry leaves the queue.
  await page.setViewportSize(VIEWPORT);
  reset([session("a", { title: "Parent", status: "waiting", ...attention("ready", "ra", "Parent done"), lastActivityAt: 30 }), ...KIDS(), session("b", { title: "Other", status: "waiting", ...attention("ready", "rb", "Other done") })]);
  world.undoable = true;
  await openQueued(page, "/#/s/a");
  await page.getByRole("button", { name: "2 running helpers" }).click();
  await subs(page).getByText("critic").click();
  await page.waitForURL(/#\/s\/a\/a\/k1$/u);
  await page.getByRole("button", { name: "Open parent" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await assertSoon(async () => assert.equal(await queuedNow(page), false));
  await markReadStays(page, "#/s/a", "Open parent");
});

check("queue intent survives reload, Back and Conversation; picking the open session again, even during a slow send, stays", async (page) => {
  reset(QUEUE());
  world.undoable = true;
  await open(page);
  await page.getByRole("button", { name: /^Next request/u }).click();
  await page.waitForURL(/#\/preview\/a$/u);
  // Back to the list and Forward again: the entry keeps its intent.
  await page.goBack();
  await page.waitForURL((url) => url.hash === "");
  await page.goForward();
  await page.waitForURL(/#\/preview\/a$/u);
  await page.reload();
  await markReadKey(page).waitFor();
  assert.equal(await queuedNow(page), true, "reload keeps it");
  // Conversation from the queue's preview keeps it: a reply there advances.
  await page.locator("#app").getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await reply(page).fill("go on");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/#\/preview\/b$/u);
  // Conversation from a picked preview does not.
  await page.goto(`${base}/#/`);
  await rowOf(page, "Third").locator(".row-main").click();
  await page.waitForURL(/#\/preview\/c$/u);
  await page.locator("#app").getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/c$/u);
  await markReadStays(page, "#/s/c", "Conversation from a pick");
  // Beside the list: the open session picked again leaves the queue without a navigation, also while a send is out.
  reset(QUEUE());
  world.undoable = true;
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator("#app").getByText("First done").first().waitFor();
  await page.keyboard.press("]");
  await page.waitForURL(/#\/preview\/a$/u);
  assert.equal(await queuedNow(page), true);
  await rowOf(page, "First").locator(".row-main").click();
  assert.equal(await queuedNow(page), false);
  await markReadStays(page, "#/preview/a", "picked again");
  reset(QUEUE());
  world.undoable = true;
  await open(page);
  await page.locator("#app").getByText("First done").first().waitFor();
  await page.keyboard.press("]");
  await page.waitForURL(/#\/preview\/a$/u);
  await page.route("**/api/sessions/a/read", async (route) => { await new Promise((resolve) => setTimeout(resolve, 500)); await route.continue(); });
  await markReadKey(page).click();
  await rowOf(page, "First").locator(".row-main").click();
  await page.locator("#app .receipt", { hasText: /^Marked read/u }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), "#/preview/a", "a pick during the send cancels its advance");
});

check("a picked session stays after an image reply and after Later, keeps the reply box and Next request, and `]` works at once after an answer", async (page) => {
  await desktop(page, async (wide) => {
    reset(QUEUE());
    world.imageInput = true;
    await open(wide, "/#/s/b");
    await reply(wide).waitFor();
    await pickImages(wide, [await synthImage(wide)]);
    await shotsSettled(wide);
    await reply(wide).fill("see this");
    await wide.getByRole("button", { name: "Send", exact: true }).click();
    await wide.locator("#app .receipt", { hasText: /1 image handed to Pi/u }).waitFor();
    await wide.waitForTimeout(300);
    assert.equal(await hashOf(wide), "#/s/b");
    // The reply box stays usable and Next request one key away.
    await reply(wide).fill("and more");
    assert.equal(await reply(wide).isEnabled(), true);
    await nextKey(wide).first().waitFor();
    // Later on a picked preview: the request goes, the page stays on it.
    await open(wide, "/#/preview/c");
    await wide.locator("#app").getByRole("button", { name: "Later…" }).click();
    await wide.keyboard.press("1");
    await wide.locator("#app .receipt", { hasText: /^Later · /u }).waitFor();
    await wide.waitForTimeout(300);
    assert.equal(await hashOf(wide), "#/preview/c");
    // An answer on a picked session leaves the keyboard in the reply box.
    reset([ASK("q", "Asker"), ...QUEUE()]);
    world.pending.set("q", [QUESTION]);
    await open(wide, "/#/s/q");
    await wide.locator("#app .qform").getByRole("radio", { name: /Bubbles/u }).check();
    await wide.locator("#app").getByRole("button", { name: "Send answer" }).click();
    await wide.locator("#app .receipt", { hasText: /^Accepted · Bubbles/u }).waitFor();
    // Focus rests on the session, not a field: a repeated Enter does nothing, and `]` goes to the next request at once.
    await assertSoon(async () => assert.equal(await wide.evaluate(() => document.activeElement?.matches("main.detail")), true));
    await wide.keyboard.press("Enter");
    await wide.waitForTimeout(200);
    assert.equal(await hashOf(wide), "#/s/q");
    await wide.keyboard.press("]");
    await wide.waitForURL(/#\/preview\/a$/u);
    // A reader who went to the reply box during the send keeps it and the draft.
    reset([ASK("q", "Asker"), ...QUEUE()]);
    world.pending.set("q", [QUESTION]);
    await open(wide, "/#/s/q");
    await wide.locator("#app .qform").getByRole("radio", { name: /Bubbles/u }).check();
    let release;
    await wide.route("**/api/sessions/q/answer", async (route) => { await new Promise((resolve) => { release = resolve; }); await route.continue(); });
    await wide.locator("#app").getByRole("button", { name: "Send answer" }).click();
    await reply(wide).click();
    await wide.keyboard.type("thanks ]");
    release();
    await wide.locator("#app .receipt", { hasText: /^Accepted · Bubbles/u }).waitFor();
    await wide.waitForTimeout(200);
    assert.equal(await wide.evaluate(() => document.activeElement?.matches(".dock textarea")), true);
    assert.equal(await reply(wide).inputValue(), "thanks ]");
    assert.equal(await hashOf(wide), "#/s/q");
  });
});

check("Next and configured shortcuts sit inside the composer and send their writes", async (page) => {
  reset([session("a", { workflow: { steps: [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1 } })]);
  world.skills = [{ name: "review", description: "" }];
  await open(page, "/#/s/a");
  const compose = page.locator(".compose");
  const next = compose.getByRole("button", { name: "Next: /review" });
  await next.waitFor();
  // The same row as Send, Next first, the shortcut on paper.
  const row = await page.evaluate(() => {
    const top = (el) => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2);
    const [nextKey, commit] = document.querySelectorAll(".compose-keys button");
    const send = document.querySelector(".composer .send");
    return { same: top(nextKey) === top(send) && top(commit) === top(send), names: [nextKey.textContent, commit.textContent], below: nextKey.getBoundingClientRect().top >= document.querySelector(".dock textarea").getBoundingClientRect().bottom, surface: getComputedStyle(commit).backgroundColor };
  });
  assert.deepEqual(row, { same: true, names: ["Next: /review", "/commit"], below: true, surface: await resolved(page, "--paper") });
  await next.click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:/skill:review"]);
});

check("the request card and the palette offer Mark read for the same sessions", async (page) => {
  // Opened before: `a` has a new blocker since, `b` has nothing new.
  reset([
    session("a", { acknowledgedAt: 50, ...attention("blocked", "b1", "Need access") }),
    session("b", { acknowledgedAt: 50 }),
  ]);
  for (const [id, offered] of [["a", true], ["b", false]]) {
    await open(page, `/#/s/${id}`);
    await reply(page).waitFor();
    if (offered) await page.getByRole("button", { name: "Mark read" }).waitFor();
    assert.equal(await page.locator(".block").getByRole("button", { name: "Mark read" }).count(), offered ? 1 : 0, `card key for ${id}`);
    assert.equal(await page.locator(".dock").getByRole("button", { name: "Mark read" }).count(), 0, "no strip above the composer");
    await page.getByRole("button", { name: `Session ${id}, session card` }).click();
    await card(page).getByRole("button", { name: /^All actions/u }).click();
    const entry = palItem(page, /^Mark read/u);
    await entry.waitFor();
    assert.equal(await entry.getAttribute("aria-disabled"), offered ? null : "true", `palette for ${id}`);
    await page.keyboard.press("Escape");
    await palette(page).waitFor({ state: "detached" });
  }
});

/** A service worker registration whose notifications the check lists and watches close; the page reads it as the real one. */
async function stubNotifications(page) {
  await page.addInitScript(() => {
    // The page loads after about:blank, which has no service worker container.
    if (!navigator.serviceWorker) return;
    window.shown = [];
    window.closedTags = [];
    window.notify = (tag) => window.shown.push({ tag, close() { window.closedTags.push(tag); window.shown = window.shown.filter((n) => n !== this); } });
    navigator.serviceWorker.getRegistration = async () => ({ getNotifications: async () => [...window.shown] });
  });
}

check("a snapshot closes notifications for requests no longer open, and keeps the rest", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("hand", { status: "waiting", ...attention("ready", "r2", "Plan is ready") })]);
  await stubNotifications(page);
  await open(page);
  await page.locator(".fleet-row").first().waitFor();
  await page.evaluate(() => { window.notify("ask:r1"); window.notify("hand:r2"); window.notify("hand:r0"); });
  // r1 is answered elsewhere: the next snapshot no longer shows it open.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "ask" ? { ...row, dismissedRequestId: "r1", status: "idle" } : row); });
  await page.waitForFunction(() => window.closedTags.includes("ask:r1"));
  assert.deepEqual((await page.evaluate(() => window.closedTags)).sort(), ["ask:r1", "hand:r0"]);
  assert.deepEqual(await page.evaluate(() => window.shown.map((n) => n.tag)), ["hand:r2"]);
});

check("becoming visible closes notifications for requests no longer open", async (page) => {
  reset([session("hand", { status: "waiting", ...attention("ready", "r2", "Plan is ready") })]);
  await stubNotifications(page);
  await open(page);
  await page.locator(".fleet-row").first().waitFor();
  await page.waitForTimeout(300);
  // A push for a request already read elsewhere arrived while the page was in the background.
  await page.evaluate(() => { window.notify("hand:r2"); window.notify("gone:r9"); });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => window.closedTags.length > 0);
  assert.deepEqual(await page.evaluate(() => window.closedTags), ["gone:r9"]);
  assert.deepEqual(await page.evaluate(() => window.shown.map((n) => n.tag)), ["hand:r2"]);
});

check("a silent stream shows Reconnecting, blocks Send, then recovers", async (page) => {
  reset([session("a")]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Send" }).waitFor();
  stall();
  try {
    await page.getByText(/^Reconnecting/u).waitFor({ timeout: 20_000 });
    assert.equal(await page.getByRole("button", { name: "Send" }).isDisabled(), true);
  } finally { resume(); }
  await page.locator(".conn.on").waitFor({ timeout: 20_000 });
  assert.equal(await page.getByRole("button", { name: "Send" }).isDisabled(), false);
});

// ---- controls ----

check("a completed step offers Next with its skill, and shortcuts run as chips", async (page) => {
  reset([session("a", { workflow: { steps: [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1 } })]);
  world.skills = [{ name: "review", description: "" }];
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Next: /review" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:/skill:review"]);
  await page.getByRole("button", { name: "Commit" }).click();
  await page.waitForFunction(() => document.querySelector(".receipt")?.textContent.startsWith("Accepted"));
  await page.waitForTimeout(200);
  assert.ok(world.calls.includes("shortcut:a:c:/skill:commit"));
});

check("a stopped session offers Resume, and the composer returns once it runs", async (page) => {
  reset([session("a", { status: "stopped" })]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Resume" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["resume:a"]);
  await reply(page).waitFor();
});

check("+ starts a session in a listed repository and opens it", async (page) => {
  reset([session("a")]);
  await open(page);
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("radio", { name: /beta/u }).check();
  // The group follows the chosen repository until it is typed.
  assert.equal(await page.getByLabel("Group").inputValue(), "beta");
  await page.getByLabel("Group").fill("ui");
  await page.getByRole("button", { name: "Start session" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ["create:/src/beta:ui"]);
  // Until its bridge answers, the new session says it is starting, not that it needs a restart.
  await page.locator(".dock").getByText("Session is starting…", { exact: true }).waitFor();
});

// ---- New session: favorites, more repositories, a worktree ----

const FORM = { repos: ["/src/alpha", "/src/beta", "/old/tools"], missing: ["/old/tools"], favorites: [
  { id: "f1", name: "hub", cwds: ["/src/beta", "/src/rules"], workspaceInstructions: "Keep in step." },
  { id: "f2", name: "stale", cwds: ["/src/alpha", "/gone/lib"] },
] };
const newForm = async (page, options = FORM) => {
  reset([session("a")]);
  world.newOptions = { ...options, missing: [...(options.missing ?? []), ...(options === FORM ? ["/gone/lib"] : [])] };
  await open(page);
  await page.getByRole("button", { name: "New session" }).first().click();
  await page.getByRole("button", { name: "Start session" }).waitFor();
};
/** The chosen set in order; the main one of several is marked. */
const chosenRepos = (page) => page.locator(".chosen .chip-face").evaluateAll((faces) => faces.map((face) => [...face.querySelectorAll(".chip-label, .muted")].map((el) => el.textContent).join(" ")));
const startKey = (page) => page.locator(".new-submit");

for (const [size, viewport] of [["phone", VIEWPORT], ["tablet", { width: 820, height: 1180 }], ["desktop", { width: 1440, height: 900 }]]) {
  check(`New session (${size}): a favorite brings its repositories in order and its name, and starts in one more step`, async (page) => {
    await page.setViewportSize(viewport);
    await newForm(page);
    assert.equal(await startKey(page).isDisabled(), true, "nothing starts before a choice");
    await page.getByRole("radio", { name: /^hub/u }).check();
    assert.deepEqual(await chosenRepos(page), ["beta main", "rules"]);
    assert.equal(await page.getByLabel("Group", { exact: true }).inputValue(), "hub");
    await page.getByText("Uses hub’s workspace instructions").waitFor();
    assert.deepEqual(world.calls, [], "a choice starts nothing");
    // The actions sit under the scrolling choices, never over them.
    const [scrolled, actions] = await Promise.all([".new-body", ".new-foot"].map((part) => page.locator(part).boundingBox()));
    assert.ok(scrolled.y + scrolled.height <= actions.y, "nothing shows through the actions");
    const foot = await startKey(page).boundingBox();
    assert.ok(foot.y + foot.height <= viewport.height && foot.height >= 44, "Start is in view");
    await startKey(page).click();
    await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
    assert.deepEqual(world.calls, ['create:/src/beta:hub:{"additionalCwds":["/src/rules"],"workspaceInstructions":"Keep in step."}']);
  });
}

check("New session: repositories are added and removed, the first is the main one, and a worktree names its branch", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /alpha/u }).check();
  assert.deepEqual(await chosenRepos(page), ["alpha"]);
  await page.getByRole("button", { name: "+ Add" }).click();
  assert.equal(await page.getByRole("checkbox", { name: /alpha/u }).isDisabled(), true, "the main one stays");
  // A repository only a favorite names can be added too.
  await page.getByRole("checkbox", { name: /rules/u }).check();
  await page.getByRole("checkbox", { name: /beta/u }).check();
  await page.getByRole("button", { name: "Done adding" }).click();
  assert.deepEqual(await chosenRepos(page), ["alpha main", "rules", "beta"]);
  await page.getByRole("button", { name: "Remove rules" }).click();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "+ Add", "focus stays in the form");
  await page.getByRole("checkbox", { name: "New worktree" }).check();
  assert.equal(await startKey(page).isDisabled(), true, "a worktree needs a branch");
  await page.getByText("A new branch in each of the 2 repositories").waitFor();
  await page.getByLabel("Branch").fill("fix-timeout");
  await page.keyboard.press("Enter");
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ['create:/src/alpha:alpha:{"additionalCwds":["/src/beta"],"worktree":{"branch":"fix-timeout"}}']);
});

check("New session: a missing folder is named and cannot be chosen; the worktree setting starts on", async (page) => {
  await newForm(page, { ...FORM, missing: ["/old/tools", "/gone/lib"], worktree: true });
  const stale = page.getByRole("radio", { name: /^stale/u });
  assert.equal(await stale.isDisabled(), true);
  await page.getByText("Folder not available: /gone/lib").waitFor();
  assert.equal(await page.getByRole("radio", { name: /tools/u }).isDisabled(), true);
  assert.equal(await page.getByRole("checkbox", { name: "New worktree" }).isChecked(), true);
  await page.getByLabel("Branch").waitFor();
});

check("New session: a refusal keeps every value and says why", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /^hub/u }).check();
  await page.getByLabel("Group", { exact: true }).fill("ops");
  await page.getByRole("checkbox", { name: "New worktree" }).check();
  await page.getByLabel("Branch").fill("fix-timeout");
  world.actionError = "Branch already exists in /src/rules: fix-timeout";
  await startKey(page).click();
  await page.getByText("Rejected · Branch already exists in /src/rules: fix-timeout").waitFor();
  assert.equal(await startKey(page).textContent(), "Start session");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Start session", "the focus stays in the form");
  assert.deepEqual([await page.getByLabel("Group", { exact: true }).inputValue(), await page.getByLabel("Branch").inputValue(), (await chosenRepos(page)).length], ["ops", "fix-timeout", 2]);
  world.actionError = undefined;
  await page.getByLabel("Branch").fill("fix-timeout-2");
  await startKey(page).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
});

check("New session: a lost answer is unknown, and Check again joins the same start", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  // The request arrives; its answer never does.
  await page.route("**/api/sessions", async (route) => { await route.fetch().catch(() => {}); await route.abort(); }, { times: 1 });
  await startKey(page).click();
  await page.getByText(/^Delivery unknown/u).waitFor();
  assert.equal(world.calls.length, 1);
  await page.getByRole("button", { name: "Check again" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ["create:/src/beta:beta"], "one session");
  // A start that failed while its answer was lost is refused for certain, and the corrected form starts afresh.
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  world.actionError = "Pi did not start: no space";
  await page.route("**/api/sessions", async (route) => { await route.fetch().catch(() => {}); await route.abort(); }, { times: 1 });
  await startKey(page).click();
  await page.getByRole("button", { name: "Check again" }).click();
  await page.getByText("Rejected · Pi did not start: no space").waitFor();
  assert.equal(await startKey(page).textContent(), "Start session");
});

check("New session: a proxy error is unknown, and a closed form comes back to check its start", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  // Hub got the request; the proxy in front of it answers for it.
  await page.route("**/api/sessions", async (route) => { await route.fetch(); await route.fulfill({ status: 502, body: "Bad Gateway" }); }, { times: 1 });
  await startKey(page).focus();
  await page.keyboard.press("Enter");
  await page.getByText(/^Delivery unknown/u).waitFor();
  await assertSoon(async () => assert.equal(await page.evaluate(() => document.activeElement.textContent), "Check again"));
  assert.equal(await page.locator(".new-body").evaluate((el) => el.inert), true, "only the same choices can be checked");
  await page.getByRole("button", { name: "Cancel" }).click();
  await sheetGone(page);
  await page.getByRole("button", { name: "New session" }).first().click();
  await page.getByRole("button", { name: "Check again" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ["create:/src/beta:beta"], "one session");
  // Settled: the next form is a new one.
  await open(page);
  await page.getByRole("button", { name: "New session" }).first().click();
  await startKey(page).waitFor();
  assert.deepEqual([await startKey(page).textContent(), await chosenRepos(page)], ["Start session", []]);
});

check("New session: a form closed during an outage can check its start once the connection is back", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  await page.route("**/api/sessions", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await startKey(page).click();
  await page.getByText(/^Delivery unknown/u).waitFor();
  stall();
  try {
    await page.getByRole("button", { name: "Cancel" }).click();
    await sheetGone(page);
    await assertSoon(async () => assert.equal(await page.evaluate(() => document.querySelector(".new-submit").disabled), true), 20_000);
    // Another sheet takes the form out of the page before the connection returns.
    await page.getByRole("button", { name: "Notifications" }).click();
    await sheet(page).getByRole("button", { name: "Close" }).click();
    await sheetGone(page);
  } finally { resume(); }
  await page.locator(".conn.on").waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "New session" }).first().click();
  await page.getByRole("button", { name: "Check again" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ["create:/src/beta:beta"], "one session");
});

check("New session: closing a running start and reopening it shows the same start", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  world.hold = null;
  await startKey(page).click();
  await assertSoon(async () => assert.equal(typeof world.hold, "function"));
  await page.getByRole("button", { name: "Cancel" }).click();
  await sheetGone(page);
  await page.getByRole("button", { name: "New session" }).first().click();
  await page.locator(".new-foot").getByText("Starting…").waitFor();
  assert.equal(await startKey(page).isDisabled(), true);
  world.hold();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  assert.deepEqual(world.calls, ["create:/src/beta:beta"]);
});

check("New session: a slow start says so, holds the form still, and a failure after closing is still told", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /beta/u }).check();
  world.hold = null;
  world.actionError = "Pi did not start: no space";
  await startKey(page).click();
  await page.locator(".new-foot").getByText("Starting…").waitFor();
  assert.equal(await startKey(page).isDisabled(), true);
  assert.equal(await page.locator(".new-body").evaluate((el) => el.inert), true);
  await page.getByRole("button", { name: "Cancel" }).click();
  await sheetGone(page);
  await assertSoon(async () => assert.equal(typeof world.hold, "function"));
  world.hold();
  await page.getByText("New session: Rejected · Pi did not start: no space").waitFor();
});

check("New session: the set is saved as a favorite, which is then chosen", async (page) => {
  await newForm(page);
  await page.getByRole("radio", { name: /^hub/u }).check();
  assert.equal(await page.getByRole("button", { name: "Save as favorite…" }).isVisible(), false, "it is one already");
  await page.getByRole("button", { name: "Remove rules" }).click();
  await page.getByText("Changed from hub").waitFor();
  await page.getByRole("button", { name: "Save as favorite…" }).click();
  assert.equal(await page.getByLabel("Favorite name").inputValue(), "", "a taken name is not suggested");
  await page.getByLabel("Favorite name").fill("hub");
  world.actionError = 'A session favorite named "hub" already exists';
  await page.keyboard.press("Enter");
  await page.getByText('Not saved · A session favorite named "hub" already exists').waitFor();
  world.actionError = undefined;
  await page.getByLabel("Favorite name").fill("solo");
  await page.keyboard.press("Enter");
  await page.getByText("Saved · solo").waitFor();
  assert.equal(await page.getByRole("radio", { name: /^solo/u }).isChecked(), true);
  assert.equal(world.calls.at(-1), "favorite:solo:/src/beta:Keep in step.");
});

const TREE = () => ({ "/": ["Users"], "/Users": ["me"], "/Users/me": Object.assign(["Code", "Documents", "Music"], { more: 3 }), "/Users/me/Code": ["agents", "hub*", "notes"],
  "/Users/me/Code/hub": Object.assign(["src"], { repo: true }), "/Users/me/Code/agents": [], "/Users/me/.config": ["pi"] });
const pathField = (page) => page.getByLabel("Path", { exact: true });
const folder = (page, name) => page.locator(".folder", { has: page.getByText(name, { exact: true }) });

for (const [size, viewport] of [["phone", VIEWPORT], ["desktop", { width: 1440, height: 900 }]]) {
  check(`New session (${size}): Choose folder browses from home, chooses the folder shown and starts there`, async (page) => {
    const run = async (p) => {
      await newForm(p);
      world.tree = TREE();
      await p.getByLabel("Group", { exact: true }).fill("ops");
      await p.getByRole("button", { name: "Choose folder…" }).click();
      await folder(p, "Code").waitFor();
      assert.equal(await pathField(p).inputValue(), "~");
      await p.getByText("and 3 more").waitFor();
      await folder(p, "Code").click();
      await folder(p, "hub").getByText("Git", { exact: true }).waitFor();
      await folder(p, "hub").click();
      await p.getByText("Git repository").waitFor();
      assert.deepEqual(await filled(p), ["Choose hub"]);
      // Up returns to the folder just left.
      await p.getByRole("button", { name: "Up", exact: true }).click();
      await folder(p, "notes").waitFor();
      assert.match(await p.evaluate(() => document.activeElement.textContent), /^hub/u);
      await p.keyboard.press("Enter");
      const key = p.getByRole("button", { name: "Choose hub" });
      const box = await key.boundingBox();
      assert.ok(box.height >= 44 && box.y + box.height <= viewport.height, "the key is in view");
      await key.click();
      assert.deepEqual(await chosenRepos(p), ["hub"]);
      assert.equal(await p.getByRole("radio", { name: /Code\/hub/u }).isChecked(), true);
      assert.equal(await p.getByLabel("Group", { exact: true }).inputValue(), "ops", "the form keeps its values");
      // The next visit starts beside it, also when adding.
      await p.getByRole("button", { name: "+ Add" }).click();
      await p.getByRole("button", { name: "Choose folder…" }).click();
      await folder(p, "notes").waitFor();
      assert.equal(await pathField(p).inputValue(), "~/Code");
      await folder(p, "agents").click();
      await p.getByText("No folders in here").waitFor();
      await p.getByRole("button", { name: "Choose agents" }).click();
      assert.deepEqual(await chosenRepos(p), ["hub main", "agents"]);
      await startKey(p).click();
      await p.locator(".band-name", { hasText: "New · beta" }).waitFor();
      assert.equal(world.calls.at(-1), 'create:/Users/me/Code/hub:ops:{"additionalCwds":["/Users/me/Code/agents"]}');
    };
    if (size === "phone") await run(page);
    else await desktop(page, async (wide) => { await wide.setViewportSize(viewport); await run(wide); });
  });
}

check("New session: secondary keys have the one outline, Cancel, Back and Up are text, and one key is filled, in the form and the folder browser", async (page) => {
  for (const viewport of [VIEWPORT, { width: 1440, height: 900 }]) await withPage(page, { viewport, hasTouch: viewport.width < 900 }, async (view) => {
    await newForm(view);
    world.tree = TREE();
    const shapes = async () => {
      const keys = view.locator("dialog[open] :is(.btn, .link-btn)");
      const texts = await keys.evaluateAll((all) => all.filter((el) => el.getClientRects().length).map((el) => el.innerText.trim()));
      const bare = await shapeless(view, "dialog[open] :is(.btn, .link-btn)");
      return { shaped: texts.filter((text) => !bare.includes(text)), bare };
    };
    await view.getByRole("radio", { name: /^hub/u }).check();
    await view.getByRole("button", { name: "Remove rules" }).click();
    await view.getByRole("button", { name: "Save as favorite…" }).waitFor();
    let now = await shapes();
    for (const name of ["Choose folder…", "+ Add", "Save as favorite…"]) assert.ok(now.shaped.includes(name), `${name}: ${JSON.stringify(now)}`);
    assert.deepEqual(now.bare, ["Cancel"]);
    await assertSoon(async () => assert.deepEqual(await filled(view), ["Start session"]));
    if (process.env.SHOTS) { await hubFonts(view); await view.screenshot({ path: join(process.env.SHOTS, `new-form-${viewport.width}.png`) }); }
    await view.getByRole("button", { name: "Choose folder…" }).click();
    await folder(view, "Code").waitFor();
    now = await shapes();
    assert.deepEqual(now.bare, ["Up", "Back"]);
    await assertSoon(async () => assert.equal((await filled(view)).length, 1));
    if (process.env.SHOTS) { await hubFonts(view); await view.screenshot({ path: join(process.env.SHOTS, `new-folder-${viewport.width}.png`) }); }
  });
});

check("New session: a typed path opens before anything is chosen, a bad one says why, and Esc returns to the form", async (page) => {
  await desktop(page, async (wide) => {
    await newForm(wide, { repos: [], favorites: [] });
    world.tree = TREE();
    await wide.getByText("No repositories yet. Choose a folder to start in.").waitFor();
    await wide.evaluate(() => localStorage.setItem("hub.lastFolder", "/gone/away"));
    await wide.reload();
    await wide.getByRole("button", { name: "New session" }).first().click();
    await wide.getByRole("button", { name: "Choose folder…" }).click();
    await folder(wide, "Code").waitFor();
    assert.equal(await pathField(wide).inputValue(), "~", "home, when the last place is gone");
    await pathField(wide).fill("~/nope");
    assert.deepEqual(await filled(wide), ["Open path"], "never the folder shown before");
    await wide.locator(".folder-key").click();
    await wide.getByText("Folder not found: ~/nope").waitFor();
    assert.match(await wide.evaluate(() => document.activeElement.className), /folder-key/u, "the focus stays on the key");
    await wide.keyboard.press("Escape");
    await wide.getByRole("button", { name: "Choose folder…" }).waitFor();
    // Escape before the first folder is there also leaves the browser, not the form.
    await wide.route("**/api/folders", async (route) => { await new Promise((done) => setTimeout(done, 400)); await route.continue().catch(() => {}); }, { times: 1 });
    await wide.keyboard.press("Enter");
    await pathField(wide).waitFor();
    await wide.keyboard.press("Escape");
    await startKey(wide).waitFor();
    await wide.keyboard.press("Enter");
    await folder(wide, "Code").waitFor();
    assert.equal(await wide.locator(".folder-acts [role=status]").textContent(), "~, 6 folders", "the folder is spoken");
    // A double-click opens one folder, not one inside it.
    await folder(wide, "Code").dblclick();
    await folder(wide, "notes").waitFor();
    await wide.waitForTimeout(200);
    assert.equal(await pathField(wide).inputValue(), "~/Code");
    await pathField(wide).fill("~/nope");
    await wide.keyboard.press("Enter");
    await wide.getByText("Folder not found: ~/nope").waitFor();
    assert.equal(await pathField(wide).inputValue(), "~/nope");
    await pathField(wide).fill("~/.config/");
    await wide.keyboard.press("Enter");
    await folder(wide, "pi").waitFor();
    // The filter has the focus: Backspace goes up, words narrow, Enter opens the first match.
    await wide.keyboard.press("Backspace");
    await folder(wide, "Code").waitFor();
    await wide.getByLabel("Filter folders").fill("cod");
    assert.equal(await wide.locator(".folder").count(), 1);
    await wide.keyboard.press("Enter");
    await folder(wide, "notes").waitFor();
    await wide.keyboard.press("Escape");
    await startKey(wide).waitFor();
    assert.equal(await wide.evaluate(() => document.activeElement.textContent), "Choose folder…");
    assert.equal(await startKey(wide).isDisabled(), true, "nothing was chosen");
  });
});

check("New session: a long list filters, keeps its scroll and focus on a choice, and fits enlarged text", async (page) => {
  const repos = Array.from({ length: 34 }, (_, index) => `/src/project-${String(index + 1).padStart(2, "0")}`);
  await newForm(page, { repos: [...repos, "/work/project-01"], favorites: FORM.favorites.slice(0, 1) });
  const list = page.locator(".repos");
  assert.equal(await page.getByRole("radio").count(), 21);
  await page.getByRole("button", { name: "Show 15 more" }).click();
  assert.equal(await page.getByRole("radio").count(), 36);
  assert.match(await page.evaluate(() => document.activeElement.closest("label").textContent), /project-21/u);
  // The arrows move the choice, one row at a time, without losing the place.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.match(await page.evaluate(() => document.activeElement.closest("label").textContent), /project-23/u);
  assert.deepEqual(await chosenRepos(page), ["project-23"]);
  assert.ok(await list.evaluate((el) => el.scrollTop) > 0);
  await page.getByLabel("Filter repositories").fill("ject-01");
  assert.equal(await page.getByRole("radio").count(), 2);
  await page.getByRole("radio", { name: /\/work\/project-01/u }).check();
  assert.deepEqual(await chosenRepos(page), ["work/project-01"], "two folders of one name are told apart");
  await page.getByLabel("Filter repositories").fill("zzz");
  await list.getByText("No match").waitFor();
  assert.deepEqual(await chosenRepos(page), ["work/project-01"]);
  await page.getByLabel("Filter repositories").fill("");
  await page.setViewportSize({ width: 340, height: 667 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await page.getByRole("checkbox", { name: "New worktree" }).check();
  await page.getByRole("button", { name: "Save as favorite…" }).click();
  assert.deepEqual(await sheet(page).evaluate((el) => [el, ...el.querySelectorAll("*")].filter((item) => item.clientWidth && item.scrollWidth > item.clientWidth + 1 && !["INPUT"].includes(item.tagName) && !item.classList.contains("chip-label")).map((item) => item.className)), [], "no sideways scroll");
});

check("the band shows the tightest quota and it opens Usage, whose Limits list every window", async (page) => {
  reset([session("a")]);
  await open(page);
  await page.locator(".band-title").waitFor();
  assert.equal(await page.locator(".quota").count(), 0);
  world.usage = { accounts: [
    { producer: "p", id: "c", provider: "x", label: "Claude", fetchedAt: Date.now(), windows: [{ id: "5h", label: "5h", remainingPercent: 64 }, { id: "7d", label: "7d", remainingPercent: 18, resetAt: Date.now() + 3_600_000 }] },
    { producer: "p", id: "o", provider: "y", label: "Codex", fetchedAt: Date.now(), windows: [{ id: "5h", label: "5h", remainingPercent: 90 }] },
  ], histories: [], producers: ["p"], hiddenTimeZones: 0 };
  change(() => { world.sessions = [session("a", { title: "Tick" })]; });
  const quota = page.locator(".quota", { hasText: "18%" });
  assert.equal(await quota.locator(".quota-name").evaluate((el) => getComputedStyle(el).color), await resolved(page, "--muted"));
  assert.equal(await quota.locator(".quota-left").evaluate((el) => getComputedStyle(el).color), await resolved(page, "--warning"));
  await quota.click();
  const limits = page.locator(".usage-limits");
  for (const text of ["Claude", "Codex", "64% left", "18% left", "90% left"]) await limits.getByText(text).waitFor();
  assert.match(await limits.textContent(), /resets in 1h/u);
  assert.equal(await page.locator("dialog[open]").count(), 0, "no limits sheet");
});

check("search filters every tier and Archived, and clears", async (page) => {
  reset([
    session("a", { title: "Auth login" }), session("b", { title: "Billing", group: "payments" }),
    session("old", { title: "Old auth spike", bucket: "archived", bucketChangedAt: 5 }),
  ]);
  await open(page);
  await page.getByRole("button", { name: /^Resting/u }).waitFor();
  // Archived is collapsed until opened.
  assert.equal(await page.getByText("Old auth spike").count(), 0);
  await page.getByRole("button", { name: /^Archived/u }).click();
  await page.getByText("Old auth spike").waitFor();
  await page.getByRole("button", { name: /^Archived/u }).click();
  await searchFor(page, "auth");
  await page.getByText("Old auth spike").waitFor();
  assert.equal(await page.getByText("Billing").count(), 0);
  await removeChip(page, "Search: auth");
  await searchFor(page, "payments");
  await page.getByText("Billing").waitFor();
  await removeChip(page, "Search: payments");
  await searchFor(page, "zzz");
  await page.getByText("No matches").waitFor();
  await removeChip(page, "Search: zzz");
  // Folding returns with the full list.
  await page.getByRole("button", { name: /^Resting/u }).waitFor();
  assert.equal(await page.locator(".fleet-row .filter-chip").count(), 0);
  assert.equal(await page.getByText("Auth login").count(), 0);
});

check("the band stays one row on a narrow phone with every control", async (page) => {
  reset(Array.from({ length: 12 }, (_, index) => session(`r${index}`, { status: "waiting", ...attention("ready", `q${index}`, "Done.") })));
  world.usage = { accounts: [{ producer: "p", id: "c", provider: "x", label: "C", fetchedAt: 0, windows: [{ id: "5h", label: "5h", remainingPercent: 100 }] }], histories: [], producers: ["p"], hiddenTimeZones: 0 };
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await page.locator(".quota").waitFor();
  // The keys keep one row; below 360 the tabs take their own row under them.
  const keys = await page.locator(".band-row > :not(.tabs)").evaluateAll((all) => all.filter((el) => el.offsetWidth).map((el) => el.getBoundingClientRect()));
  assert.ok(Math.max(...keys.map((box) => box.height)) <= 44, `no band item wraps: ${keys.map((box) => box.height)}`);
  assert.ok(Math.max(...keys.map((box) => box.bottom)) - Math.min(...keys.map((box) => box.top)) <= 44, "the keys share one row");
  const tabs = await page.locator(".band-row > .tabs").boundingBox();
  assert.ok(tabs.y >= keys[0].bottom - 1 && tabs.height >= 44, `the tabs sit under the keys: ${JSON.stringify(tabs)}`);
  // The fleet line carries the request count in words.
  assert.equal(await page.locator(".fleet-group.needs-you").textContent(), "12 for you");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no sideways scroll");
  await page.getByRole("button", { name: "Notifications" }).click();
  await page.locator("dialog").getByText("Notify this device").waitFor();
});

// ---- session card ----

const LENS = {
  doing: "Wiring the skill composer",
  stages: [{ label: "build", state: "active" }, { label: "verify", state: "pending" }],
  progress: { completed: 3, total: 8, unit: "tasks" },
  list: { label: "Phase 2", head: "3 of 6", items: [{ state: "done", text: "Add skills" }, { state: "active", text: "Completion list" }, { state: "pending", text: "Step chips" }], before: 0, after: 2 },
};
const WORKFLOW = { steps: [{ id: "plan-md", short: "plan" }, { id: "execute", short: "exe" }, { id: "review", short: "rev" }], activeIndex: 1, updatedAt: 1, lens: LENS };
const card = (page) => page.locator("dialog.open, dialog[open]");

check("the chat header opens the session card with its live fields", async (page) => {
  reset([
    session("a", { status: "running", workflow: WORKFLOW, model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, contextUsage: { tokens: 170_000, window: 200_000 },
      activity: { current: { tool: "edit", detail: "web/app.js", at: Date.now() }, recent: [{ tool: "read", detail: "web/app.css", at: Date.now() - 12_000 }] } }),
    session("kid", { kind: "subagent", parentId: "a", status: "running", agentName: "scout", taskPreview: "map web checks" }),
  ]);
  await open(page, "/#/s/a");
  // The readout names how full the context window is, its meter in the warning colour when nearly full.
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.locator(".ro-ctx.warn", { hasText: "85%" }).waitFor();
  // From the tablet step the title opens the card in place.
  await page.getByRole("button", { name: "Session a, session card" }).click();
  const sheet = page.locator(".card-host");
  await sheet.getByText("Wiring the skill composer").waitFor();
  for (const text of [`${nerd.running}exe`, `${nerd.ready}plan`, "Completion list", "edit web/app.js", "scout"]) await sheet.getByText(text, { exact: false }).first().waitFor();
  // The step's nodes sit under the step's name; the finished call shows under Recent, after Now.
  assert.equal(await sheet.locator(".card-field", { has: page.locator(".step-name") }).textContent(), `exe${nerd.activeStep} build· verify`);
  await sheet.getByText("read web/app.css").waitFor();
  assert.equal(await sheet.getByText("Goal").count(), 0, "an empty field is not shown");
  // The card follows the live session while open.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, workflow: { ...WORKFLOW, lens: { ...LENS, doing: "Writing checks" } } } : row); });
  await sheet.getByText("Writing checks").waitFor();
  await page.getByRole("button", { name: "Session a, session card" }).click();
  assert.equal(await sheet.count(), 0);
});

check("Archive asks for an outcome in the palette, posts once and offers Restore", async (page) => {
  reset([session("a")]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await page.getByRole("button", { name: "Archive…" }).click();
  // The summary's sheet gives way to the palette's outcome step.
  await palette(page).getByText("Archive as").waitFor();
  await palette(page).getByText("Ends failed and stopped helpers; Pi and running ones keep going.").waitFor();
  await palItem(page, "Done").click();
  await page.locator(".dock").getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["archive:a:done:pi-a"]);
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await card(page).getByText("Archived · Done").waitFor();
  await page.getByRole("button", { name: "Restore" }).click();
  await page.waitForFunction(() => document.querySelector("dialog .card-sheet") && !document.querySelector("dialog .card-lifecycle"));
  assert.deepEqual(world.calls.at(-1), "restore:a:pi-a:archived:done");
  await card(page).getByRole("button", { name: "Archive…" }).waitFor();
});

check("Archive shortcuts show each outcome key and submit the bound session once", async (page) => {
  for (const [key, label, closure] of [["d", "Done", "done"], ["x", "Abandoned", "abandoned"], ["a", "Archive only", undefined]]) {
    reset([session("a"), session("b")]);
    await openSession(page, "b");
    await page.keyboard.press("A");
    const choice = palItem(page, label);
    await choice.waitFor();
    assert.deepEqual(await choice.locator("kbd").allTextContents(), [key]);
    await page.keyboard.press(key);
    await page.locator(".dock").getByText(/^Accepted/u).waitFor();
    assert.deepEqual(world.calls, [`archive:b:${closure}:pi-b`]);
    assert.equal(await palette(page).count(), 0);
  }
});

check("Archive shortcuts leave search text, modified keys and keyboard navigation alone", async (page) => {
  reset([session("a")]);
  await openSession(page, "a");
  await page.keyboard.press("A");
  await palItem(page, "Done").waitFor();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Shift+d");
  await page.evaluate(() => {
    for (const flags of [{ repeat: true }, { isComposing: true }]) {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, ...flags }));
    }
  });
  await palField(page).click();
  await page.keyboard.type("abandoned");
  assert.equal(await palField(page).inputValue(), "abandoned");
  assert.deepEqual(world.calls, []);
  await page.keyboard.press("Escape");
  await palField(page).fill("archive");
  await palItem(page, /^Archive…/u).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator(".dock").getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["archive:a:abandoned:pi-a"]);
});

check("an Archive choice never reaches a replaced conversation", async (page) => {
  reset([session("a")]);
  await openSession(page, "a");
  await page.keyboard.press("A");
  await palItem(page, "Abandoned").waitFor();
  // A poll while choosing keeps the choice; a new conversation ends it.
  change(() => { world.sessions = [session("a", { title: "Session a", lastActivityAt: Date.now() })]; });
  await page.waitForTimeout(1_800);
  await palItem(page, "Abandoned").waitFor();
  change(() => { world.sessions = [session("a", { piSessionId: "pi-new", interaction: { version: 1, instanceId: "inst-new" } })]; });
  await palette(page).getByText("Archive as").waitFor({ state: "detached" });
  await palItem(page, /^Archive…/u).waitFor();
  assert.deepEqual(world.calls, []);
});

check("Backlog moves a session to a folded section, and a stopped one restores without Pi", async (page) => {
  reset([session("a", { status: "stopped", interaction: undefined }), session("b")]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Session a, session card" }).click();
  // Backlog is in the palette, scoped to this session.
  await card(page).getByRole("button", { name: /^All actions/u }).click();
  await palItem(page, /^Backlog/u).click();
  await page.locator(".dock").getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["backlog:a:pi-a"]);
  await page.getByLabel("Back to inbox").click();
  assert.equal(await card(page).count(), 0, "a closed card stays closed through live updates");
  await page.getByRole("button", { name: /^Backlog/u }).click();
  await page.locator(".row .title", { hasText: "Session a" }).click();
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  await card(page).getByText(/^Accepted/u).waitFor();
  assert.equal(world.calls.at(-1), "restore:a:pi-a:backlog:undefined");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Back to inbox").click();
  await page.getByRole("button", { name: /^Resting/u }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Backlog/u }).count(), 0);
});

check("/ lists loaded skills, step chips fill the next step, and Send runs the skill", async (page) => {
  reset([session("a", { workflow: { ...WORKFLOW, lens: undefined } })]);
  world.skills = [{ name: "plan-md", description: "Plan a feature" }, { name: "execute", description: "Execute on a plan" }, { name: "review", description: "Review finished work" }];
  await open(page, "/#/s/a");
  await reply(page).click();
  const chips = page.getByRole("group", { name: "Workflow steps" });
  await chips.getByRole("button", { name: "/execute" }).waitFor();
  assert.match(await chips.getByRole("button", { name: "/execute" }).getAttribute("class"), /primary/u);
  await reply(page).fill("/re");
  await page.getByRole("option", { name: /\/review/u }).click();
  assert.equal(await reply(page).inputValue(), "/review ");
  await reply(page).pressSequentially("the card");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:/skill:review the card"]);
  assert.equal(await reply(page).inputValue(), "");
  // While the agent works, a skill steers with its receipt only: Pi records it expanded, so no typed bubble waits for it.
  change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running", workflow: { ...WORKFLOW, lens: undefined } })]; });
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await reply(page).fill("/review again");
  await page.getByRole("button", { name: "Steer" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".receipt").length && !document.querySelector(".receipt.submitting"));
  assert.equal(sends().at(-1), "send:a:steer:/skill:review again");
  assert.equal(await page.locator(".turn.local").count(), 0);
  // An unknown name is sent as typed.
  await reply(page).fill("/nope");
  assert.equal(await page.getByRole("listbox", { name: "Skills" }).count(), 0);
});

check("a replaced conversation blocks skill replies until its own detail arrives, and a gone session closes its card", async (page) => {
  reset([session("a", { workflow: { ...WORKFLOW, lens: undefined } })]);
  world.skills = [{ name: "review", description: "" }];
  await open(page, "/#/s/a");
  await reply(page).fill("/review now");
  world.readDelayMs = 3_000;
  change(() => { world.sessions = [session("a", { piSessionId: "pi-new", interaction: { version: 1, instanceId: "inst-new" }, workflow: { ...WORKFLOW, lens: undefined } })]; });
  await page.waitForFunction(() => [...document.querySelectorAll(".dock .send")].every((button) => button.disabled), undefined, { timeout: 2_500 });
  world.readDelayMs = 0;
  await page.waitForFunction(() => [...document.querySelectorAll(".dock .send")].some((button) => !button.disabled));
  assert.deepEqual(sends(), []);
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await page.getByRole("button", { name: "Archive…" }).waitFor();
  change(() => { world.sessions = []; });
  await page.getByText("This session is no longer in the inbox.").waitFor();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
});

check("a list row shows its step's nodes under the step's name, or an 8-cell task meter with its step short", async (page) => {
  const flat = { ...WORKFLOW, lens: { ...LENS, stages: undefined } };
  reset([session("a", { status: "running", workflow: WORKFLOW }), session("b", { status: "running", workflow: flat }), session("c", { status: "running" })]);
  await open(page);
  // With nodes: the stepper takes the status line, names the step, and carries its own counts.
  const row = page.locator(".row", { hasText: "Session a" });
  await row.locator(".step-nodes").waitFor();
  assert.equal(await row.locator(".status-line .step-name").textContent(), "exe", "the producer's spelling");
  assert.deepEqual(await row.locator(".sp-node").allTextContents(), [`${nerd.activeStep} build`, "·"]);
  assert.equal(await row.locator(".head .step").count(), 0, "the stepper names the step, so the title does not");
  assert.equal(await row.locator(".meter").count(), 0);
  // One line, whatever the row's width: nodes never wrap in the list.
  assert.equal(await row.locator(".sp-node").evaluateAll((nodes) => new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size), 1);
  // Without nodes: the lens DOING, the meter and the step (its short, with no label), as before.
  const plain = page.locator(".row", { hasText: "Session b" });
  assert.equal(await plain.locator(".head .step").textContent(), "exe");
  assert.deepEqual(await stateOf(plain), { word: "Doing", value: "Wiring the skill composer" });
  assert.equal(await plain.locator(".meter i").count(), 8);
  assert.equal(await plain.locator(".meter i.on").count(), 3);
  assert.equal(await plain.locator(".row-tasks .count").textContent(), "3/8");
  assert.equal(await plain.locator(".row-tasks").getAttribute("aria-label"), "3 of 8 done");
  assert.equal(await page.locator(".row", { hasText: "Session c" }).locator(".meter").count(), 0);
  assert.equal(await page.locator("[style]").count(), 0, "no inline style attribute");
});

/** The computed color of `var(--accent)` on this page. */
const accentColor = (page) => page.evaluate(() => {
  const probe = document.createElement("i"); probe.style.color = "var(--accent)"; document.body.append(probe);
  const value = getComputedStyle(probe).color; probe.remove();
  return value;
});
const MODE_STEPS = [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }];
const AUTO = { id: "auto", short: "AUTO", label: "Autopilot" };

check("a live mode names the step in accent on the title, readout and micro row, checked when the step is complete", async (page) => {
  const done = { steps: MODE_STEPS, activeIndex: 1, updatedAt: 1, activeMode: AUTO, currentStepComplete: true };
  reset([
    session("m", { title: "Mode row", status: "running", workflow: done }),
    // With a stepper the title still names the mode, as the dashboard keeps it.
    session("n", { title: "Mode nodes", status: "running", workflow: { ...done, currentStepComplete: false, lens: { stages: LENS.stages } } }),
    session("s", { title: "Stopped mode", status: "stopped", workflow: done }),
    session("k", { kind: "subagent", parentId: "m", status: "running", agentName: "kid", piSessionId: undefined, interaction: undefined, workflow: { ...done, activeMode: { id: "fix", short: "FIX" }, currentStepComplete: false } }),
  ]);
  await open(page);
  // The stopped row sits in the folded QUIET tier.
  await page.getByRole("button", { name: /^Resting/u }).click();
  const accent = await accentColor(page);
  const step = rowOf(page, "Mode row").locator(".head > .step");
  assert.equal(await step.textContent(), `AUTO ${nerd.ready}`);
  assert.equal(await step.evaluate((el) => getComputedStyle(el).color), accent);
  assert.equal(await rowOf(page, "Mode nodes").locator(".head > .step").textContent(), "AUTO");
  await rowOf(page, "Mode nodes").locator(".step-nodes").waitFor();
  // A stopped session has no live mode: the step short, checked, in the muted tone.
  const stopped = rowOf(page, "Stopped mode").locator(".head > .step");
  assert.equal(await stopped.textContent(), `EX ${nerd.ready}`);
  assert.notEqual(await stopped.evaluate((el) => getComputedStyle(el).color), accent);
  await press(page, rowOf(page, "Mode row").getByRole("button", { name: "Mode row: helpers" }));
  const micro = microsOf(page, "Mode row").first().locator(".step");
  assert.equal(await micro.textContent(), "FIX");
  assert.equal(await micro.evaluate((el) => getComputedStyle(el).color), accent);
  // The readout keeps the step's place when the step is complete.
  await open(page, "/#/s/m");
  const ro = page.locator(".readout [data-fact=step]");
  await ro.waitFor();
  assert.equal(await ro.textContent(), `AUTO${nerd.ready} 2/3`);
  assert.equal(await ro.locator(".mode").evaluate((el) => getComputedStyle(el).color), accent);
  await open(page, "/#/s/s");
  await page.locator(".readout [data-fact=step]").waitFor();
  assert.equal(await page.locator(".readout [data-fact=step]").textContent(), `EX${nerd.ready} 2/3`);
});

check("a board card without step nodes or a status line shows the producer's activity with its pass", async (page) => {
  const quiet = (id, title, activeIndex, activity) => session(id, { title, status: "running", workflow: { steps: MODE_STEPS, activeIndex, updatedAt: 1, activity } });
  reset([quiet("a", "Hub Quality Audit", 2, { id: "rv", label: "Reviewing changes", pass: 2 }), quiet("b", "First pass", 0, { id: "wr", label: "Writing plan", pass: 1 }),
    session("c", { title: "Asks", status: "waiting", ...attention("question", "rq", "Which one?"), workflow: { steps: MODE_STEPS, activeIndex: 1, updatedAt: 1, activity: { id: "x", label: "Hidden" } } })]);
  await page.setViewportSize({ width: 1200, height: 900 });
  await open(page, "/#/board");
  const card = (title) => page.locator(".board .row", { has: page.locator(".title", { hasText: title }) });
  await card("Hub Quality Audit").locator(".recap").waitFor();
  assert.equal(await card("Hub Quality Audit").locator(".status-line").textContent(), "Reviewing changes (pass 2)");
  assert.equal(await card("First pass").locator(".status-line").textContent(), "Writing plan");
  // A recap is still text: no live flash, and it starts at the card's edge like a status value.
  const recap = await card("First pass").locator(".recap").evaluate((el) => ({ animation: getComputedStyle(el).animationName, offset: el.querySelector(".one-line").getBoundingClientRect().left - el.getBoundingClientRect().left }));
  assert.deepEqual(recap, { animation: "none", offset: 0 });
  // A request keeps the line, worded as in the list.
  assert.equal(await card("Asks").locator(".recap").count(), 0);
  assert.deepEqual(await stateOf(card("Asks")), { word: "Asks", value: "Which one?" });
  // The list row keeps its own status line: no activity there.
  await open(page);
  await rowOf(page, "Hub Quality Audit").waitFor();
  assert.equal(await page.locator(".recap").count(), 0);
});

check("the readout and the row's task count name the lens unit when there is no workflow rail", async (page) => {
  reset([session("u", { title: "Run", status: "running", lens: { doing: "Running the remaining tickets one by one", progress: { completed: 2, total: 6, unit: "committed" } } }),
    session("w", { title: "Railed", status: "running", workflow: { ...WORKFLOW, lens: { ...LENS, stages: undefined } } })]);
  await page.setViewportSize({ width: TABLET, height: 900 });
  await open(page);
  await rowOf(page, "Run").locator(".row-tasks .unit").waitFor();
  assert.equal(await rowOf(page, "Run").locator(".row-tasks .count").textContent(), "2/6 committed");
  assert.equal(await rowOf(page, "Run").locator(".row-tasks").getAttribute("aria-label"), "2 of 6 committed");
  assert.equal(await rowOf(page, "Railed").locator(".row-tasks .count").textContent(), "3/8");
  // A narrow phone row keeps the count and drops the unit before the meter.
  await page.setViewportSize({ width: 320, height: 700 });
  await rowOf(page, "Run").locator(".row-tasks .unit").waitFor({ state: "hidden" });
  assert.equal(await rowOf(page, "Run").locator(".row-tasks").isVisible(), true);
  await open(page, "/#/s/u");
  await page.locator(".readout [data-fact=tasks]").waitFor();
  assert.equal(await page.locator(".readout [data-fact=tasks] .count").textContent(), "2/6 committed");
});

check("search finds a row by repo name, lens DOING, a stage label or the activity, as the dashboard filter does", async (page) => {
  reset([
    session("r", { title: "Repo row", status: "running", cwd: "/src/zebra-repo" }),
    session("d", { title: "Doing row", status: "running", workflow: { ...WORKFLOW, lens: { doing: "Polishing gizmos" } } }),
    session("g", { title: "Stage row", status: "running", workflow: { ...WORKFLOW, lens: { stages: [{ label: "calibrate", state: "active" }] } } }),
    session("a", { title: "Activity row", status: "running", workflow: { ...WORKFLOW, activity: { id: "x", label: "Juggling" } } }),
  ]);
  await open(page);
  await rowOf(page, "Repo row").waitFor();
  for (const [term, title] of [["zebra", "Repo row"], ["gizmos", "Doing row"], ["calibrate", "Stage row"], ["juggling", "Activity row"]]) {
    await searchFor(page, term);
    await rowOf(page, title).waitFor();
    assert.deepEqual(await page.locator(".row .title").allTextContents(), [title], term);
    await removeChip(page, `Search: ${term}`);
  }
});

check("card and skill text cannot become HTML", async (page) => {
  const evil = "<img src=x onerror=\"window.hacked = 1\">\u001b[31m";
  reset([session("a", { workflow: { ...WORKFLOW, lens: { ...LENS, doing: `${evil}${"z".repeat(400)}`, list: { ...LENS.list, items: [{ state: "active", text: evil }] } } } })]);
  world.skills = [{ name: "review", description: evil }];
  await open(page, "/#/s/a");
  await reply(page).fill("/rev");
  await page.getByRole("option", { name: /\/review/u }).waitFor();
  await page.getByRole("button", { name: "Session a, session card" }).click();
  const doing = await card(page).locator("strong").first().textContent();
  assert.ok(doing.startsWith("<img src=x"), doing);
  assert.equal([...doing].length, 240);
  assert.equal(doing.includes("\u001b"), false);
  assert.equal(await page.locator("dialog img, .suggest img").count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
});

// ---- Markdown ----

const MARKDOWN = [
  "## Result", "", "Fixed **two** things, *quickly*, with ~~no~~ `code`:", "",
  "1. Reopen the stream", "2. Refetch", "   - nested item", "",
  "```ts", "const answer = 42;", "```", "",
  "| File | Lines |", "|:-----|------:|", "| app.js | 556 |", "",
  "> quoted", "", "---", "",
  "See [the docs](https://example.com/docs) and [a trap](javascript:alert(1)).", "",
  "<img src=x onerror=\"window.hacked = 1\"> <script>window.hacked = 1</script>",
].join("\n");

check("Inbox previews render the latest message as Markdown without opening the conversation", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "ra", "Ready for review") })]);
  world.said.set("a", MARKDOWN.replace("const answer = 42;", "x".repeat(200)));
  for (const viewport of [WIDE_1200, VIEWPORT]) {
    await page.setViewportSize(viewport);
    await open(page);
    if (viewport === VIEWPORT) await rowOf(page, "Session a").locator(".row-main").click();
    const latest = page.locator(".preview-message");
    await latest.waitFor();
    assert.deepEqual(await latest.locator("h2, strong, pre code, td.md-right").allTextContents(), ["Result", "two", "x".repeat(200), "556"]);
    assert.deepEqual(await latest.locator("a").allTextContents(), ["the docs"]);
    assert.equal(await latest.locator("img, script").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wide code stays inside the preview");
  }
  assert.deepEqual(world.reads, []);
  assert.deepEqual(world.opens, []);
});

check("an agent message renders Markdown as elements", async (page) => {
  reset([session("a")]);
  say("a", "assistant", MARKDOWN);
  await open(page, "/#/s/a");
  const turn = page.locator(".turn.is-assistant");
  await turn.locator("h2", { hasText: "Result" }).waitFor();
  for (const selector of ["strong", "em", "del", "p code", "ol > li", "ol ul > li", "blockquote", "hr", "table th", "table td"]) {
    assert.ok(await turn.locator(selector).count(), `missing ${selector}`);
  }
  assert.equal(await turn.locator("pre code").textContent(), "const answer = 42;");
  assert.equal(await turn.locator(".md-code").getAttribute("data-lang"), "ts");
  assert.equal(await turn.locator(".md-lang").textContent(), "ts");
  assert.equal(await turn.locator("td.md-right").textContent(), "556");
  const link = turn.locator("a", { hasText: "the docs" });
  assert.equal(await link.getAttribute("href"), "https://example.com/docs");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  assert.equal(await link.getAttribute("target"), "_blank");
});

check("message text cannot become HTML or a script link", async (page) => {
  reset([session("a")]);
  say("a", "assistant", MARKDOWN);
  say("a", "user", "<img src=x onerror=\"window.hacked = 1\"> **not bold**");
  await open(page, "/#/s/a");
  await page.locator(".turn.is-user").waitFor();
  const transcript = page.locator(".transcript");
  assert.equal(await transcript.locator("img, script, iframe, object, embed").count(), 0);
  assert.equal(await transcript.locator("a").count(), 1, "only the https link is a link");
  assert.match(await page.locator(".turn.is-assistant").textContent(), /\[a trap\]\(javascript:alert\(1\)\)/u);
  assert.match(await page.locator(".turn.is-assistant").textContent(), /<img src=x onerror=/u);
  // What the user typed is shown as typed, not as Markdown.
  assert.equal(await page.locator(".turn.is-user strong").count(), 0);
  assert.match(await page.locator(".turn.is-user").textContent(), /\*\*not bold\*\*/u);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
});

// ---- chat ----

const fromEnd = (page) => page.evaluate(() => document.documentElement.scrollHeight - window.scrollY - window.innerHeight);
const turns = (page) => page.locator(".turn");
const turnWith = (page, text) => page.locator(".turn", { hasText: text });
/** Scroll like a reader does, and let the page see the scroll event. */
async function scrollTo(page, top) {
  await page.evaluate((y) => window.scrollTo(0, y), top);
  await page.waitForTimeout(150);
}
/** Open a session and wait for its reply box. */
async function openSession(page, id) {
  await open(page, `/#/s/${id}`);
  await reply(page).waitFor();
}
async function openChat(page, id = "a") {
  await open(page, `/#/s/${id}`);
  await turns(page).first().waitFor();
}

check("a new message appears on the open screen and the view follows it", async (page) => {
  reset([session("a")]);
  fill("a", 30);
  await openChat(page);
  assert.ok(await fromEnd(page) <= 2, "a session opens at its newest message");
  assert.equal(await turns(page).count(), 20);
  say("a", "assistant", "Fresh from the agent");
  await turnWith(page, "Fresh from the agent").waitFor({ timeout: 3_000 });
  await page.waitForTimeout(100);
  assert.ok(await fromEnd(page) <= 2, "the view follows a new message");
  assert.equal(new URL(page.url()).hash, "#/s/a");
});

check("an unchanged conversation's poll carries since and gets no items, and a new message still arrives", async (page) => {
  reset([session("a")]);
  fill("a", 30);
  await openChat(page);
  await scrollTo(page, 300);
  const details = [];
  page.on("response", async (response) => { if (/\/api\/sessions\/a(\?|$)/u.test(response.url())) details.push({ url: response.url(), body: await response.json() }); });
  world.reads.length = 0;
  await page.waitForTimeout(3_400);
  const polls = world.reads.filter((read) => !read.options.before);
  assert.ok(polls.length >= 2, `polled ${polls.length} times`);
  for (const read of polls) {
    assert.match(read.options.since ?? "", /^branch:[0-9a-f]{24}$/u, "the poll names the page it holds");
    assert.equal(read.result.unchanged, true);
  }
  assert.ok(details.length >= 2 && details.every(({ url, body }) => url.includes("since=") && body.conversation.unchanged && !("items" in body.conversation)), JSON.stringify(details.map((d) => d.url)));
  assert.ok(details.every(({ body }) => Buffer.byteLength(JSON.stringify(body.conversation)) < 1024));
  assert.equal(await turns(page).count(), 20, "the transcript stays");
  assert.equal(await page.evaluate(() => window.scrollY), 300, "the reader keeps their place");
  // A new message changes the revision: the next poll returns the page and shows it.
  say("a", "assistant", "After the quiet");
  await page.locator(".pill").waitFor({ timeout: 3_000 });
  await scrollTo(page, 100_000);
  await turnWith(page, "After the quiet").waitFor();
  assert.equal(world.reads.filter((read) => !read.options.before && !read.result.unchanged).length >= 1, true);
});

check("a new message taller than the screen is shown from its first line", async (page) => {
  reset([session("a")]);
  fill("a", 30);
  await openChat(page);
  say("a", "assistant", Array.from({ length: 60 }, (_, index) => `Tall line ${index + 1}`).join("\n\n"));
  const tall = turnWith(page, "Tall line 1");
  await tall.waitFor({ timeout: 3_000 });
  await page.waitForTimeout(200);
  const place = await page.evaluate(() => {
    const turn = [...document.querySelectorAll(".turn")].at(-1).getBoundingClientRect();
    return { top: Math.round(turn.top), band: Math.round(document.querySelector(".band").getBoundingClientRect().bottom) };
  });
  assert.ok(place.top >= place.band && place.top <= place.band + 40, JSON.stringify(place));
});

check("a reader who scrolled up keeps their place and gets a New messages pill", async (page) => {
  reset([session("a")]);
  fill("a", 30);
  await openChat(page);
  await scrollTo(page, 300);
  assert.equal(await page.locator(".pill").count(), 0);
  say("a", "assistant", "Arrived while reading");
  await page.locator(".pill").waitFor({ timeout: 3_000 });
  assert.equal(await page.locator(".pill").textContent(), "New messages ↓");
  assert.equal(await page.evaluate(() => window.scrollY), 300);
  await page.locator(".pill").click();
  await page.waitForTimeout(300);
  assert.ok(await fromEnd(page) <= 2);
  assert.equal(await page.locator(".pill").count(), 0);
  assert.equal(await turnWith(page, "Arrived while reading").count(), 1);
});

check("Earlier messages loads history and keeps the reading position", async (page) => {
  reset([session("a")]);
  fill("a", 45);
  await openChat(page);
  await scrollTo(page, 0);
  // Follow a message by its text: its element is rebuilt when its time label changes.
  const top = (label) => page.evaluate((text) => [...document.querySelectorAll(".turn-body")].find((body) => new RegExp(`^${text}(?!\\d)`, "u").test(body.textContent)).getBoundingClientRect().top, label);
  const before = await top("Message 26");
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 40);
  // Scroll offsets snap to whole pixels; compare the actual displacement, not two independently rounded positions.
  assert.ok(Math.abs(await top("Message 26") - before) <= 0.5, "the first visible message stays where it was");
  assert.ok(await page.evaluate(() => window.scrollY) > 500, "history was added above the reader");

  // A message that arrives while history loads must not move the reader either.
  await scrollTo(page, 0);
  const second = await top("Message 6");
  world.readDelayMs = 700;
  await page.getByRole("button", { name: "Earlier messages" }).click();
  assert.equal(await page.getByRole("button", { name: "Earlier messages" }).isDisabled(), true);
  say("a", "assistant", "Arrived during the load");
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 46);
  world.readDelayMs = 0;
  assert.ok(Math.abs(await top("Message 6") - second) <= 0.5, "the arriving message does not move the reader");
  assert.equal(await page.getByRole("button", { name: "Earlier messages" }).count(), 0);
  assert.equal(await page.getByText("Start of conversation").count(), 1);
  assert.deepEqual(await turns(page).first().locator(".turn-body").textContent(), "Message 1\nsecond line\nthird line");
  assert.equal(await page.locator(".pill").count(), 1);
});

check("a failed read of earlier messages keeps the history already loaded", async (page) => {
  reset([session("a")]);
  fill("a", 65);
  await openChat(page);
  await scrollTo(page, 0);
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 40);
  await scrollTo(page, 0);
  world.failEarlier = new Error("Session interaction timed out");
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForTimeout(1_000);
  assert.equal(await turns(page).count(), 40);
  assert.equal(await page.evaluate(() => window.scrollY), 0, "the reader is not moved");
  assert.equal(await page.getByRole("button", { name: "Earlier messages" }).isDisabled(), false);

  // A branch the session has left: the history is gone, so the screen restarts at the newest page.
  world.failEarlier = new Error("Conversation branch changed");
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 20);
});

check("a message whose text changed is updated in place", async (page) => {
  reset([session("a")]);
  const first = say("a", "assistant", "Draft answer");
  say("a", "user", "Thanks");
  await openChat(page);
  await page.evaluate(() => { document.querySelector(".turn.is-user").hubKept = true; });
  first.message.content[0].text = "Final **answer**";
  await page.locator(".turn.is-assistant strong", { hasText: "answer" }).waitFor({ timeout: 3_000 });
  assert.equal(await turnWith(page, "Draft answer").count(), 0);
  assert.equal(await page.evaluate(() => document.querySelector(".turn.is-user").hubKept), true, "an unchanged message keeps its element");
});

check("long code lines and wide tables scroll inside their own block", async (page) => {
  reset([session("a")]);
  say("a", "assistant", ["```sh", `echo ${"x".repeat(200)}`, "```", "", "| a | b | c | d | e | f |", "|---|---|---|---|---|---|",
    `| ${Array.from({ length: 6 }, (_, index) => `column ${index} is wide`).join(" | ")} |`, "", `A long word: ${"y".repeat(200)}`, "", `inline \`${"z".repeat(120)}\` code`].join("\n"));
  await openChat(page);
  const sizes = await page.evaluate(() => {
    const overflow = (element) => element.scrollWidth - element.clientWidth;
    return { page: overflow(document.documentElement), code: overflow(document.querySelector(".md-code pre")), table: overflow(document.querySelector(".md-table")) };
  });
  assert.ok(sizes.page <= 0, `the page scrolls sideways by ${sizes.page} px`);
  assert.ok(sizes.code > 0, "the code block scrolls inside itself");
  assert.ok(sizes.table > 0, "the table scrolls inside its wrapper");
});

check("a pending question shows once, as the answer form", async (page) => {
  reset([session("a", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  say("a", "user", "Start");
  world.branches.get("a").push({ type: "message", id: "ask", message: { role: "assistant", content: [{ type: "text", text: "I need a choice." },
    { type: "toolCall", id: "call-1", name: "ask_user_question", arguments: QUESTION.params }] } });
  world.pending.set("a", [QUESTION]);
  await openChat(page);
  await page.getByRole("radio").first().waitFor();
  assert.equal(await page.locator(".turn.is-question").count(), 0);
  assert.equal(await page.locator(".question").count(), 1);
  assert.equal(await page.getByText("Which layout?").count(), 1);
  await page.getByText("Transcript", { exact: true }).click();
  await page.getByRole("button", { name: "Send answer" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls.filter((call) => call.startsWith("answer:")), ['answer:a:call-1:[{"questionIndex":0,"kind":"option","optionIndex":0}]']);
  // Once answered, the question is history.
  await page.locator(".turn.is-question").waitFor({ timeout: 3_000 });
  assert.equal(await page.locator(".turn.is-question").evaluate((el) => getComputedStyle(el).borderLeftWidth), "0px");
});

// ---- richer conversation: answered questions, sent pictures, opening at a long answer ----

/** The agent's question and what Pi recorded for it, on the branch. */
function asked(id, call, questions, details) {
  const branch = world.branches.get(id) ?? [];
  world.branches.set(id, branch);
  branch.push({ type: "message", id: `ask-${call}`, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "toolCall", id: call, name: "ask_user_question", arguments: { questions } }] } });
  if (details) branch.push({ type: "message", id: `answer-${call}`, timestamp: new Date().toISOString(), message: { role: "toolResult", toolName: "ask_user_question", toolCallId: call, details } });
}
const LAYOUT_Q = QUESTION.params.questions[0];
const chose = (over = {}) => ({ cancelled: false, answers: [{ questionIndex: 0, question: LAYOUT_Q.question, kind: "option", answer: "Bubbles", ...over }] });

check("an answered question is one block: the question once, your choice and note, the other options a tap away", async (page) => {
  reset([session("a")]);
  say("a", "user", "Start");
  asked("a", "call-1", [LAYOUT_Q, { ...LAYOUT_Q, question: "Which parts?", multiSelect: true }, { ...LAYOUT_Q, question: "Anything else?" }], { cancelled: false, answers: [
    chose({ notes: "only on phones" }).answers[0], { questionIndex: 1, question: "Which parts?", kind: "multi", answer: null, selected: ["Transcript", "Bubbles"] },
    { questionIndex: 2, question: "Anything else?", kind: "custom", answer: "Keep *my* words" }] });
  await openChat(page);
  const block = page.locator(".turn.is-exchange").first();
  await block.waitFor();
  assert.equal(await page.locator(".turn.is-question, .turn.is-answer").count(), 0);
  assert.equal(await page.getByText("Which layout?").count(), 1);
  const [first, parts, typed] = [0, 1, 2].map((at) => block.locator(".ex").nth(at));
  assert.deepEqual(await first.locator(".ex-picked .ex-label").allTextContents(), ["Bubbles"]);
  await first.getByText("Messenger style").waitFor();
  await first.getByText("Note: only on phones").waitFor();
  assert.equal(await first.getByText("Full width").isVisible(), false);
  const more = first.locator("summary");
  assert.equal(await more.innerText().then((text) => text.replace(/[^\w ]/gu, "").trim()), "1 other option");
  assert.ok((await more.boundingBox()).height >= 44);
  await more.click();
  assert.deepEqual(await first.locator(".ex-options .ex-label").allTextContents(), ["Transcript", "Bubbles"]);
  await first.getByText("Full width").waitFor();
  assert.equal(await first.locator(".ex-options .ex-mark .sr").count(), 1, "the chosen one is marked");
  // A poll keeps it open.
  await page.waitForTimeout(1_800);
  assert.equal(await first.getByText("Full width").isVisible(), true);
  assert.deepEqual(await parts.locator(".ex-picked .ex-label").allTextContents(), ["Transcript", "Bubbles"]);
  assert.equal(await parts.locator("summary").count(), 0);
  assert.deepEqual(await typed.locator(".ex-picked .ex-label").allTextContents(), ["Keep *my* words"]);
  // The marker is read as a small mark, only among the opened options.
  asked("a", "call-2", [MARKED.params.questions[0]], { cancelled: false, answers: [{ questionIndex: 0, question: "Which approach?", kind: "option", answer: MARKED.params.questions[0].options[0].label }] });
  const marked = page.locator(".turn.is-exchange", { hasText: "Which approach?" });
  await marked.getByText("Integration branch, serial, one ticket at a time", { exact: true }).first().waitFor({ timeout: 3_000 });
  assert.equal(await page.getByText(/\(Recommended\)/u).count(), 0);
  assert.equal(await marked.getByText("Recommended").isVisible(), false);
  await marked.locator("summary").click();
  await marked.getByText("Recommended", { exact: true }).waitFor();
  // Enlarged text on a narrow phone wraps inside the page.
  await page.setViewportSize({ width: 340, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  assert.ok(await block.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth));
});

check("a cancelled question says so, and an older bridge keeps the question and the answer", async (page) => {
  reset([session("a")]);
  say("a", "user", "Start");
  asked("a", "call-1", [LAYOUT_Q], { cancelled: true, answers: [] });
  await openChat(page);
  await page.locator(".turn.is-exchange").getByText("Cancelled without an answer").waitFor();
  assert.equal(await page.locator(".ex-picked").count(), 0);
  reset([session("a")]);
  world.extraItems = [{ id: "q", role: "question", text: "Which layout?\n1. Transcript — Full width", toolCallId: "call-1" }, { id: "r", role: "answer", text: "Which layout?\nBubbles" }];
  await page.reload();
  await page.locator(".turn.is-answer").waitFor();
  assert.equal(await page.locator(".turn.is-question").count(), 1);
});

check("a question answered in the terminal never shows as a form and a block at once", async (page) => {
  reset([session("a", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  say("a", "user", "Start");
  asked("a", "call-1", [LAYOUT_Q]);
  world.pending.set("a", [QUESTION]);
  await openChat(page);
  await page.getByRole("radio").first().waitFor();
  // The conversation read already has the answer while the state read still lists the call.
  world.branches.get("a").push({ type: "message", id: "r", message: { role: "toolResult", toolName: "ask_user_question", toolCallId: "call-1", details: chose() } });
  await page.locator(".turn.is-exchange").waitFor({ timeout: 3_000 });
  assert.equal(await page.locator(".qform").count(), 0);
  assert.equal(await page.locator(".turn", { hasText: "Which layout?" }).count(), 1);
});

/** A user message with pictures, as Pi records one. */
function sayPictures(id, text, files) {
  const entry = say(id, "user", text);
  entry.message.content.push(...files.map((file) => ({ type: "image", mimeType: file.mimeType, data: file.buffer.toString("base64") })));
  if (!text) entry.message.content.shift();
  return entry;
}
const thumbs = (page) => page.locator(".picture canvas");

check("your pictures show as thumbnails without holding the text, and open large with Close and Esc", async (page) => {
  reset([session("a")]);
  await openSession(page, "a");
  assert.equal(world.pictures.length, 0, "no pictures, no reads");
  const [wide, tall] = [await synthImage(page, { width: 640, height: 320 }), await synthImage(page, { width: 100, height: 900, type: "image/jpeg" })];
  const shots = sayPictures("a", "look at these", [wide, tall, { mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") }]);
  let release;
  world.holdPicture = new Promise((done) => { release = done; });
  await turnWith(page, "look at these").waitFor({ timeout: 3_000 });
  await page.locator(".picture").first().waitFor();
  const before = await page.locator(".pictures").boundingBox();
  assert.equal(await thumbs(page).count(), 0);
  release();
  await assertSoon(async () => assert.equal(await thumbs(page).count(), 2));
  assert.deepEqual(await page.locator(".pictures").boundingBox(), before, "a loaded picture moves nothing");
  assert.deepEqual(world.pictures, [`a:${shots.id}:1`, `a:${shots.id}:2`]);
  await page.locator("span.picture.lost", { hasText: "Picture · 1 KB" }).waitFor();
  for (const close of [() => page.getByRole("button", { name: "Close", exact: true }).click(), () => page.keyboard.press("Escape")]) {
    await page.getByRole("button", { name: "Open Picture 1 of 3" }).click();
    await page.locator("dialog[open] .notice", { hasText: "640 × 320" }).waitFor();
    assert.equal(await page.locator("dialog[open] canvas").evaluate((canvas) => canvas.getContext("2d").getImageData(5, 5, 1, 1).data[3]), 255);
    await close();
    await page.locator("dialog[open]").waitFor({ state: "detached" }).catch(() => {});
    assert.equal(await page.locator("dialog[open]").count(), 0);
  }
  // A poll or another message reads nothing again.
  const reads = world.pictures.length;
  say("a", "assistant", "Seen");
  await turnWith(page, "Seen").waitFor({ timeout: 3_000 });
  assert.equal(world.pictures.length, reads);
  assert.equal(await page.evaluate(() => /iVBOR|\/9j\//u.test(JSON.stringify({ ...sessionStorage, ...localStorage }))), false);
});

check("a very wide or tall picture keeps a small thumbnail", async (page) => {
  reset([session("a")]);
  await openSession(page, "a");
  sayPictures("a", "long ones", [await synthImage(page, { width: 6000, height: 200 }), await synthImage(page, { width: 200, height: 6000 })]);
  await assertSoon(async () => assert.equal(await thumbs(page).count(), 2));
  for (const [width, height] of await thumbs(page).evaluateAll((all) => all.map((canvas) => [canvas.width, canvas.height]))) assert.ok(width <= 440 && height <= 192, `${width} × ${height}`);
});

check("a picture that cannot load names itself with its size, and a tap tries again", async (page) => {
  reset([session("a")]);
  await openSession(page, "a");
  world.pictureError = true;
  sayPictures("a", "", [await synthImage(page)]);
  const tile = page.locator("button.picture");
  await page.locator("button.picture.lost", { hasText: /^Picture · \d+ KB$/u }).waitFor({ timeout: 4_000 });
  assert.equal(await page.locator(".turn.is-user").count(), 1, "a message of a picture alone still shows");
  world.pictureError = undefined;
  // Pi was reloaded meanwhile: the retry names the bridge of now.
  change(() => { world.sessions = [session("a", { interaction: { version: 1, instanceId: "inst-new" } })]; });
  await page.locator('.dock textarea').waitFor();
  await page.waitForTimeout(1_800);
  await tile.click();
  await thumbs(page).waitFor();
});

check("a sent picture shows at once, stays through the record and is never read back", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  world.record = true;
  await openSession(page, "a");
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await reply(page).fill("what is this?");
  world.hold = null;
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator(".turn.local .picture canvas").waitFor();
  await page.evaluate(() => { document.querySelector(".picture").kept = true; });
  await assertSoon(async () => assert.equal(typeof world.hold, "function"));
  world.hold();
  await page.locator(".turn.is-user:not(.local) .picture canvas").waitFor({ timeout: 4_000 });
  assert.equal(await page.locator(".turn.local").count(), 0);
  assert.equal(await page.evaluate(() => document.querySelector(".picture").kept), true);
  assert.deepEqual(world.pictures, []);
  // Its bytes are let go once Pi has them: the large view reads the picture back.
  await page.locator(".picture").click();
  await page.locator("dialog[open] .notice", { hasText: "320 × 200" }).waitFor();
  assert.equal(world.pictures.length, 1);
});

const LONG_ANSWER = Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1} of the answer.`).join("\n\n");
/** Where a turn's words start under the sticky header. */
const wordsUnderBand = (page, text) => page.evaluate((text) => {
  const body = [...document.querySelectorAll(".turn .turn-body")].findLast((el) => el.textContent.includes(text));
  const top = (document.querySelector(".card-host") ?? document.querySelector("#app .band")).getBoundingClientRect().bottom;
  return body.getBoundingClientRect().top - top;
}, text);

for (const [where, viewport] of [["phone", undefined], ["desktop", { width: 1440, height: 900 }]]) {
  check(`a long last answer opens at its first line on a ${where}, and stays there`, async (page) => {
    reset([session("a")]);
    fill("a", 9);
    const file = await (async () => { await open(page); return synthImage(page); })();
    sayPictures("a", "with a picture", [file]);
    say("a", "assistant", LONG_ANSWER);
    if (viewport) await page.setViewportSize(viewport);
    await openChat(page);
    const placed = async () => { const at = await wordsUnderBand(page, "Paragraph 1 of"); assert.ok(at >= 0 && at <= 12, `first line ${at}px under the header`); };
    await assertSoon(placed);
    await page.locator(".pill", { hasText: "Latest" }).waitFor();
    await page.waitForTimeout(1_800);
    await placed();
    // Later work never moves the reader; Latest goes to the end.
    say("a", "assistant", "A later line");
    await page.locator(".pill", { hasText: "New messages" }).waitFor({ timeout: 3_000 });
    await placed();
    await page.locator(".pill").click();
    await assertSoon(async () => assert.ok(await fromEnd(page) <= 2));
  });
}

check("an answer just taller than the screen also opens at its first line", async (page) => {
  reset([session("a")]);
  fill("a", 8);
  await openChat(page);
  const room = await page.evaluate(() => document.querySelector(".dock").getBoundingClientRect().top - document.querySelector("#app .band").getBoundingClientRect().bottom);
  // Grow it line by line to just past the reading space, inside the follow margin.
  const entry = say("a", "assistant", "Edge 1");
  let height = 0;
  for (let lines = 10; height <= room + 10; lines += 1) {
    entry.message.content[0].text = Array.from({ length: lines }, (_, index) => `Edge ${index + 1}`).join("\n\n");
    await page.reload();
    await turnWith(page, "Edge 1").first().waitFor();
    height = await page.locator(".turn.is-assistant .turn-body").last().evaluate((el) => el.getBoundingClientRect().height);
  }
  await assertSoon(async () => assert.ok(await wordsUnderBand(page, "Edge 1") <= 12));
  await page.waitForTimeout(1_800);
  assert.ok(await wordsUnderBand(page, "Edge 1") <= 12);
});

check("today's opening place stays for a working session, an open question, an unread request, a short answer, and a return", async (page) => {
  const opensAtEnd = async (label) => {
    await openChat(page);
    await page.waitForTimeout(400);
    assert.ok(await fromEnd(page) <= 2, `${label}: ${await fromEnd(page)}px from the end`);
  };
  const long = (overrides) => { reset([session("a", overrides)]); say("a", "user", "Go"); say("a", "assistant", LONG_ANSWER); };
  long({ status: "running" });
  world.busy.add("a");
  await opensAtEnd("working");
  long({ status: "waiting", ...attention("ready", "r1", "Look at the page") });
  await opensAtEnd("request");
  reset([session("a")]);
  fill("a", 30);
  await opensAtEnd("short");
  long({ status: "waiting", ...attention("question", "r1", "Which layout?") });
  world.pending.set("a", [QUESTION]);
  await openChat(page);
  await page.getByRole("radio").first().waitFor();
  assert.ok(await wordsUnderBand(page, "Paragraph 1 of") < -200, "the question is in view, not the answer's start");
  // The same without a request beside it: a session whose producer reports no attention.
  long({ status: "waiting" });
  world.pending.set("a", [QUESTION]);
  await openChat(page);
  await page.getByRole("radio").first().waitFor();
  await page.waitForTimeout(400);
  assert.ok(await wordsUnderBand(page, "Paragraph 1 of") < -200, "a question without a request is in view too");
  // Work started from there is followed, as when a session opened at its end.
  long({});
  await openChat(page);
  await page.locator(".pill", { hasText: "Latest" }).waitFor();
  await page.getByRole("button", { name: "Commit" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  say("a", "assistant", "Committed it.");
  await turnWith(page, "Committed it.").waitFor({ timeout: 3_000 });
  await assertSoon(async () => assert.ok(await fromEnd(page) <= 2, "the started work is in view"));
  // A place the reader left for a view is kept.
  long({});
  await openChat(page);
  await page.locator(".pill", { hasText: "Latest" }).waitFor();
  await page.evaluate(() => window.scrollBy(0, 700));
  await page.waitForTimeout(200);
  const left = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("u");
  await page.waitForURL(/#\/usage/u);
  await page.goBack();
  await turns(page).first().waitFor();
  assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - left) <= 2);
});

/** A question with an explicit Recommended marker and a single trailing catch-all, as the dashboard folds it. */
const MARKED = { toolCallId: "call-m", params: { questions: [{ question: "Which approach?", header: "Approach", options: [
  { label: "Integration branch, serial, one ticket at a time (Recommended)", description: "Serial" }, { label: "Directly on main", description: "" }, { label: "Tell me what to change", description: "" }] }] } };
/** The typed field shares the catch-all option's row: their boxes overlap vertically. */
async function sameRow(option, typed) {
  const [a, b] = [await option.boundingBox(), await typed.boundingBox()];
  assert.ok(a && b && b.y < a.y + a.height && a.y < b.y + b.height, `typed field on the catch-all's row: ${JSON.stringify([a, b])}`);
}

for (const [where, wide] of [["phone", false], ["right pane", true]]) {
  check(`the ${where} form shows a Recommended badge and complete labels, and keeps the catch-all on the typed answer's row`, async (page) => {
    for (const typing of [false, true]) {
      reset([session("a", { status: "waiting", ...attention("question", "r1", "Which approach?") })]);
      world.pending.set("a", [MARKED]);
      say("a", "user", "Start");
      if (wide) { await page.setViewportSize(WIDE); await open(page); } else { await page.setViewportSize({ width: 340, height: 800 }); await openChat(page); }
      const form = page.locator("#app .question");
      await form.getByText("Integration branch, serial, one ticket at a time", { exact: true }).waitFor();
      assert.equal(await page.getByText(/\(Recommended\)/u).count(), 0, "no raw marker");
      assert.deepEqual(await form.locator(".badge").allTextContents(), ["Recommended"]);
      // The whole label shows: it wraps, never cut.
      assert.equal(await form.locator(".option-label").first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "label not cut");
      const badge = form.locator(".badge");
      const [box, option] = [await badge.boundingBox(), await form.locator(".option").first().boundingBox()];
      assert.ok(box && option && box.width > 0 && box.x + box.width <= option.x + option.width, `badge inside its option: ${JSON.stringify([box, option])}`);
      const catchAll = form.locator(".option", { hasText: "Tell me what to change" });
      const typed = form.getByLabel("Type an answer");
      await sameRow(catchAll, typed);
      if (typing) await typed.fill("Use a release branch"); else await catchAll.click();
      await page.getByRole("button", { name: "Send answer" }).click();
      await page.locator(".receipt", { hasText: /Accepted/u }).first().waitFor();
      await page.setViewportSize(VIEWPORT);
      assert.deepEqual(world.calls.filter((call) => call.startsWith("answer:")), [typing
        ? 'answer:a:call-m:[{"questionIndex":0,"kind":"custom","text":"Use a release branch"}]'
        : 'answer:a:call-m:[{"questionIndex":0,"kind":"option","optionIndex":2}]']);
    }
  });
}

check("typed text and focus in the composer survive live updates", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  await openChat(page);
  await reply(page).click();
  await page.keyboard.type("half a thou");
  await page.evaluate(() => { document.querySelector(".dock textarea").hubKept = true; });
  await page.waitForTimeout(5_000);
  say("a", "assistant", "Interrupting message");
  await turnWith(page, "Interrupting message").waitFor({ timeout: 3_000 });
  await page.keyboard.type("ght");
  assert.equal(await reply(page).inputValue(), "half a thought");
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector(".dock textarea") && document.activeElement.hubKept), true);
});

check("an activity line shows only while the agent works", async (page) => {
  const running = (activity) => session("a", { status: "running", activity, statusEvidence: { observedAt: 1, reason: "heartbeat-active", tmux: { state: "present" },
    heartbeat: { freshness: "fresh", state: "running", stateSince: Date.now() - 125_000 }, acknowledgement: { state: "not-applicable" }, workflow: { source: "absent" } } });
  reset([running({ current: { tool: "bash", detail: "npm test", at: 1 }, calls: 14 })]);
  fill("a", 2);
  await openChat(page);
  await page.locator(".activity").waitFor();
  assert.match(await page.locator(".activity-text").textContent(), /^bash npm test$/u);
  assert.match(await page.locator(".activity-count").textContent(), /^Working 2m · 14 tools$/u);
  // A new call rebuilds the line, which flashes once.
  await page.evaluate(() => { document.querySelector(".activity").hubKept = true; });
  change(() => { world.sessions = [running({ current: { tool: "read", detail: "a.ts", at: 2 }, calls: 15 })]; });
  await page.locator(".activity-count", { hasText: "15 tools" }).waitFor();
  assert.equal(await page.evaluate(() => document.querySelector(".activity").hubKept), undefined);
  // A run that starts without a tool gains its timer once the heartbeat reports the run.
  change(() => { world.sessions = [session("a", { status: "running" })]; });
  await page.waitForFunction(() => !document.querySelector(".activity-time"));
  change(() => { world.sessions = [running({ current: { tool: "read", detail: "a.ts", at: 2 }, calls: 15 })]; });
  await page.locator(".activity-time").waitFor();
  // Between calls the line names the last finished one after Last, never as live; with none, the agent is thinking.
  change(() => { world.sessions = [running({ recent: [{ tool: "read", detail: "a.ts", at: 2 }], calls: 15 })]; });
  await page.locator(".activity-text", { hasText: /^Last read a\.ts$/u }).waitFor();
  assert.equal(await page.locator(".activity-text .last-word").textContent(), "Last ");
  await page.goto(`${base}/`);
  assert.deepEqual(await stateOf(rowOf(page, "Session a")), { word: "Last", value: "read a.ts" });
  change(() => { world.sessions = [running({ current: { tool: "edit", detail: "b.ts", at: 3 }, recent: [{ tool: "read", detail: "a.ts", at: 2 }], calls: 16 })]; });
  await assertSoon(async () => assert.deepEqual(await stateOf(rowOf(page, "Session a")), { word: "Working", value: "edit b.ts" }));
  await page.goBack();
  await page.locator(".activity-text", { hasText: /^edit b\.ts$/u }).waitFor();
  change(() => { world.sessions = [running({ calls: 15 })]; });
  await page.locator(".activity-text.thinking", { hasText: "Thinking" }).waitFor();
  // The list shows the same, never an older progress note.
  change(() => { world.sessions = [{ ...running({ calls: 15 }), context: { version: 1, updatedAt: 1, progress: { next: "Old note", updatedAt: 1 } } }]; });
  await page.goto(`${base}/`);
  await page.locator(".row-value.thinking", { hasText: "Thinking" }).waitFor();
  assert.equal(await page.getByText("Old note").count(), 0);
  await page.goBack();
  await page.locator(".activity").waitFor();
  change(() => { world.sessions = [session("a", { status: "idle" })]; });
  await page.waitForFunction(() => !document.querySelector(".activity"));
});

check("the dock never covers the last message or the request", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Plan is ready for review") })]);
  fill("a", 30);
  await openChat(page);
  const gap = () => page.evaluate(() => {
    const dock = document.querySelector(".dock").getBoundingClientRect();
    const last = [...document.querySelectorAll(".transcript > *")].at(-1).getBoundingClientRect();
    const turn = [...document.querySelectorAll(".turn")].at(-1).getBoundingClientRect();
    return { last: dock.top - last.bottom, turn: dock.top - turn.bottom, dockBottom: Math.round(dock.bottom), viewport: window.innerHeight };
  });
  await page.getByText("Plan is ready for review").waitFor();
  await page.waitForTimeout(200);
  let space = await gap();
  assert.ok(space.last >= 0 && space.turn >= 0, `covered by ${JSON.stringify(space)}`);
  assert.equal(space.dockBottom, space.viewport);

  const oneLine = await page.evaluate(() => document.querySelector(".dock textarea").offsetHeight);
  await reply(page).fill("one\ntwo\nthree\nfour\nfive\nsix");
  await page.waitForTimeout(200);
  const sixLines = await page.evaluate(() => document.querySelector(".dock textarea").offsetHeight);
  assert.ok(sixLines > oneLine * 2, `the composer grows: ${oneLine} to ${sixLines}`);
  space = await gap();
  assert.ok(space.last >= 0 && space.turn >= 0, `covered with a tall composer by ${JSON.stringify(space)}`);
  assert.ok(await fromEnd(page) <= 2, "the view still ends at the newest content");

  await reply(page).fill(Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n"));
  await page.waitForTimeout(200);
  const capped = await page.evaluate(() => document.querySelector(".dock textarea").offsetHeight);
  assert.ok(capped <= Math.max(sixLines, 844 * 0.3) + 2, `the composer stops growing: ${capped}`);
});

check("slow reads never overlap and messages still arrive", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  world.readDelayMs = 2_000;
  await openChat(page);
  say("a", "assistant", "Slow but here");
  await turnWith(page, "Slow but here").waitFor({ timeout: 8_000 });
  await page.waitForTimeout(3_000);
  assert.equal(world.maxOpenReads, 1);
});

check("a reply sent while a read is in flight ends with the newest transcript", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  world.record = true;
  world.readDelayMs = 1_200;
  await openChat(page);
  // With reads this slow, one is in flight whenever the reply is sent.
  await page.waitForTimeout(1_600);
  await reply(page).fill("sent during a read");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  await page.locator(".turn.is-user:not(.local)", { hasText: "sent during a read" }).waitFor({ timeout: 6_000 });
  await page.waitForTimeout(2_000);
  assert.equal(await turnWith(page, "sent during a read").count(), 1);
  assert.deepEqual(sends(), ["send:a:send:sent during a read"]);
});

check("a sent reply shows at once and is replaced by Pi's record", async (page) => {
  reset([session("a", { status: "running" })]);
  fill("a", 3);
  world.busy.add("a");
  world.hold = null;
  await openChat(page);
  await reply(page).fill("queue this  one");
  await page.getByRole("button", { name: "Queue" }).click();
  const local = page.locator(".turn.local");
  await local.locator(".turn-state", { hasText: "Sending…" }).waitFor();
  assert.equal(await local.locator(".turn-body").textContent(), "queue this  one");
  world.hold();
  await local.locator(".turn-state", { hasText: "Queued" }).waitFor();
  assert.equal(await reply(page).inputValue(), "");

  await reply(page).fill("steer now");
  await page.getByRole("button", { name: "Steer" }).click();
  await page.locator(".turn.local .turn-state", { hasText: "Sent" }).waitFor();
  assert.equal(await local.count(), 2);

  // Pi delivers the steered message first, then the queued one.
  say("a", "user", "steer now");
  await page.waitForFunction(() => document.querySelectorAll(".turn.local").length === 1, undefined, { timeout: 3_000 });
  say("a", "assistant", "On it");
  say("a", "user", "queue this one");
  await page.waitForFunction(() => document.querySelectorAll(".turn.local").length === 0, undefined, { timeout: 3_000 });
  assert.equal(await turnWith(page, "steer now").count(), 1);
  assert.equal(await turnWith(page, /queue this\s+one/u).count(), 1);
  assert.deepEqual(sends(), ["send:a:followUp:queue this  one", "send:a:steer:steer now"]);
});

check("a slash command gets a receipt and no local turn", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  world.hold = null;
  await openChat(page);
  await reply(page).fill("/compact");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Submitting…").waitFor();
  assert.equal(await page.locator(".turn.local").count(), 0);
  world.hold();
  await page.getByText(/^Accepted/u).waitFor();
  assert.equal(await page.locator(".turn.local").count(), 0);
  assert.deepEqual(sends(), ["send:a:send:/compact"]);
});

check("a rejected reply leaves no local turn; a lost response is marked unknown and never resent", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  world.fail = new Error("Pi started working; choose Steer now or Queue for later");
  await openChat(page);
  await reply(page).fill("will be rejected");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Rejected · Pi started working/u).waitFor();
  assert.equal(await page.locator(".turn.local").count(), 0);
  assert.equal(await reply(page).inputValue(), "will be rejected");

  world.fail = new Error(DELIVERY_UNCONFIRMED);
  await reply(page).fill("maybe delivered");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Delivery unknown/u).first().waitFor();
  await page.locator(".turn.local .turn-state", { hasText: "Delivery unknown" }).waitFor();
  await page.waitForTimeout(4_000);
  assert.equal(await page.locator(".turn.local").count(), 1);
  assert.deepEqual(sends(), ["send:a:send:will be rejected", "send:a:send:maybe delivered"]);
});

check("turns are labeled, timed only after a pause, and unknown kinds stay readable", async (page) => {
  reset([session("a", { title: "A long session title that needs more than one line on a phone", context: { version: 1, updatedAt: 1, ticket: { id: "web-002", title: "Phone chat view", subtitle: "Live chat" } } })]);
  const base = Date.UTC(2026, 10, 11, 14, 0);
  say("a", "user", "First", base);
  say("a", "assistant", "Quick reply", base + 60_000);
  say("a", "user", "Much later", base + 11 * 60_000);
  world.extraItems = [{ id: "x1", role: "tool", text: "exit 0\n**raw**" }];
  await openChat(page);
  // You and the agent are told apart by layout; their names stay for screen readers only.
  const roles = await page.locator(".turn .turn-role").evaluateAll((all) => all.map((role) => [role.textContent, role.classList.contains("sr")]));
  assert.deepEqual(roles, [["You", true], ["Agent", true], ["You", true], ["TOOL", false]]);
  assert.deepEqual(await page.locator(".turn").evaluateAll((all) => all.map((turn) => Boolean(turn.querySelector("time")))), [true, false, true, false]);
  assert.equal(await page.locator(".turn.is-tool .turn-body").textContent(), "exit 0\n**raw**");
  const place = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return { you: box(".turn.is-user .turn-body").right, agent: box(".turn.is-assistant .turn-body").left, width: innerWidth };
  });
  assert.ok(place.you > place.width - 30 && place.agent < 30, `your turns sit right, the agent's left: ${JSON.stringify(place)}`);
  // The band names the session once, on one line, with the one-line readout under it; the ticket opens the transcript.
  const band = await page.evaluate(() => ({ row: document.querySelector(".band-row").offsetHeight, readout: document.querySelector(".readout").offsetHeight, name: document.querySelector(".band-name").scrollWidth > document.querySelector(".band-name").clientWidth }));
  assert.ok(band.row <= 44 && band.readout <= 44 && band.name, JSON.stringify(band));
  assert.equal(await page.getByText("A long session title that needs more than one line on a phone").count(), 1);
  assert.match(await page.locator(".readout").textContent(), /Idle/u);
  assert.match(await page.locator(".intro").textContent(), /web-002 · Live chat/u);
});

check("a message written before a tool call is quieter than the turn's final reply", async (page) => {
  reset([session("a")]);
  say("a", "user", "Fix it");
  world.branches.get("a").push({ type: "message", id: "w1", timestamp: new Date().toISOString(), message: { role: "assistant",
    content: [{ type: "text", text: "Running tests first." }, { type: "toolCall", id: "t1", name: "bash", arguments: {} }] } });
  say("a", "assistant", "Fixed.");
  await openChat(page);
  await turnWith(page, "Fixed.").waitFor();
  await page.getByRole("button", { name: /1 note/u }).click();
  await turnWith(page, "Running tests first.").waitFor();
  assert.deepEqual(await page.locator(".turn.is-assistant").evaluateAll((all) => all.map((turn) => turn.classList.contains("interim"))), [true, false]);
  const sizes = await page.evaluate(() => [...document.querySelectorAll(".turn.is-assistant .turn-body")].map((body) => getComputedStyle(body).fontSize));
  assert.ok(parseFloat(sizes[0]) < parseFloat(sizes[1]), JSON.stringify(sizes));
});

check("notes and tool calls fold into one turn line per turn; the running line keeps the newest note", async (page) => {
  const note = (id, text) => world.branches.get("a").push({ type: "message", id, timestamp: new Date().toISOString(), message: { role: "assistant",
    content: [{ type: "text", text }, { type: "toolCall", id: `t-${id}`, name: "bash", arguments: {} }] } });
  reset([session("a", { status: "running" })]);
  say("a", "user", "Fix it");
  note("n1", "Reading the layout.");
  note("n2", "Running tests first.");
  await openChat(page);
  // While the agent works, the newest note stays readable under the running line.
  await page.locator(".turn-line.running", { hasText: "Working" }).waitFor();
  assert.equal(await turnWith(page, "Running tests first.").isVisible(), true);
  assert.equal(await turnWith(page, "Reading the layout.").isVisible(), false);
  change(() => { say("a", "assistant", "Fixed."); world.sessions = [session("a")]; });
  await turnWith(page, "Fixed.").waitFor();
  const line = page.getByRole("button", { name: /^Worked <1m · 2 tools · 2 notes/u });
  await line.waitFor();
  assert.equal(await turnWith(page, "Running tests first.").isVisible(), false);
  // Opening a line keeps it open through live updates; each turn has its own.
  await line.click();
  await turnWith(page, "Reading the layout.").waitFor();
  assert.equal(await line.getAttribute("aria-expanded"), "true");
  say("a", "user", "Again");
  note("n3", "Checking once more.");
  say("a", "assistant", "Done.");
  await turnWith(page, "Done.").waitFor({ timeout: 10_000 });
  assert.equal(await turnWith(page, "Reading the layout.").isVisible(), true);
  assert.equal(await turnWith(page, "Checking once more.").isVisible(), false);
  assert.equal(await page.getByRole("button", { name: /1 tool · 1 note/u }).count(), 1);
  // Opened again, the line closes: its notes fold away.
  await line.click();
  await page.waitForFunction(() => ![...document.querySelectorAll(".turn")].some((turn) => turn.textContent.includes("Reading the layout.")));
});

check("a finished turn reads Worked 6m · 41 tools · 8 notes, closed; open, it lists notes and tool lines in order", async (page) => {
  reset([session("a")]);
  const start = Date.now() - 7 * 60_000;
  say("a", "user", "install it so I can test", start);
  // 8 notes; 41 tool calls: two calls with no note, one note before 32 calls, seven notes with one call each.
  work("a", "", [["bash", { command: "git merge main" }], ["bash", { command: "npm test" }]], start + 1000);
  work("a", "Tests pass; building the package.", [["bash", { command: "npm install -g ./pi-agent-hub.tgz" }], ...Array.from({ length: 31 }, (_, index) => ["read", { path: `/repo/src/f${index}.ts` }])], start + 2000);
  for (let index = 0; index < 7; index += 1) work("a", `Note ${index + 2}`, [["edit", { path: `/repo/web/e${index}.js`, oldText: "SECRET-OLD" }]], start + 3000 + index);
  say("a", "assistant", "To test: press q in the dashboard.", start + 6 * 60_000 + 30_000);
  await openChat(page);
  const line = page.locator(".turn-head").first();
  await line.waitFor();
  assert.equal((await line.textContent()).trim(), "Worked 6m · 41 tools · 8 notes");
  assert.equal(await line.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".tool-run").count(), 0, "closed by default");
  await line.click();
  await page.locator(".tool-run").first().waitFor();
  // Time order: two calls with no note before them, the note, its calls; capped at twelve lines.
  const shown = await page.evaluate(() => [...document.querySelectorAll(".tool-run li, .turn.interim .turn-body")].map((el) => el.textContent.replace(/\s+/gu, " ").trim()));
  assert.deepEqual(shown.slice(0, 5), ["bashgit merge main", "bashnpm test", "Tests pass; building the package.", "bashnpm install -g ./pi-agent-hub.tgz", "readsrc/f0.ts"].map((line) => line.startsWith("bash") ? `${line}${nerd.ready}` : line));
  assert.equal(shown.length, 12);
  assert.equal(JSON.stringify(shown).includes("SECRET"), false);
  const tool = await page.locator(".tool-name").first().evaluate((el) => getComputedStyle(el).fontFamily);
  assert.match(tool, /mono|Menlo/iu);
  // `N more ›` reveals every other call, also those past thirty after one note.
  await page.getByRole("button", { name: "37 more ›" }).click();
  await page.locator(".tool-detail", { hasText: "src/f30.ts" }).waitFor();
  assert.equal(await page.locator(".tool-more").count(), 0);
  assert.equal(await page.getByRole("button", { name: /more ›$/u }).count(), 0);
  await turnWith(page, "Note 8").waitFor();
});

// ---- web-next-009: an opened turn as a timeline, and its calls ----

const EDIT_DIFF = " 40 export function fork(id: string) {\n-41   const row = rows.find((each) => each.id === id);\n+41   const row = findRow(id);\n+42   if (!row) throw new Error(`No session ${id}`);\n 43   return copy(row);\n 44 }\n    ...";
const TEST_LOG = [...Array.from({ length: 60 }, (_, index) => `ok ${index + 1} - fork keeps its original, case ${index + 1}`), "not ok 61 - fork names a missing session", "  expected: Error: No session x", "  actual: undefined", "", "Command exited with code 1"].join("\n");
/** A finished turn with one call of each kind. */
function timeline(id, at = Date.now() - 6 * 60_000) {
  say(id, "user", "Make fork refuse a missing session", at);
  work(id, "I'll check the two entry points.", [["read", { path: "/repo/src/web/server.ts" }, { text: Array.from({ length: 80 }, (_, index) => `const line${index + 1} = ${index};`).join("\n") }],
    ["read", { path: "/repo/src/app/fork.ts", offset: 40, limit: 3 }, { text: "export function fork(id: string) {\n  return copy(row);\n}\n\n[12 more lines in file. Use offset=43 to continue.]" }]], at + 1000);
  work(id, "", [["bash", { command: "npm run typecheck" }, { text: "> tsc --noEmit", seconds: 4 }]], at + 5000);
  work(id, "The types pass. One test still fails.", [["edit", { path: "/repo/src/app/fork.ts", edits: [] }, { text: "ok", details: { diff: EDIT_DIFF } }]], at + 130_000);
  work(id, "", [["bash", { command: "cd /repo && npm test -- fork\nnpm run lint" }, { text: TEST_LOG, failed: true, seconds: 69 }]], at + 140_000);
  work(id, "", [["web_search", { query: "node test reporter options", limit: 5 }, { content: [{ type: "text", text: "Three reporters: spec, tap, dot." }, { type: "image", mimeType: "image/png", data: "A".repeat(4000) }] }],
    ["write", { path: "/repo/test/fork.test.ts", content: "import test from \"node:test\";\n\ntest(\"fork\", () => {});\n" }, { text: "ok" }]], at + 230_000);
  say(id, "assistant", "Fork now **refuses a missing session** and says which one.\n\nThe new test covers it.", at + 300_000);
}
const callOf = (page, text) => page.locator(".call", { has: page.locator(".tool-detail", { hasText: text }) });
const topOf = (locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top));

check("timeline: an opened turn lists notes with their calls, results and times; nothing is read before a call opens", async (page) => {
  reset([session("a")]);
  timeline("a");
  await openChat(page);
  await page.locator(".turn-head").click();
  await page.locator(".call").first().waitFor();
  const parts = await page.evaluate(() => [...document.querySelectorAll(".transcript > .turn.interim .turn-body, .call-head")].map((el) => el.matches(".call-head")
    ? [...el.querySelectorAll(".tool-name, .tool-detail, .call-result")].map((part) => part.textContent.trim()).join(" | ") : el.textContent.trim()));
  assert.deepEqual(parts, ["I'll check the two entry points.", "read | src/web/server.ts | ", "read | src/app/fork.ts | ", `bash | npm run typecheck | ${nerd.ready}4s`,
    "The types pass. One test still fails.", "edit | src/app/fork.ts | +2 −1", `bash | npm test -- fork | ${nerd.error}Failed 1m 9s`, "search | node test reporter options | ", "write | test/fork.test.ts | "]);
  // A failure is a word and a sign as well as the fault tone, and its button says so.
  assert.equal(await page.getByRole("button", { name: /bash.*npm test -- fork.*Failed 1m 9s/u }).getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".note-at").count(), 2, "each note in a new minute shows its time");
  const sizes = await page.evaluate(() => [".turn.interim .turn-body", ".turn.is-assistant:not(.interim) .turn-body"].map((name) => parseFloat(getComputedStyle(document.querySelector(name)).fontSize)));
  assert.ok(sizes[0] < sizes[1], "a note is smaller than the answer");
  assert.deepEqual(world.tools, []);
  assert.equal(JSON.stringify(world.reads).includes("fork keeps its original"), false, "the list carries no output");
});

check("timeline: a command, an edit, a read, a write and another tool open in place, each in its own form", async (page) => {
  reset([session("a")]);
  timeline("a");
  await openChat(page);
  await page.locator(".turn-head").click();
  const openCall = async (text) => { const row = callOf(page, text); await row.locator(".call-head").click(); await row.locator(".call-part").first().waitFor(); return row; };
  const bash = await openCall("npm test -- fork");
  assert.deepEqual(await bash.locator(".call-bar .label").allTextContents(), ["Command · 2 lines", "Output · 65 lines"]);
  assert.match(await bash.locator(".call-text").first().textContent(), /^cd \/repo && npm test -- fork\nnpm run lint$/u);
  // The long output scrolls in its own box; Show all gives it its height without moving its key.
  const output = bash.locator(".call-text").nth(1);
  assert.equal(await output.evaluate((el) => el.scrollHeight > el.clientHeight), true);
  const all = bash.getByRole("button", { name: "Show all of Output" });
  // Clear of the header and the reply box, so the press itself scrolls nothing.
  await all.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(50);
  assert.ok(await output.evaluate((el) => el.scrollTop > 0), "a failed command opens at the end of its output");
  const was = await topOf(all);
  await all.click();
  assert.equal(await output.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), true);
  assert.ok(Math.abs(await topOf(bash.getByRole("button", { name: "Show less of Output" })) - was) <= 1);
  assert.equal(await bash.getByRole("button", { name: /of Command/u }).count(), 0, "a short text has no Show all");
  const edit = callOf(page, "src/app/fork.ts").nth(1);
  await edit.locator(".call-head").click();
  await edit.locator(".diff-line").first().waitFor();
  assert.deepEqual(await edit.locator(".diff-line.diff-add").evaluateAll((all) => all.map((line) => line.textContent.trim())), ["41+  const row = findRow(id);", "42+  if (!row) throw new Error(`No session ${id}`);"]);
  assert.equal(await edit.locator(".diff-line.diff-del").count(), 1);
  assert.equal(await (await openCall("src/web/server.ts")).locator(".label").textContent(), "Lines 1–80");
  assert.equal(await (await openCall("test/fork.test.ts")).locator(".label").textContent(), "Written · 3 lines");
  const search = await openCall("node test reporter");
  assert.deepEqual(await search.locator(".call-text").allTextContents(), ["query: node test reporter options\nlimit: 5", "Three reporters: spec, tap, dot."]);
  assert.equal(await search.locator(".call-note").textContent(), "Picture · 3 KB");
  assert.equal(await search.locator("img, canvas").count(), 0);
  assert.equal(await page.locator(".call.open").count(), 5, "several calls stay open");
  assert.equal(world.tools.length, 5, "one read per opened call");
  assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("fork keeps")), false);
});

for (const [where, viewport] of [["a phone", VIEWPORT], ["a desktop", { width: 1440, height: 900 }]]) check(`timeline on ${where}: opening, closing and live calls never move the line the reader is at`, async (page) => withPage(page, { viewport }, async (p) => {
  reset([session("a", { status: "running" })]);
  fill("a", 10);
  timeline("a");
  say("a", "user", "Again");
  work("a", "Looking once more.", Array.from({ length: 6 }, (_, index) => ["bash", { command: `step ${index}` }, { text: TEST_LOG }]));
  const live = work("a", "", [["bash", { command: "slow test" }, null]]);
  await openChat(p);
  await p.locator(".turn-head").last().click();
  const running = callOf(p, "slow test");
  await running.waitFor();
  assert.match(await running.textContent(), /Running/u);
  // At the end of the page: the pressed line stays, open and closed again, though the page gets shorter.
  for (const text of ["step 3", "slow test", "step 5"]) {
    const head = callOf(p, text).locator(".call-head");
    await head.scrollIntoViewIfNeeded();
    const was = await topOf(head);
    await head.click();
    await callOf(p, text).locator(".call-part, .call-note:not([role])").first().waitFor();
    assert.ok(Math.abs(await topOf(head) - was) <= 1, `${text} opened`);
  }
  assert.match(await running.textContent(), /Still running/u);
  const read = callOf(p, "step 5").locator(".call-text");
  await read.evaluate((el) => { el.scrollTop = 200; const range = document.createRange(); range.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(range); el.hubMark = true; });
  const chosen = await p.evaluate(() => getSelection().toString().length);
  const head = callOf(p, "step 5").locator(".call-head");
  const was = await topOf(head);
  // The running call ends and new ones join: the open call keeps its element, scroll and selection, and the page its place.
  ended("a", live.message.content[0].id, "bash", { text: "slow test passed", seconds: 30 });
  for (let index = 0; index < 5; index += 1) work("a", "", [["bash", { command: `later ${index}` }]]);
  await callOf(p, "later 4").waitFor({ state: "attached" });
  await running.getByText("slow test passed").waitFor({ state: "attached" });
  assert.deepEqual(await read.evaluate((el) => [el.hubMark, el.scrollTop]), [true, 200]);
  assert.equal(await p.evaluate(() => getSelection().toString().length), chosen);
  assert.ok(Math.abs(await topOf(head) - was) <= 1, "live calls");
  assert.equal(await p.locator(".pill").textContent(), "New messages ↓");
  for (const text of ["step 5", "step 3"]) {
    const line = callOf(p, text).locator(".call-head");
    await line.scrollIntoViewIfNeeded();
    const before = await topOf(line);
    await line.click();
    await p.waitForTimeout(100);
    assert.ok(Math.abs(await topOf(line) - before) <= 1, `${text} closed`);
    assert.equal(await callOf(p, text).locator(".call-body").count(), 0);
  }
}));

check("timeline: Open all and Close all keep their key in place; a hundred calls open quickly and are read as they come near", async (page) => {
  reset([session("a")]);
  say("a", "user", "Go");
  work("a", "Many steps.", Array.from({ length: 100 }, (_, index) => ["bash", { command: `step ${index}` }, { text: TEST_LOG }]));
  say("a", "assistant", "Done.");
  await openChat(page);
  const key = page.locator(".turn-all");
  assert.equal(await key.count(), 0, "a closed turn stays one quiet line");
  await page.locator(".turn-head").click();
  await key.scrollIntoViewIfNeeded();
  const was = await topOf(key);
  const took = await page.evaluate(() => { const start = performance.now(); document.querySelector(".turn-all").click(); document.body.getBoundingClientRect(); return performance.now() - start; });
  assert.ok(took < 500, `opened in ${took} ms`);
  assert.equal(await page.locator(".call.open").count(), 100);
  assert.ok(Math.abs(await topOf(key) - was) <= 1);
  await page.locator(".call-part").first().waitFor();
  await page.waitForTimeout(500);
  assert.ok(world.tools.length < 40, `only calls near the screen are read: ${world.tools.length}`);
  assert.equal(await key.textContent(), "Close all");
  await key.click();
  assert.equal(await page.locator(".call.open").count(), 0);
  assert.ok(Math.abs(await topOf(key) - was) <= 1);
  assert.equal(await page.evaluate(() => document.activeElement.className), "link-btn turn-all");
});

check("timeline: a failed read says so with Retry, an older bridge has no open key, and a helper's calls open too", async (page) => {
  reset([session("a")]);
  timeline("a");
  world.toolError = "Session interaction timed out";
  await openChat(page);
  await page.locator(".turn-head").click();
  const row = callOf(page, "npm run typecheck");
  await row.locator(".call-head").click();
  await row.getByText("Could not load this call").waitFor();
  world.toolError = undefined;
  await row.getByRole("button", { name: "Retry" }).click();
  await row.getByText("> tsc --noEmit").waitFor();
  // The session moved to another branch: what was open belongs to the one it left.
  world.branchId = "other";
  world.branches.set("a", []);
  timeline("a");
  await page.waitForFunction(() => !document.querySelector(".call.open"));
  // An extension that cannot open a call names none.
  reset([session("a"), session("kid", { kind: "subagent", parentId: "a", status: "running", piSessionId: undefined, interaction: undefined })]);
  timeline("a");
  world.oldTools = true;
  await page.reload();
  await page.locator(".turn-head").click();
  await page.locator(".call").first().waitFor();
  assert.equal(await page.locator("button.call-head, .turn-all").count(), 0);
  world.oldTools = false;
  world.bridges.set("kid", "inst-kid");
  timeline("kid");
  await page.goto(`${base}/#/s/a/a/kid`);
  await page.locator(".turn-head").first().click();
  await callOf(page, "npm run typecheck").locator(".call-head").click();
  await page.getByText("> tsc --noEmit").waitFor();
  assert.match(world.tools.at(-1), /^kid:/u);
});

check("timeline: a branch that shares the turn, an answer that arrives while following, and the end of a turn keep calls working", async (page) => {
  reset([session("a", { status: "running" })]);
  fill("a", 10);
  say("a", "user", "Go");
  work("a", "Testing.", [["bash", { command: "first test" }, { text: TEST_LOG }]]);
  const slow = work("a", "", [["bash", { command: "slow test" }, null]]);
  await openChat(page);
  await page.locator(".turn-head").last().click();
  const press = async (text) => { const head = callOf(page, text).locator(".call-head"); await head.scrollIntoViewIfNeeded(); await head.click(); };
  await press("slow test");
  await callOf(page, "slow test").getByText("Still running").waitFor();
  await press("first test");
  const box = callOf(page, "first test").locator(".call-text");
  await callOf(page, "first test").getByRole("button", { name: "Show all of Output" }).click();
  await box.evaluate((el) => { el.hubMark = true; });
  // Back at the end, the running command's result arrives: the page still follows.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(150);
  ended("a", slow.message.content[0].id, "bash", { text: TEST_LOG });
  await callOf(page, "slow test").getByText("not ok 61").waitFor();
  work("a", "", [["bash", { command: "one more" }]]);
  await callOf(page, "one more").waitFor();
  await page.waitForTimeout(150);
  assert.ok(await fromEnd(page) <= 2, "still following");
  assert.equal(await page.locator(".pill").count(), 0);
  // The turn ends: the open box is the same one, still at its whole height.
  change(() => { world.sessions = [session("a")]; say("a", "assistant", "All done."); });
  await turnWith(page, "All done.").waitFor();
  assert.deepEqual(await box.evaluate((el) => [el.hubMark, el.classList.contains("whole")]), [true, true]);
  // Another branch with the same turn: its calls are closed, and open again when pressed.
  world.branchId = "other";
  await page.waitForFunction(() => !document.querySelector(".call.open"));
  await callOf(page, "first test").locator(".call-head").evaluate((el) => el.click());
  await callOf(page, "first test").locator(".call-part").first().waitFor();
});

for (const [where, viewport] of [["a phone", VIEWPORT], ["a desktop", { width: 1440, height: 900 }]]) check(`timeline on ${where}: Earlier messages inside a run of hundreds of calls keeps the open call, its scroll and every shown line`, async (page) => withPage(page, { viewport }, async (p) => {
  reset([session("a")]);
  say("a", "user", "Go");
  for (let index = 0; index < 700; index += 1) work("a", "", [["bash", { command: `step ${index}` }, { text: TEST_LOG }]]);
  say("a", "assistant", "Done.");
  await openChat(p);
  await p.locator(".turn-head").click();
  await p.locator(".more-lines").click();
  const shown = await p.locator(".call").count();
  const row = p.locator(".call").nth(3);
  const name = await row.locator(".tool-detail").textContent();
  await row.locator(".call-head").click();
  await row.locator(".call-text").waitFor();
  const box = callOf(p, new RegExp(`^${name}$`, "u")).locator(".call-text");
  await box.evaluate((el) => { el.scrollTop = 150; });
  await p.evaluate(() => window.scrollTo(0, 0));
  const was = await topOf(box);
  await p.locator(".earlier").click();
  await p.waitForFunction((count) => document.querySelectorAll(".call").length > count, shown);
  assert.ok(Math.abs(await topOf(box) - was) <= 1, `moved from ${was} to ${await topOf(box)}`);
  assert.equal(await box.evaluate((el) => el.scrollTop), 150);
  assert.equal(await p.locator(".call").count(), 700, "the lines shown before are still shown");
}));

check("timeline: output with markup, long lines and binary text stays text inside its box; the keyboard keeps its key while a turn runs", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "user", "Go");
  work("a", "Look.", [["bash", { command: "cat odd" }, { text: `<img src=x onerror="document.title='broken'"><b>bold</b>\n${"x".repeat(150_000)}\n\x1b[31mred\x1b[0m \x1b(B\0\x01\ufffd end` }], ["bash", { command: "true" }, { text: "" }]]);
  await openChat(page);
  await page.locator(".turn-head").click();
  await callOf(page, "cat odd").locator(".call-head").click();
  const box = callOf(page, "cat odd").locator(".call-text");
  await box.waitFor();
  const seen = await box.evaluate((el) => ({ text: el.textContent, elements: el.querySelectorAll("*:not(.call-gap)").length, sideways: el.scrollWidth > el.clientWidth + 1, stop: el.tabIndex }));
  assert.ok(seen.text.startsWith("<img src=x onerror") && seen.text.endsWith("red \ufffd end"), seen.text.slice(-40));
  assert.deepEqual([seen.elements, seen.sideways, seen.stop], [0, false, 0]);
  assert.match(await box.locator(".call-gap").textContent(), /KB left out$/u);
  await callOf(page, "true").locator(".call-head").click();
  await callOf(page, "true").getByText("No output").waitFor();
  assert.equal(await page.locator(".transcript [role=region]").count(), 0, "opened calls add no landmarks");
  for (const key of [".turn-all", ".turn-head"]) {
    await page.locator(key).focus();
    const count = await page.locator(".call").count();
    work("a", "", [["bash", { command: `next ${count}` }]]);
    await page.waitForFunction((n) => document.querySelectorAll(".call").length > n, count);
    assert.equal(await page.evaluate((name) => document.activeElement.matches(name), key), true, key);
  }
});

check("timeline: with enlarged text nothing is cut off sideways, keys keep 44px on touch, and the keyboard opens a call", async (page) => {
  reset([session("a")]);
  timeline("a");
  for (const width of [390, 820, 1440]) await withPage(page, { viewport: { width, height: 900 }, hasTouch: width < 1000, isMobile: width < 1000 }, async (p) => {
    await open(p, "/#/s/a");
    await p.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    await p.locator(".turn-head").click();
    const head = callOf(p, "npm test -- fork").locator(".call-head");
    await head.focus();
    await p.keyboard.press("Enter");
    await callOf(p, "npm test -- fork").locator(".call-part").first().waitFor();
    assert.equal(await head.evaluate((el) => el === document.activeElement), true, "focus stays on the call");
    const wide = await p.evaluate(() => [...document.querySelectorAll(".transcript :is(.call-head, .call-bar, .call-text, .call-result, .turn-row, .turn-all)")].filter((el) => { const box = el.getBoundingClientRect(); return box.right > innerWidth || el.matches(".call-text") && el.scrollWidth > el.clientWidth + 1; }).map((el) => el.className));
    assert.deepEqual(wide, [], `at ${width}`);
    if (width < 1000) for (const height of await p.locator(".call-head, .call-bar .link-btn:not([hidden]), .turn-all").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))) assert.ok(height >= 44, `${height} at ${width}`);
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `timeline-large-${width}.png`) });
  });
});

check("timeline screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const show = {
    closed: async () => {},
    open: async (p) => { await p.locator(".turn-head").first().click(); },
    calls: async (p) => { await p.locator(".turn-head").first().click(); for (const text of ["npm run typecheck", "npm test -- fork"]) { await callOf(p, text).locator(".call-head").click(); await callOf(p, text).locator(".call-part").first().waitFor(); }
      const edit = callOf(p, "src/app/fork.ts").nth(1); await edit.locator(".call-head").click(); await edit.locator(".diff-line").first().waitFor(); },
    all: async (p) => { await p.locator(".turn-head").first().click(); await p.locator(".turn-all").click(); await p.waitForTimeout(600); },
  };
  for (const [name, run] of Object.entries(show)) for (const theme of ["latte", "mocha"]) for (const width of [390, 820, 1440]) {
    reset([session("a", { title: "Fork checks" })]);
    timeline("a");
    // THEMES: a folder with the Catppuccin theme files; without it the page keeps its own palette.
    if (process.env.THEMES) world.theme = webThemeSheet({ fixed: webTheme(JSON.parse(readFileSync(join(process.env.THEMES, `catppuccin-${theme}.json`), "utf8"))) });
    await shoot(page, { viewport: { width, height: width === 390 ? 1500 : 1300 }, hasTouch: width < 1000, colorScheme: theme === "latte" ? "light" : "dark" }, "/#/s/a", async (p) => { await p.locator(".turn-head").first().waitFor(); await run(p); await p.evaluate(() => window.scrollTo(0, 0)); }, `timeline-${name}-${width}-${theme}.png`);
  }
});

check("an older bridge shows the turn line without a tool count; a turn without notes or tools has none", async (page) => {
  reset([session("a")]);
  world.oldBridge = true;
  const start = Date.now() - 7 * 60_000;
  say("a", "user", "go", start);
  for (let index = 0; index < 8; index += 1) work("a", `Note ${index + 1}`, [["bash", { command: "ls" }]], start + 1000 + index);
  say("a", "assistant", "Done.", start + 6 * 60_000 + 10_000);
  say("a", "user", "and this?");
  say("a", "assistant", "Yes.");
  await openChat(page);
  await turnWith(page, "Yes.").waitFor();
  assert.deepEqual((await page.locator(".turn-head").allTextContents()).map((text) => text.trim()), ["Worked 6m · 8 notes"]);
});

check("a running turn shows its line in running form with the newest note under it", async (page) => {
  reset([session("a", { status: "running", activity: { current: { tool: "bash", detail: "npm test", at: 1 }, calls: 13 } })]);
  say("a", "user", "go");
  work("a", "First look.", [["read", { path: "/repo/a.ts" }]]);
  work("a", "Now testing.", [["bash", { command: "npm test" }]]);
  await openChat(page);
  const running = page.locator(".turn-line.running");
  await running.waitFor();
  assert.match(await running.locator(".activity-count").textContent(), /^Working( \d+s)? · 13 tools$/u);
  assert.equal(await running.locator(".dots").count(), 1);
  assert.equal(await turnWith(page, "Now testing.").isVisible(), true);
  assert.equal(await turnWith(page, "First look.").isVisible(), false);
  assert.equal(await page.locator(".turn-line").count(), 1, "one line, not a line and a separate activity row");
  // Opened while it runs, a long list starts at its newest lines, and the older ones are one key away.
  for (let index = 0; index < 14; index += 1) work("a", "", [["read", { path: `/repo/f${index}.ts` }]]);
  work("a", "Newest thought.", [["bash", { command: "npm test" }]]);
  await turnWith(page, "Newest thought.").waitFor();
  await running.locator(".turn-head").click();
  const earlier = page.getByRole("button", { name: "8 earlier ›", exact: true });
  await earlier.waitFor();
  assert.equal(await turnWith(page, "Newest thought.").count(), 1);
  assert.equal(await turnWith(page, "Newest thought.").isVisible(), true);
  assert.equal(await turnWith(page, "First look.").count(), 0);
  // A later call joins the end; none is hidden behind a cap, and the lines on screen stay.
  for (let index = 0; index < 14; index += 1) work("a", "", [["read", { path: `/repo/late${index}.ts` }]]);
  await page.locator(".tool-detail", { hasText: "late13.ts" }).waitFor();
  assert.equal(await page.locator(".tool-detail", { hasText: "late0.ts" }).count(), 1);
  await earlier.click();
  await turnWith(page, "First look.").waitFor();
  assert.equal(await page.getByRole("button", { name: /(earlier|more) ›$/u }).count(), 0);
  // The list stays as it was opened when the turn ends.
  change(() => { world.sessions = [session("a", { status: "waiting" })]; });
  await page.locator(".turn-sum").waitFor();
  assert.equal(await page.locator(".tool-detail", { hasText: "late13.ts" }).count(), 1);
});

/** Where a running turn sits: whether `tag` is on screen between the band and the dock, and the turn line's place. */
const liveView = (page, tag) => page.evaluate((text) => {
  // The summary sticks directly under the session header, independent of the list's tabs.
  const band = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
  const dock = document.querySelector(".dock").getBoundingClientRect().top;
  const seen = (el) => { const box = el?.getBoundingClientRect(); return Boolean(box) && box.top >= band - 1 && box.top < dock && box.bottom > band; };
  const hit = [...document.querySelectorAll(".transcript > .turn, .tool-run li")].filter((el) => el.textContent.includes(text)).at(-1);
  const head = document.querySelector(".turn-line.running .turn-head");
  return { seen: seen(hit), whole: seen(hit) && hit.getBoundingClientRect().bottom <= dock + 1, headSeen: seen(head),
    head: Math.round(head.getBoundingClientRect().top), pill: document.querySelector(".pill")?.textContent, y: Math.round(window.scrollY) };
}, tag);
const paragraphs = (tag, count) => Array.from({ length: count }, (_, index) => `${tag} line ${index + 1}`).join("\n\n");
/** A running turn under a page of history, open at its end. */
async function openRunning(page, count = 1) {
  reset([session("a", { status: "running" })]);
  fill("a", 30);
  say("a", "user", "Do the work");
  for (let index = 0; index < count; index += 1) work("a", `Start ${index}`);
  await openChat(page);
  await page.waitForTimeout(300);
}
/** A note arrives with its calls; wait until the page holds it and its scroll has settled. */
async function arrive(page, tag, count, calls) {
  work("a", count ? paragraphs(tag, count) : "", calls);
  await page.locator(count ? ".transcript > .turn" : ".tool-run li", { hasText: count ? `${tag} line 1` : tag }).first().waitFor({ state: "attached", timeout: 4_000 });
  await page.waitForTimeout(200);
}

// ---- live text: the message as it is written ----

/** The agent has written `text` so far, after thoughts that must never show; one message for as long as `at` is the same. */
function writes(text, at = 1, calls = []) {
  world.writing.set("a", { role: "assistant", timestamp: at, content: [{ type: "thinking", thinking: "SECRET thought" }, { type: "text", text }, ...calls] });
}
/** Pi records the message, with its tool calls or as the answer. The row says the turn ended `lag` later. */
function records(text, at = 1, calls = undefined) {
  const entry = calls ? work("a", text, calls) : say("a", "assistant", text);
  entry.message.timestamp = at;
  if (!calls) change(() => { world.sessions = [session("a", { status: "waiting" })]; });
  return entry;
}
/** Every frame from now on: where the message's first line is, how much of it shows and how often, and where the page is. */
const record = (page, tag) => page.evaluate((word) => {
  window.frames = [];
  const step = () => {
    const bodies = [...document.querySelectorAll(".transcript .turn-body")].filter((el) => el.textContent.includes(`${word} line 1`));
    const box = bodies[0]?.getBoundingClientRect();
    const band = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
    window.frames.push({ count: bodies.length, words: bodies[0]?.textContent.length ?? 0, top: box && Math.round(box.top), bottom: box && Math.round(box.bottom), y: Math.round(window.scrollY),
      band: Math.round(band), dock: Math.round(document.querySelector(".dock").getBoundingClientRect().top), end: Math.round(document.documentElement.scrollHeight - innerHeight - scrollY),
      live: Boolean(document.querySelector(".writing")), pill: document.querySelector(".pill")?.textContent, secret: document.body.textContent.includes("SECRET") });
    window.recording = requestAnimationFrame(step);
  };
  step();
}, tag);
const recorded = async (page) => { await page.waitForTimeout(250); return page.evaluate(() => { cancelAnimationFrame(window.recording); return window.frames; }); };
/** From its first frame the message is on the page once and never loses text. */
function steady(frames) {
  const from = frames.findIndex((frame) => frame.count);
  assert.ok(from >= 0, "the message showed");
  const seen = frames.slice(from);
  assert.deepEqual([...new Set(seen.map((frame) => frame.count))], [1], "on the page exactly once in every frame");
  seen.forEach((frame, index) => { if (index) assert.ok(frame.words >= seen[index - 1].words, `frame ${index} lost text: ${seen[index - 1].words} to ${frame.words}`); });
  assert.equal(frames.some((frame) => frame.secret), false, "no thoughts");
  return seen;
}
const turnBody = (page, tag) => page.locator(".transcript .turn-body", { hasText: `${tag} line 1` });
const cursorGone = (page) => page.waitForFunction(() => !document.querySelector(".writing"), undefined, { timeout: 4_000 });
const LIVE_SIZES = [["short", 2], ["long", 12], ["very long", 60]];

for (const where of ["a phone", "a desktop"]) {
  const sized = (page, fn) => withPage(page, { viewport: where === "a phone" ? VIEWPORT : WIDE }, fn);
  for (const [size, count] of LIVE_SIZES) for (const ends of ["the answer", "a note before a tool call"]) for (const history of ["after notes", "as the first words"]) {
    check(`live text on ${where}: a ${size} message, ${history}, becomes ${ends} in place`, async (page) => sized(page, async (p) => {
      reset([session("a", { status: "running" })]);
      fill("a", 30);
      say("a", "user", "Do the work");
      if (history === "after notes") work("a", "Looking first.");
      await openChat(p);
      await p.waitForTimeout(300);
      await record(p, "Live");
      const steps = [1, Math.ceil(count / 3), Math.ceil(count * 2 / 3), count];
      for (const lines of steps) {
        writes(paragraphs("Live", lines));
        await p.locator(".turn-body", { hasText: `Live line ${lines}` }).first().waitFor({ state: "attached", timeout: 4_000 });
      }
      await p.waitForTimeout(100);
      const before = (await p.evaluate(() => window.frames.at(-1)));
      assert.equal(before.live, true, "the cursor");
      records(paragraphs("Live", count), 1, ends === "the answer" ? undefined : [["bash", { command: "npm test" }, null]]);
      await cursorGone(p);
      const frames = steady(await recorded(p));
      const after = frames.at(-1);
      const from = frames.findIndex((frame) => !frame.live);
      // The recorded message takes the place of the live one: its first line does not move, in any frame.
      for (const frame of frames.slice(from)) assert.ok(Math.abs(frame.top - before.top) <= 1, `the first line moved from ${before.top} to ${frame.top}`);
      assert.ok(after.top >= after.band - 1, "its first line is on screen");
      if (size === "very long") assert.deepEqual([before.pill, after.pill, before.end > 0], ["New messages ↓", ends === "the answer" ? "New messages ↓" : after.pill, true]);
      else assert.ok(after.bottom <= after.dock + 1, "the whole message is on screen");
      // While it grew the page only ever moved toward the end, and stopped once the first line reached the header.
      const growing = frames.slice(0, from);
      growing.forEach((frame, index) => { if (index) assert.ok(frame.y >= growing[index - 1].y - 1, `the page jumped back from ${growing[index - 1].y} to ${frame.y}`); assert.ok(frame.top >= frame.band - 1, "the first line never left the screen"); });
    }));
  }

  check(`live text on ${where}: a reader who scrolled away is never moved`, async (page) => sized(page, async (p) => {
    await openRunning(p);
    await p.evaluate(() => window.scrollBy(0, -700));
    await p.waitForTimeout(150);
    await record(p, "Live");
    for (const lines of [1, 5, 30]) { writes(paragraphs("Live", lines)); await turnBody(p, "Live").filter({ hasText: `Live line ${lines}` }).waitFor({ state: "attached", timeout: 4_000 }); }
    records(paragraphs("Live", 30));
    await cursorGone(p);
    const frames = steady(await recorded(p));
    assert.deepEqual([...new Set(frames.map((frame) => frame.y))].length, 1, "the page stayed still");
    assert.equal(frames.at(-1).pill, "New messages ↓");
  }));

  check(`live text on ${where}: a reader inside the message being written keeps their line, also when it is recorded`, async (page) => sized(page, async (p) => {
    await openRunning(p);
    writes(paragraphs("Live", 60));
    await turnBody(p, "Live").waitFor({ timeout: 4_000 });
    await p.evaluate(() => window.scrollBy(0, 500));
    await p.waitForTimeout(150);
    await record(p, "Live");
    writes(paragraphs("Live", 70));
    await turnBody(p, "Live").filter({ hasText: "Live line 70" }).waitFor({ timeout: 4_000 });
    records(paragraphs("Live", 70));
    await cursorGone(p);
    const frames = steady(await recorded(p));
    for (const frame of frames) assert.ok(Math.abs(frame.top - frames[0].top) <= 1, `the words moved from ${frames[0].top} to ${frame.top}`);
  }));
}

// `SHOTS=<dir> node scripts/web-check.mjs "live text screenshots"`: while it is written and just after, and the overview.
check("live text screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const text = "The writers now use one model. I checked **both paths**:\n\n- `config/models.py` holds the name\n- `post_writer.py` reads it once per run\n\n| Writer | Model |\n| --- | --- |\n| Posts | Astra |\n\nNext I will run the tests, and then look at why the ";
  for (const theme of ["latte", "mocha"]) for (const width of [390, 820, 1440]) for (const state of ["writing", "recorded", "overview"]) {
    reset([session("a", { title: "Post writers", status: "running", activity: { calls: 4 } })]);
    if (process.env.THEMES) world.theme = webThemeSheet({ fixed: webTheme(JSON.parse(readFileSync(join(process.env.THEMES, `catppuccin-${theme}.json`), "utf8"))) });
    say("a", "user", "Move the writers to the new model");
    work("a", "Looking at the config first.", [["read", { path: "/repo/config/models.py" }]]);
    writes(text);
    if (state === "recorded") records(text);
    await shoot(page, { viewport: { width, height: 844 }, hasTouch: width < 1000, colorScheme: theme === "latte" ? "light" : "dark" }, state === "overview" ? "/#/preview/a" : "/#/s/a", async (p) => { await p.locator(".md", { hasText: "Next I will run" }).waitFor(); }, `live-${state}-${theme}-${width}.png`);
  }
});

for (const reader of ["inside it", "at its first line"]) check(`live text: an answer recorded together with a queued message leaves a reader ${reader} in place`, async (page) => {
  reset([session("a", { status: "running" })]);
  fill("a", 30);
  say("a", "user", "Do the work");
  await openChat(page);
  await page.waitForTimeout(300);
  writes(paragraphs("Live", 60));
  await turnBody(page, "Live").waitFor({ timeout: 4_000 });
  if (reader === "inside it") await page.evaluate(() => window.scrollBy(0, 500));
  await page.waitForTimeout(200);
  await record(page, "Live");
  // One read brings both.
  say("a", "assistant", paragraphs("Live", 60)).message.timestamp = 1;
  say("a", "user", "The queued message");
  await turnWith(page, "The queued message").waitFor({ state: "attached", timeout: 4_000 });
  const frames = steady(await recorded(page));
  for (const frame of frames) assert.ok(Math.abs(frame.top - frames[0].top) <= 1, `the words moved from ${frames[0].top} to ${frame.top}`);
  assert.equal(frames.at(-1).pill, "New messages ↓");
});

for (const where of ["a phone", "a desktop"]) check(`live text on ${where}: a helper's page shows it below the overview, records it in place, and drops it when the helper ends`, async (page) => withPage(page, { viewport: where === "a phone" ? VIEWPORT : WIDE }, async (p) => {
  const kid = (overrides) => session("kid", { kind: "subagent", parentId: "a", agentName: "scout", taskPreview: "Look around", status: "running", piSessionId: undefined, interaction: undefined, ...overrides });
  reset([session("a", { status: "running" }), kid()]);
  world.bridges.set("kid", "inst-kid");
  fill("kid", 30);
  say("kid", "user", "Look around");
  const kidWrites = (text, at) => world.writing.set("kid", { role: "assistant", timestamp: at, content: [{ type: "text", text }] });
  await open(p, "/#/s/a/a/kid");
  await p.locator(".overview").waitFor();
  // A helper's page opens at its overview: a reader there is not moved.
  await record(p, "Live");
  kidWrites(paragraphs("Live", 2), 1);
  await turnBody(p, "Live").waitFor({ state: "attached", timeout: 4_000 });
  await p.locator(".pill", { hasText: "New messages" }).waitFor();
  assert.equal(new Set((await recorded(p)).map((frame) => frame.y)).size, 1, "the overview stayed still");
  await p.locator(".pill").click();
  await p.waitForTimeout(300);
  await record(p, "Live");
  const { top } = await p.evaluate(() => window.frames.at(-1));
  say("kid", "assistant", paragraphs("Live", 2)).message.timestamp = 1;
  change(() => { world.sessions = [session("a", { status: "running" }), kid({ status: "waiting" })]; });
  await cursorGone(p);
  for (const frame of steady(await recorded(p))) assert.ok(Math.abs(frame.top - top) <= 1, `the words moved from ${top} to ${frame.top}`);
  // It ends while it writes: the half text and its cursor go.
  change(() => { world.sessions = [session("a", { status: "running" }), kid()]; });
  kidWrites("Half a sent", 2);
  await p.locator(".writing").waitFor({ timeout: 4_000 });
  change(() => { world.sessions = [session("a", { status: "running" }), kid({ status: "stopped", ended: { how: "stopped", at: Date.now() } })]; });
  await cursorGone(p);
  assert.equal(await turnWith(p, "Half a sent").count(), 0);
}));

for (const reader of ["at its first line", "inside it"]) check(`live text: a helper that saves its answer and ends leaves a reader ${reader} in place`, async (page) => {
  const root = mkdtempSync(join(tmpdir(), "hub-live-answer-"));
  try {
    const text = paragraphs("Live", 60);
    const kid = (overrides) => session("kid", { kind: "subagent", parentId: "a", agentName: "scout", taskPreview: "Look around", status: "running", piSessionId: undefined, interaction: undefined, ...overrides });
    reset([session("a", { status: "running" }), kid()]);
    world.bridges.set("kid", "inst-kid");
    fill("kid", 30);
    say("kid", "user", "Look around");
    await open(page, "/#/s/a/a/kid");
    await page.locator(".overview").waitFor();
    await page.locator(".pill").click();
    world.writing.set("kid", { role: "assistant", timestamp: 1, content: [{ type: "text", text }] });
    await turnBody(page, "Live").waitFor({ timeout: 4_000 });
    if (reader === "inside it") await page.evaluate(() => window.scrollBy(0, 500));
    await page.waitForTimeout(200);
    await record(page, "Live");
    const { top } = await page.evaluate(() => window.frames.at(-1));
    // The producer closes it at once: no read ever holds the recorded message, only the saved answer.
    const resultPath = join(root, "kid", "result.md");
    mkdirSync(dirname(resultPath), { recursive: true });
    writeFileSync(resultPath, text);
    const at = Date.now();
    world.bridges.delete("kid");
    change(() => { world.sessions = [session("a", { status: "running" }), kid({ status: "stopped", resultPath, lastRun: { since: at - 5_000, until: at + 1_000 }, ended: { how: "finished", at: at + 1_000 } })]; });
    await page.locator(".saved-answer", { hasText: "Final answer" }).waitFor({ timeout: 5_000 });
    const frames = steady(await recorded(page));
    for (const frame of frames) assert.ok(Math.abs(frame.top - top) <= 1, `the words moved from ${top} to ${frame.top}`);
    assert.equal(frames.at(-1).live, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("live text: a helper's overview that grows as its message is recorded does not move a reader there", async (page) => {
  const kid = (overrides) => session("kid", { kind: "subagent", parentId: "a", agentName: "scout", taskPreview: "Look around", status: "running", piSessionId: undefined, interaction: undefined, ...overrides });
  reset([session("a", { status: "running" }), kid()]);
  world.bridges.set("kid", "inst-kid");
  fill("kid", 30);
  world.writing.set("kid", { role: "assistant", timestamp: 1, content: [{ type: "text", text: "Live line 1" }] });
  await open(page, "/#/s/a/a/kid");
  await turnBody(page, "Live").waitFor({ state: "attached", timeout: 4_000 });
  await page.waitForTimeout(300);
  await record(page, "Live");
  work("kid", "Live line 1", [["bash", { command: "npm test" }, null]]).message.timestamp = 1;
  world.sessions = [session("a", { status: "running" }), kid({ activity: { current: { tool: "bash", detail: "npm test", at: 1 }, recent: [{ tool: "read", detail: "a.ts", at: 1 }], calls: 2 } })];
  await cursorGone(page);
  await page.locator(".overview", { hasText: "npm test" }).waitFor({ timeout: 4_000 });
  assert.deepEqual([...new Set((await recorded(page)).map((frame) => frame.y))], [0]);
});

check("live text: a prompt edit and an answer form keep focus, words and place while text arrives and is recorded", async (page) => {
  editable({ status: "running" });
  fill("src", 20);
  storage();
  const live = (text, at = 1) => world.writing.set("src", { role: "assistant", timestamp: at, content: [{ type: "text", text }] });
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  await editPrompt(page, "Add tests");
  await editBox(page).fill("Add tests, half typed");
  await page.waitForTimeout(300);
  await record(page, "Live");
  for (const lines of [2, 30]) { live(paragraphs("Live", lines)); await page.locator(".turn-body", { hasText: `Live line ${lines}` }).waitFor({ state: "attached", timeout: 4_000 }); }
  say("src", "assistant", paragraphs("Live", 30)).message.timestamp = 1;
  change(() => { world.sessions = [{ ...world.sessions[0], status: "waiting" }]; });
  await cursorGone(page);
  const frames = steady(await recorded(page));
  assert.equal(new Set(frames.map((frame) => frame.y)).size, 1, "the page stayed still behind the edit");
  assert.deepEqual([await editBox(page).inputValue(), await editBox(page).evaluate((el) => el === document.activeElement)], ["Add tests, half typed", true]);

  // An answer form: a typed answer survives, and the question stays where it is.
  reset([ASK("a", "Asker", { status: "running" })]);
  world.pending.set("a", [ONE_Q("a")]);
  fill("a", 20);
  await open(page, "/#/s/a");
  const typed = page.locator('.qform [data-role="typed"]');
  await typed.fill("half an answer");
  await page.waitForTimeout(300);
  await record(page, "Live");
  const form = await page.locator(".qform .question").boundingBox();
  writes(paragraphs("Live", 3));
  await turnBody(page, "Live").waitFor({ state: "attached", timeout: 4_000 });
  await page.waitForTimeout(200);
  assert.deepEqual([await typed.inputValue(), await typed.evaluate((el) => el === document.activeElement)], ["half an answer", true]);
  const now = await page.locator(".qform .question").boundingBox();
  assert.ok(Math.abs(now.y - form.y) <= 1, `the form moved from ${form.y} to ${now.y}`);
});

check("live text: an open tool call above it keeps its box, its scroll and the reader", async (page) => {
  await openRunning(page, 2);
  work("a", "Testing.", [["bash", { command: "npm run long" }, { text: Array.from({ length: 200 }, (_, index) => `out ${index}`).join("\n") }]]);
  await turnWith(page, "Testing.").waitFor({ timeout: 4_000 });
  await page.locator(".turn-head").last().click();
  await callOf(page, "npm run long").locator(".call-head").click();
  const box = callOf(page, "npm run long").locator(".call-text").last();
  await box.waitFor();
  await box.evaluate((el) => { el.scrollTop = 300; el.tag = "same"; });
  await page.waitForTimeout(300);
  await record(page, "Live");
  const top = (await box.boundingBox()).y;
  for (const lines of [2, 20]) { writes(paragraphs("Live", lines)); await turnBody(page, "Live").filter({ hasText: `Live line ${lines}` }).waitFor({ state: "attached", timeout: 4_000 }); }
  records(paragraphs("Live", 20), 1, [["bash", { command: "npm test" }, null]]);
  await cursorGone(page);
  steady(await recorded(page));
  assert.ok(Math.abs((await box.boundingBox()).y - top) <= 1, "the open call stayed under the reader");
  assert.deepEqual(await box.evaluate((el) => [el.scrollTop, el.tag]), [300, "same"]);
});

check("live text: a reader inside it keeps the words when more than a page arrives at once", async (page) => {
  await openRunning(page);
  writes(paragraphs("Live", 60));
  await turnBody(page, "Live").waitFor({ timeout: 4_000 });
  await page.evaluate(() => window.scrollBy(0, 500));
  await page.waitForTimeout(200);
  await record(page, "Live");
  // As after a locked phone: one read finds the message recorded and more than a page of later ones.
  say("a", "assistant", paragraphs("Live", 60)).message.timestamp = 1;
  for (let index = 1; index <= 24; index += 1) say("a", index % 2 ? "user" : "assistant", `Later ${index}`);
  await page.locator(".pill", { hasText: "New messages" }).waitFor({ timeout: 4_000 });
  await page.waitForTimeout(1_700);
  const frames = steady(await recorded(page));
  for (const frame of frames) assert.ok(Math.abs(frame.top - frames[0].top) <= 1, `the words moved from ${frames[0].top} to ${frame.top}`);
  await page.locator(".pill").click();
  await turnWith(page, "Later 24").waitFor({ timeout: 4_000 });
  assert.equal(await page.locator(".writing").count(), 0);
});

check("live text: Next request leaves a message being written, and coming back shows it once", async (page) => {
  reset([session("a", { title: "Writer", status: "running" }), session("r", { title: "Ready owner", status: "waiting", ...attention("ready", "rr", "Ready done") })]);
  fill("a", 20);
  writes(paragraphs("Live", 20));
  await openChat(page);
  await turnBody(page, "Live").waitFor({ timeout: 4_000 });
  await nextKey(page).click();
  await page.waitForURL(/#\/preview\/r$/u);
  await page.waitForTimeout(1_700);
  assert.equal(await page.locator(".writing").count(), 0);
  assert.equal((await page.locator("#app").textContent()).includes("Live line"), false);
  records(paragraphs("Live", 20));
  change(() => { world.sessions = [...world.sessions, session("r", { title: "Ready owner", status: "waiting", ...attention("ready", "rr", "Ready done") })]; });
  await page.evaluate(() => { location.hash = "#/s/a"; });
  await turnBody(page, "Live").waitFor({ timeout: 4_000 });
  assert.deepEqual([await turnBody(page, "Live").count(), await page.locator(".writing").count()], [1, 0]);
});

check("live text: a message that is stopped keeps only what Pi kept, and thoughts alone show nothing", async (page) => {
  await openRunning(page);
  world.writing.set("a", { role: "assistant", timestamp: 1, content: [{ type: "thinking", thinking: "SECRET thought" }] });
  await page.waitForTimeout(1_800);
  assert.equal(await page.locator(".writing").count(), 0);
  assert.equal((await page.content()).includes("SECRET"), false);
  writes("Half a sent");
  await page.locator(".turn-body", { hasText: "Half a sent" }).waitFor({ timeout: 4_000 });
  // Pi kept nothing of it: the half text goes, and nothing says it was read.
  world.writing.clear();
  change(() => { world.sessions = [session("a", { status: "waiting" })]; });
  await cursorGone(page);
  assert.equal(await page.locator(".turn", { hasText: "Half a sent" }).count(), 0);
  // Pi kept half of another: that half stays, without the cursor.
  change(() => { world.sessions = [session("a", { status: "running" })]; });
  writes("Kept ha", 2);
  await page.locator(".writing").waitFor({ timeout: 4_000 });
  records("Kept half", 2).message.stopReason = "aborted";
  await cursorGone(page);
  assert.equal(await page.locator(".turn", { hasText: "Kept half" }).count(), 1);
});

check("live text: unfinished Markdown draws, blocks that are done keep their place, and a selection in them survives", async (page) => {
  await openRunning(page);
  const table = "First paragraph.\n\n| Name | Count |\n| --- | --- |\n| one | 1";
  writes(table);
  const body = page.locator(".turn.live-text .turn-body");
  await body.locator("td", { hasText: "one" }).waitFor({ timeout: 4_000 });
  await body.evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el.querySelector("p")); getSelection().addRange(range); });
  writes(`${table} |\n\n\`\`\`js\nconst open = 1;`);
  await body.locator("pre", { hasText: "const open" }).waitFor({ timeout: 4_000 });
  assert.equal(await page.evaluate(() => String(getSelection())), "First paragraph.");
  assert.equal(await body.locator(".writing").count(), 1, "one cursor, at the end");
  assert.equal(await body.locator("pre .writing").count(), 1);
  assert.equal(await body.locator(".writing").getAttribute("aria-hidden"), "true");
});

check("live text: a screen reader hears the finished message once, and the page asks no more often than before", async (page) => {
  const heard = () => page.locator(".announcer").textContent();
  await openRunning(page);
  const was = await heard();
  const reads = world.reads.length;
  const started = Date.now();
  for (const lines of [1, 2, 3]) { writes(paragraphs("Live", lines)); await page.locator(".turn-body", { hasText: `Live line ${lines}` }).waitFor({ timeout: 4_000 }); assert.equal(await heard(), was); }
  assert.ok(world.reads.length - reads <= Math.ceil((Date.now() - started) / 1500) + 1, "one read per poll");
  records(paragraphs("Live", 3));
  await cursorGone(page);
  assert.match(await heard(), /Live line 1/u);
});

check("live text: in an opened turn it is the last line, and recording it changes nothing else", async (page) => {
  await openRunning(page, 3);
  await page.locator(".turn-head").last().click();
  await page.locator(".tool-run").first().waitFor();
  await record(page, "Live");
  for (const lines of [1, 3]) { writes(paragraphs("Live", lines)); await page.locator(".turn-body", { hasText: `Live line ${lines}` }).waitFor({ timeout: 4_000 }); }
  await page.waitForTimeout(100);
  const top = (await page.evaluate(() => window.frames.at(-1))).top;
  records(paragraphs("Live", 3), 1, [["bash", { command: "npm test" }, null]]);
  await cursorGone(page);
  await page.locator(".tool-detail", { hasText: "npm test" }).last().waitFor();
  const frames = steady(await recorded(page));
  assert.equal(await page.locator(".turn-head").last().getAttribute("aria-expanded"), "true");
  // Its new call goes below it: the page follows by that much and never back.
  assert.ok(frames.at(-1).top <= top && frames.at(-1).bottom <= frames.at(-1).dock);
});

check("live text: a turn opened while its first words are written stays open when they are recorded", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "user", "go");
  writes("First words");
  await openChat(page);
  await page.locator(".turn-head").click();
  await page.locator('.turn-head[aria-expanded="true"]').waitFor();
  records("First words here", 1, [["bash", { command: "npm test" }, null]]);
  await cursorGone(page);
  assert.equal(await page.locator(".turn-head").getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(".turn", { hasText: "First words here" }).count(), 1);
});

check("live text: the row can end the turn before or after its message arrives, without a flash of the old state", async (page) => {
  await openRunning(page);
  writes(paragraphs("Live", 2));
  await turnBody(page, "Live").waitFor({ timeout: 4_000 });
  await record(page, "Live");
  // The row first: the text stays as it is until the read that holds the message.
  change(() => { world.sessions = [session("a", { status: "waiting" })]; });
  await page.waitForTimeout(400);
  say("a", "assistant", paragraphs("Live", 2)).message.timestamp = 1;
  await cursorGone(page);
  steady(await recorded(page));
  // The message first: no Working line comes back under the answer while the row catches up.
  change(() => { world.sessions = [session("a", { status: "running" })]; });
  say("a", "user", "again");
  writes("Second line 1", 2);
  await turnBody(page, "Second").waitFor({ timeout: 4_000 });
  say("a", "assistant", "Second line 1").message.timestamp = 2;
  await cursorGone(page);
  assert.equal(await page.locator(".activity").count(), 0);
  change(() => { world.sessions = [session("a", { status: "waiting" })]; });
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".activity").count(), 0);
});

check("live text: the overview shows the message as it is written, in one open place", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "user", "go");
  await open(page, "/#/preview/a");
  const latest = page.locator("section.preview-message");
  for (const text of ["Live wo", "Live words\n\nand mo", "Live words\n\nand more"]) {
    writes(text);
    await latest.locator("p", { hasText: text.split("\n\n").at(-1) }).waitFor({ timeout: 4_000 });
    assert.equal(await latest.locator(".writing").count(), 1);
  }
  assert.equal(await page.locator(".preview-summary .card-field", { hasText: "Now" }).locator(".card-value").textContent(), "Writing…");
  const node = await latest.elementHandle();
  world.said.set("a", "Live words\n\nand more");
  records("Live words\n\nand more", 1, [["bash", { command: "npm test" }, null]]);
  await cursorGone(page);
  assert.equal(await node.evaluate((el) => el.isConnected && el.textContent.includes("and more")), true, "the same place, still open");
  assert.equal((await page.content()).includes("SECRET"), false);
});

for (const where of ["a phone", "a desktop"]) {
  const sized = (page, fn) => withPage(page, { viewport: where === "a phone" ? VIEWPORT : WIDE }, fn);
  check(`live activity on ${where}: an open tool list keeps the newest note and call on screen`, async (page) => sized(page, async (p) => {
    await openRunning(p);
    await p.locator(".turn-head").last().click();
    for (let index = 0; index < 5; index += 1) {
      await arrive(p, `Open${index}`, 3, [["bash", { command: `call-a${index}` }], ["read", { path: `call-b${index}` }]]);
      assert.equal((await liveView(p, `Open${index} line 1`)).seen, true, `note ${index}`);
      assert.equal((await liveView(p, `call-b${index}`)).whole, true, `call ${index}`);
      assert.equal((await liveView(p, "x")).pill, undefined);
    }
    // Calls without a note arrive the same way.
    for (let index = 0; index < 6; index += 1) {
      await arrive(p, `silent${index}`, 0, [["bash", { command: `silent${index}` }]]);
      assert.equal((await liveView(p, `silent${index}`)).whole, true, `silent call ${index}`);
    }
    // Several notes in one read, together taller than the screen: the newest shows, not the oldest.
    for (const tag of ["BatchA", "BatchB"]) work("a", paragraphs(tag, 20));
    await arrive(p, "BatchC", 3, [["bash", { command: "batch-call" }]]);
    assert.equal((await liveView(p, "BatchC line 1")).seen, true);
    assert.equal((await liveView(p, "batch-call")).whole, true);
    // The reader scrolls up: nothing moves them, and the pill says there is more.
    await p.evaluate(() => window.scrollBy(0, -400));
    await p.waitForTimeout(150);
    const y = (await liveView(p, "x")).y;
    await arrive(p, "Later", 3);
    const later = await liveView(p, "Later line 1");
    assert.equal(later.y, y);
    assert.equal(later.pill, "New messages ↓");
  }));

  check(`live activity on ${where}: a note replaced by a shorter or longer one does not move the running line`, async (page) => sized(page, async (p) => {
    await openRunning(p);
    await arrive(p, "Medium", 6);
    const { head } = await liveView(p, "Medium");
    await arrive(p, "Tiny", 1);
    let view = await liveView(p, "Tiny line 1");
    assert.deepEqual([view.head, view.whole], [head, true]);
    await arrive(p, "Again", 4);
    view = await liveView(p, "Again line 1");
    assert.deepEqual([view.head, view.whole], [head, true]);
    // Opened, the list has no empty room left in it; closed again, the note sits under the line as before.
    await p.locator(".turn-head").last().click();
    await p.locator(".tool-run").first().waitFor();
    assert.equal(await p.evaluate(() => [...document.querySelectorAll(".transcript > *")].some((el) => el.style.minHeight)), false);
    await p.locator(".turn-head").last().click();
    await p.waitForFunction(() => !document.querySelector(".tool-run"));
    // Taller than the screen: it starts under the running line, and every later note starts there too.
    await arrive(p, "Tall", 40);
    view = await liveView(p, "Tall line 1");
    assert.deepEqual([view.seen, view.headSeen, view.pill], [true, true, undefined]);
    const top = view.head;
    for (const [tag, count] of [["Taller", 45], ["Short", 2], ["TallAgain", 40]]) {
      await arrive(p, tag, count);
      view = await liveView(p, `${tag} line 1`);
      assert.ok(Math.abs(view.head - top) <= 1, `${tag}: the running line moved from ${top} to ${view.head}`);
      assert.deepEqual([view.seen, view.pill], [true, undefined], tag);
    }
    // A reply box that grows leaves the tall note where it is.
    await reply(p).fill("one\ntwo\nthree\nfour");
    await p.waitForTimeout(150);
    view = await liveView(p, "TallAgain line 1");
    assert.ok(Math.abs(view.head - top) <= 1, "the reply box moved the note");
    // The answer ends the turn and is read from its first line; the room held for the notes goes with them.
    change(() => { world.sessions = [session("a", { status: "waiting" })]; });
    say("a", "assistant", paragraphs("Answer", 3));
    await turnWith(p, "Answer line 1").waitFor();
    await p.waitForTimeout(300);
    assert.ok(await fromEnd(p) <= 2);
    assert.equal(await turnWith(p, "Answer line 3").isVisible(), true);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll(".transcript > *")].some((el) => el.style.minHeight)), false);
  }));
}

check("live activity: tall and short notes follow under the open summary, including after Back", async (page) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRunning(page);
  await page.locator(".ro-summary").click();
  await host(page).waitFor();
  await arrive(page, "Long", 40);
  const first = await liveView(page, "Long line 1");
  assert.deepEqual([first.headSeen, first.seen], [true, true]);
  await page.keyboard.press("u");
  await usage(page).waitFor();
  await page.goBack();
  await host(page).waitFor();
  await arrive(page, "Short", 2);
  const next = await liveView(page, "Short line 1");
  assert.deepEqual([next.headSeen, next.whole, next.pill], [true, true, undefined]);
  assert.ok(Math.abs(next.head - first.head) <= 1, "the running line keeps its place");
  await arrive(page, "Tall", 40);
  await page.locator(".ro-summary").click();
  await arrive(page, "Next", 40);
  const last = await liveView(page, "Next line 1");
  assert.deepEqual([last.headSeen, last.seen, last.pill], [true, true, undefined]);
});

check("live activity: a reader inside a long note lands on the note that replaces it", async (page) => {
  await openRunning(page);
  await arrive(page, "Long", 40);
  await page.evaluate(() => window.scrollBy(0, 250));
  await page.waitForTimeout(150);
  await arrive(page, "Next", 2);
  const view = await liveView(page, "Next line 1");
  assert.deepEqual([view.whole, view.headSeen, view.pill], [true, true, undefined]);
});

check("live activity: calls that extend a note reach a reader at a tall note, and one who scrolled up", async (page) => {
  await openRunning(page);
  await page.locator(".turn-head").last().click();
  await arrive(page, "Tall", 40, [["bash", { command: "first-call" }]]);
  assert.equal((await liveView(page, "Tall line 1")).seen, true);
  await arrive(page, "second-call", 0, [["bash", { command: "second-call" }]]);
  assert.equal((await liveView(page, "second-call")).whole, true, "the call is on screen");
  await page.evaluate(() => window.scrollBy(0, -400));
  await page.waitForTimeout(150);
  const { y } = await liveView(page, "x");
  await arrive(page, "third-call", 0, [["bash", { command: "third-call" }]]);
  const view = await liveView(page, "x");
  assert.deepEqual([view.y, view.pill], [y, "New messages ↓"]);
});

check("live activity: a note just taller than the screen stays at its first line when the reply box grows", async (page) => {
  await openRunning(page);
  let over = 0;
  for (let count = 14; count < 30 && over < 20; count += 1) {
    await arrive(page, `Edge${count}-`, count);
    over = await fromEnd(page);
  }
  assert.ok(over >= 20 && over <= 120, `the note ends ${over} below the screen`);
  const { head } = await liveView(page, "Edge");
  await reply(page).fill("one\ntwo\nthree\nfour");
  await page.waitForTimeout(150);
  assert.ok(Math.abs((await liveView(page, "Edge")).head - head) <= 1);
});

check("live activity: another branch opens at its end, not at the old tall note", async (page) => {
  await openRunning(page);
  await arrive(page, "Tall", 40);
  assert.ok(await fromEnd(page) > 120);
  world.branches.set("a", []);
  world.branchId = "other";
  // Longer than the page it replaces, so the browser has no reason to move the view itself.
  for (let index = 0; index < 20; index += 1) say("a", "assistant", paragraphs(`Branch${index}`, 8));
  await page.waitForFunction(() => !document.body.textContent.includes("Tall line 1"));
  await page.waitForTimeout(300);
  assert.ok(await fromEnd(page) <= 2);
});

check("live activity: the overview shows the live call beside Doing", async (page) => {
  const lens = { ...WORKFLOW, lens: { doing: "Writing checks" } };
  const activity = { current: { tool: "bash", detail: "npm test", at: 1 }, calls: 3 };
  reset([session("a", { status: "running", workflow: lens, activity })]);
  await open(page, "/#/preview/a");
  const summary = page.locator(".preview-summary");
  await summary.locator(".card-field", { hasText: "Doing" }).waitFor();
  assert.equal(await summary.locator(".card-field", { hasText: "Now" }).locator(".card-value").textContent(), "bash npm test");
  change(() => { world.sessions = [session("a", { status: "running", workflow: lens, activity: { ...activity, current: { tool: "read", detail: "a.ts", at: 2 } } })]; });
  await summary.locator(".card-value", { hasText: "read a.ts" }).waitFor({ timeout: 4_000 });
  change(() => { world.sessions = [session("a", { status: "running", workflow: lens, activity: { calls: 4 } })]; });
  await summary.locator(".card-value", { hasText: "Thinking…" }).waitFor({ timeout: 4_000 });
  // While it asks you something, the request leads and the live call waits in Details.
  world.pending.set("a", [QUESTION]);
  change(() => { world.sessions = [session("a", { status: "running", workflow: lens, activity, ...attention("question", "r1", "Which format?") })]; });
  await page.locator(".preview-body .qform").waitFor();
  assert.equal(await summary.locator(".card-field", { hasText: "Now" }).count(), 0);
  assert.equal(await page.locator(".preview-details .card-field", { hasText: "Now" }).locator(".card-value").textContent(), "bash npm test");
});

check("overview: Recent names three finished calls under Now, folds older calls, and stays after the turn", async (page) => {
  const ago = (s) => Date.now() - s * 1000;
  const recent = [["read", "test/web.ts", 4], ["read", "test/fork.ts", 9], ["bash", "npm run typecheck", 12], ["edit", "src/a.ts", 20], ["grep", "rowLead", 31], ["read", "old.ts", 40]]
    .map(([tool, detail, s]) => ({ tool, detail, at: ago(s) }));
  const lens = { ...WORKFLOW, lens: { doing: "Writing checks" } };
  reset([session("a", { status: "running", workflow: lens, activity: { current: { tool: "bash", detail: "npm run test:fork", at: Date.now() }, recent, calls: 7 } })]);
  await open(page, "/#/preview/a");
  const summary = page.locator(".preview-summary");
  const recentField = summary.locator(".card-field", { has: page.locator(".card-label", { hasText: /^Recent$/u }) });
  await recentField.waitFor();
  const labels = await summary.locator(".card-field > .card-label").allTextContents();
  assert.deepEqual(labels.slice(labels.indexOf("Now"), labels.indexOf("Now") + 2), ["Now", "Recent"]);
  assert.deepEqual(await recentField.locator(".log-text").allTextContents(), ["read test/web.ts", "read test/fork.ts", "bash npm run typecheck"]);
  assert.deepEqual(await recentField.locator(".log-age").allTextContents(), ["4s", "9s", "12s"]);
  // No finished call drawn in the live tone.
  assert.equal(await recentField.locator(".live").count(), 0);
  // Older calls fold under their own key and stay open through a live update.
  const older = recentField.locator(".older-key");
  assert.equal(await older.getAttribute("aria-expanded"), "false");
  await older.click();
  assert.deepEqual(await recentField.locator(".log-text").allTextContents(), recent.map((call) => `${call.tool} ${call.detail}`));
  change(() => { world.sessions = [session("a", { status: "running", workflow: lens, activity: { current: { tool: "read", detail: "c.ts", at: Date.now() }, recent, calls: 8 } })]; });
  await summary.locator(".card-value", { hasText: "read c.ts" }).waitFor({ timeout: 4_000 });
  assert.equal(await recentField.locator(".older-key").getAttribute("aria-expanded"), "true");
  // After the turn the calls stay, with their ages.
  change(() => { world.sessions = [session("a", { status: "waiting", workflow: lens, activity: { recent: recent.slice(0, 2) } })]; });
  await assertSoon(async () => assert.equal(await summary.locator(".card-field", { hasText: "Now" }).count(), 0));
  assert.deepEqual(await recentField.locator(".log-text").allTextContents(), ["read test/web.ts", "read test/fork.ts"]);
  assert.equal(await recentField.locator(".older-key").count(), 0, "no Older calls key without older calls");
  // A request leads: Recent waits in Details, as Now does.
  world.pending.set("a", [QUESTION]);
  change(() => { world.sessions = [session("a", { status: "waiting", workflow: lens, activity: { recent }, ...attention("question", "r1", "Which format?") })]; });
  await page.locator(".preview-body .qform").waitFor();
  assert.equal(await summary.locator(".card-label", { hasText: /^Recent$/u }).count(), 0);
  assert.equal(await page.locator(".preview-details .card-label", { hasText: /^Recent$/u }).count(), 1);
});

check("overview: your last prompt shows under the goal in two lines at most, after a request, and not when it repeats the page", async (page) => {
  const goal = { context: { version: 1, updatedAt: 10, ticket: { id: "shop-042", subtitle: "Guest checkout for mobile shoppers" } } };
  const long = "Add guest checkout. Validate the address before payment, and keep the cart if payment fails. ".repeat(3).trim().slice(0, 160) + "…";
  reset([session("a", { status: "running", ...goal, activity: { current: { tool: "bash", detail: "npm test", at: Date.now() } } })]);
  world.prompts.set("a", long);
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/preview/a");
    const prompt = page.locator(".preview-body .preview-prompt");
    await prompt.waitFor();
    assert.equal(await prompt.locator(".prompt-who").textContent(), "You");
    assert.equal(await prompt.locator(".prompt-text").textContent(), long);
    // Under the goal, before the activity; two lines at most.
    const box = await prompt.evaluate((el) => {
      const goalEl = document.querySelector(".preview-body .preview-copy");
      const lines = Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
      return { lines, afterGoal: goalEl.getBoundingClientRect().bottom <= el.getBoundingClientRect().top, beforeSummary: el.getBoundingClientRect().bottom <= document.querySelector(".preview-summary").getBoundingClientRect().top };
    });
    assert.ok(box.lines <= 2, `two lines at ${width}: ${JSON.stringify(box)}`);
    assert.ok(box.afterGoal && box.beforeSummary, `order at ${width}: ${JSON.stringify(box)}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
  // A repeat of the goal, ignoring case, spacing and closing punctuation, is hidden; added words are not a repeat.
  world.prompts.set("a", "guest  checkout for mobile shoppers.");
  change(() => { world.sessions = [...world.sessions]; });
  await assertSoon(async () => assert.equal(await page.locator(".preview-prompt").count(), 0));
  world.prompts.set("a", "Guest checkout for mobile shoppers, and keep the cart");
  change(() => { world.sessions = [...world.sessions]; });
  await page.locator(".preview-prompt", { hasText: "keep the cart" }).waitFor({ timeout: 4_000 });
  // A request stays first: the prompt follows the question at every width.
  world.pending.set("a", [QUESTION]);
  change(() => { world.sessions = [session("a", { status: "waiting", ...goal, ...attention("question", "r1", "Which format?") })]; });
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator(".preview-body .qform").waitFor();
    await page.locator(".preview-prompt").waitFor();
    const order = await page.evaluate(() => {
      const request = document.querySelector(".preview-body .block").getBoundingClientRect();
      const prompt = document.querySelector(".preview-prompt").getBoundingClientRect();
      return { request: request.top, prompt: prompt.top, visible: request.top < innerHeight };
    });
    assert.ok(order.request < order.prompt && order.visible, `request first at ${width}: ${JSON.stringify(order)}`);
  }
  // A prompt that repeats the request is hidden; an older bridge sends none and nothing says so.
  world.prompts.set("a", "Which format?");
  change(() => { world.sessions = [...world.sessions]; });
  await assertSoon(async () => assert.equal(await page.locator(".preview-prompt").count(), 0));
  world.prompts.delete("a");
  world.pending.delete("a");
  change(() => { world.sessions = [session("a", { status: "idle", ...goal })]; });
  await assertSoon(async () => assert.equal(await page.locator(".preview-body .qform").count(), 0));
  assert.equal(await page.locator(".preview-prompt").count(), 0);
  assert.doesNotMatch(await page.locator(".preview-body").innerText(), /prompt/iu);
  // Never stored in the browser.
  assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("keep the cart")), false);
});

check("opening a fold keeps it in place and focused; earlier pages keep the reading position with folds", async (page) => {
  const note = (id, text) => world.branches.get("a").push({ type: "message", id, timestamp: new Date().toISOString(), message: { role: "assistant",
    content: [{ type: "text", text }, { type: "toolCall", id: `t-${id}`, name: "bash", arguments: {} }] } });
  reset([session("a")]);
  for (let turnIndex = 0; turnIndex < 12; turnIndex += 1) {
    say("a", "user", `Ask ${turnIndex}`);
    note(`n${turnIndex}a`, `Note ${turnIndex} one\nsecond line`);
    note(`n${turnIndex}b`, `Note ${turnIndex} two\nsecond line`);
    say("a", "assistant", `Answer ${turnIndex}\nsecond line\nthird line`);
  }
  await openChat(page);
  await turnWith(page, "Answer 11").waitFor();
  const folds = await page.locator(".turn-head[aria-expanded=false]").count();
  const fold = page.locator(".turn-head").last();
  const before = (await fold.boundingBox()).y;
  await fold.click();
  const opened = turnWith(page, "Note 11 one");
  await opened.waitFor();
  // The line stays under the finger and keeps focus; its notes open below it.
  assert.equal(await page.locator(".turn-head[aria-expanded=false]").count(), folds - 1);
  assert.ok(Math.abs((await fold.boundingBox()).y - before) < 2, "the line stays under the finger");
  assert.equal(await fold.evaluate((el) => el === document.activeElement), true);
  assert.ok((await opened.boundingBox()).y > before);
  // The first loaded item can be a folded note; the view must not jump when earlier messages arrive.
  await scrollTo(page, 0);
  const reading = page.locator(".turn").first();
  const text = await reading.locator(".turn-body").textContent();
  // The body, not the turn: the time stamp above the first turn moves to the new first turn.
  const top = (await reading.locator(".turn-body").boundingBox()).y;
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForFunction(() => !document.querySelector(".earlier")?.disabled);
  const same = page.locator(".turn", { hasText: text }).first().locator(".turn-body");
  assert.ok(Math.abs((await same.boundingBox()).y - top) < 4, "earlier messages keep the reading position");
});

check("a skill or file prompt shows as a folded chip with the words typed after it", async (page) => {
  reset([session("a")]);
  say("a", "user", '<skill name="review" location="/s/review/SKILL.md">\nReferences are relative to /s.\n\n# Review skill body\n</skill>\n\nfocus on the dock');
  say("a", "user", '<file name="/jobs/1/task.md">\nTask body\n</file>\n');
  await openChat(page);
  const chips = page.locator(".attach summary");
  assert.deepEqual(await chips.allTextContents(), ["/review", "@task.md"]);
  assert.equal(await page.getByText("Review skill body").isVisible(), false);
  assert.equal(await turnWith(page, "focus on the dock").locator(".pre").textContent(), "focus on the dock");
  await chips.first().click();
  assert.equal(await page.getByText("# Review skill body").isVisible(), true);
});

check("returning from a session restores the list's place, and Back steps through history", async (page) => {
  reset(Array.from({ length: 30 }, (_, index) => session(`s${index}`, { status: "running" })));
  await open(page);
  await page.getByText("Session s29").waitFor();
  const target = page.getByText("Session s20");
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const y = await page.evaluate(() => window.scrollY);
  assert.ok(y > 0, "open from partway down the list");
  await target.click();
  await page.waitForURL(/#\/preview\/s20$/u);
  await page.locator(".preview-body").waitFor();
  assert.deepEqual(world.opens, [], "selecting a preview does not stamp");
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/s20$/u);
  await assertSoon(() => assert.deepEqual(world.opens, ["s20:pi-s20"]));
  const entries = await page.evaluate(() => history.length);
  await page.getByLabel("Back to inbox").click();
  await page.getByText("Session s29").waitFor();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.scrollY), y);
  assert.equal(await page.evaluate(() => history.length), entries, "Back adds no history entry");
  // Opened straight from a link, Back still leads to the inbox, and never out of Hub after browser Back returns here.
  await open(page, "/#/s/s3");
  await page.locator(".band-name", { hasText: "Session s3" }).waitFor();
  await page.getByLabel("Back to inbox").click();
  await page.getByText("Session s29").waitFor();
  await page.goBack();
  await page.locator(".band-name", { hasText: "Session s3" }).waitFor();
  await page.getByLabel("Back to inbox").click();
  await page.getByText("Session s29").waitFor();
  assert.equal(new URL(page.url()).origin, base);
});

check("a working agent offers Stop on an empty box, and Queue and Steer once there is text", async (page) => {
  reset([session("a", { status: "running" })]);
  world.busy.add("a");
  await open(page, "/#/s/a");
  const stop = page.getByRole("button", { name: "Stop" });
  await stop.waitFor();
  assert.equal(await page.getByRole("button", { name: "Steer" }).isVisible(), false);
  await reply(page).fill("wait");
  await page.getByRole("button", { name: "Steer" }).waitFor();
  assert.equal(await stop.isVisible(), false);
  assert.equal(await page.getByRole("button", { name: "Queue" }).isVisible(), true);
  await reply(page).fill("");
  await stop.click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(world.calls, ["stop:a"]);
  // An idle agent has nothing to stop.
  change(() => { world.busy.delete("a"); world.sessions = [session("a")]; });
  await page.getByRole("button", { name: "Send" }).waitFor();
  assert.equal(await stop.count(), 0);
});

/** A press with a duration, as a finger gives: down, a pause, then up at the same point. `during` runs while it is held. */
async function press(page, locator, during) {
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await during?.();
  await page.mouse.up();
}
const blurReply = (page) => reply(page).evaluate((box) => box.blur());

check("a press on Stop, Send, Queue, Steer or a dock chip sends whether the reply box has focus or not, and the dock does not move under it", async (page) => {
  reset([session("a", { status: "running", model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" } })]);
  world.busy.add("a");
  await open(page, "/#/s/a");
  const stop = page.getByRole("button", { name: "Stop" });
  await stop.waitFor();
  await press(page, stop);
  await assertSoon(() => assert.deepEqual(world.calls, ["stop:a"]));
  // The buttons are disabled until Stop's receipt; a press before it is refused, as it should be.
  await page.getByText(/^Accepted/u).waitFor();
  for (const name of ["Queue", "Steer"]) {
    await reply(page).fill(`later ${name}`);
    await blurReply(page);
    await press(page, page.getByRole("button", { name }));
    await page.getByText(/^Accepted/u).waitFor();
  }
  change(() => { world.busy.delete("a"); world.sessions = [session("a", { model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" } })]; });
  await page.getByRole("button", { name: "Send" }).waitFor();
  await reply(page).fill("now");
  await blurReply(page);
  await press(page, page.getByRole("button", { name: "Send" }));
  await assertSoon(() => assert.deepEqual(sends(), ["send:a:followUp:later Queue", "send:a:steer:later Steer", "send:a:send:now"]));
  // A press keeps the box's focus, so Send stays put.
  await reply(page).fill("again");
  await reply(page).focus();
  await press(page, page.getByRole("button", { name: "Send" }));
  await assertSoon(() => assert.equal(sends().at(-1), "send:a:send:again"));
  assert.equal(await reply(page).evaluate((box) => document.activeElement === box), true, "the box keeps focus");
  // A key in the composer row keeps the box's focus too, so the key stays put.
  change(() => { world.sessions = [session("a", { model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" } })]; });
  const commit = page.locator(".dock").getByRole("button", { name: "Commit" });
  await commit.waitFor();
  await reply(page).focus();
  await press(page, commit);
  await assertSoon(() => assert.ok(world.calls.includes("shortcut:a:c:/skill:commit")));
  assert.equal(await reply(page).evaluate((box) => document.activeElement === box), true, "the box keeps focus");
});

/** The dock's rows on a phone, and the composer's key row: each key's top, to catch a wrap. */
const dockRows = (page) => page.evaluate(() => {
  const dock = document.querySelector(".dock");
  const shown = [...dock.querySelectorAll(":scope > *, .compose > *")].filter((el) => el.getClientRects().length && getComputedStyle(el).position !== "absolute" && !el.classList.contains("compose"));
  const keys = [...dock.querySelectorAll(".compose-keys button")];
  return { rows: shown.map((el) => el.className.split(" ")[0]), tops: [...new Set(keys.map((key) => Math.round(key.getBoundingClientRect().top)))], keys: keys.map((key) => key.textContent) };
});

check("reply toolbar: one solid box with focus, tools under the text and delivery at the right", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  const box = page.locator(".compose");
  const surface = () => box.evaluate((el) => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.borderWidth, style.outlineStyle];
  });
  const band = await resolved(page, "--band");
  assert.deepEqual(await surface(), [band, "0px", "none"]);
  await reply(page).focus();
  assert.deepEqual(await surface(), [band, "0px", "solid"]);
  change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" })]; });
  await box.getByRole("button", { name: "Stop" }).waitFor();
  await reply(page).fill("now");
  for (const width of [1440, 430, 390, 340]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator("#side").waitFor({ state: width >= 900 ? "visible" : "hidden" });
    const [frame, field, image, queue, steer] = await box.evaluate((el) =>
      [el, el.querySelector("textarea"), el.querySelector(".image-key"), ...el.querySelectorAll(".send:not([hidden])")].map((node) => node.getBoundingClientRect().toJSON()));
    assert.ok(field.bottom <= image.y && image.y === queue.y && queue.y === steer.y, `one toolbar below the text at ${width}`);
    assert.ok(image.x < queue.x && queue.x < steer.x);
    assert.equal(Math.round(image.x - frame.x), Math.round(frame.right - steer.right), `even insets at ${width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  assert.ok(await box.evaluate((el) => el.scrollWidth <= el.clientWidth), "even with Image, Queue and Steer at 200%");
});

check("reply toolbar: skill completion lines up with the box and marks the selection on paper", async (page) => {
  reset([session("a")]);
  world.skills = [{ name: "review" }, { name: "reflect" }];
  await openSession(page, "a");
  await reply(page).fill("/re");
  const list = page.getByRole("listbox", { name: "Skills" });
  await list.waitFor();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await assertSoon(async () => assert.ok(await list.evaluate((el) => {
      const box = document.querySelector(".compose").getBoundingClientRect(), menu = el.getBoundingClientRect();
      return box.left === menu.left && box.right === menu.right;
    }), `skill list edges at ${width}`));
    assert.equal(await list.evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--paper"));
    assert.equal(await list.getByRole("option", { selected: true }).evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--chosen"));
  }
});

check("on a phone the reply area is the box and one key row that never wraps; no strip above it", async (page) => {
  reset([session("a", { workflow: { ...WORKFLOW, lens: undefined } })]);
  world.skills = [{ name: "plan-md" }, { name: "execute" }, { name: "review" }];
  world.noShortcuts = true;
  await openSession(page, "a");
  assert.deepEqual((await dockRows(page)).rows, ["reply-field", "composer"]);
  // A request to mark read: Mark read is on the card, the dock keeps its rows.
  change(() => { world.sessions = [session("a", { status: "waiting", workflow: { ...WORKFLOW, lens: undefined }, ...attention("ready", "r1", "Ready") })]; });
  await page.locator(".block").getByRole("button", { name: "Mark read" }).waitFor();
  assert.deepEqual((await dockRows(page)).rows, ["reply-field", "composer"]);
  assert.equal(await page.locator(".strip").count(), 0);
  // The empty box focused: the steps join the key row, on one line.
  await reply(page).focus();
  await page.getByRole("group", { name: "Workflow steps" }).getByRole("button", { name: "/execute" }).waitFor();
  let rows = await dockRows(page);
  assert.deepEqual(rows.rows, ["reply-field", "composer"], JSON.stringify(rows));
  assert.equal(rows.tops.length, 1, `one line: ${rows.tops}`);
  assert.deepEqual(rows.keys, ["/plan-md", "/execute", "/review"]);
  // Each key keeps a 44px hit box.
  for (const height of await page.locator(".compose-keys button, .composer .send").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))) assert.ok(height >= 44, String(height));
  // The skill list floats above and adds no row.
  await reply(page).fill("/re");
  await page.getByRole("option", { name: /\/review/u }).waitFor();
  assert.deepEqual((await dockRows(page)).rows, ["reply-field", "composer"]);
  // A press on a step with the box focused fills it, and the box keeps focus.
  await reply(page).fill("");
  await reply(page).focus();
  await press(page, page.getByRole("button", { name: "/review" }));
  assert.equal(await reply(page).inputValue(), "/review ");
  assert.equal(await reply(page).evaluate((box) => document.activeElement === box), true);
});

check("a write's start and end keep the reply box and its buttons, so typing and a press survive them", async (page) => {
  reset([session("a", { status: "running" })]);
  world.busy.add("a");
  world.hold = null;
  await open(page, "/#/s/a");
  const stop = page.getByRole("button", { name: "Stop" });
  await stop.click();
  await page.getByText("Submitting…").waitFor();
  // Typed while Stop is in flight: the caret stays where it was put when the write ends.
  await reply(page).fill("later on");
  await reply(page).evaluate((box) => { box.hubMark = true; box.setSelectionRange(2, 5); });
  await page.getByRole("button", { name: "Queue" }).evaluate((button) => { button.hubMark = true; });
  assert.equal(await page.getByRole("button", { name: "Queue" }).isDisabled(), true);
  world.hold();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(await reply(page).evaluate((box) => [box.hubMark, box.selectionStart, box.selectionEnd, document.activeElement === box]), [true, 2, 5, true]);
  const queue = page.getByRole("button", { name: "Queue" });
  assert.equal(await queue.evaluate((button) => button.hubMark), true, "the same Queue button, now enabled");
  assert.equal(await queue.isDisabled(), false);
  await press(page, queue);
  await assertSoon(() => assert.deepEqual(sends(), ["send:a:followUp:later on"]));
});

check("the reply box stays the same node when the agent goes busy or idle; text, caret and focus stay and the buttons change", async (page) => {
  reset([session("a")]);
  world.skills = [{ name: "review", description: "Review finished work" }];
  await open(page, "/#/s/a");
  await reply(page).click();
  await page.keyboard.type("half done");
  await reply(page).evaluate((box) => { box.hubTag = true; box.setSelectionRange(2, 4); });
  assert.equal(await reply(page).getAttribute("placeholder"), "Reply");
  change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" })]; });
  await page.getByRole("button", { name: "Steer" }).waitFor();
  assert.deepEqual(await reply(page).evaluate((box) => [box.hubTag, box.value, box.selectionStart, box.selectionEnd, document.activeElement === box, box.placeholder]),
    [true, "half done", 2, 4, true, "Steer now, or Queue for later"]);
  assert.equal(await page.getByRole("button", { name: "Send" }).count(), 0);
  // Busy: / lists skills only, and Enter with a hardware keyboard would steer.
  await reply(page).fill("/re");
  await page.getByRole("option", { name: /\/review/u }).waitFor();
  assert.equal(await page.getByRole("option", { name: /\/reload/u }).count(), 0, "no Pi command while busy");
  await reply(page).fill("half done");
  change(() => { world.busy.delete("a"); world.sessions = [session("a")]; });
  await page.getByRole("button", { name: "Send" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Steer" }).count(), 0);
  assert.deepEqual(await reply(page).evaluate((box) => [box.hubTag, box.value, document.activeElement === box, box.placeholder]), [true, "half done", true, "Reply"]);
  await reply(page).fill("/re");
  await page.getByRole("option", { name: /\/reload/u }).waitFor();
});

check("/ offers Pi's compact and reload while idle, and sends them as typed", async (page) => {
  reset([session("a")]);
  world.skills = [{ name: "review", description: "Review finished work" }];
  await open(page, "/#/s/a");
  await reply(page).fill("/re");
  await page.getByRole("option", { name: /\/review/u }).waitFor();
  await page.getByRole("option", { name: /\/reload/u }).waitFor();
  await reply(page).fill("/com");
  await page.getByRole("option", { name: /\/compact/u }).click();
  await reply(page).pressSequentially("keep the plan");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:/compact keep the plan"]);
  assert.equal(await page.locator(".turn.local").count(), 0, "a command shows only its receipt");
});

check("a compaction shows as a marker across the transcript", async (page) => {
  reset([session("a")]);
  world.extraItems = [{ id: "c1", role: "compaction", text: "Context compacted from 152k tokens" }, { id: "c2", role: "assistant", text: "Carrying on" }];
  await open(page, "/#/s/a");
  await page.locator(".turn.is-compaction").getByText("Context compacted from 152k tokens").waitFor();
  assert.equal(await page.locator(".turn.is-compaction .turn-role").count(), 0);
});

// ---- tablet and desktop ----

const WIDE = { width: 1180, height: 820 };
const MOD_KEY = process.platform === "darwin" ? "Meta" : "Control";
const openId = (page) => page.locator('#side .row-main[aria-current="page"] .title').textContent();

/** A page in a fresh browser context, closed after `fn`; a page error fails the check. */
async function withPage(page, options, fn) {
  const context = await page.context().browser().newContext(options);
  const fresh = await context.newPage();
  fresh.setDefaultTimeout(8_000);
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  try { await fn(fresh); assert.deepEqual(errors, [], "page errors"); }
  finally { await context.close(); }
}

/** A desktop browser: wide, with a mouse and no touch. */
const desktop = (page, fn) => withPage(page, { viewport: WIDE }, fn);

/** A screenshot from a fresh context: open `path`, run `show`, let it settle, then write `file` under SHOTS. */
async function shoot(page, options, path, show, file, settle = 300) {
  const context = await page.context().browser().newContext(options);
  const shot = await context.newPage();
  try {
    await open(shot, path);
    await show(shot);
    await shot.waitForTimeout(settle);
    await shot.screenshot({ path: join(process.env.SHOTS, file) });
  } finally { await context.close(); }
}

check("a wide window keeps the list beside previews and explicit conversations, and a narrow chat stands alone", async (page) => {
  reset([session("a", { status: "running" }), session("b", { status: "running" }), session("ask", { status: "waiting", ...attention("ready", "r1", "Plan is ready") })]);
  say("a", "assistant", "Hello from a");
  say("b", "assistant", "Hello from b");
  await open(page);
  await page.getByText("Session a", { exact: true }).waitFor();
  assert.equal(await page.locator("#side").isVisible(), false, "a phone has one column");
  await page.setViewportSize(WIDE);
  // Nothing open: the right pane shows the first request preview.
  await page.locator("#app .preview-body").waitFor();
  await page.locator("#app .band-name", { hasText: "Session ask" }).waitFor();
  await page.locator("#side").getByText("Session a", { exact: true }).click();
  await page.waitForURL(/#\/preview\/a$/u);
  await page.locator("#app .preview-body").waitFor();
  assert.equal(await openId(page), "Session a");
  assert.deepEqual(world.opens, [], "a split row only selects its preview");
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await page.getByText("Hello from a").waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, ["a:pi-a"]));
  assert.equal(await page.locator("#side").getByText("Plan is ready").isVisible(), true, "the list stays");
  assert.equal(await page.getByLabel("Back to inbox").isVisible(), false);
  // Switching rows selects a preview without another stamp. Conversation explicitly opens it.
  const entries = await page.evaluate(() => history.length);
  await page.locator("#side").getByText("Session b").click();
  await page.waitForURL(/#\/preview\/b$/u);
  await page.locator("#app .preview-body").waitFor();
  assert.deepEqual(world.opens, ["a:pi-a"]);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/b$/u);
  await page.getByText("Hello from b").waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, ["a:pi-a", "b:pi-b"]));
  assert.equal(await page.evaluate(() => history.length), entries);
  // The chat still sits beside the list, never under it.
  const edge = await page.locator("#side").evaluate((el) => el.getBoundingClientRect().right);
  assert.ok(await page.locator("#app").evaluate((el) => el.getBoundingClientRect().left) >= edge);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  // Back on a phone width, the open conversation takes the screen and Back returns.
  await page.setViewportSize(VIEWPORT);
  await page.getByLabel("Back to inbox").waitFor();
  assert.equal(await page.locator("#side").isVisible(), false);
  await page.getByText("Hello from b").waitFor();
});

check("a question is answered once in a wide window: in the preview or explicit chat, never in the list", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("b", { status: "running" })]);
  world.pending.set("ask", [QUESTION]);
  await page.setViewportSize(WIDE);
  await open(page);
  await page.locator("#app .preview-body .qform").waitFor();
  assert.equal(await page.locator("#side .qform, #side .option").count(), 0);
  await page.locator("#side").getByText("Session ask").click();
  await page.waitForURL(/#\/preview\/ask$/u);
  assert.deepEqual(world.opens, []);
  assert.equal(await page.locator(".qform").count(), 1);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/ask$/u);
  await page.locator("#app .block").getByText("Transcript").waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, ["ask:pi-ask"]));
  assert.equal(await page.locator(".qform").count(), 1);
  assert.equal(await rowOf(page, "Session ask").locator(".answer-key").count(), 0, "no key beside its own chat");
});

check("an answered question does not come back while the request clears", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("b", { status: "running" })]);
  world.pending.set("ask", [QUESTION]);
  await page.setViewportSize(WIDE);
  await open(page);
  await page.getByRole("radio", { name: /Transcript/u }).check();
  await page.getByRole("button", { name: "Send answer" }).click();
  await page.locator(".receipt", { hasText: /Accepted/u }).first().waitFor();
  // The heartbeat still names the request for a moment; other changes rebuild the list meanwhile.
  for (let index = 0; index < 3; index += 1) {
    change(() => { world.sessions = world.sessions.map((row) => row.id === "b" ? { ...row, title: `Renamed ${index}` } : row); });
    await page.getByText(`Renamed ${index}`).waitFor();
    assert.equal(await page.locator(".qform").count(), 0, "the answered form stays gone");
  }
  assert.equal(world.calls.filter((call) => call.startsWith("answer:")).length, 1);
});

const THREE = [
  { question: "Which layout?", header: "Layout", options: [{ label: "Transcript", description: "Full width" }, { label: "Bubbles", description: "Messenger style" }] },
  { question: "Which extras?", header: "Extras", multiSelect: true, options: [{ label: "Times", description: "" }, { label: "Avatars", description: "" }] },
  { question: "Anything else?", header: "Notes", options: [{ label: "No", description: "" }, { label: "Yes", description: "" }] },
];
const focused = (page) => page.evaluate(() => [document.activeElement?.dataset.focus ?? document.activeElement?.textContent, document.activeElement?.matches(":focus-visible")]);
const answers = () => world.calls.filter((call) => call.startsWith("answer:"));

check("the form answers by key: numbers choose without moving on, Enter moves on and sends, t types, n notes", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") }), session("b", { status: "running" })]);
    world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
    await open(wide, "/#/s/ask");
    const form = wide.locator("#app .qform");
    await form.getByText("Question 1 of 3 Layout").waitFor();
    assert.equal(await wide.locator(".readout").isVisible(), false, "no empty row when the form owns the state");
    // Hints show only while the pointer or focus is in the form.
    const hint = form.locator(".option .hint").first();
    assert.equal(await hint.evaluate((el) => getComputedStyle(el).visibility), "hidden");
    await form.getByRole("radio").first().focus();
    assert.equal(await hint.evaluate((el) => getComputedStyle(el).visibility), "visible");
    assert.equal(await hint.textContent(), "1");
    // A global key does nothing inside the form.
    await wide.keyboard.press("j");
    assert.equal(await wide.locator(".band-name").textContent(), "Session ask", "j stays in the form");
    // A number chooses and stays on the question.
    await wide.keyboard.press("2");
    assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).isChecked(), true);
    await form.getByText("Question 1 of 3 Layout").waitFor();
    const choice = form.locator(".option:has(:checked)");
    assert.deepEqual(await choice.evaluate((el) => {
      const row = getComputedStyle(el), radio = getComputedStyle(el.querySelector("input"));
      return [row.borderTopWidth, row.borderLeftWidth, row.boxShadow, radio.outlineStyle, radio.backgroundColor];
    }), ["1px", "0px", "none", "solid", await resolved(wide, "--accent")], "only a divider, with a focused, marked radio");
    // Enter moves on, with focus on the next question.
    await wide.keyboard.press("Enter");
    await form.getByText("Question 2 of 3 Extras").waitFor();
    assert.equal(await wide.evaluate(() => document.activeElement?.closest(".option") !== null), true);
    // In a multi-select a number toggles and stays.
    await wide.keyboard.press("1");
    await wide.keyboard.press("2");
    await wide.keyboard.press("1");
    assert.deepEqual(await form.getByRole("checkbox").evaluateAll((all) => all.map((el) => el.checked)), [false, true]);
    await wide.keyboard.press("ArrowLeft");
    await form.getByText("Question 1 of 3 Layout").waitFor();
    assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).isChecked(), true, "arrows change question, not the choice");
    await wide.keyboard.press("ArrowRight");
    await form.getByText("Question 2 of 3 Extras").waitFor();
    await wide.keyboard.press("Enter");
    await form.getByText("Question 3 of 3 Notes").waitFor();
    // t: the typed answer, where a digit is text. Esc returns to the question.
    await wide.keyboard.press("t");
    assert.equal((await focused(wide))[0], "typed:ask:call-3:2");
    await wide.keyboard.type("Ship 2");
    await wide.keyboard.press("Escape");
    assert.equal(await wide.evaluate(() => document.activeElement?.closest(".option") !== null), true);
    // n: the note. Enter saves it, returns to the question and sends nothing.
    await wide.keyboard.press("n");
    assert.equal((await focused(wide))[0], "note:ask:call-3:2");
    await wide.keyboard.type("keep it short");
    await wide.keyboard.press("Enter");
    assert.deepEqual(answers(), []);
    // A held Enter in the typed answer sends nothing; one Enter sends once.
    await form.getByLabel("Type an answer").focus();
    await form.getByLabel("Type an answer").dispatchEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    await form.getByLabel("Type an answer").dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
    assert.deepEqual(answers(), []);
    await wide.keyboard.press("Enter");
    await wide.locator("#app").getByText(/^Accepted/u).waitFor();
    assert.deepEqual(answers(), ['answer:ask:call-3:[{"questionIndex":0,"kind":"option","optionIndex":1},{"questionIndex":1,"kind":"multi","optionIndices":[1]},{"questionIndex":2,"kind":"custom","text":"Ship 2","notes":"keep it short"}]']);
  });
});

check("a held Enter on a choice moves on once and never sends", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("two", { status: "waiting", ...attention("question", "r2", "Two questions") }), session("b", { status: "running" })]);
    world.pending.set("two", [{ toolCallId: "call-2", params: { questions: [THREE[0], THREE[2]] } }]);
    await open(wide, "/#/s/two");
    const form = wide.locator("#app .qform");
    await form.getByRole("radio").first().focus();
    await wide.keyboard.press("1");
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.up("Enter");
    await form.getByText("Question 2 of 2 Notes").waitFor();
    await wide.keyboard.press("2");
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.up("Enter");
    await wide.locator("#app").getByText(/^Accepted/u).waitFor();
    await wide.waitForTimeout(200);
    assert.deepEqual(answers(), ['answer:two:call-2:[{"questionIndex":0,"kind":"option","optionIndex":0},{"questionIndex":1,"kind":"option","optionIndex":1}]']);
  });
});

check("on touch the form has a note and no key hints, and Enter in its typed answer sends", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  world.pending.set("ask", [QUESTION]);
  await open(page, "/#/s/ask");
  const form = page.locator("#app :is(.qform, .dock-form)");
  await form.getByRole("button", { name: "Add a note" }).click();
  await form.getByLabel("Note").fill("only a note");
  assert.equal(await form.getByRole("button", { name: "Send answer" }).isDisabled(), true, "a note is not an answer");
  await form.getByRole("radio").first().focus();
  assert.equal(await form.locator(".hint:visible").count(), 0, "no key hints on touch");
  await form.getByLabel("Type an answer").fill("Cards");
  await form.getByLabel("Type an answer").press("Enter");
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(answers(), ['answer:ask:call-1:[{"questionIndex":0,"kind":"custom","text":"Cards","notes":"only a note"}]']);
});

check("keys move between previews, search, and hide the list; none fire while typing", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running" }), session("b", { status: "running" }), session("c", { status: "running", title: "Auth fix" })]);
    await open(wide);
    await wide.locator("#side").getByText("Session a", { exact: true }).waitFor();
    await wide.keyboard.press("j");
    await wide.locator('#side .row-main[aria-current="page"]').waitFor();
    const first = await openId(wide);
    assert.match(new URL(wide.url()).hash, /^#\/preview\//u);
    await wide.locator("#app .preview-body").waitFor();
    await wide.keyboard.press("j");
    assert.notEqual(await openId(wide), first);
    assert.match(new URL(wide.url()).hash, /^#\/preview\//u);
    await wide.keyboard.press("k");
    assert.equal(await openId(wide), first);
    assert.deepEqual(world.opens, [], "keyboard focus only selects previews");
    // Letters typed into the preview's reply box are text.
    await reply(wide).waitFor();
    await wide.keyboard.press("p");
    await wide.keyboard.type("jk?");
    assert.equal(await reply(wide).inputValue(), "jk?");
    assert.equal(await openId(wide), first);
    await wide.keyboard.press("Escape");
    await wide.keyboard.press("?");
    await wide.locator("dialog").getByRole("heading", { name: "Help" }).waitFor();
    // A click outside the sheet closes it.
    await wide.mouse.click(8, 8);
    await wide.locator("dialog").waitFor({ state: "hidden" });
    // The palette selects the first matching preview without stamping it.
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await wide.keyboard.type("auth");
    await wide.keyboard.press("Enter");
    await wide.waitForURL(/#\/preview\/c$/u);
    await wide.locator(".band-name", { hasText: "Auth fix" }).waitFor();
    assert.equal(await palette(wide).count(), 0);
    assert.deepEqual(world.opens, []);
    // Hiding the list leaves the selected preview alone: the reply box keeps its focus and text.
    await reply(wide).click();
    await wide.keyboard.type("half");
    await wide.keyboard.press(`${MOD_KEY}+b`);
    await wide.locator("#side").waitFor({ state: "hidden" });
    await wide.keyboard.type(" done");
    assert.equal(await reply(wide).inputValue(), "half done");
    await wide.reload();
    await wide.locator(".band-name", { hasText: "Auth fix" }).waitFor();
    assert.equal(await wide.locator("#side").isVisible(), false);
    await wide.getByRole("button", { name: "Show session list" }).click();
    await wide.locator("#side").getByText("Session a").waitFor();
    assert.deepEqual(world.opens, []);
  });
});

check("palette keys that belong to an input method neither open a match nor close the palette", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running", title: "Auth fix" }), session("b", { status: "running" })]);
    await open(wide);
    await wide.locator("#side").getByText("Auth fix").waitFor();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    const search = palField(wide);
    await search.fill("auth");
    // Enter and Escape that choose or cancel a composition, as Chrome reports them.
    for (const key of ["Enter", "Escape"]) {
      await search.dispatchEvent("keydown", { key, isComposing: true });
      await search.dispatchEvent("keydown", { key, keyCode: 229 });
    }
    assert.equal(await search.inputValue(), "auth");
    assert.equal(await wide.locator("#side .row-main[aria-current=\"page\"]").count(), 0, "no match opened");
    assert.equal(await palette(wide).count(), 1, "the palette stays open");
    await search.press("Enter");
    await wide.locator(".band-name", { hasText: "Auth fix" }).waitFor();
  });
});

check("the palette finds the current session and selects its preview with its draft", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running", title: "Auth fix" }), session("b", { status: "running" })]);
    await open(wide, "/#/s/a");
    await reply(wide).fill("half a thought");
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await wide.keyboard.type("auth");
    await palItem(wide, /Auth fix/u).waitFor();
    assert.equal(await palette(wide).getByRole("option").first().getAttribute("aria-selected"), "true");
    assert.match(await palette(wide).getByRole("option").first().textContent(), /Auth fix/u, "sessions rank first once text is typed");
    await wide.keyboard.press("Enter");
    await palette(wide).waitFor({ state: "detached" });
    await wide.waitForURL(/#\/preview\/a$/u);
    await wide.locator(".preview-band .band-name", { hasText: "Auth fix" }).waitFor();
    assert.equal(await reply(wide).inputValue(), "half a thought");
    assert.deepEqual(world.opens, [], "palette selection is not a conversation open");
  });
});

check("with storage blocked the list toggle still works for the visit", async (page) => {
  await desktop(page, async (wide) => {
    // Safari's private mode and a blocked site both throw on any access.
    await wide.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } }));
    reset([session("a", { status: "running" })]);
    await open(wide, "/#/s/a");
    await wide.locator("#side").getByText("Session a").waitFor();
    await wide.keyboard.press(`${MOD_KEY}+b`);
    await wide.locator("#side").waitFor({ state: "hidden" });
    await wide.getByRole("button", { name: "Show session list" }).click();
    await wide.locator("#side").getByText("Session a").waitFor();
  });
});

check("Enter sends with a hardware keyboard and Shift+Enter adds a line; a touch keyboard keeps Enter", async (page) => {
  reset([session("a")]);
  await desktop(page, async (wide) => {
    await open(wide, "/#/s/a");
    await reply(wide).click();
    await wide.keyboard.type("one");
    await wide.keyboard.press("Shift+Enter");
    await wide.keyboard.type("two");
    assert.deepEqual(sends(), []);
    await wide.keyboard.press("Enter");
    await wide.getByText(/^Accepted/u).waitFor();
    assert.deepEqual(sends(), ["send:a:send:one\ntwo"]);
    // A held Enter sends nothing more. Its row selects the preview and keeps the bound draft.
    await wide.keyboard.type("again");
    await reply(wide).dispatchEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    // An idle session sits in the folded resting tier.
    await wide.locator("#side").getByRole("button", { name: /Resting/u }).click();
    await wide.locator('#side .row-main[aria-current="page"]').click();
    await wide.waitForURL(/#\/preview\/a$/u);
    assert.equal(await reply(wide).inputValue(), "again");
    assert.equal(sends().length, 1);
    assert.deepEqual(world.opens, [], "the row click did not reopen the conversation");
    await wide.getByRole("button", { name: "Conversation" }).click();
    await wide.waitForURL(/#\/s\/a$/u);
    await assertSoon(() => assert.deepEqual(world.opens, ["a:pi-a"]));
    await reply(wide).fill("");
    // A busy agent gets the filled button's delivery.
    change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" })]; });
    await wide.getByRole("button", { name: "Stop" }).waitFor();
    await reply(wide).click();
    await wide.keyboard.type("stop");
    await wide.keyboard.press("Enter");
    await assertSoon(() => assert.deepEqual(sends().slice(1), ["send:a:steer:stop"]));
  });
  reset([session("a")]);
  await open(page, "/#/s/a");
  await reply(page).click();
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  assert.equal(await reply(page).inputValue(), "one\ntwo");
  assert.deepEqual(sends(), []);
});

check("a skill completes by key and a second Enter sends it; Esc closes the list and keeps the text", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    world.skills = [{ name: "commit", description: "Commit" }, { name: "context-md", description: "Context" }, { name: "review", description: "Review" }];
    await open(wide, "/#/s/a");
    await reply(wide).click();
    await wide.keyboard.type("/");
    const list = wide.getByRole("listbox", { name: "Skills" });
    await list.waitFor();
    assert.equal(await list.getByRole("option", { selected: true }).textContent(), "/commitCommit");
    await wide.locator(".reply-keys").getByText("Tab Complete", { exact: false }).waitFor();
    await wide.keyboard.press("ArrowDown");
    assert.match(await list.getByRole("option", { selected: true }).textContent(), /^\/context-md/u);
    await wide.keyboard.press("Enter");
    assert.equal(await reply(wide).inputValue(), "/context-md ");
    assert.equal(await list.count(), 0);
    assert.deepEqual(sends(), [], "a literal / is never sent by completing");
    await wide.keyboard.press("Enter");
    await wide.getByText(/^Accepted/u).waitFor();
    assert.deepEqual(sends(), ["send:a:send:/skill:context-md"]);
    // Tab completes and keeps focus in the box.
    await reply(wide).fill("/re");
    await list.waitFor();
    await wide.keyboard.press("Tab");
    assert.equal(await reply(wide).inputValue(), "/review ");
    assert.equal(await reply(wide).evaluate((box) => document.activeElement === box), true);
    // Esc closes the list and keeps the text; typing opens it again.
    await reply(wide).fill("/co");
    await list.waitFor();
    await wide.keyboard.press("Escape");
    assert.equal(await list.count(), 0);
    assert.equal(await reply(wide).inputValue(), "/co");
    assert.equal(await reply(wide).evaluate((box) => document.activeElement === box), true, "Esc closed the list, not the box");
    await wide.keyboard.type("m");
    await list.waitFor();
    // A click still completes.
    await list.getByRole("option", { name: /\/commit/u }).click();
    assert.equal(await reply(wide).inputValue(), "/commit ");
  });
});

const STEPPED = () => session("a", { workflow: { ...WORKFLOW, lens: undefined } });
const STEP_SKILLS = [{ name: "plan-md", description: "" }, { name: "execute", description: "" }, { name: "review", description: "" }];

check("an empty focused reply box shows the step chips; arrows pick one and Enter sends it as its skill", async (page) => {
  await desktop(page, async (wide) => {
    reset([STEPPED()]);
    world.skills = STEP_SKILLS;
    await wide.setViewportSize({ width: 1440, height: 900 });
    await open(wide, "/#/s/a");
    await reply(wide).click();
    const chips = wide.getByRole("group", { name: "Workflow steps" });
    await chips.waitFor();
    const picked = () => chips.locator(".chip.primary").textContent();
    assert.equal(await picked(), "/execute");
    await wide.locator(".reply-keys").getByText("Send /execute", { exact: false }).waitFor();
    await wide.keyboard.press("ArrowRight");
    assert.equal(await picked(), "/review");
    await wide.keyboard.press("ArrowRight");
    assert.equal(await picked(), "/review", "the pick stops at the last step");
    await wide.locator(".reply-keys").getByText("Send /review", { exact: false }).waitFor();
    await wide.keyboard.press("Enter");
    await wide.getByText(/^Accepted/u).waitFor();
    assert.deepEqual(sends(), ["send:a:send:/skill:review"]);
    // Sent, the pick returns to the server's step, and the hint says so before another Enter.
    await wide.locator(".reply-keys").getByText("Send /execute", { exact: false }).waitFor();
    assert.equal(await picked(), "/execute");
    // Ctrl+U clears the box.
    await reply(wide).fill("some text");
    await wide.keyboard.press("Control+u");
    assert.equal(await reply(wide).inputValue(), "");
    await chips.waitFor();
    const pickedChip = chips.locator(".chip.primary");
    await chips.getByRole("button").first().focus();
    const mark = () => pickedChip.evaluate((el) => getComputedStyle(el).textDecorationLine);
    const before = await mark();
    await wide.keyboard.press("Tab");
    assert.ok(await pickedChip.evaluate((el) => el.matches(":focus-visible")));
    assert.notEqual(await mark(), before, "the picked step also shows keyboard focus");
  });
  // A phone: chips at rest, a tap fills, and Enter in the box still adds a line.
  reset([STEPPED()]);
  world.skills = STEP_SKILLS;
  await open(page, "/#/s/a");
  await reply(page).click();
  const chips = page.getByRole("group", { name: "Workflow steps" });
  await chips.waitFor();
  assert.equal(await page.locator(".reply-keys").isVisible(), false, "no key line on touch");
  await chips.getByRole("button", { name: "/execute" }).click();
  assert.equal(await reply(page).inputValue(), "/execute ");
  assert.deepEqual(sends(), []);
  // The clear control inside the box, only while it has text.
  const clear = page.getByRole("button", { name: "Clear text" });
  await press(page, clear);
  assert.equal(await reply(page).inputValue(), "");
  assert.equal(await clear.isVisible(), false);
  await page.keyboard.press("Enter");
  assert.equal(await reply(page).inputValue(), "\n");
  assert.deepEqual(sends(), []);
});

check("a working agent's reply box reads Steer now, or Queue for later", async (page) => {
  reset([session("a", { status: "running" })]);
  world.busy.add("a");
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Stop" }).waitFor();
  assert.equal(await reply(page).getAttribute("placeholder"), "Steer now, or Queue for later");
  await reply(page).fill("x");
  assert.equal(await page.getByRole("button", { name: "Steer" }).getAttribute("title"), `Deliver now, while it works (${MOD_KEY === "Meta" ? "⌘" : "Ctrl+"}Enter)`);
  assert.equal(await page.getByRole("button", { name: "Queue" }).getAttribute("title"), "Deliver after the agent finishes");
});

check("a marks the shown request read, and does nothing without one", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "waiting", ...attention("ready", "r1", "Ready one") }), session("b")]);
    await open(wide, "/#/s/a");
    await wide.locator("#app").getByText("Ready one").waitFor();
    change(() => { world.sessions = [session("a", { status: "waiting", ...attention("ready", "r2", "Ready two") }), session("b")]; });
    await wide.locator("#app").getByText("Ready two").waitFor();
    await wide.keyboard.press("a");
    await wide.locator("#app").getByText(/^Accepted/u).waitFor();
    assert.deepEqual(world.calls, ["ack:a:r2"]);
    await openSession(wide, "b");
    await wide.keyboard.press("a");
    await wide.waitForTimeout(300);
    assert.deepEqual(world.calls, ["ack:a:r2"]);
    // Typed in the reply box, a is text.
    await reply(wide).click();
    await wide.keyboard.type("a");
    assert.equal(await reply(wide).inputValue(), "a");
  });
});

check("Help lists every key in groups on desktop, the controls on touch, and opens from the bell sheet", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    await open(wide);
    await wide.locator("#side .band-title").waitFor();
    await wide.keyboard.press("?");
    const help = wide.locator("dialog");
    await help.getByRole("heading", { name: "Help" }).waitFor();
    assert.deepEqual(await help.locator("h3").allTextContents(), ["Find", "Session", "Answer", "Views", "Model", "Reply"]);
    const keys = (await help.locator("kbd").allTextContents()).join(" ");
    for (const key of ["j", "k", "/", "n", "p", "i", "a", "?", "S", "u", "v", "1–9", "←", "→", "t", "Esc", "Enter", "Tab", "↑", "↓", "Ctrl+U", "Shift+Enter"]) assert.ok(keys.split(" ").includes(key) || keys.includes(key), `${key} in ${keys}`);
    // Keys sit at the right of their row.
    const row = await help.locator(".keys li").first().evaluate((li) => [li.getBoundingClientRect().right, li.querySelector(".key-caps").getBoundingClientRect().right]);
    assert.ok(Math.abs(row[0] - row[1]) < 2, `right-aligned: ${row}`);
  });
  reset([session("a")]);
  await open(page);
  await page.getByRole("button", { name: "Notifications" }).click();
  await page.locator("dialog").getByRole("button", { name: "Help" }).click();
  const help = page.locator("dialog");
  await help.getByRole("heading", { name: "Help" }).waitFor();
  assert.equal(await help.locator("kbd").count(), 0, "touch lists controls, not keys");
  const words = await help.innerText();
  for (const text of ["4 for you", "The model below the title", "Mark read", "workflow step"]) assert.ok(words.includes(text), text);
  assert.doesNotMatch(words, /\b(band|readout|tier|need you)\b/iu);
});

// ---- look ----

/** A phone in one colour scheme. */
const inScheme = (page, colorScheme, fn, viewport = VIEWPORT) => withPage(page, { viewport, hasTouch: true, colorScheme }, fn);
const token = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

/** WCAG contrast: `rgb()` channels are bytes, `color(srgb …)` mixes already use 0–1. */
function contrast(a, b) {
  const lum = (rgb) => {
    const scale = rgb.startsWith("color(srgb ") ? 1 : 255;
    const [r, g, bl] = rgb.match(/\d+(\.\d+)?/gu).slice(0, 3).map((value) => Number(value) / scale)
      .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

check("the palette follows the device scheme, and controls are flat", async (page) => {
  reset([session("a")]);
  for (const [scheme, page_, accent] of [["light", "#ececea", "#225e66"], ["dark", "#1b1c1f", "#74b6bc"]]) {
    await inScheme(page, scheme, async (themed) => {
      await open(themed, "/#/s/a");
      await themed.getByRole("button", { name: "Send" }).waitFor();
      assert.equal(await token(themed, "--page"), page_);
      assert.equal(await token(themed, "--accent"), accent);
      for (const removed of ["--r-field", "--r-btn", "--t-xl", "--t-label", "--label-track"]) assert.equal(await token(themed, removed), "", `${removed} is gone`);
    });
  }
});

/** The raised keycap: an inset shadow 2px up from the bottom edge. A selected option's 1px ring is not one. */
const SKIRT = /(inset 0px -2px 0px|0px -2px 0px 0px inset)/u;
/** Visible controls that still draw the skirt, by class. */
const skirted = (page) => page.evaluate((source) => {
  const skirt = new RegExp(source, "u");
  return [...document.querySelectorAll(".btn, .send, .chip, .option, .quota, .chip-face, .key-face, .pill, .level")]
    .filter((el) => el.getClientRects().length && skirt.test(getComputedStyle(el).boxShadow)).map((el) => el.className);
}, SKIRT.source);
/** Visible controls filled with the accent. */
const filled = (page) => page.evaluate(async () => {
  // A fill fades in over the hover duration: read it once every running transition has ended.
  await Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => {})));
  const probe = document.createElement("i"); probe.style.color = "var(--accent)"; document.body.append(probe);
  const accent = getComputedStyle(probe).color; probe.remove();
  return [...document.querySelectorAll("button, .chip, .option")].filter((el) => el.getClientRects().length && getComputedStyle(el).backgroundColor === accent)
    .map((el) => el.innerText.trim());
});
const resolved = (page, name) => page.evaluate((n) => { const probe = document.createElement("i"); probe.style.color = `var(${n})`; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; }, name);

check("controls and keyboard hints stay flat on the list, a session, the palette and New session", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("a", { status: "running" })]);
  world.pending.set("ask", [QUESTION]);
  world.usage = { accounts: [{ producer: "p", id: "c", provider: "x", label: "Claude", fetchedAt: Date.now(), windows: [{ id: "5h", label: "5h", remainingPercent: 12 }] }], histories: [], producers: ["p"], hiddenTimeZones: 0 };
  world.busy.add("a");
  await desktop(page, async (wide) => {
    await open(wide);
    await wide.locator("#app .qform .option").first().waitFor();
    await wide.locator(".quota").waitFor();
    // A filter chip in the band.
    await searchFor(wide, "Session");
    await wide.locator(".fleet-row .chip-face").waitFor();
    assert.deepEqual(await skirted(wide), [], "list");
    // The hints show while the pointer is in the form.
    await wide.locator(".qform .option").first().hover();
    const hint = wide.locator(".qform .option .hint").first();
    assert.deepEqual(await hint.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.boxShadow, style.borderWidth, style.backgroundColor];
    }), ["none", "0px", await resolved(wide, "--chosen")], "a flat, tinted hint");
    await open(wide, "/#/s/a");
    await wide.getByRole("button", { name: "Stop" }).waitFor();
    assert.deepEqual(await skirted(wide), [], "session");
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palette(wide).waitFor();
    assert.deepEqual(await skirted(wide), [], "palette");
    await wide.keyboard.press("Escape");
    await open(wide);
    await wide.getByRole("button", { name: "New session" }).click();
    await wide.getByRole("radio", { name: /beta/u }).check();
    assert.deepEqual(await skirted(wide), [], "New session");
  });
});

check("dialogs: New session keeps long paths and both actions in reach, with a handle only below 700", async (page) => {
  reset([session("a")]);
  const path = `/src/${"verylongdirectory".repeat(8)}/beta`;
  await page.route("**/api/new", (route) => route.fulfill({ json: { repos: ["/src/alpha", path], favorites: [], missing: [], worktree: false, groups: [] } }));
  await open(page);
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("radio", { name: /beta/u }).check();
  const dialog = sheet(page);
  const chosen = dialog.locator(".option:has(:checked)");
  assert.equal(await dialog.evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--paper"));
  assert.deepEqual(await filled(page), ["Start session"]);
  assert.deepEqual(await chosen.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderWidth]), [await resolved(page, "--soft"), "0px"]);
  assert.equal(await chosen.locator(".path").textContent(), path);
  for (const width of [699, 700, 1440, 340]) {
    await page.setViewportSize({ width, height: 667 });
    assert.equal(await dialog.locator(".grabber").isVisible(), width < 700, `handle at ${width}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  assert.ok(await dialog.evaluate((el) => [el, ...el.querySelectorAll(".repos, .option, .path, button")].every((item) => item.scrollWidth <= item.clientWidth + 1)), "no sideways scroll at double text size");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await sheetGone(page);
  assert.deepEqual(world.calls, []);
});

check("dialogs: keyboard selection moves one tint; hints stay flat", async (page) => {
  reset([session("a")]);
  await open(page);
  await page.getByRole("button", { name: "Search" }).click();
  const current = palette(page).locator('[aria-selected="true"]');
  const first = await current.innerText();
  await page.keyboard.press("ArrowDown");
  assert.notEqual(await current.innerText(), first);
  assert.equal(await current.evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--chosen"));
  assert.deepEqual(await palette(page).locator("kbd").first().evaluate((el) => [getComputedStyle(el).borderWidth, getComputedStyle(el).boxShadow]), ["0px", "none"]);
  assert.deepEqual(await filled(page), []);
  await palField(page).fill("long pasted query ".repeat(40));
  const search = palItem(page, /^Filter sessions by/u);
  assert.equal((await search.boundingBox()).height, 44, "a long paste leaves room for the other results");
});

check("dialogs: Board cards and Usage use paper in both schemes, with no request stripes or raised periods", async (page) => {
  reset(BOARD_FLEET());
  world.usage = USAGE_DATA();
  for (const scheme of ["light", "dark"]) {
    await inScheme(page, scheme, async (view) => {
      await open(view, "/#/board");
      await view.locator(".board .row").first().waitFor();
      const paper = await resolved(view, "--paper");
      assert.ok(await view.locator(".board .row").evaluateAll((rows, bg) => rows.every((row) => getComputedStyle(row).backgroundColor === bg && getComputedStyle(row).borderLeftWidth === "0px"), paper));
      await open(view, "/#/usage");
      await usage(view).locator(".usage-bars").waitFor();
      assert.equal(await usage(view).evaluate((el) => getComputedStyle(el).backgroundColor), paper);
      const current = view.locator('.periods [aria-pressed="true"]');
      assert.deepEqual(await current.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).boxShadow]), [await resolved(view, "--accent"), "none"]);
    }, WIDE_1200);
  }
});

check("each screen fills at most one control with the accent, by precedence", async (page) => {
  // The list alone holds no fill candidate.
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("a")]);
  world.pending.set("ask", [QUESTION]);
  await open(page);
  await rowOf(page, "Session ask").getByRole("button", { name: "Answer Session ask" }).waitFor();
  assert.deepEqual(await filled(page), [], "list alone");
  // An idle session: Send.
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Send", exact: true }).waitFor();
  await assertSoon(async () => assert.deepEqual(await filled(page), ["Send"], "idle session"));
  // A session whose question has no answer yet: Send keeps the fill; once the form can send, its submit takes it.
  change(() => { world.sessions = [...world.sessions, session("ask2", { status: "waiting", ...attention("question", "r2", "Which layout?") })]; });
  world.pending.set("ask2", [QUESTION]);
  await open(page, "/#/s/ask2");
  await page.getByRole("radio").first().waitFor();
  // On a phone the form's key docks and the composer hides: nothing is filled until the form can send.
  await assertSoon(async () => assert.deepEqual(await filled(page), [], "question not yet answered"));
  await page.getByRole("radio").first().check();
  await assertSoon(async () => assert.deepEqual(await filled(page), ["Send answer"], "question session"));
  // A paged form: Next question takes the fill from the first question on.
  change(() => { world.sessions = [...world.sessions, session("ask3", { status: "waiting", ...attention("question", "r3", "Two") })]; });
  world.pending.set("ask3", [{ toolCallId: "call-2", params: { questions: [THREE[0], THREE[2]] } }]);
  await open(page, "/#/s/ask3");
  await assertSoon(async () => assert.deepEqual(await filled(page), ["Next question"], "paged form"));
  await desktop(page, async (wide) => {
    reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("ready", { status: "waiting", ...attention("ready", "r2", "Done") }), session("a")]);
    world.pending.set("ask", [QUESTION]);
    // Split with nothing open: the right pane's form takes the fill once it can send.
    await open(wide);
    await wide.locator("#app .qform").waitFor();
    await assertSoon(async () => assert.deepEqual(await filled(wide), ["Send"], "right pane, nothing chosen"));
    await wide.locator("#app").getByRole("radio").first().check();
    await assertSoon(async () => assert.deepEqual(await filled(wide), ["Send answer"], "right pane form"));
    // A ready preview keeps Conversation explicit but outlined; Send is its one filled action.
    change(() => { world.sessions = world.sessions.filter((row) => row.id !== "ask"); });
    await wide.locator("#app .conversation-key").waitFor();
    await assertSoon(async () => assert.deepEqual(await filled(wide), ["Send"], "right pane ready"));
    // Split beside an open session: the session's Send.
    await open(wide, "/#/s/a");
    await wide.getByRole("button", { name: "Send", exact: true }).waitFor();
    await assertSoon(async () => assert.deepEqual(await filled(wide), ["Send"], "split"));
    // New session: Start session once a repo is chosen.
    await wide.getByRole("button", { name: "New session" }).first().click();
    await wide.getByRole("radio", { name: /beta/u }).check();
    await assertSoon(async () => assert.deepEqual(await filled(wide), ["Start session"], "New session"));
    await wide.keyboard.press("Escape");
    // Delete's confirm: nothing filled; Delete is error-outlined.
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Delete…/u).click();
    const remove = palette(wide).getByRole("button", { name: "Delete", exact: true });
    await remove.waitFor();
    await assertSoon(async () => assert.deepEqual(await filled(wide), [], "Delete confirm"));
    const [colour, border, error] = [await remove.evaluate((el) => getComputedStyle(el).color), (await remove.evaluate((el) => getComputedStyle(el).boxShadow)).split(" 0px")[0], await resolved(wide, "--error")];
    assert.deepEqual([colour, border], [error, error], "Delete is error text and border");
    assert.equal(await remove.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)", "Delete has no fill");
  });
});

check("success and warning read on the band and readout, and control edges at 3:1, in both schemes", async (page) => {
  reset([session("a")]);
  for (const scheme of ["light", "dark"]) {
    await inScheme(page, scheme, async (themed) => {
      await open(themed, "/#/s/a");
      await themed.locator(".readout").waitFor();
      const surfaces = ["--paper", "--page", "--band", "--plate"];
      const lightness = [];
      for (const bg of surfaces) {
        const surface = await resolved(themed, bg);
        lightness.push(contrast(surface, "rgb(0, 0, 0)"));
        for (const fg of ["--text", "--muted", "--accent", "--success", "--warning", "--error", "--edge"]) {
          const ratio = contrast(await resolved(themed, fg), surface);
          assert.ok(ratio >= (fg === "--edge" ? 3 : 4.5), `${scheme} ${fg} on ${bg}: ${ratio.toFixed(2)}`);
        }
      }
      if (scheme === "light") assert.ok(lightness.slice(1).every((level, i) => level < lightness[i]), "page, band and plate step darker from paper");
    });
  }
});

check("Inbox rows: bold request and fault words work without colour, even when a fault has no text", async (page) => {
  reset([...WORDS_FLEET(), session("bare", { status: "error" }), session("other", { status: "error", lens: { doing: "Checking the files" } })]);
  await open(page);
  await rowOf(page, "Session bare").waitFor();
  for (const title of ["Asks row", "Blocked row", "Ready row", "Error row", "Session bare", "Session other"]) {
    const row = rowOf(page, title);
    assert.equal(await row.evaluate((el) => getComputedStyle(el).borderLeftWidth), "0px", title);
    const word = row.locator(".state-word").first();
    assert.equal(await word.evaluate((el) => getComputedStyle(el).fontWeight), title === "Ready row" ? "400" : "700", title);
    if (title.startsWith("Session")) {
      assert.equal(await word.innerText(), "Error");
      assert.equal(await word.evaluate((el) => getComputedStyle(el).color), await resolved(page, "--error"));
    }
  }
  assert.equal(await rowOf(page, "Session other").locator(".line-text").textContent(), "Checking the files");
});

check("inline code and paths sit on a tint, not the readout's surface", async (page) => {
  reset([session("a", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r1", kind: "ready", text: "Done.", artifact: "/tmp/notes.md" } } })]);
  say("a", "assistant", "Run `pi-hub` now.\n\n```\nnpm test\n```");
  await open(page, "/#/s/a");
  await page.locator(".md code").first().waitFor();
  // Each tint resolves the `--code` token where it sits: the plate on the page, the page inside the request block.
  const surface = (selector, name) => page.locator(selector).first().evaluate((el, n) => {
    const probe = document.createElement("i"); probe.style.backgroundColor = `var(${n})`; el.parentElement.append(probe);
    const value = getComputedStyle(probe).backgroundColor; probe.remove(); return value;
  }, name);
  const bg = (selector) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  for (const [selector, tint] of [[".md p code", "--code"], [".md-code", "--soft"], [".block .path", "--code"]]) {
    const value = await bg(selector);
    assert.equal(value, await surface(selector, tint), `${selector} sits on ${tint}`);
    assert.notEqual(value, "rgba(0, 0, 0, 0)", `${selector} has a tint`);
  }
  assert.equal(await bg(".readout"), "rgba(0, 0, 0, 0)");
  assert.equal(await bg(".chat-band"), await surface(".readout", "--paper"));
});

check("band buttons are icons from the bundled font's one set", async (page) => {
  reset([session("a")]);
  await open(page);
  await page.locator(".band-title").waitFor();
  const sizes = () => page.locator(".brand .icon, .band .icon-btn .icon, .back .icon, .list-dock .icon").evaluateAll((icons) => [...new Set(icons.map((el) => getComputedStyle(el).fontSize))]);
  assert.deepEqual(await sizes(), ["20px"], "brand, band and dock actions");
  // Below 760 Search and New sit in the list's dock: the same icon set.
  for (const [name, glyph] of [["Search", webIcons.search], ["New session", webIcons.plus], ["Notifications", webIcons.bell]]) {
    const button = page.locator(".band, .list-dock").getByRole("button", { name, exact: true });
    assert.equal(await button.locator(".icon").getAttribute("data-icon"), glyph, `${name} has its icon`);
    assert.equal((await button.textContent()).trim(), "", `${name} has no text glyph`);
  }
  await open(page, "/#/s/a");
  assert.equal(await page.locator(".chat-band").getByRole("button", { name: "Search" }).locator(".icon").getAttribute("data-icon"), webIcons.search);
  assert.equal(await page.locator(".chat-band .back .icon").getAttribute("data-icon"), webIcons.back, "Back is an icon");
  assert.deepEqual(await sizes(), ["20px"], "the session's actions match");
});

check("Hub's labels and headings are sentence case, never CSS capitals", async (page) => {
  reset([session("ask", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r1", kind: "ready", text: "Done.", recommendation: "Ship it" } } }), session("run", { status: "running" }), session("q")]);
  await open(page);
  await page.locator(".tier-head").first().waitFor();
  const heads = await page.locator(".tier-head").evaluateAll((els) => els.map((el) => el.firstChild.textContent));
  assert.deepEqual(heads, ["For you", "Working", "Resting"]);
  const capitals = () => page.evaluate(() => [...document.querySelectorAll(".label, .card-label, .ro-label, .state-word, .tier-head, .lane-head, .usage-head")]
    .filter((el) => getComputedStyle(el).textTransform === "uppercase").map((el) => el.className));
  assert.deepEqual(await capitals(), [], "list");
  await open(page, "/#/s/ask");
  await page.locator(".block .label").first().waitFor();
  assert.deepEqual(await page.locator(".block .label").allTextContents(), ["Recommends"]);
  assert.deepEqual(await capitals(), [], "session");
});

check("Inbox rows: bold tier headings have plain muted counts and no rule", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("ready", "r1", "Done.") }), session("bad", { status: "error" }), session("run", { status: "running" })]);
  await open(page);
  await page.locator('.tier-head[data-tier="health"]').waitFor();
  for (const head of await page.locator(".tier-head").all()) {
    assert.deepEqual(await head.evaluate((el) => [getComputedStyle(el).fontWeight, getComputedStyle(el, "::after").content]), ["700", "none"]);
    assert.deepEqual(await head.locator(".tier-count").evaluate((el) => [getComputedStyle(el).fontWeight, getComputedStyle(el).color]), ["400", await resolved(page, "--muted")]);
  }
});

check("the fleet line counts each tier in words in tier order, and a tap brings its tier into view", async (page) => {
  reset([
    session("ask", { status: "waiting", ...attention("ready", "r1", "Done.") }), session("bad", { status: "error" }),
    ...Array.from({ length: 14 }, (_, index) => session(`run${index}`, { status: "running" })),
    ...Array.from({ length: 30 }, (_, index) => session(`q${index}`, { title: `Quiet ${index}` })),
  ]);
  // A long account name shortens before the reading; it never widens the page.
  world.usage = { accounts: [{ producer: "p", id: "c", provider: "x", label: "Codex team account with a very long name", fetchedAt: Date.now(), windows: [{ id: "5h", label: "5h", remainingPercent: 91 }] }], histories: [], producers: ["p"], hiddenTimeZones: 0 };
  await open(page);
  await page.locator(".fleet-group").first().waitFor();
  assert.deepEqual(await page.locator(".fleet-group").allTextContents(), ["1 for you", "1 fault", "14 working", "30 resting"]);
  // The number carries the tier's tone; the word stays muted.
  const tone = (tier) => page.locator(`.fleet-group.${tier} b`).evaluate((el) => getComputedStyle(el).color);
  assert.equal(await tone("needs-you"), await resolved(page, "--warning"));
  assert.equal(await tone("health"), await resolved(page, "--error"));
  assert.equal(await tone("active"), await resolved(page, "--success"));
  for (const height of await page.locator(".fleet-group").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))) assert.ok(height >= 44, `hit box ${height}`);
  // The quota is a muted reading at the line's end: the percent stays whole, the name gives way, nothing scrolls sideways.
  const quota = page.locator(".fleet-row .quota");
  assert.equal(await quota.textContent(), "Codex team account with a very long name 91% left");
  assert.equal(await quota.evaluate((el) => getComputedStyle(el).color), await resolved(page, "--muted"));
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const fit = await page.evaluate(() => { const left = document.querySelector(".quota-left"); const q = document.querySelector(".fleet-row .quota"); const g = document.querySelector(".fleet-group");
      return { left: left.scrollWidth <= left.clientWidth + 0.5 && left.getBoundingClientRect().right <= innerWidth, over: document.documentElement.scrollWidth - innerWidth, same: Math.abs(q.getBoundingClientRect().top - g.getBoundingClientRect().top) < 2 }; });
    // At 390 the name gives way so the reading stays beside the counts; at 320 it may wrap under them.
    assert.deepEqual(fit, { left: true, over: 0, same: width === 390 ? true : fit.same }, `at ${width}`);
  }
  await page.setViewportSize(VIEWPORT);
  // A folded tier unfolds, then scrolls under the band.
  assert.equal(await page.getByText("Quiet 2", { exact: true }).count(), 0);
  await page.locator(".fleet-group.quiet").click();
  await page.getByText("Quiet 2", { exact: true }).waitFor();
  const place = await page.evaluate(() => ({ head: document.querySelector('.tier-head[data-tier="quiet"]').getBoundingClientRect().top, band: document.querySelector(".band").getBoundingClientRect().bottom }));
  assert.ok(Math.abs(place.head - place.band) < 2, JSON.stringify(place));
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.tier), "quiet", "focus follows to the tier");
  // A live update rebuilds the list; focus stays on the tier.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "bad" ? { ...row, title: "Still bad" } : row); });
  await page.getByText("Still bad").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.tier), "quiet", "focus survives a live update");
  // A search that hides a tier hides its count too: the line counts only what is listed.
  await searchFor(page, "Quiet");
  await assertSoon(async () => assert.deepEqual(await page.locator(".fleet-group").allTextContents(), ["30 resting"]));
});

check("workspace: the fleet counts follow filters without meter ticks; headings keep the dashboard's tier marks", async (page) => {
  reset([ASK("q", "Asker"), session("a", { status: "running", title: "Client" }), session("b", { status: "running", title: "Server" })]);
  await open(page);
  await page.locator(".tier-head").first().waitFor();
  const groups = page.locator(".fleet-group");
  assert.deepEqual(await groups.allTextContents(), ["1 for you", "2 working"]);
  for (const tier of ["needs-you", "active"]) {
    assert.equal(await page.locator(`.tier-head[data-tier="${tier}"] .icon`).first().getAttribute("data-icon"), nerdIcons.tiers[tier]);
  }
  await searchFor(page, "Server");
  await assertSoon(async () => assert.deepEqual(await groups.allTextContents(), ["1 working"]));
});

check("Inbox rows: a short left edge marks explicit preview and chat, never the default request", async (page) => {
  reset(WORDS_FLEET());
  await page.setViewportSize(WIDE);
  await open(page);
  await page.locator("#side .row-main[aria-details]").waitFor();
  const edges = () => page.locator("#side .row").evaluateAll((rows) => rows.flatMap((row) => {
    const edge = getComputedStyle(row, "::after");
    return edge.content === "none" ? [] : [[row.querySelector(".title").textContent, edge.left, edge.top, edge.bottom, edge.width, edge.backgroundColor]];
  }));
  assert.deepEqual(await edges(), []);
  const ask = rowOf(page, "Asks row");
  await ask.locator(".row-main").click();
  for (const path of ["#/preview/q", "#/s/q"]) {
    await page.waitForURL((url) => url.hash === path);
    await ask.locator('[aria-current="page"]').waitFor();
    assert.deepEqual(await edges(), [["Asks row", "0px", "12px", "12px", "3px", await resolved(page, "--ink")]]);
    assert.equal(await ask.locator(".line-text").evaluate((el) => getComputedStyle(el).textDecorationLine), "none");
    if (path === "#/preview/q") await page.getByRole("button", { name: "Conversation" }).click();
  }
});

const READOUT = () => session("a", { status: "running", workflow: { ...WORKFLOW, lens: { ...LENS, progress: { completed: 5, total: 8 } } },
  model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, contextUsage: { tokens: 86_000, window: 200_000 } });
const READOUT_KIDS = [session("k1", { kind: "subagent", parentId: "a", status: "running", agentName: "critic" }), session("k2", { kind: "subagent", parentId: "a", status: "running", agentName: "scout" })];
/** What the readout shows, in drop-order names; a reading counts when it has a box inside the strip. */
const READOUT_PARTS = { state: ".ro-state", step: ".ro-step", pos: ".ro-pos", cells: ".ro-cells", tasks: ".ro-tasks .count", ctxWord: ".ro-ctx .ro-label", ctxCells: ".ro-ctx-cells", ctx: ".ro-ctx .count", sub: ".ro-sub", model: ".ro-model" };
const readoutShows = (page, width) => page.evaluate(async ([parts, w]) => {
  const root = document.querySelector(".readout");
  if (w) { root.style.width = `${w}px`; await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); }
  const edge = root.getBoundingClientRect();
  const seen = Object.entries(parts).filter(([, selector]) => { const el = root.querySelector(selector); const box = el?.getBoundingClientRect(); return el && el.getClientRects().length && box.width > 0 && box.right <= edge.right + 0.5; }).map(([name]) => name);
  return { seen, height: root.offsetHeight, over: root.scrollWidth - root.clientWidth };
}, [READOUT_PARTS, width]);
/** The readout's keys: three siblings, never nested. */
const readoutKeys = (page) => page.evaluate(() => [...document.querySelectorAll(".readout button")].map((button) => [button.className.split(" ")[0], button.parentElement.classList.contains("readout"), button.getBoundingClientRect().height]));

check("the readout has three sibling keys at 390, 760 and 1440: the summary, subagents and the model, each opening only its own panel", async (page) => {
  // No workflow, so `↳N` keeps its place at 390; the drop order has its own check.
  reset([{ ...READOUT(), workflow: undefined }, ...READOUT_KIDS]);
  for (const width of [390, TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.locator(".readout .ro-model").waitFor();
    assert.deepEqual(await readoutKeys(page), [["ro-summary", true, 44], ["ro-sub", true, 44], ["ro-model", true, 44]], `keys at ${width}`);
    const { seen } = await readoutShows(page);
    for (const name of ["state", "ctx", "sub", "model"]) assert.ok(seen.includes(name), `${name} at ${width}: ${seen}`);
    if (width >= TABLET) assert.ok(seen.includes("ctxCells"), `context cells at ${width}: ${seen}`);
    else assert.equal(seen.includes("ctxCells"), false, "no context cells below the tablet step");
    assert.match(await page.locator(".ro-summary").textContent(), /Working.*CTX.*43%$/u);
    assert.equal(await page.locator(".ro-model").textContent(), "opus4.5 high");
    assert.equal(await page.locator(".ro-model").getAttribute("aria-label"), "Model opus4.5, thinking high");
    const disclosure = width < TABLET ? ".ro-summary" : ".band-name-row";
    assert.equal(await page.locator(`${disclosure} .ro-chev`).isVisible(), true, `summary chevron at ${width}`);
    // The model key opens the model panel and not the summary.
    const summaries = () => page.locator(".card-host:visible .card-body, dialog .card-sheet").count();
    const before = await summaries();
    await page.locator(".ro-model").click();
    await page.locator(".model-panel:visible").getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
    assert.equal(await summaries(), before, `model opens no summary at ${width}`);
    assert.equal(before, 0);
    await page.keyboard.press("Escape");
    await page.locator(".model-panel:visible").waitFor({ state: "detached" });
    // The summary key opens the summary and not the model panel.
    await page.locator(".ro-summary").click();
    await page.locator(".card-host:visible .card-body, dialog .card-sheet").first().waitFor();
    assert.equal(await page.locator(".model-panel:visible").count(), 0, `summary opens no model panel at ${width}`);
    if (width < TABLET) await page.keyboard.press("Escape");
    // `↳N` opens the subagents and neither of the others.
    await page.locator(".readout .ro-sub").click();
    await page.locator(".subs-panel:visible").getByText("critic").waitFor();
    assert.equal(await page.locator(".model-panel:visible").count(), 0);
    await page.keyboard.press("Escape");
  }
});

check("the readout shows the context percent at every width, in the warning tone from 80 percent", async (page) => {
  reset([{ ...READOUT(), contextUsage: { tokens: 170_000, window: 200_000 } }]);
  await page.setViewportSize({ width: 340, height: 700 });
  await open(page, "/#/s/a");
  await page.locator(".ro-ctx.warn .count", { hasText: "85%" }).waitFor();
  assert.ok((await readoutShows(page, 250)).seen.includes("ctx"), "the percent never drops");
});

check("a narrow readout drops the task reading, context cells, the CTX word, the step place, then Helpers to ↳N and the count; state, percent and model stay on one line", async (page) => {
  reset([READOUT(), ...READOUT_KIDS]);
  // At 390 and 340, as mock frame E: the step stays without its place; no task reading at all.
  for (const width of [390, 340]) {
    await page.setViewportSize({ width, height: 700 });
    await open(page, "/#/s/a");
    await page.locator(".readout .ro-model").waitFor();
    const { seen } = await readoutShows(page);
    for (const name of ["state", "step", "ctx", "model"]) assert.ok(seen.includes(name), `${name} at ${width}: ${seen}`);
    assert.equal(seen.includes("tasks") || seen.includes("cells"), false, `no task reading at ${width}: ${seen}`);
  }
  // Context cells exist from the tablet step, so the whole order is measured there.
  // The tablet step rebuilds the band: measure the readout it leaves, not the one it replaces.
  const phoneBand = await page.locator(".chat-band").elementHandle();
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.waitForFunction((band) => !band.isConnected, phoneBand);
  await page.locator(".ro-ctx-cells").waitFor();
  const order = ["tasks", "ctxCells", "ctxWord", "pos", "sub"];
  let dropped = 0;
  // Each narrower line hides the next readings in order, and never more than the line needs.
  for (const width of [760, 520, 480, 440, 420, 400, 380, 340, 320, 300, 280, 260, 240]) {
    const shown = await readoutShows(page, width);
    // A task count never shows without its cells: a bare count beside the step reads as its place.
    assert.equal(shown.seen.includes("tasks"), shown.seen.includes("cells"), `count and cells together at ${width}: ${shown.seen}`);
    const hidden = order.filter((name) => !shown.seen.includes(name));
    assert.deepEqual(hidden, order.slice(0, hidden.length), `in order at ${width}: ${shown.seen}`);
    assert.ok(hidden.length >= dropped, `monotonic at ${width}`);
    dropped = hidden.length;
    for (const name of ["state", "ctx", "model"]) assert.ok(shown.seen.includes(name), `${name} at ${width}: ${shown.seen}`);
    assert.equal(shown.height, 44, `one line at ${width}`);
  }
  assert.equal(dropped, order.length, "all five drop at the narrowest");
  // Mock frame E at 390: the step without its place, Helpers whole, the model and Next keep their text.
  change(() => { world.sessions = [...world.sessions, session("other", { status: "waiting", ...attention("question", "q-o", "Which?") })]; });
  await page.setViewportSize({ width: 390, height: 700 });
  await open(page, "/#/s/a");
  await page.locator(".readout .next-key").waitFor();
  await hubFonts(page);
  await assertSoon(async () => {
    const shown = await readoutShows(page);
    assert.equal(shown.seen.includes("pos"), false, `no step place at 390: ${shown.seen}`);
    for (const name of ["state", "step", "ctx", "sub", "model"]) assert.ok(shown.seen.includes(name), `${name} at 390: ${shown.seen}`);
    assert.equal(await page.locator(".readout .ro-sub").innerText(), "Helpers 2");
  });
});

check("a subagent's readout shows its model as text, not a key", async (page) => {
  reset([session("p", { status: "running" }), session("k", { kind: "subagent", parentId: "p", status: "running", agentName: "critic", model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "low" } })]);
  for (const width of [390, TABLET]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/p/a/k");
    await page.locator(".readout .ro-model", { hasText: "opus4.5 low" }).waitFor();
    assert.equal(await page.locator(".readout button.ro-model").count(), 0);
    assert.equal(await page.getByRole("button", { name: /^Model/u }).count(), 0);
  }
});

check("the phone layout has no sideways scroll and every tappable keeps a 44px box", async (page) => {
  // A long step name at step 11 of 12: the readout and WHERE must fit at 340.
  const steps = Array.from({ length: 12 }, (_, index) => ({ id: `step-${index}`, short: index === 10 ? "document-review" : `S${index}` }));
  const long = { ...READOUT(), workflow: { ...READOUT().workflow, steps, activeIndex: 10 } };
  reset([long, ...READOUT_KIDS, session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("bad", { status: "error" })]);
  // Two questions with a preview: the row shows its Answer key and count; the form shows marks and the preview.
  const twoQuestions = { ...QUESTION.params.questions[0], options: [{ label: "Transcript", description: "", preview: "a | b" }, { label: "Bubbles", description: "" }] };
  world.pending.set("ask", [{ toolCallId: "call-2", params: { questions: [twoQuestions, { ...twoQuestions, header: "Again" }] } }]);
  world.busy.add("a");
  // An attachment chip in the chat.
  say("a", "user", '<skill name="review" location="/s/review/SKILL.md">\nBody\n</skill>\n\ncheck it');
  // Links inside prose are text, not keys; the rest keep 44 by 44, or 44 tall for wide controls.
  const small = () => page.evaluate(() => [...document.querySelectorAll("button, a[href], summary, input:not([type=radio]):not([type=checkbox]), textarea")]
    .filter((el) => el.getClientRects().length && !el.closest(".md"))
    .map((el) => { const box = el.getBoundingClientRect(); return [el.className || el.tagName, Math.round(box.width), Math.round(box.height)]; })
    .filter(([, width, height]) => width < 43.5 || height < 43.5));
  for (const width of [340, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    await page.getByText("2 questions").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `list scrolls sideways at ${width}`);
    assert.deepEqual(await small(), [], `list hit boxes at ${width}: ${JSON.stringify(await small())}`);
    const ask = rowOf(page, "Session ask");
    const [link, answer] = await Promise.all([ask.locator(".row-main").boundingBox(), ask.locator(".answer-key").boundingBox()]);
    assert.ok(answer.y >= link.y + link.height, `Answer must not cover the session identity at ${width}`);
    await open(page, "/#/s/a");
    await page.getByRole("button", { name: "Stop" }).waitFor();
    await page.locator(".attach summary").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `chat scrolls sideways at ${width}`);
    assert.deepEqual(await small(), [], `chat hit boxes at ${width}: ${JSON.stringify(await small())}`);
    // The summary never widens the sheet.
    await page.locator(".ro-summary").click();
    await card(page).locator(".card-body").waitFor();
    assert.ok(await card(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `card scrolls sideways at ${width}`);
    await page.keyboard.press("Escape");
    // The paged form: its keys keep 44px, and it never scrolls sideways.
    await open(page, "/#/s/ask");
    await page.locator(".qform .preview").waitFor();
    await page.getByRole("button", { name: "Add a note" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `form scrolls sideways at ${width}`);
    assert.deepEqual(await small(), [], `form hit boxes at ${width}: ${JSON.stringify(await small())}`);
  }
});

// ---- session summary ----

const SUMMARY = () => session("a", {
  status: "waiting",
  context: { version: 1, updatedAt: 10, progress: { goal: "Restyle the web app", updatedAt: 10 } },
  workflow: { ...WORKFLOW, lens: { ...LENS, list: { label: "Phase 2", items: [
    { state: "done", text: "Item one" }, { state: "done", text: "Item two" }, { state: "done", text: "Item three" },
    { state: "active", text: "Item four" }, { state: "pending", text: "Item five" }, { state: "pending", text: "Item six" },
  ], before: 2, after: 4 } } },
  activity: { recent: [{ tool: "edit", detail: "newest.js", at: Date.now() - 5_000 }, { tool: "read", detail: "middle.js", at: Date.now() - 60_000 }, { tool: "grep", detail: "oldest", at: Date.now() - 120_000 }] },
});
const SAID = "First line of the reply.\nSecond line of the reply.\nThird line that only shows when opened.";
const host = (page) => page.locator(".card-host:visible");

check("the readout opens the summary as a sheet on a phone and i toggles only its Details", async (page) => {
  reset([{ ...SUMMARY(), statusEvidence: EVIDENCE() }]);
  fill("a", 6);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").waitFor();
  await page.keyboard.press("i");
  await card(page).getByText("Item four").waitFor();
  assert.equal(await sheet(page).evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--plate"));
  await card(page).locator(".details-key").focus();
  await page.keyboard.press("i");
  assert.equal(await card(page).locator(".details-key").getAttribute("aria-expanded"), "true");
  assert.ok(await card(page).locator(".details-key:focus").count(), "Details keeps keyboard focus");
  change(() => { world.sessions = [{ ...world.sessions[0], status: "running", activity: { current: { tool: "read", detail: "main.ts", at: Date.now() } } }]; });
  await card(page).getByText("read main.ts").waitFor();
  assert.ok(await card(page).locator(".details-key:focus").count(), "Details keeps focus through a live tool update");
  await page.keyboard.press("i");
  assert.equal(await card(page).locator(".details-key").getAttribute("aria-expanded"), "false");
  await card(page).getByRole("button", { name: "Close" }).click();
  // One point below the step is still a phone: a sheet.
  await page.setViewportSize({ width: TABLET - 1, height: 1000 });
  await page.locator(".ro-summary").click();
  await card(page).getByText("Item four").waitFor();
  await page.keyboard.press("Escape");
});

check("session sheet: the title, readings and i open one summary under the header from 760, i folds Details", async (page) => {
  reset([{ ...SUMMARY(), statusEvidence: EVIDENCE() }]);
  fill("a", 6);
  for (const width of [TABLET, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await open(page, "/#/s/a");
    const readings = page.locator(".ro-summary");
    const title = page.locator(".chat-band .band-id");
    await readings.waitFor();
    assert.equal(await host(page).count(), 0, `closed at ${width}`);
    const top = () => page.locator(".transcript").evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await top();
    await readings.click();
    await host(page).getByText("Item four").waitFor();
    assert.equal(await card(page).count(), 0, "no modal");
    assert.equal(await title.getAttribute("aria-expanded"), "true");
    assert.ok(await top() > before + 40, "the transcript moves down");
    const box = await host(page).evaluate((el) => ({ readout: document.querySelector(".readout").getBoundingClientRect().bottom, top: el.getBoundingClientRect().top, max: getComputedStyle(el).maxHeight }));
    assert.ok(Math.abs(box.top - box.readout) < 2, `under the readout at ${width}`);
    assert.equal(box.max, "500px", "at most 50dvh");
    await title.click();
    await host(page).waitFor({ state: "detached" });
    await title.click();
    assert.equal(await readings.getAttribute("aria-expanded"), "true");
    await readings.click();
    assert.equal(await readings.getAttribute("aria-expanded"), "false");
    await page.keyboard.press("i");
    await host(page).locator(".details-key").waitFor();
    await page.keyboard.press("i");
    await host(page).getByText("tmux session present").waitFor();
    await page.keyboard.press("i");
    assert.equal(await host(page).locator(".details-key").getAttribute("aria-expanded"), "false");
    await title.click();
    const actions = page.locator(".chat-band").getByRole("button", { name: "Actions", exact: true });
    await actions.click();
    await palItem(page, /^Archive/u).waitFor();
    change(() => { world.sessions[0].title = `Renamed at ${width}`; });
    await title.getByText(`Renamed at ${width}`).waitFor();
    await page.keyboard.press("Escape");
    await assertSoon(async () => assert.ok(await actions.evaluate((el) => el === document.activeElement), "focus returns to Actions"));
  }
  await reply(page).fill("keep this draft");
  const transcript = await page.locator(".transcript").elementHandle();
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${MOD_KEY}+b`);
  await page.waitForFunction(() => !document.querySelector("#side .tier-head"));
  assert.equal(await host(page).count(), 0, "hiding the list keeps the summary closed");
  await page.locator(".ro-summary").click();
  await host(page).getByText("Item four").waitFor();
  assert.equal(await page.locator(".readout").isVisible(), true);
  assert.equal(await transcript.evaluate((el) => el.isConnected), true, "the transcript is kept");
  assert.equal(await reply(page).inputValue(), "keep this draft");
  await page.locator(".ro-summary").click();
  await page.keyboard.press(`${MOD_KEY}+b`);
  await host(page).waitFor({ state: "detached" });
  assert.equal(await transcript.evaluate((el) => el.isConnected), true, "the transcript is kept");
  assert.equal(await reply(page).inputValue(), "keep this draft");
});

check("a summary sheet left open moves into the page when the window widens, and the reader keeps their place", async (page) => {
  reset([SUMMARY()]);
  fill("a", 20);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  await card(page).getByText("Item four").waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await host(page).getByText("Item four").waitFor();
  await card(page).waitFor({ state: "detached" });
  assert.equal(await page.locator(".card-host .card-body").count(), 1, "one summary");
  assert.ok(await page.locator(".transcript").evaluate((el) => el.getBoundingClientRect().width) > 600, "the chat is not squeezed");
  // The open summary covers part of the transcript. Track the first message the reader can actually see.
  await page.locator(".turn", { hasText: "Message 7" }).first().evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - document.querySelector(".card-host").getBoundingClientRect().bottom - 4));
  await page.waitForTimeout(200);
  const first = () => page.evaluate(() => {
    const top = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
    return [...document.querySelectorAll(".transcript > .turn")].find((turn) => turn.getBoundingClientRect().top >= top)?.textContent;
  });
  const before = await first();
  assert.match(before, /Message 7/u);
  for (const width of [1000, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    assert.equal(await first(), before, `visible message at ${width}`);
  }
});

check("the summary shows GOAL, the stepper, DOING, WHERE, the list window and Recent at rest, and no SAID", async (page) => {
  reset([SUMMARY()]);
  world.said.set("a", SAID);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  const sheet = card(page);
  await sheet.getByText("Restyle the web app").waitFor();
  await sheet.getByText("Wiring the skill composer").waitFor();
  // The list: the open item and one either side; the rest are counts from the producer's window.
  const items = () => sheet.locator(".card-list li").allTextContents();
  assert.deepEqual(await items(), [`${nerd.ready}Item three`, `${nerd.activeStep}Item four`, "·Item five"]);
  await sheet.getByText(`${nerd.ready} 4 earlier`).waitFor();
  await sheet.getByText("· 5 more").waitFor();
  await sheet.getByRole("button", { name: "Show 3 more" }).click();
  assert.equal((await items()).length, 6);
  // The stepper: the step's nodes under its name, before DOING.
  const labels = await sheet.locator(".card-field > .card-label").allTextContents();
  assert.deepEqual(labels.slice(0, 3), ["Goal", "exe", "Doing"]);
  assert.deepEqual(await sheet.locator(".step-nodes .sp-node").allTextContents(), [`${nerd.activeStep} build`, "· verify"]);
  // Recent: the three finished calls at rest, newest first; with no more, no Older calls key.
  assert.deepEqual(await sheet.locator(".card-log .log-text").allTextContents(), ["edit newest.js", "read middle.js", "grep oldest"]);
  assert.equal(await sheet.locator(".older-key").count(), 0);
  // The latest message is the conversation's: no SAID in any host.
  assert.equal(await sheet.getByText("SAID", { exact: true }).count(), 0);
  assert.equal(await sheet.getByText("First line of the reply.").count(), 0);
  // A live update keeps what was opened.
  change(() => { world.sessions = [{ ...world.sessions[0], workflow: { ...world.sessions[0].workflow, lens: { ...world.sessions[0].workflow.lens, doing: "Renamed work" } } }]; });
  await sheet.getByText("Renamed work").waitFor();
  assert.equal((await items()).length, 6);
  // A new tool call rebuilds the card body: Recent keeps three, the fourth folds under Older calls, which stays open.
  change(() => { world.sessions = [{ ...world.sessions[0], activity: { recent: [{ tool: "bash", detail: "npm test", at: Date.now() }, ...world.sessions[0].activity.recent] } }]; });
  await sheet.getByText("bash npm test").waitFor();
  assert.equal(await sheet.locator(".card-log li").count(), 3);
  const older = sheet.locator(".older-key");
  assert.equal(await older.getAttribute("aria-expanded"), "false");
  await older.click();
  assert.deepEqual(await sheet.locator(".card-log .log-text").allTextContents(), ["bash npm test", "edit newest.js", "read middle.js", "grep oldest"]);
  change(() => { world.sessions = [{ ...world.sessions[0], workflow: { ...world.sessions[0].workflow, lens: { ...world.sessions[0].workflow.lens, doing: "Renamed again" } } }]; });
  await sheet.getByText("Renamed again").waitFor();
  assert.equal(await sheet.locator(".older-key").getAttribute("aria-expanded"), "true");
  assert.equal(await sheet.locator(".card-log li").count(), 4);
});

check("a list's head is a meter with one cell per item and its count, and plain text without a count", async (page) => {
  const items = [{ state: "done", text: "One" }, { state: "skipped", text: "Two" }, { state: "active", text: "Three" }, { state: "attention", text: "Four" }, { state: "pending", text: "Five" }];
  const withList = (list) => session("a", { status: "running", workflow: { ...WORKFLOW, lens: { ...LENS, list } } });
  reset([withList({ label: "FOUND", head: "1 deferred", items, before: 0, after: 0, progress: { completed: 2, total: 5 } })]);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  const sheet = card(page);
  const head = sheet.locator(".list-head");
  await head.waitFor();
  // Each cell is the row under it: done, set aside, the open one, one that needs you, then pending.
  assert.deepEqual(await head.locator(".meter i").evaluateAll((cells) => cells.map((cell) => cell.className)), ["on", "on skip", "on now", "on ask", ""]);
  assert.equal(await head.locator(".count").textContent(), "2/5");
  assert.equal(await head.locator(".muted").textContent(), "1 deferred");
  const tones = await head.locator(".meter i").evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell).backgroundColor));
  assert.equal(new Set(tones).size, 5, `five states, five tones: ${tones}`);
  // A window of a longer list cannot map cells to rows, so it uses the eight-cell meter.
  change(() => { world.sessions = [withList({ label: "TASKS", items, before: 3, after: 4, progress: { completed: 5, total: 12 } })]; });
  await sheet.locator(".list-head .count", { hasText: "5/12" }).waitFor();
  assert.equal(await sheet.locator(".list-head .meter i").count(), 8);
  assert.equal(await sheet.locator(".list-head .meter i.on").count(), 3);
  // Without a count the head is the producer's words, with no meter.
  change(() => { world.sessions = [withList({ label: "DRAFT", head: "3 phases · 10 tasks", items, before: 0, after: 0 })]; });
  await sheet.getByText("3 phases · 10 tasks").waitFor();
  assert.equal(await sheet.locator(".list-head").count(), 0);
});

/** Inside the session pane (band, readout, summary host), the elements that own each fact. */
const factOwners = (page) => page.evaluate(() => {
  const pane = [...document.querySelectorAll("#app > .band, #app > .card-host, dialog[open] .card-sheet")];
  const owners = {};
  // Counted whether shown or dropped for width: a narrow readout still owns what it hides, and a hidden host holds nothing.
  for (const root of pane) for (const el of root.querySelectorAll("[data-fact]")) owners[el.dataset.fact] = [...owners[el.dataset.fact] ?? [], el.closest(".readout") ? "readout" : "summary"];
  return owners;
});

check("with the summary open at 390, 760 and 1440, state, step, tasks, context and model each have one owner, the readout", async (page) => {
  const steps = [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }];
  reset([{ ...SUMMARY(), status: "running", workflow: { ...SUMMARY().workflow, steps, activeMode: { id: "focus", short: "FOC", label: "Focus" }, lens: { ...SUMMARY().workflow.lens, progress: { completed: 5, total: 8 }, stages: LENS.stages, summary: "phase 1/2 · build" } },
    model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, contextUsage: { tokens: 86_000, window: 200_000 }, worktreeBranch: "main" }]);
  for (const width of [390, TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.locator(".readout .ro-model").waitFor();
    await page.locator(".ro-summary").click();
    const summary = width < TABLET ? card(page) : host(page);
    await summary.getByText("Item four").waitFor();
    assert.deepEqual(await factOwners(page), { state: ["readout"], step: ["readout"], tasks: ["readout"], context: ["readout"], model: ["readout"] }, `at ${width}`);
    // The summary repeats none of them, in words either.
    const text = await summary.locator(".card-body").textContent();
    for (const repeat of ["Working", "5/8", "43%", "opus4.5", "claude-opus-4-5", "STEP", "TASKS", "CTX", "CONTEXT", "SAID", "FOC", "Focus"]) assert.equal(text.includes(repeat), false, `${repeat} in the summary at ${width}`);
    // The readout owns the mode: its short in the step's place, its name as the title.
    const step = page.locator(".readout [data-fact=step]");
    assert.equal(await step.locator(".mode").textContent(), "FOC");
    assert.equal(await step.getAttribute("title"), "Focus");
    // WHERE is printed text: no element inside it has a border.
    const where = summary.locator(".card-field", { hasText: "Where" });
    assert.match(await where.textContent(), new RegExp(`${nerd.ready}PL ${nerd.running}EX ·RV.*tmp · ${nerd.worktree} main`, "u"));
    // The step's nodes are the stepper's, under the step's name, not WHERE's; they replace a lens summary too.
    assert.equal(await where.getByText("build").count(), 0);
    assert.equal(await summary.locator(".card-field", { has: page.locator(".step-name") }).textContent(), `EX${nerd.activeStep} build· verify`);
    // A part longer than the line wraps inside itself: nothing is cut off.
    const cut = await where.locator(".card-where").evaluate(async (el) => {
      el.style.width = "120px";
      await new Promise((done) => requestAnimationFrame(done));
      const edge = el.getBoundingClientRect().right;
      const over = [...el.querySelectorAll(".where-part")].some((part) => part.getBoundingClientRect().right > edge + 0.5);
      el.style.width = "";
      return over;
    });
    assert.equal(cut, false, `no part cut at 120px (${width})`);
    const bordered = await where.evaluate((field) => [...field.querySelectorAll("*")].filter((el) => ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(getComputedStyle(el)[`border${side}Width`]) > 0)).length);
    assert.equal(bordered, 0, `WHERE has no borders at ${width}`);
    // Labels sit in one fixed column.
    const columns = await summary.locator(".card-field > .card-label").evaluateAll((labels) => [...new Set(labels.map((label) => Math.round(label.nextElementSibling.getBoundingClientRect().left)))]);
    assert.equal(columns.length, 1, `one value column at ${width}: ${columns}`);
    if (width < TABLET) await page.keyboard.press("Escape");
  }
});

check("WHERE shows a separator only between parts on one line, never at a line's end or start, also when the stages wrap", async (page) => {
  // A lens without a workflow position keeps its stages, pass and summary on WHERE: two parts.
  reset([session("a", { status: "running", lens: { ...LENS, list: undefined, pass: 2, summary: "phase 1/2 · build" }, worktreeBranch: "main" })]);
  for (const width of [390, TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.locator(".ro-summary").click();
    const summary = width < TABLET ? card(page) : host(page);
    const where = summary.locator(".card-field", { hasText: "Where" });
    await where.waitFor();
    // A separator shows only between parts on one line, never at a line's end or start, also when the stages wrap.
    for (const narrow of [undefined, "110px"]) {
      const lines = await where.locator(".card-where").evaluate(async (el, w) => {
        if (w) { el.style.width = w; await new Promise((done) => requestAnimationFrame(done)); }
        const edge = el.getBoundingClientRect().left;
        const parts = [...el.querySelectorAll(".where-part")].map((part) => { const box = part.getBoundingClientRect(); return { top: Math.round(box.top), left: box.left }; });
        el.style.width = "";
        return parts.map((part, index) => ({ starts: index === 0 || part.top !== parts[index - 1].top, sepShown: part.left >= edge - 0.5 }));
      }, narrow);
      for (const line of lines) assert.equal(line.sepShown, !line.starts, `separator at ${width} ${narrow ?? ""}: ${JSON.stringify(lines)}`);
      if (narrow) assert.ok(lines.filter((line) => line.starts).length > 1, "the parts wrapped");
    }
    if (width < TABLET) await page.keyboard.press("Escape");
  }
});

check("at 760 a long summary keeps its action row in the viewport and scrolls its fields", async (page) => {
  const long = Array.from({ length: 12 }, (_, index) => ({ state: index === 6 ? "active" : index < 6 ? "done" : "pending", text: `A long checklist item number ${index} that wraps across the line` }));
  reset([{ ...SUMMARY(), workflow: { ...SUMMARY().workflow, lens: { ...SUMMARY().workflow.lens, list: { label: "Phase 2", items: long, before: 0, after: 0 } } },
    activity: { recent: Array.from({ length: 3 }, (_, index) => ({ tool: "read", detail: `a/very/long/path/to/file-${index}.js`, at: Date.now() - index * 1000 })) } }]);
  await page.setViewportSize({ width: TABLET, height: 700 });
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  await host(page).getByRole("button", { name: "Show 9 more" }).click();
  const box = await host(page).evaluate((el) => ({ bottom: el.getBoundingClientRect().bottom, max: parseFloat(getComputedStyle(el).maxHeight),
    actions: el.querySelector(".card-actions").getBoundingClientRect().bottom, body: el.querySelector(".card-body").scrollHeight - el.querySelector(".card-body").clientHeight }));
  assert.ok(Math.abs(box.max - 350) < 1, `capped at 50dvh: ${box.max}`);
  assert.ok(box.body > 0, "the fields scroll");
  assert.ok(box.actions <= 700 && box.actions <= box.bottom + 0.5, `actions in view: ${JSON.stringify(box)}`);
  await host(page).getByRole("button", { name: "Archive…" }).click();
  await palItem(page, "Abandoned").waitFor();
});

const compacted = (phase, at, more = {}) => ({ activity: { compaction: { phase, at, ...more } } });
check("feedback: Compact follows the session to its end in the receipt, the readout and the list, and context stays without the old size", async (page) => {
  reset([session("a", { contextUsage: { tokens: 152_000, window: 200_000 }, ...compacted("done", 1, { before: 90_000 }) })]);
  const receipt = page.locator(".dock .receipt");
  for (const [width, path] of [[390, "/#/s/a"], [820, "/#/preview/a"], [1440, "/#/s/a"]]) {
    await page.setViewportSize({ width, height: 844 });
    const at = Date.now();
    change(() => { world.sessions = [session("a", { contextUsage: { tokens: 152_000, window: 200_000 }, ...compacted("done", 1, { before: 90_000 }) })]; });
    await open(page, path);
    await reply(page).fill("/compact");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await receipt.getByText(/^Accepted/u).waitFor();
    change(() => { world.sessions = [session("a", { status: "running", contextUsage: { tokens: 152_000, window: 200_000 }, ...compacted("running", at) })]; });
    await receipt.getByText("Compacting…", { exact: true }).waitFor();
    if (path.includes("/s/")) {
      await blurReply(page);
      await page.locator(".ro-state", { hasText: "Compacting" }).waitFor();
      await page.locator(".transcript .activity", { hasText: /^Compacting$/u }).waitFor();
    }
    if (width === 1440) await page.locator("#side .status-line", { hasText: "Compacting the conversation" }).waitFor();
    change(() => { world.sessions = [session("a", { contextUsage: { window: 200_000, afterCompaction: true }, ...compacted("done", at + 1, { before: 152_000, after: 18_000 }) })]; });
    await receipt.getByText("Compacted from 152k to about 18k tokens", { exact: true }).waitFor();
    if (path.includes("/s/")) assert.equal(await page.locator(".ro-ctx .count").textContent(), "after compaction");
    assert.ok(!(await page.locator("#app").innerText()).includes("76%"), "no old number");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
  // A failure says why; one Pi starts by itself shows live without a receipt.
  await reply(page).fill("/compact");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await receipt.getByText(/^Accepted/u).waitFor();
  change(() => { world.sessions = [session("a", compacted("failed", Date.now() + 5, { error: "no credit" }))]; });
  await page.locator(".dock .receipt.rejected", { hasText: "Compaction failed: no credit" }).waitFor();
  reset([session("a", { status: "running", ...compacted("running", 9) })]);
  await open(page, "/#/s/a");
  await page.locator(".ro-state", { hasText: "Compacting" }).waitFor();
  assert.equal(await receipt.count(), 0);
  // Refused while it runs: the draft stays and nothing shows as sent. The compaction is still followed to its end below.
  world.fail = new Error("Pi is compacting; send this again when it finishes");
  world.busy.add("a");
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await reply(page).fill("keep me");
  await page.getByRole("button", { name: "Queue" }).click();
  await receipt.getByText("Rejected · Pi is compacting; send this again when it finishes").waitFor();
  assert.equal(await reply(page).inputValue(), "keep me");
  assert.equal(await page.locator(".turn.local").count(), 0);
});

check("feedback: Reload keeps the reader on the preview or conversation and ends as Reloaded; another replaced bridge still leaves a preview", async (page) => {
  for (const [width, path] of [[390, "/#/preview/a"], [1440, "/#/preview/a"], [820, "/#/s/a"]]) {
    await page.setViewportSize({ width, height: 844 });
    reset([session("a"), session("b")]);
    say("a", "assistant", "Before the reload");
    await open(page, path);
    await reply(page).fill("/reload");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const receipt = page.locator(".dock .receipt");
    await receipt.getByText(/^Accepted/u).waitFor();
    change(() => { world.sessions = [session("a", { status: "stopped", interaction: undefined }), session("b")]; });
    await receipt.getByText("Reloading…", { exact: true }).waitFor();
    assert.equal(await page.locator(".dock").getByRole("button", { name: "Resume" }).count(), 0, "a pause, not a stopped session");
    change(() => { world.sessions = [session("a", { interaction: { version: 1, instanceId: "inst-a-2" } }), session("b")]; });
    await receipt.getByText(/^Reloaded · /u).waitFor();
    assert.equal(new URL(page.url()).hash, path.slice(1), `${width}`);
    await reply(page).waitFor();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#/preview/a");
  await reply(page).waitFor();
  change(() => { world.sessions = [session("a", { interaction: { version: 1, instanceId: "inst-a-3" } }), session("b")]; });
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
});

check("feedback: Stop says queued messages were not sent and moves them to the reply box once Pi let go of them, never sending", async (page) => {
  const token = "11111111-1111-4111-8111-111111111111";
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    reset([session("a", { status: "running" })]);
    world.busy.add("a");
    await open(page, "/#/s/a");
    await reply(page).fill("then update the docs");
    await page.getByRole("button", { name: "Queue" }).click();
    await page.locator(".turn.local", { hasText: "Queued" }).waitFor();
    world.returned = { token, text: "typed in Pi\n\nthen update the docs", images: 1 };
    await page.getByRole("button", { name: "Stop" }).click();
    const receipt = page.locator(".dock .receipt");
    await receipt.getByText(/Queued messages were not sent; they are in Pi's editor · 1 picture was dropped/u).waitFor();
    await page.locator(".turn.local", { hasText: "Not sent · in Pi's editor" }).waitFor();
    assert.equal(await reply(page).inputValue(), "");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
    // Refused, as when Pi's editor changed: the box stays empty.
    if (width === 390) {
      world.fail = new Error("Pi's editor changed; the messages stay there");
      await receipt.getByRole("button", { name: "Put in reply box" }).click();
      await receipt.getByText("Rejected · Pi's editor changed; the messages stay there").waitFor();
      assert.equal(await reply(page).inputValue(), "");
      world.fail = undefined;
      continue;
    }
    world.lost = true;
    // A lost answer keeps the offer; the box fills only on a confirmed one, before the draft there.
    world.fail = new Error(DELIVERY_UNCONFIRMED);
    await receipt.getByRole("button", { name: "Put in reply box" }).click();
    await receipt.getByText(/^Delivery unknown/u).waitFor();
    assert.equal(await reply(page).inputValue(), "");
    // The page reloads before it asks again: the same tab still can.
    await page.reload();
    await receipt.getByText(/left Pi's editor, but the answer was lost/u).waitFor();
    // Refused before it reached Pi: the claim stays, so the text can still be fetched.
    world.fail = new Error("Session interaction unavailable");
    await receipt.getByRole("button", { name: "Put in reply box" }).click();
    await receipt.getByText("Rejected · Session interaction unavailable").waitFor();
    world.fail = undefined;
    await reply(page).fill("my draft");
    await receipt.getByRole("button", { name: "Put in reply box" }).click();
    await assertSoon(async () => assert.equal(await reply(page).inputValue(), "typed in Pi\n\nthen update the docs\n\nmy draft"));
    await receipt.getByText("In the reply box · Nothing was sent").waitFor();
    assert.equal(await page.locator(".turn.local").count(), 0);
    assert.deepEqual(sends(), ["send:a:followUp:then update the docs"]);
  }
});

check("feedback: after Stop a reload and a second page offer the messages too, one of them gets the text, and a change in Pi ends the offer", async (page) => {
  const token = "22222222-2222-4222-8222-222222222222";
  const second = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  try {
    reset([session("a", { status: "running" })]);
    world.busy.add("a");
    await open(page, "/#/s/a");
    await open(second, "/#/s/a");
    await reply(second).fill("from the second page");
    await second.getByRole("button", { name: "Queue" }).click();
    await second.locator(".turn.local", { hasText: "Queued" }).waitFor();
    await reply(page).waitFor();
    world.returned = { token, text: "from the second page" };
    await page.getByRole("button", { name: "Stop" }).click();
    const key = (of) => of.locator(".dock").getByRole("button", { name: "Put in reply box" });
    await key(page).waitFor();
    // The other page no longer calls its reply queued.
    await key(second).waitFor();
    await second.locator(".turn.local", { hasText: "Delivery unknown" }).waitFor();
    await page.reload();
    await key(page).click();
    await assertSoon(async () => assert.equal(await reply(page).inputValue(), "from the second page"));
    await key(second).waitFor({ state: "detached" });
    assert.equal(await second.locator(".turn.local", { hasText: "Not sent" }).count(), 0);
    assert.equal(await reply(second).inputValue(), "");
    await key(page).waitFor({ state: "detached" });
    await page.reload();
    assert.equal(await reply(page).inputValue(), "from the second page", "the draft outlives a reload");
    assert.equal(await key(page).count(), 0);
    assert.deepEqual(sends(), ["send:a:followUp:from the second page"]);
    await reply(page).fill("");
    // Sent or edited in Pi: the bridge stops offering them, and the page stops saying they were not sent.
    world.taken = undefined;
    world.returned = { token: "33333333-3333-4333-8333-333333333333", text: "one more" };
    await reply(page).fill("one more");
    await page.getByRole("button", { name: "Queue" }).click();
    await page.locator(".turn.local", { hasText: "Queued" }).waitFor();
    await page.getByRole("button", { name: "Stop" }).click();
    await page.locator(".turn.local", { hasText: "Not sent" }).waitFor();
    await key(page).waitFor();
    world.offer = undefined;
    await page.locator(".turn.local").waitFor({ state: "detached" });
    await key(page).waitFor({ state: "detached" });
    assert.equal(await page.locator(".dock .receipt", { hasText: "Pi's editor" }).count(), 0);
  } finally { await second.context().close(); }
});

check("feedback: an update that lands while Back leaves a view for a conversation never breaks the page", async (page) => {
  // Replays the page's last snapshot on demand, as one arriving at that moment.
  await page.addInitScript(() => {
    const Source = window.EventSource;
    window.EventSource = class extends Source {
      addEventListener(name, listener) {
        super.addEventListener(name, name !== "snapshot" ? listener : (event) => { window.hubReplay = () => listener({ data: event.data }); listener(event); });
      }
    };
  });
  for (const [width, view] of [[390, "usage"], [1440, "usage"], [1440, "board"], [390, "preview/b"]]) {
    await page.setViewportSize({ width, height: 844 });
    reset([session("a", { status: "running" }), session("b", { status: "idle" })]);
    say("a", "assistant", "Still here");
    await open(page, "/#/s/a");
    await page.getByText("Still here").waitFor();
    await page.goto(`${base}/#/${view}`);
    await page.locator(view === "preview/b" ? ".preview-band" : ".view-band").waitFor();
    if (view === "preview/b") await reply(page).waitFor();
    // The snapshot runs in the gap itself: the address has changed, its hashchange has not run.
    world.detailHold = true;
    await page.evaluate(() => { window.hubGap = []; addEventListener("popstate", () => { window.hubReplay(); window.hubGap.push(location.hash, document.querySelector("#app .detail").innerText); }, { once: true }); });
    await page.goBack();
    await assertSoon(async () => assert.deepEqual(await page.evaluate(() => window.hubGap), ["#/s/a", "Loading…"]));
    // And again before the conversation's first read answers.
    change(() => { world.sessions = [session("a", { status: "running", title: "Renamed" }), session("b")]; });
    await page.locator(".chat-band").waitFor();
    world.detailHold = false;
    for (const release of world.detailHeld.splice(0)) release();
    await page.getByText("Still here").waitFor();
  }
});

check("feedback: at rest the preview shows your last prompt, with a finished answer or a question, unless the page already says it", async (page) => {
  reset([session("a", { context: { version: 1, updatedAt: 1, progress: { goal: "Guest checkout", updatedAt: 1 } } })]);
  world.prompts.set("a", "Now add the tests");
  world.said.set("a", "Tests are in.");
  await open(page, "/#/preview/a");
  await page.locator(".preview-prompt", { hasText: "Now add the tests" }).waitFor();
  // A question asked outside the request line, repeated by the prompt.
  world.pending.set("a", [QUESTION]);
  await page.locator(".preview-body .qform").waitFor();
  await page.locator(".preview-prompt").waitFor();
  world.prompts.set("a", "which layout");
  await assertSoon(async () => assert.equal(await page.locator(".preview-prompt").count(), 0));
});

check("Compact shows in the summary while Pi is idle, Reload is in the palette, and both send their commands", async (page) => {
  reset([session("a")]);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: "Compact" }).click();
  await card(page).getByText(/^Accepted/u).waitFor();
  assert.equal(await card(page).getByRole("button", { name: "Reload" }).count(), 0, "Reload is reached through the palette");
  await card(page).getByRole("button", { name: /^All actions/u }).click();
  await palItem(page, /^Reload Pi/u).click();
  await assertSoon(() => assert.deepEqual(sends(), ["send:a:send:/compact", "send:a:send:/reload"]));
  change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" })]; });
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: "Archive…" }).waitFor();
  assert.equal(await card(page).getByRole("button", { name: "Compact" }).count(), 0, "absent while busy");
  // The in-place summary has them too.
  await page.keyboard.press("Escape");
  change(() => { world.busy.delete("a"); world.sessions = [session("a")]; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".ro-summary").click();
  await host(page).getByRole("button", { name: "Compact" }).waitFor();
  assert.equal(await host(page).getByRole("button", { name: "Close" }).count(), 0, "close by the same disclosure");
});

// ---- model and thinking ----

const MODEL = () => session("a", { model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, contextUsage: { tokens: 86_000, window: 200_000 } });
const panel = (page) => page.locator(".model-panel:visible");
const models = () => world.calls.filter((call) => call.startsWith("model:"));

const modelRows = (page) => panel(page).locator(".model-option[data-model] .model-id").allTextContents();
const SIX_MODELS = () => [
  { provider: "anthropic", id: "claude-opus-4-5", name: "Claude Opus 4.5", levels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  { provider: "anthropic", id: "claude-sonnet-5", levels: ["off", "low", "medium", "high"] },
  { provider: "openai", id: "gpt-plain", levels: ["off"] },
  { provider: "anthropic", id: "claude-haiku-5", levels: ["off", "low"] },
  { provider: "anthropic", id: "claude-fable-5", levels: ["off", "low"] },
  { provider: "openai", id: "gpt-sixth", levels: ["off"] },
];

check("the model panel shows the current model and four more, one effort strip, and Apply only after a change", async (page) => {
  reset([MODEL()]);
  world.models = SIX_MODELS();
  for (const width of [390, TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.locator(".ro-model").click();
    await panel(page).getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
    // Current first, then the bridge's order, grouped under a heading per provider; at most five, then All models….
    assert.deepEqual(await modelRows(page), ["claude-opus-4-5", "claude-sonnet-5", "claude-haiku-5", "claude-fable-5", "gpt-plain"], `at ${width}`);
    assert.deepEqual(await panel(page).locator(".model-prov").allTextContents(), ["anthropic", "openai"]);
    assert.equal(await panel(page).getByRole("radio", { name: /claude-opus-4-5/u }).getAttribute("aria-checked"), "true", "the current one is marked");
    await panel(page).getByRole("button", { name: "All models…" }).waitFor();
    assert.equal(await panel(page).getByLabel("Filter models").count(), 0, "no filter at rest");
    // One effort strip with the chosen model's levels; only Apply takes the accent fill.
    assert.deepEqual(await panel(page).locator(".level").evaluateAll((keys) => keys.map((key) => key.getAttribute("aria-label"))), ["off", "minimal", "low", "medium", "high", "xhigh"]);
    assert.equal(await panel(page).locator('.level[aria-pressed="true"]').getAttribute("aria-label"), "high");
    assert.equal(await panel(page).getByRole("group", { name: "Thinking" }).count(), 1);
    assert.equal(await panel(page).getByRole("button", { name: "Cancel" }).count(), 0, "no Cancel");
    await panel(page).getByText("From the next turn").waitFor();
    const apply = panel(page).getByRole("button", { name: "Apply" });
    assert.equal(await apply.isDisabled(), true, "nothing changed yet");
    await panel(page).getByRole("button", { name: "medium" }).click();
    assert.equal(await apply.isDisabled(), false);
    assert.deepEqual(await filled(page), ["Apply"]);
    await panel(page).getByRole("button", { name: "high", exact: true }).click();
    assert.equal(await apply.isDisabled(), true, "back to what it was");
    // It fits without scrolling the page.
    const box = await panel(page).evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, scroll: el.scrollHeight - el.clientHeight, width: r.width }; });
    assert.ok(box.top >= 0 && box.bottom <= 900 && box.scroll <= 1, `fits at ${width}: ${JSON.stringify(box)}`);
    if (width >= TABLET) {
      // A 320px popover, right-aligned under the model key.
      const key = await page.locator(".ro-model").boundingBox();
      assert.equal(Math.round(box.width), 320);
      assert.ok(box.top >= key.y + key.height - 1 && box.top < key.y + key.height + 12, "under the key");
    }
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "hidden" });
  }
  assert.deepEqual(models(), [], "nothing sent without Apply");
});

check("All models… shows the filter and the full list, with provider headings when providers mix", async (page) => {
  reset([MODEL()]);
  world.models = [...SIX_MODELS(), ...Array.from({ length: 8 }, (_, index) => ({ provider: "openrouter", id: `vendor/model-${index}`, levels: ["off"] }))];
  await page.setViewportSize({ width: TABLET, height: 1000 });
  await open(page, "/#/s/a");
  await page.locator(".ro-model").click();
  await panel(page).getByRole("button", { name: "All models…" }).click();
  await panel(page).getByLabel("Filter models").waitFor();
  assert.equal((await modelRows(page)).length, 14);
  assert.deepEqual(await panel(page).locator(".model-prov").allTextContents(), ["anthropic", "openai", "openrouter"]);
  await panel(page).getByLabel("Filter models").fill("model-1");
  assert.deepEqual(await modelRows(page), ["vendor/model-1"]);
  assert.equal(await panel(page).locator(".model-prov").count(), 0, "one provider: no heading");
  await page.keyboard.press("Escape");
  assert.deepEqual(models(), []);
});

check("the model panel never applies a model the filter hides, holds page keys while open, follows the key on resize and returns focus", async (page) => {
  reset([{ ...MODEL(), status: "waiting", ...attention("ready", "r1", "Ready") }]);
  world.models = [...SIX_MODELS(), ...Array.from({ length: 4 }, (_, index) => ({ provider: "openrouter", id: `vendor/model-${index}`, levels: ["off"] }))];
  await page.setViewportSize({ width: TABLET, height: 1000 });
  await open(page, "/#/s/a");
  await page.locator(".ro-model").click();
  await panel(page).getByRole("button", { name: "All models…" }).click();
  await panel(page).getByRole("radio", { name: /vendor\/model-1/u }).click();
  const apply = panel(page).getByRole("button", { name: "Apply" });
  assert.equal(await apply.isDisabled(), false);
  await panel(page).getByLabel("Filter models").fill("model-2");
  assert.equal(await apply.isDisabled(), true, "the choice is filtered out");
  await panel(page).getByLabel("Filter models").press("Enter");
  // Page keys wait while the panel is open: `a` must not mark the request read.
  await panel(page).getByRole("radio", { name: /vendor\/model-2/u }).focus();
  await page.keyboard.press("a");
  await page.waitForTimeout(300);
  assert.deepEqual(world.calls.filter((call) => call.startsWith("model:") || call.startsWith("ack:")), []);
  // A resize keeps the popover under the key at once, without waiting for a poll; crossing the tablet step closes it.
  await page.setViewportSize({ width: 880, height: 1000 });
  await page.waitForTimeout(100);
  const [key, pop] = await Promise.all([page.locator(".ro-model").boundingBox(), panel(page).boundingBox()]);
  assert.ok(Math.abs(key.x + key.width - (pop.x + pop.width)) < 12, `right-aligned after resize: ${key.x + key.width} vs ${pop.x + pop.width}`);
  await page.setViewportSize({ width: 600, height: 1000 });
  await page.locator(".model-panel:visible").waitFor({ state: "detached" });
  // Esc returns focus to the model key, also after a rejected Apply left focus nowhere.
  await page.setViewportSize({ width: TABLET, height: 1000 });
  world.modelError = "No credentials";
  await page.locator(".ro-model").click();
  await panel(page).getByRole("radio", { name: /claude-sonnet-5/u }).click();
  await panel(page).getByRole("button", { name: "Apply" }).click();
  await panel(page).getByText(/^Rejected/u).waitFor();
  world.modelError = undefined;
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "hidden" });
  // The popover's own toggle event closes the panel a moment after it hides.
  await page.waitForFunction(() => document.activeElement?.classList.contains("ro-model"));
});

check("a long model tag stays bounded and the summary key keeps its state", async (page) => {
  // The tag comes from the heartbeat's model id; the card bounds it at 40 characters.
  reset([session("a", { status: "running", model: { provider: "x", id: "m", thinking: "minimal" }, contextUsage: { tokens: 86_000, window: 200_000 } })]);
  await page.setViewportSize({ width: 340, height: 700 });
  await open(page, "/#/s/a");
  await page.locator(".ro-model").waitFor();
  // A tag at the card's 40-character bound, set on the key as a heartbeat would build it.
  await page.locator(".ro-tag").evaluate((el) => { el.textContent = "x".repeat(40); });
  assert.equal(await page.locator(".ro-effort").evaluate((el) => { const r = el.getBoundingClientRect(); const m = el.parentElement.getBoundingClientRect(); return r.width > 0 && r.right <= m.right + 0.5; }), true, "the effort word stays whole");
  const box = await page.evaluate(() => { const r = document.querySelector(".readout").getBoundingClientRect(); const m = document.querySelector(".ro-model").getBoundingClientRect(); const s = document.querySelector(".ro-state").getBoundingClientRect(); return { model: m.width / r.width, stateRight: s.right, modelLeft: m.left, over: document.querySelector(".readout").scrollWidth - document.querySelector(".readout").clientWidth }; });
  assert.ok(box.model <= 0.46, `model at most 45%: ${box.model}`);
  assert.ok(box.stateRight <= box.modelLeft, "state visible beside the model");
  assert.equal(await page.locator(".ro-model").getAttribute("aria-label"), "Model m, thinking minimal", "the label names tag and level whatever the text shows");
});

check("in the model panel ↑ ↓ choose a model, ← → the effort, and Enter applies with the full model id in the receipt", async (page) => {
  reset([MODEL()]);
  await page.setViewportSize({ width: TABLET, height: 1000 });
  await open(page, "/#/s/a");
  await page.locator(".ro-model").click();
  await panel(page).getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
  const checked = () => panel(page).locator('.model-option[aria-checked="true"] .model-id').textContent();
  const level = () => panel(page).locator('.level[aria-pressed="true"]').getAttribute("aria-label");
  await page.keyboard.press("ArrowDown");
  assert.equal(await checked(), "claude-sonnet-5");
  assert.equal(await level(), "high", "the effort carries over where the model has it");
  await page.keyboard.press("ArrowDown");
  assert.equal(await checked(), "gpt-plain");
  assert.equal(await level(), "off", "a level the model lacks moves to the nearest it has");
  await page.keyboard.press("ArrowUp");
  assert.equal(await checked(), "claude-sonnet-5");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await level(), "medium");
  await page.keyboard.press("Enter");
  // The receipt names the full model and effort, so a change between two models with one short tag is visible.
  await page.locator(".dock").getByText(/^Accepted · claude-sonnet-5 · medium · /u).waitFor();
  assert.deepEqual(models(), ["model:a:anthropic/claude-sonnet-5:medium"]);
  // The readout keeps the old model until a heartbeat says otherwise.
  assert.equal(await page.locator(".ro-model").textContent(), "opus4.5 high");
  await panel(page).waitFor({ state: "hidden" });
  // A rejection shows its reason in the panel.
  world.modelError = "No credentials for openai";
  await page.locator(".ro-model").click();
  await panel(page).getByRole("radio", { name: /gpt-plain/u }).click();
  await panel(page).getByRole("button", { name: "Apply" }).click();
  await panel(page).getByText("Rejected · No credentials for openai").waitFor();
  // While the agent works the note changes, and Apply still sends.
  await page.keyboard.press("Escape");
  world.modelError = undefined;
  change(() => { world.busy.add("a"); world.sessions = [{ ...MODEL(), status: "running" }]; });
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await page.locator(".ro-model").click();
  await panel(page).getByText("For the rest of this run").waitFor();
  await panel(page).getByRole("button", { name: "low" }).click();
  await panel(page).getByRole("button", { name: "Apply" }).click();
  await assertSoon(() => assert.deepEqual(models().at(-1), "model:a:anthropic/claude-opus-4-5:low"));
});

check("on a phone the model panel is a bottom sheet capped at 60dvh, and the reply area has no model control", async (page) => {
  reset([MODEL()]);
  world.models = SIX_MODELS();
  await open(page, "/#/s/a");
  await reply(page).click();
  assert.equal(await page.locator(".dock").getByRole("button", { name: /Model|Effort|opus/u }).count(), 0, "no model control in the dock");
  assert.equal(await page.locator(".dock .tools, .dock .model-keys").count(), 0);
  await blurReply(page);
  await page.locator(".ro-model").click();
  await card(page).locator(".model-panel").getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
  const sheet = await card(page).evaluate(async (el) => { await Promise.all(el.getAnimations().map((run) => run.finished)); return { max: getComputedStyle(el).maxHeight, bottom: el.getBoundingClientRect().bottom }; });
  assert.ok(Math.abs(parseFloat(sheet.max) - 844 * 0.6) < 1, sheet.max);
  assert.ok(Math.abs(sheet.bottom - 844) < 1, `at the bottom edge: ${sheet.bottom}`);
  await page.setViewportSize({ width: 390, height: 667 });
  assert.ok(await panel(page).locator(".model-apply").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight), "Apply stays visible on a short phone");
  await card(page).getByRole("button", { name: "medium" }).click();
  await card(page).getByRole("button", { name: "Apply" }).click();
  await assertSoon(() => assert.deepEqual(models(), ["model:a:anthropic/claude-opus-4-5:medium"]));
});

check("a context update while the readout's model key is held keeps the key, so the press opens the panel", async (page) => {
  const withContext = (tokens) => () => change(() => { world.sessions = [{ ...MODEL(), group: `Group ${tokens}`, contextUsage: { tokens, window: 200_000 } }]; });
  reset([MODEL()]);
  for (const [width, tokens, percent] of [[VIEWPORT.width, 120_000, "60%"], [TABLET, 150_000, "75%"]]) {
    await page.setViewportSize({ width, height: 1000 });
    await open(page, "/#/s/a");
    const key = page.locator(".readout .ro-model");
    await key.waitFor();
    await key.evaluate((el) => { el.hubMark = true; });
    await press(page, key, async () => {
      withContext(tokens)();
      await page.locator(".ro-ctx .count").getByText(percent).waitFor();
      await page.locator(".chat-band .intro").getByText(`Group ${tokens}`).waitFor();
    });
    assert.equal(await key.evaluate((el) => el.hubMark), true, `the same key at ${width}`);
    await panel(page).getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
    await page.keyboard.press("Escape");
    withContext(86_000)();
  }
});

check("without popover support the model and subagent panels open as sheets from the tablet step", async (page) => {
  reset([{ ...MODEL(), status: "running" }, ...KIDS()]);
  await page.addInitScript(() => { delete HTMLElement.prototype.showPopover; });
  await page.setViewportSize({ width: TABLET, height: 1000 });
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: /^Model/u }).click();
  await card(page).getByRole("radio", { name: /claude-opus-4-5/u }).waitFor();
  await page.keyboard.press("Escape");
  await card(page).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "2 running helpers" }).click();
  await card(page).getByText("critic").waitFor();
});

// ---- subagents ----

const KIDS = () => [
  session("k1", { kind: "subagent", parentId: "a", status: "running", agentName: "critic", taskPreview: "review app.css against the spec", lastActivityAt: Date.now() - 120_000,
    workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1 }, piSessionId: undefined, interaction: undefined }),
  session("k2", { kind: "subagent", parentId: "a", status: "running", agentName: "scout", taskPreview: "map web files", piSessionId: undefined, interaction: undefined }),
  session("k3", { kind: "subagent", parentId: "a", status: "stopped", agentName: "old-scout", taskPreview: "done long ago", piSessionId: undefined, interaction: undefined }),
];
const subs = (page) => page.locator(".subs-panel:visible");

check("preview selection never stamps; explicit Conversation stamps once and restores never stamp", async (page) => {
  reset([session("a", { title: "Alpha", status: "running" }), session("b", { title: "Beta", status: "running" })]);
  await open(page);
  // Phone: a row selects its preview. Conversation is the explicit open.
  await rowOf(page, "Alpha").locator(".row-main").click();
  await page.waitForURL(/#\/preview\/a$/u);
  await page.locator(".preview-band .band-name", { hasText: "Alpha" }).waitFor();
  assert.deepEqual(world.opens, []);
  // Reloading a selected preview is still only a read.
  await page.reload();
  await page.locator(".preview-band .band-name", { hasText: "Alpha" }).waitFor();
  assert.deepEqual(world.opens, []);
  await page.locator("#app").getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await assertSoon(() => assert.deepEqual(world.opens, ["a:pi-a"]));
  // Reload, Back, Forward, a restored URL and the detail poll are reads. Conversation replaces its preview history entry.
  await page.reload();
  await page.locator(".band-name", { hasText: "Alpha" }).waitFor();
  await page.goBack();
  await rowOf(page, "Beta").waitFor();
  await page.goForward();
  await page.locator(".band-name", { hasText: "Alpha" }).waitFor();
  await open(page, "/#/s/b");
  await page.locator(".band-name", { hasText: "Beta" }).waitFor();
  await page.waitForTimeout(1_800);
  assert.deepEqual(world.opens, ["a:pi-a"]);

  // Split: focus and row selection stay in previews; only Conversation uses the row's current identity.
  world.opens = [];
  await desktop(page, async (wide) => {
    await open(wide, "/#/s/a");
    await wide.locator("#app .band-name", { hasText: "Alpha" }).waitFor();
    change(() => { world.sessions = world.sessions.map((row) => row.id === "b" ? { ...row, piSessionId: "pi-b2" } : row); });
    await wide.locator("#side .row-main", { hasText: "Beta" }).focus();
    assert.deepEqual(world.opens, [], "focus alone does not stamp");
    await wide.locator("#side .row-main", { hasText: "Beta" }).click();
    await wide.waitForURL(/#\/preview\/b$/u);
    await wide.locator("#app .preview-band .band-name", { hasText: "Beta" }).waitFor();
    assert.deepEqual(world.opens, [], "split selection does not stamp");
    await wide.locator("#app").getByRole("button", { name: "Conversation" }).click();
    await wide.waitForURL(/#\/s\/b$/u);
    await assertSoon(() => assert.deepEqual(world.opens, ["b:pi-b2"]));
  });
});

check("a micro row opens its subagent without a stamp, and Open parent stamps the parent", async (page) => {
  reset(LIST_KIDS());
  await open(page);
  await press(page, rowOf(page, "Project Notes").getByRole("button", { name: "Project Notes: helpers" }));
  await press(page, microsOf(page, "Project Notes").first());
  await page.waitForURL(/#\/s\/p\/a\/k1$/u);
  await page.getByText("Read only").waitFor();
  await page.waitForTimeout(200);
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Open parent" }).click();
  await page.locator(".band-name", { hasText: "Project Notes" }).waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, ["p:pi-p"]));
});

check("a palette session entry and Next select previews; a board card stamps once; an unlisted fork is not stamped", async (page) => {
  reset([session("a", { title: "Auth fix" }), session("b", { title: "Billing" }), session("q", { title: "First ask", status: "waiting", ...attention("ready", "r1", "One") })]);
  await openSession(page, "a");
  assert.deepEqual(world.opens, [], "a restored URL does not stamp");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("bill");
  await palItem(page, /Billing/u).click();
  await page.locator(".preview-band .band-name", { hasText: "Billing" }).waitFor();
  assert.deepEqual(world.opens, []);
  await press(page, phoneNext(page));
  await page.locator(".preview-band .band-name", { hasText: "First ask" }).waitFor();
  assert.deepEqual(world.opens, []);

  world.opens = [];
  reset(BOARD_FLEET());
  await page.setViewportSize({ width: 810, height: 900 });
  await open(page, "/#/board");
  await lanes(page).nth(1).getByText("Project Notes").click();
  await page.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, ["notes:pi-notes"]));

  // The fork route answers before the snapshot lists the fork: no stamp is sent for a row the page cannot name.
  world.opens = [];
  reset([session("a", { title: "Project Notes" })]);
  await page.setViewportSize(VIEWPORT);
  await openSession(page, "a");
  stall();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Fork…/u).click();
  await palette(page).getByRole("button", { name: "Fork", exact: true }).click();
  await page.waitForFunction(() => /^#\/s\/fork\d+$/u.test(location.hash));
  resume();
  await page.waitForTimeout(300);
  assert.deepEqual(world.opens, []);
});

check("↳N opens the subagent list; a child opens read only with its readout and conversation, and back returns", async (page) => {
  reset([session("a", { status: "running" }), ...KIDS()]);
  world.busy.add("a");
  world.bridges.set("k1", "inst-k1");
  say("k1", "user", "Review app.css against the spec.");
  say("k1", "assistant", "Two findings so far.");
  say("a", "assistant", "Parent message");
  await open(page, "/#/s/a");
  await page.getByText("Parent message").waitFor();
  await page.getByRole("button", { name: "2 running helpers" }).click();
  await subs(page).getByText("Running").waitFor();
  assert.deepEqual(await subs(page).locator(".sub-row .title").allTextContents(), ["critic", "scout"], "OTHER folded at rest");
  await subs(page).getByText("review app.css against the spec").waitFor();
  await subs(page).getByRole("button", { name: /Other/u }).click();
  await subs(page).getByText("old-scout").waitFor();
  await subs(page).getByText("critic").click();
  await page.waitForURL(/#\/s\/a\/a\/k1$/u);
  await page.getByText("Two findings so far.").waitFor();
  assert.match(await page.locator(".band").textContent(), /Session a.*\/.*critic/u);
  await page.locator(".readout").getByText("Working").waitFor();
  await page.getByText("Read only").waitFor();
  assert.equal(await reply(page).count(), 0, "no composer");
  assert.equal(await page.getByRole("button", { name: "Stop" }).count(), 0);
  // The child's card has no lifecycle actions.
  await page.locator(".ro-summary").click();
  await card(page).getByText("review app.css against the spec").waitFor();
  for (const name of ["Archive…", "Backlog", "Compact", "Reload", "Restore", "All actions"]) assert.equal(await card(page).getByRole("button", { name }).count(), 0, name);
  await page.keyboard.press("Escape");
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("identify:") && !call.startsWith("models:")), []);
  await page.getByRole("button", { name: "Open parent" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await page.getByText("Parent message").waitFor();
  await reply(page).waitFor();
});

/** A saved answer where its producer puts it: `<job id>/result.md`, removed with the run. */
const jobsDir = mkdtempSync(join(tmpdir(), "pi-agent-hub-web-jobs-"));
process.on("exit", () => rmSync(jobsDir, { recursive: true, force: true }));
function saveAnswer(id, text) {
  mkdirSync(join(jobsDir, id), { recursive: true });
  const path = join(jobsDir, id, "result.md");
  writeFileSync(path, `${text}\n`);
  return path;
}
const HELPER_TASK = `Review the address validation diff in the checkout and report only high-impact problems.\n\n${Array.from({ length: 6 }, (_, index) => `${index + 1}. Check file ${index + 1} for a wrong country rule, and name the line.`).join("\n")}`;
/** A parent with a working helper, one that finished with an answer, one that failed and one that left nothing. */
function helperFleet() {
  const now = Date.now();
  const kid = (id, agentName, more) => session(id, { kind: "subagent", parentId: "a", agentName, piSessionId: undefined, interaction: undefined, cwd: "/src/shop", ...more });
  const model = { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" };
  return [
    session("a", { title: "Checkout flow", status: "running" }),
    kid("h1", "critic-address", { createdAt: 1, status: "running", agentType: "code-critic", taskPreview: "Review the address validation diff in the ch...", model, lastRun: { since: now - 245_000 }, spend: { cost: 0.42, tokens: 61_000 },
      contextUsage: { tokens: 46_000, window: 200_000 }, worktreeBranch: "checkout-004",
      activity: { current: { tool: "read", detail: "src/checkout/address.ts", at: now - 3_000 }, recent: [{ tool: "bash", detail: "git diff main", at: now - 9_000 }, { tool: "read", detail: "src/checkout/country.ts", at: now - 20_000 }] } }),
    kid("h2", "docs-critic", { createdAt: 2, status: "stopped", agentType: "docs-critic", taskPreview: "Check the checkout docs against the code.", task: "Check the checkout docs against the code.", model, lastRun: { since: now - 900_000, until: now - 600_000 }, ended: { how: "finished", at: now - 600_000 }, spend: { cost: 1.27, tokens: 240_000 },
      resultPath: saveAnswer("h2", "Two findings.\n\n1. **docs/CHECKOUT.md** still names the old postcode rule.\n2. The [setup page](https://example.com/setup) misses `CHECKOUT_REGION`.\n\n| File | Change |\n| --- | --- |\n| CHECKOUT.md | postcode rule |") }),
    kid("h3", "planner", { createdAt: 3, status: "stopped", taskPreview: "Plan the migration", lastRun: { since: now - 90_000, until: now - 60_000 }, ended: { how: "failed", at: now - 60_000 }, error: "The usage limit has been reached", resultPath: saveAnswer("h3", "An earlier plan.") }),
    kid("h4", "old-scout", { createdAt: 4, status: "stopped", taskPreview: "Map the web files", ended: { how: "stopped", at: now - 3_600_000 } }),
  ];
}
const helperField = (page, label) => page.locator(".overview .card-field", { has: page.locator(".card-label", { hasText: new RegExp(`^${label}$`, "u") }) }).locator(".card-value");

check("a working helper's page says what it was asked, by which agent, for how long, at what cost, and what it does; its whole task opens", async (page) => {
  reset(helperFleet());
  world.bridges.set("h1", "inst-h1");
  say("h1", "user", `<file name="/jobs/h1/task.md">\nTask: ${HELPER_TASK}\n\nContext:\n- Parent session id: a\n\n</file>\n`);
  for (let index = 0; index < 8; index += 1) say("h1", "assistant", `Checked file ${index}\nsecond\nthird`);
  for (const width of [340, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "/#/s/a/a/h1");
    await turnWith(page, "Checked file 7").waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0, `it opens at its overview at ${width}`);
    await helperField(page, "Agent").getByText("code-critic").waitFor();
    assert.match(await helperField(page, "Time").innerText(), /^Working for 4m/u);
    assert.equal(await helperField(page, "Used").innerText(), "$0.42 · 61k tokens");
    assert.match(await helperField(page, "Now").innerText(), /read src\/checkout\/address\.ts/u);
    assert.match(await helperField(page, "Recent").innerText(), /git diff main/u);
    assert.match(await helperField(page, "Where").innerText(), /shop.*checkout-004/su);
    // The readout owns model and context, so the overview repeats neither.
    await page.locator(".readout .ro-model", { hasText: "opus4.5 high" }).waitFor();
    const task = helperField(page, "Task");
    assert.match(await task.locator(".task-text").innerText(), /^Review the address validation diff/u);
    const folded = (await task.locator(".task-text").boundingBox()).height;
    await task.getByRole("button", { name: "Show all" }).click();
    await assertSoon(async () => assert.ok((await task.locator(".task-text").boundingBox()).height > folded));
    assert.match(await task.innerText(), /6\. Check file 6/u);
    assert.doesNotMatch(await task.innerText(), /Parent session id/u, "without the contract its producer adds");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
    await page.locator(".pill", { hasText: "Latest" }).click();
    await assertSoon(async () => assert.ok(await fromEnd(page) <= 2));
    // Page memory: the next width starts folded.
    await page.reload();
  }
});

check("a helper that ended shows its answer as text that acts on nothing; next and previous walk its parent's helpers and Back returns to the parent", async (page) => {
  reset(helperFleet());
  await open(page, "/#/s/a");
  await page.goto(`${page.url().split("#")[0]}#/s/a/a/h2`);
  const answer = page.locator(".saved-answer");
  await answer.getByRole("heading", { name: /^Final answer · saved/u }).waitFor();
  await answer.getByText("still names the old postcode rule.").waitFor();
  assert.equal(await answer.locator("td", { hasText: "postcode rule" }).count(), 1, "Markdown");
  assert.equal(await answer.locator("a").count(), 0, "no link acts");
  assert.equal(await answer.locator("[title='https://example.com/setup']").count(), 1);
  assert.match(await helperField(page, "Time").innerText(), /^Finished .* · took 5m$/u);
  await page.locator(".readout", { hasText: "Finished" }).waitFor();
  assert.equal(await page.locator(".overview").getByRole("button", { name: "Show all" }).count(), 0, "a short task has no key");
  assert.equal(await page.locator(".transcript .start").count(), 0);
  // An answer from before a failure is not called final.
  await page.getByRole("button", { name: /^Previous helper: /u }).click();
  await answer.getByRole("heading", { name: /^Last saved answer/u }).waitFor();
  await helperField(page, "Error").getByText("The usage limit has been reached").waitFor();
  assert.match(await helperField(page, "Time").innerText(), /^Failed/u);
  assert.equal(await page.locator(".overview .card-label").first().innerText(), "Error");
  await page.getByRole("button", { name: /^Previous helper: critic-address/u }).click();
  await page.waitForURL(/a\/h1$/u);
  assert.equal(await page.getByRole("button", { name: "Previous helper", exact: true }).isDisabled(), true);
  for (const id of ["h3", "h2", "h4"]) { await page.getByRole("button", { name: /^Next helper: /u }).click(); await page.waitForURL(new RegExp(`a/${id}$`, "u")); }
  await page.getByText("No answer was saved").waitFor();
  await page.locator(".readonly .count", { hasText: "4/4" }).waitFor();
  await page.goBack();
  await page.waitForURL(/#\/s\/a$/u);
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("identify:") && !call.startsWith("models:")), [], "nothing is written");
});

check("a helper that ends while it is read keeps its conversation, and its answer joins it once", async (page) => {
  reset(helperFleet());
  world.bridges.set("h1", "inst-h1");
  say("h1", "user", "Review it");
  say("h1", "assistant", "Reading the diff");
  await open(page, "/#/s/a/a/h1");
  await turnWith(page, "Reading the diff").waitFor();
  const end = (text) => change(() => { world.bridges.delete("h1"); world.sessions = world.sessions.map((row) => row.id === "h1" ? { ...row, status: "stopped", activity: undefined, lastRun: { ...row.lastRun, until: Date.now() }, ended: { how: "finished", at: Date.now() }, resultPath: saveAnswer("h1", text) } : row); });
  end("One finding.");
  await page.locator(".saved-answer", { hasText: "One finding." }).waitFor();
  assert.equal(await turnWith(page, "Reading the diff").count(), 1);
  assert.equal(await page.locator(".read-state").count(), 0, "no failed read is reported");
  // The page already showed the answer as its last message: it does not say it twice.
  reset(helperFleet());
  world.bridges.set("h1", "inst-h1");
  say("h1", "user", "Review it");
  say("h1", "assistant", "One finding.");
  await page.reload();
  await turnWith(page, "One finding.").waitFor();
  end("One finding.");
  await helperField(page, "Time").getByText(/^Finished/u).waitFor();
  assert.equal(await page.locator(".saved-answer").count(), 0);
  // Gone with its parent's memory of it.
  change(() => { world.sessions = world.sessions.filter((row) => row.id !== "h1"); });
  await page.getByText("This helper is no longer listed.").waitFor();
});

check("a helper's live calls never move the words being read or drop the keyboard; next and previous keep it too", async (page) => {
  reset(helperFleet());
  world.bridges.set("h1", "inst-h1");
  say("h1", "user", HELPER_TASK);
  for (let index = 0; index < 14; index += 1) say("h1", "assistant", `Checked file ${index}\nsecond\nthird`);
  const act = (activity) => change(() => { world.sessions = world.sessions.map((row) => row.id === "h1" ? { ...row, activity } : row); });
  const at = Date.now() - 1_000;
  const recent = [1, 2, 3].map((index) => ({ tool: "bash", detail: `step ${index}`, at }));
  for (const width of [390, 1180]) {
    await page.setViewportSize({ width, height: 700 });
    act({ current: { tool: "read", detail: "one.ts", at } });
    await open(page, "/#/s/a/a/h1");
    await turnWith(page, "Checked file 13").waitFor();
    await helperField(page, "Now").getByText("one.ts").waitFor();
    const key = helperField(page, "Task").getByRole("button", { name: "Show all" });
    await key.focus();
    act({ recent });
    await helperField(page, "Now").getByText("Thinking").waitFor();
    assert.equal(await key.evaluate((el) => el === document.activeElement), true, `the key keeps the keyboard at ${width}`);
    await page.evaluate(() => { const el = [...document.querySelectorAll(".turn")].find((turn) => turn.textContent.includes("Checked file 5")); window.scrollBy(0, el.getBoundingClientRect().top - 300); });
    await page.waitForTimeout(200);
    const top = () => turnWith(page, "Checked file 5").evaluate((el) => el.getBoundingClientRect().top);
    const before = await top();
    act({ current: { tool: "read", detail: "two.ts", at }, recent: recent.slice(0, 1) });
    await helperField(page, "Now").getByText("two.ts").waitFor({ state: "attached" });
    assert.ok(Math.abs(await top() - before) <= 1, `the words stay at ${width}: ${before} ${await top()}`);
  }
  await page.getByRole("button", { name: /^Next helper: /u }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/a\/h3$/u);
  await page.locator('[data-focus="helper:right"]:focus').waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL(/a\/h2$/u);
  await page.locator('[data-focus="helper:right"]:focus').waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL(/a\/h4$/u);
  await page.locator('[data-focus="helper:back"]:focus').waitFor();
  // Typing somewhere else while the next helper loads keeps the keyboard there; leaving forgets the step.
  world.detailHold = true;
  await page.getByRole("button", { name: /^Previous helper: /u }).click();
  await page.waitForURL(/a\/h2$/u);
  await page.keyboard.press("/");
  await palField(page).fill("find");
  world.detailHold = false;
  releaseDetail();
  await page.locator(".saved-answer").waitFor();
  await page.waitForTimeout(200);
  assert.equal(await palField(page).evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Escape");
  await open(page, "/#/s/a/a/h4");
  // A long answer: turning the phone leaves the reader at the overview.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "h4" ? { ...row, resultPath: saveAnswer("h4", Array.from({ length: 60 }, (_, index) => `Paragraph ${index}`).join("\n\n")) } : row); });
  await page.locator(".saved-answer").waitFor();
  await page.setViewportSize({ width: 700, height: 390 });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

check("the helper lists say how each ended, how long it took and what it does or did", async (page) => {
  reset(helperFleet());
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "1 running helpers" }).click();
  const row = (name) => subs(page).locator(".sub-row", { has: page.locator(".title", { hasText: name }) });
  await row("critic-address").getByText("Now read src/checkout/address.ts").waitFor();
  assert.match(await row("critic-address").locator(".meta").innerText(), /^Working · 4m \d+m|^Working · 4m/u);
  await subs(page).getByRole("button", { name: /Other/u }).click();
  assert.deepEqual(await subs(page).locator(".sub-row .title").allTextContents(), ["critic-address", "planner", "docs-critic", "old-scout"], "the newest end first");
  assert.match(await row("docs-critic").locator(".meta").innerText(), /^Finished · took 5m · 10m ago/u);
  assert.match(await row("planner").locator(".meta").innerText(), /^Failed · took 30s · 1m ago/u);
  assert.equal(await row("planner").locator(".glyph.fault").count(), 1);
  await row("docs-critic").click();
  await page.locator(".saved-answer").waitFor();
  // The list's micro rows open an ended one the same way, and it never counts as running.
  await open(page);
  await press(page, rowOf(page, "Checkout flow").getByRole("button", { name: "Checkout flow: helpers" }));
  assert.equal(await microsOf(page, "Checkout flow").nth(1).locator(".sr").textContent(), "Failed, ");
  assert.equal(await rowOf(page, "Checkout flow").locator(".live.mono").innerText(), `${nerd.subagents}1`);
});

check("a child without a bridge shows its card and the not-available line", async (page) => {
  reset([session("a", { status: "running" }), ...KIDS()]);
  await open(page, "/#/s/a/a/k2");
  await page.getByText("Conversation not available").waitFor();
  await page.locator(".ro-summary").click();
  await card(page).getByText("map web files").waitFor();
  await page.keyboard.press("Escape");
  // Back in the band returns to the parent.
  await page.getByLabel("Back to Session a").click();
  await page.waitForURL(/#\/s\/a$/u);
});

check("Helpers in the summary opens the list, with OTHER open when nothing runs; in split the parent row stays selected", async (page) => {
  reset([session("a", { status: "running" }), session("b", { status: "running" }), KIDS()[2]]);
  world.bridges.set("k3", "inst-k3");
  await page.setViewportSize({ width: 1180, height: 820 });
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  await page.locator(".card-host").getByRole("button", { name: /^Helpers/u }).click();
  // With nothing running, OTHER opens by itself.
  await subs(page).getByText("old-scout").waitFor();
  assert.equal(await subs(page).getByRole("button", { name: /Other/u }).getAttribute("aria-expanded"), "true");
  await subs(page).getByText("old-scout").click();
  await page.waitForURL(/#\/s\/a\/a\/k3$/u);
  await page.getByText("Read only").waitFor();
  const row = page.locator('#side .row:has(> .row-main[aria-current="page"])');
  assert.equal(await row.locator(".title").textContent(), "Session a");
});

check("an archived parent shows its helper count, but Helpers in the readout and the summary do not open the list", async (page) => {
  reset([session("a", { status: "running", bucket: "archived", bucketChangedAt: 5 }), ...KIDS()]);
  await open(page, "/#/s/a");
  await page.locator(".readout span.ro-sub", { hasText: "Helpers" }).waitFor();
  assert.equal(await page.locator(".readout .ro-sub").innerText(), "Helpers 2");
  assert.equal(await page.getByRole("button", { name: "2 running helpers" }).count(), 0);
  await page.locator(".ro-summary").click();
  await card(page).getByText("critic").waitFor();
  assert.ok((await card(page).locator(".card-label").allTextContents()).includes("Helpers"), "Helpers stays as a label");
  assert.equal(await card(page).getByRole("button", { name: /^Helpers/u }).count(), 0);
});

check("muted on the readout and on-accent on accent read at 4.5:1 in both schemes", async (page) => {
  reset([session("a")]);
  for (const scheme of ["light", "dark"]) {
    await inScheme(page, scheme, async (themed) => {
      await open(themed, "/#/s/a");
      await themed.locator(".readout").waitFor();
      const pairs = await themed.evaluate(() => {
        const resolve = (name) => { const probe = document.createElement("i"); probe.style.color = `var(${name})`; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; };
        return [["--muted", "--paper"], ["--on-accent", "--accent"]].map(([fg, bg]) => [`${fg} on ${bg}`, resolve(fg), resolve(bg)]);
      });
      for (const [name, fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${scheme} ${name}: ${contrast(fg, bg).toFixed(2)}`);
    });
  }
});

// ---- list rows (web-parity-003) ----

const LIST_KIDS = () => [
  session("p", { title: "Project Notes", group: "beta", status: "running", workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1, lens: { doing: "Implementing", progress: { completed: 5, total: 8 } } } }),
  session("k1", { kind: "subagent", parentId: "p", status: "running", agentName: "helper-notes", taskPreview: "Read README.md", piSessionId: undefined, interaction: undefined,
    workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1, lens: { doing: "review app.css against the spec" } } }),
  session("k2", { kind: "subagent", parentId: "p", status: "waiting", agentName: "asker", taskPreview: "map web files", piSessionId: undefined, interaction: undefined,
    ...attention("question", "rk", "Child asks") }),
  session("q", { title: "Quiet one", group: "alpha", status: "running" }),
];
const rowOf = (page, title) => page.locator(".row", { has: page.locator(".title", { hasText: title }) });
/** A parent's micro rows: the list item right after its row. */
const microsOf = (page, title) => rowOf(page, title).locator("xpath=following-sibling::li[1][contains(@class, 'micro-host')]").locator(".micro");

check("a row's state word leads its value on one line from the title's edge, at 390 and beside the chat at 1180", async (page) => {
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
  reset([session("a", { status: "running", model, activity: { current: { tool: "bash", detail: "npm test", at: 1 } } }), session("b")]);
  for (const [viewport, scope] of [[VIEWPORT, "#app"], [WIDE, "#side"]]) {
    await page.setViewportSize(viewport);
    await open(page);
    const row = page.locator(scope).locator(".row", { hasText: "Session a" });
    await row.locator(".state-word", { hasText: "Working" }).waitFor();
    const [title, word, value] = await Promise.all([row.locator(".title").boundingBox(), row.locator(".state-word").boundingBox(), row.locator(".line-text").boundingBox()]);
    assert.ok(Math.abs(word.x - title.x) < 1, "the word starts at the title's edge");
    assert.ok(value.x > word.x + word.width && Math.abs(value.y + value.height - word.y - word.height) < 4, "the value follows on the word's line");
    assert.equal(await row.locator(".line-text").textContent(), "bash npm test");
    assert.equal(await row.locator(".state-word").evaluate((el) => getComputedStyle(el).color), await resolved(page, "--success"), "Working reads in the live tone");
    // The model is the readout's: no list row shows it.
    assert.equal(await row.locator(".head").evaluate((head) => head.textContent.includes("haiku")), false);
  }
});

check("a long title drops the step before the group and the age, and the task meter ends the status line", async (page) => {
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
  const lens = { doing: "Implementing", progress: { completed: 5, total: 8 } };
  const steps = { steps: [{ id: "review", short: "document-review" }], activeIndex: 0, updatedAt: 1, lens };
  // Running children, a child's request, a long group and a long step crowd the title line.
  const kids = (id) => [1, 2, 3].map((n) => session(`${id}k${n}`, { kind: "subagent", parentId: id, status: n === 3 ? "waiting" : "running", agentName: `kid${n}`,
    ...(n === 3 ? attention("question", `${id}r`, "child asks") : {}), piSessionId: undefined, interaction: undefined }));
  reset([
    session("long", { title: "A rather long session title that cannot fit beside its facts", group: "platform-team", status: "running", model, lastActivityAt: Date.now() - 60_000, workflow: steps }),
    ...kids("long"),
    session("short", { title: "Short", group: "alpha", status: "running", model, lastActivityAt: Date.now() - 60_000, workflow: { ...steps, steps: [{ id: "execute", short: "EX" }] } }),
  ]);
  await page.setViewportSize(WIDE);
  await open(page);
  const long = page.locator("#side").locator(".row", { hasText: "A rather long" });
  await long.locator(".row-tasks").waitFor();
  const shown = async (row) => Object.fromEntries(await Promise.all([".step", ".group", ".age"].map(async (part) => [part, await row.locator(`.head > ${part}`).isVisible()])));
  const parts = await shown(long);
  assert.equal(parts[".step"], false, "the step goes first");
  // Each fact drops only after the one before it.
  assert.ok(!parts[".group"] || !parts[".step"]);
  assert.ok(!parts[".age"] || !parts[".group"]);
  assert.ok(parts[".age"], "the age stays while the title fits twelve characters");
  const width = await long.locator(".title").evaluate((el) => { const probe = Object.assign(document.createElement("span"), { className: "title", textContent: "0".repeat(12) }); el.after(probe); const w = probe.getBoundingClientRect().width; probe.remove(); return [el.clientWidth, w]; });
  assert.ok(width[0] + 1 >= width[1], `title keeps twelve characters: ${width}`);
  const short = page.locator("#side").locator(".row", { hasText: "Short" });
  assert.deepEqual(await shown(short), { ".step": true, ".group": true, ".age": true });
  // The meter sits on the status line, at its right; no row of its own.
  const [line, tasks] = await Promise.all([short.locator(".status-line").boundingBox(), short.locator(".row-tasks").boundingBox()]);
  assert.ok(tasks.y >= line.y - 1 && tasks.y + tasks.height <= line.y + line.height + 1, "the meter is inside the status line");
  assert.ok(tasks.x > (await short.locator(".row-value").boundingBox()).x, "after the value");
  assert.equal(await page.locator(".row-meter").count(), 0);
});

check("Inbox rows: the first and last disclosure refit unchanged titles without replacing them", async (page) => {
  const [parent, kid] = LIST_KIDS();
  const long = session("long", { title: "Long title beside the gutter", group: "platform-design", status: "running", lastActivityAt: Date.now() - 60_000 });
  reset([parent, long]);
  await page.setViewportSize({ width: 340, height: 800 });
  await open(page);
  const main = rowOf(page, long.title).locator(".row-main");
  await main.waitFor();
  await hubFonts(page);
  const original = await main.elementHandle();
  for (const children of [[], [kid], []]) {
    change(() => { world.sessions = [parent, long, ...children]; });
    await page.locator(".disclose").waitFor({ state: children.length ? "visible" : "hidden" });
    assert.ok(await original.evaluate((el) => el.isConnected));
    assert.equal(await main.locator(".group").isVisible(), !children.length);
    assert.equal((await main.locator(".title").boundingBox()).x, children.length ? 52 : 24);
  }
});

check("Inbox rows: at 200% a request title keeps twelve characters alongside child counts", async (page) => {
  const [parent, live, asking] = LIST_KIDS();
  const titleText = "Project Plan";
  reset([{ ...parent, title: titleText, status: "waiting", ...attention("question", "rq", "Ship?") }, live, asking]);
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
  for (const width of [340, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    const row = rowOf(page, titleText);
    await row.locator(".child-asks").waitFor();
    await hubFonts(page);
    const title = row.locator(".title");
    assert.ok(await title.evaluate((el) => el.clientWidth >= el.scrollWidth), `all of ${titleText} fits at ${width}`);
    assert.equal(await row.locator(".child-asks").innerText(), "?1 helper");
    assert.equal(await row.locator(".head .live").innerText(), `${nerd.subagents}1`);
    assert.ok(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), `no spill at ${width}`);
  }
});

check("a parent's gutter key unfolds its subagents; a micro row opens the child read only", async (page) => {
  reset(LIST_KIDS());
  await open(page);
  const parent = rowOf(page, "Project Notes");
  const fold = parent.getByRole("button", { name: "Project Notes: helpers" });
  await fold.waitFor();
  assert.equal(await fold.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".micro").count(), 0, "folded by default");
  assert.equal(await rowOf(page, "Quiet one").locator(".disclose").count(), 0, "no children, no key");
  // Titles align with or without the key, and start after its hit box, so a tap on a title never folds.
  const [a, b, key] = await Promise.all([parent.locator(".title").boundingBox(), rowOf(page, "Quiet one").locator(".title").boundingBox(), fold.boundingBox()]);
  assert.equal(Math.round(a.x), Math.round(b.x));
  assert.ok(a.x >= key.x + key.width - 0.5, `title at ${a.x}, key ends at ${key.x + key.width}`);
  await press(page, fold);
  const micros = microsOf(page, "Project Notes");
  await micros.first().waitFor();
  assert.deepEqual(await micros.locator(".micro-name").allTextContents(), ["helper-notes", "asker"], "running first");
  const first = micros.first();
  assert.equal(await first.locator(".step").textContent(), "RV");
  assert.equal(await first.locator(".micro-text").textContent(), "review app.css against the spec", "DOING before the task");
  assert.equal(await micros.nth(1).locator(".micro-text").textContent(), "map web files");
  // The key is a control: accent, as the readout's model and every key; its mark is drawn at the glyph's height.
  const [color, accent, mark, em] = await fold.evaluate((el) => {
    const probe = document.createElement("i"); probe.style.color = "var(--accent)"; document.body.append(probe);
    const value = getComputedStyle(probe).color; probe.remove();
    const range = document.createRange(); range.selectNodeContents(el);
    return [getComputedStyle(el).color, value, range.getBoundingClientRect(), parseFloat(getComputedStyle(el).fontSize)];
  });
  assert.equal(color, accent);
  assert.ok(mark.width >= 8 && mark.height >= em - 0.5, `mark is ${mark.width}×${mark.height} at a ${em}px text size`);
  // 44px hit boxes for the key and the micro rows.
  for (const box of [await fold.boundingBox(), await first.boundingBox()]) assert.ok(box.height >= 43.5 && box.width >= 43.5, JSON.stringify(box));
  // A child never changes its parent's state word or dot.
  assert.equal(await parent.locator(".head .state-dot").getAttribute("aria-label"), "Working");
  await press(page, first);
  await page.waitForURL(/#\/s\/p\/a\/k1$/u);
  await page.getByText("Read only").waitFor();
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("identify:")), []);
  // Back to the list: the fold is page memory and is kept.
  await page.goBack();
  await micros.first().waitFor();
  await press(page, fold);
  await page.waitForFunction(() => !document.querySelector(".micro"));
});

check("a waiting subagent shows its request in its micro row and Waiting in the panel, with no stripe or plate", async (page) => {
  reset(LIST_KIDS());
  await open(page);
  const parent = rowOf(page, "Project Notes");
  await press(page, parent.getByRole("button", { name: "Project Notes: helpers" }));
  const waiting = microsOf(page, "Project Notes").filter({ hasText: "asker" });
  await waiting.waitFor();
  // As the dashboard's micro row: the child's own request replaces its state glyph.
  assert.equal(await waiting.locator(".sr").textContent(), "Question, ");
  assert.equal(await waiting.locator(".glyph.request").textContent(), nerd.requestQuestion);
  const [stripe, plate] = await waiting.evaluate((el) => [getComputedStyle(el).borderLeftWidth, getComputedStyle(el).backgroundColor]);
  assert.equal(stripe, "0px");
  assert.equal(plate, "rgba(0, 0, 0, 0)");
  // The children sit outside the parent's selection.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "p" ? { ...row, status: "waiting", ...attention("ready", "rp", "Parent ready") } : row); });
  await rowOf(page, "Project Notes").locator(".state-word", { hasText: "Ready" }).waitFor();
  assert.equal(await rowOf(page, "Project Notes").evaluate((el) => getComputedStyle(el).borderLeftWidth), "0px");
  const host = await waiting.evaluate((el) => { const li = el.closest(".micro-host"); const cs = getComputedStyle(li); return [li.closest(".row") === null, cs.borderLeftWidth, cs.backgroundColor]; });
  assert.deepEqual(host, [true, "0px", "rgba(0, 0, 0, 0)"], "no stripe or plate on the children");
  change(() => { world.sessions = LIST_KIDS(); });
  await open(page, "/#/s/p");
  await page.getByRole("button", { name: "1 running helpers" }).click();
  await subs(page).getByRole("button", { name: /Other/u }).click();
  assert.match(await subs(page).locator(".sub-row", { hasText: "asker" }).locator(".meta").textContent(), /^Waiting/u);
  assert.match(await subs(page).locator(".sub-row", { hasText: "helper-notes" }).locator(".meta").textContent(), /^Working/u);
});

check("a search reveals a matching subagent without unfolding its parent", async (page) => {
  reset(LIST_KIDS());
  await open(page);
  const fold = () => page.getByRole("button", { name: "Project Notes: helpers" });
  const micros = () => page.locator(".micro");
  await rowOf(page, "Project Notes").waitFor();
  // A child matches on what its micro row shows: its name and its DOING, else its task.
  await searchFor(page, "app.css");
  await micros().filter({ hasText: "helper-notes" }).waitFor();
  assert.equal(await micros().count(), 1, "only the match");
  await removeChip(page, "Search: app.css");
  await searchFor(page, "asker");
  await micros().filter({ hasText: "asker" }).waitFor();
  assert.equal(await micros().count(), 1);
  assert.equal(await rowOf(page, "Quiet one").count(), 0);
  // The key says what shows.
  assert.equal(await fold().getAttribute("aria-expanded"), "true");
  // A tap folds what the search revealed, for this search only.
  await press(page, fold());
  await page.waitForFunction(() => !document.querySelector(".micro"));
  assert.equal(await fold().getAttribute("aria-expanded"), "false");
  // A changed search starts with its own reveal again.
  await removeChip(page, "Search: asker");
  await searchFor(page, "aske");
  await micros().filter({ hasText: "asker" }).waitFor();
  // Clearing the search returns the saved fold: folded.
  await removeChip(page, "Search: aske");
  await page.waitForFunction(() => !document.querySelector(".micro"));
  assert.equal(await fold().getAttribute("aria-expanded"), "false");
  // A tree unfolded before the search folds for that search only and is unfolded again after it.
  await press(page, fold());
  await micros().filter({ hasText: "asker" }).waitFor();
  await searchFor(page, "app.css");
  await micros().filter({ hasText: "asker" }).waitFor();
  await press(page, fold());
  await page.waitForFunction(() => !document.querySelector(".micro"));
  assert.equal(await fold().getAttribute("aria-expanded"), "false");
  await removeChip(page, "Search: app.css");
  await micros().filter({ hasText: "asker" }).waitFor();
  assert.equal(await fold().getAttribute("aria-expanded"), "true");
});

const ASK = (id, title, extra = {}) => session(id, { title, status: "waiting", ...attention("question", `r-${id}`, `${title}?`), ...extra });
const ONE_Q = (id, header = "Pick") => ({ toolCallId: `call-${id}`, params: { questions: [{ question: `Question for ${id}`, header, options: [{ label: "Alpha", description: "first" }, { label: "Beta", description: "second" }, { label: "Gamma", description: "third" }] }] } });

check("every question row shows the ask and Answer, which selects its preview; a ready row has no key", async (page) => {
  reset([ASK("a", "First"), ASK("b", "Second"), ASK("c", "Third"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  for (const id of ["a", "b", "c"]) world.pending.set(id, [ONE_Q(id)]);
  await open(page);
  for (const title of ["First", "Second", "Third"]) {
    const row = rowOf(page, title);
    await row.getByRole("button", { name: `Answer ${title}` }).waitFor();
    assert.deepEqual(await stateOf(row), { word: "Asks", value: `${title}?` });
    assert.ok(await row.locator(".row-main > .outcome:first-child").count(), "the question leads the row");
  }
  assert.equal(await rowOf(page, "Session r").locator(".answer-key").count(), 0, "a ready request has no Answer key");
  // A compact ask: a question row is no taller than a ready row plus its key.
  const [ask, ready] = [await rowOf(page, "First").boundingBox(), await rowOf(page, "Session r").boundingBox()];
  assert.ok(ask.height <= ready.height + 48, `ask ${ask.height}px, ready ${ready.height}px`);
  await press(page, rowOf(page, "Second").getByRole("button", { name: "Answer Second" }));
  await page.waitForURL(/#\/preview\/b$/u);
  await page.locator(".block").getByText("Question for b").waitFor();
  assert.deepEqual(world.opens, []);
});

check("a question row the page did not load, or that Hub cannot answer, shows Answer and selects its preview", async (page) => {
  reset([ASK("a", "Loaded"), ASK("two", "Two forms"), ASK("ro", "No bridge", { interaction: undefined })]);
  world.pending.set("a", [ONE_Q("a")]);
  world.pending.set("two", [ONE_Q("two"), ONE_Q("two2")]);
  await open(page);
  for (const title of ["Loaded", "Two forms", "No bridge"]) await rowOf(page, title).getByRole("button", { name: `Answer ${title}` }).waitFor();
  // Several questionnaires: their questions are counted together.
  await rowOf(page, "Two forms").getByText("2 questions").waitFor();
  await press(page, rowOf(page, "No bridge").getByRole("button", { name: "Answer No bridge" }));
  await page.waitForURL(/#\/preview\/ro$/u);
  await page.getByRole("heading", { name: "No bridge?" }).waitFor();
  await page.getByRole("button", { name: "Conversation" }).waitFor();
  assert.deepEqual(world.opens, []);
});

/** A running row whose snapshot changes with each tool call, as a heartbeat does. */
const WORKER = (calls) => session("w", { title: "Worker", status: "running", activity: { current: { tool: "bash", detail: `step ${calls}`, at: calls }, calls } });
const nextCall = async (page) => {
  const calls = (world.sessions.find((row) => row.id === "w").activity.calls) + 1;
  change(() => { world.sessions = world.sessions.map((row) => row.id === "w" ? WORKER(calls) : row); });
  await rowOf(page, "Worker").getByText(`step ${calls}`).waitFor();
};
const tagged = (locator) => locator.evaluate((el) => el.hubTag === true);

check("a snapshot that changes one session rebuilds only its row, and a press held across it lands", async (page) => {
  reset([ASK("q", "Asker"), WORKER(1), session("x", { title: "Steady", status: "running" })]);
  world.pending.set("q", [ONE_Q("q")]);
  await open(page);
  await rowOf(page, "Asker").getByRole("button", { name: "Answer Asker" }).waitFor();
  await page.evaluate(() => { for (const el of document.querySelectorAll(".row-main, .tier-head, .answer-key")) el.hubTag = true; });
  await nextCall(page);
  assert.equal(await tagged(rowOf(page, "Steady").locator(".row-main")), true, "an unchanged row keeps its node");
  assert.equal(await tagged(rowOf(page, "Asker").locator(".row-main")), true, "the question row keeps its node");
  assert.equal(await tagged(rowOf(page, "Asker").locator(".answer-key")), true, "its Answer key keeps its node");
  assert.equal(await tagged(page.locator(".tier-head").first()), true, "tier headings keep their nodes");
  assert.equal(await tagged(rowOf(page, "Worker").locator(".row-main")), false, "the changed row is rebuilt");
  await press(page, rowOf(page, "Asker").getByRole("button", { name: "Answer Asker" }), () => nextCall(page));
  await page.waitForURL(/#\/preview\/q$/u);
  await page.getByRole("radio").first().waitFor();
  assert.deepEqual(world.opens, []);
});

check("text typed into the right pane's answer survives another session's snapshot, with its caret", async (page) => {
  reset([ASK("q", "Asker"), WORKER(1)]);
  world.pending.set("q", [ONE_Q("q")]);
  await page.setViewportSize(WIDE);
  await open(page);
  const typed = page.locator("#app").getByLabel("Type an answer");
  await typed.click();
  await page.keyboard.type("Ship it");
  await typed.evaluate((input) => { input.hubTag = true; input.setSelectionRange(1, 4); });
  await nextCall(page);
  assert.deepEqual(await typed.evaluate((input) => [input.hubTag, input.value, input.selectionStart, input.selectionEnd, document.activeElement === input]), [true, "Ship it", 1, 4, true]);
  await typed.evaluate((input) => input.setSelectionRange(7, 7));
  await page.keyboard.type(" today");
  await nextCall(page);
  assert.equal(await typed.inputValue(), "Ship it today");
  assert.equal(await tagged(typed), true);
});

check("a focused row that a snapshot moves keeps its focus and node", async (page) => {
  reset([session("a", { title: "Upper", status: "running", lastActivityAt: 20 }), session("b", { title: "Lower", status: "running", lastActivityAt: 10 })]);
  await open(page);
  const lower = rowOf(page, "Lower").locator(".row-main");
  await lower.focus();
  await lower.evaluate((el) => { el.hubTag = true; });
  // `b` becomes the newer one and sorts above `a`: the patch moves one of the two kept rows.
  change(() => { world.sessions = [session("a", { title: "Upper", status: "running", lastActivityAt: 20 }), session("b", { title: "Lower", status: "running", lastActivityAt: 30 })]; });
  await assertSoon(async () => assert.deepEqual(await page.locator(".row .title").allTextContents(), ["Lower", "Upper"]));
  assert.deepEqual(await page.evaluate(() => [document.activeElement?.dataset.focus, document.activeElement?.hubTag]), ["row:b", true]);
  change(() => { world.sessions = [session("a", { title: "Upper", status: "running", lastActivityAt: 40 }), session("b", { title: "Lower", status: "running", lastActivityAt: 30 })]; });
  await assertSoon(async () => assert.deepEqual(await page.locator(".row .title").allTextContents(), ["Upper", "Lower"]));
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), "row:b");
});

const TWO_Q = (id) => ({ toolCallId: `call-${id}`, params: { questions: [ONE_Q(id).params.questions[0], { question: `Second for ${id}`, header: "More", options: [{ label: "Yes", description: "" }, { label: "No", description: "" }] }] } });
/** The page's stored drafts and forms, by key. */
const storedKeys = (page) => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("hub.")));

check("a reply draft, a typed answer, a chosen option and a note survive a reload in the same tab, up to the last keystroke", async (page) => {
  reset([ASK("q", "Asker"), session("a", { title: "Writer" })]);
  world.pending.set("q", [TWO_Q("q")]);
  await open(page, "/#/s/q");
  const card = page.locator("#app :is(.qform, .dock-form)");
  await card.getByRole("radio", { name: /Beta/u }).check();
  await card.getByRole("button", { name: "Next question" }).click();
  await card.getByText("Question 2 of 2 More").waitFor();
  await card.getByLabel("Type an answer").click();
  await page.keyboard.type("Ship it");
  await card.getByRole("button", { name: "Add a note" }).click();
  await card.getByLabel("Note").click();
  // Reloaded at once: the last keys are saved as the page goes, not by a timer.
  await page.keyboard.type("careful");
  await page.reload();
  await card.getByText("Question 1 of 2 Pick").waitFor();
  assert.equal(await card.getByRole("radio", { name: /Beta/u }).isChecked(), true, "the chosen option");
  await card.getByRole("button", { name: "Next question" }).click();
  assert.equal(await card.getByLabel("Type an answer").inputValue(), "Ship it");
  assert.equal(await card.getByLabel("Note").inputValue(), "careful");
  await page.goto(`${base}/#/s/a`);
  await reply(page).click();
  await page.keyboard.type("half a thought");
  await page.reload();
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "half a thought");
});

check("a sent reply and an accepted answer do not come back after a reload", async (page) => {
  reset([ASK("q", "Asker"), session("a", { title: "Writer" })]);
  world.pending.set("q", [ONE_Q("q")]);
  // The answer's acknowledgement dismisses the request, as the registry would.
  world.undoable = true;
  await open(page, "/#/s/q");
  await page.getByRole("radio", { name: /Gamma/u }).check();
  await page.getByRole("button", { name: "Send answer" }).click();
  // Accepted, the request is dismissed and its form goes.
  await assertSoon(() => assert.ok(world.calls.includes("ack:q:r-q")));
  await page.locator(".qform").waitFor({ state: "detached" });
  await page.goto(`${base}/#/s/a`);
  await reply(page).fill("hello agent");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  await page.reload();
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "");
  // The same questionnaire asked again opens empty.
  world.pending.set("q", [ONE_Q("q")]);
  change(() => { world.sessions = [ASK("q", "Asker", attention("question", "r-q2", "Asker?")), session("a", { title: "Writer" })]; });
  await page.goto(`${base}/#/s/q`);
  await page.locator(".qform").waitFor();
  assert.equal(await page.locator(".qform input:checked").count(), 0);
  assert.deepEqual(await storedKeys(page), []);
});

check("a draft and an answer form for a replaced conversation are dropped", async (page) => {
  reset([ASK("q", "Asker"), session("a", { title: "Writer" })]);
  world.pending.set("q", [ONE_Q("q")]);
  await open(page, "/#/s/q");
  await page.getByLabel("Type an answer").fill("Ship it");
  await page.goto(`${base}/#/s/a`);
  await reply(page).fill("half a thought");
  await page.goto(`${base}/`);
  await assertSoon(async () => assert.equal((await storedKeys(page)).length, 2));
  const conversations = { q: "pi-q-new", a: "pi-a-new" };
  change(() => { world.sessions = world.sessions.map((row) => ({ ...row, piSessionId: conversations[row.id] })); });
  await assertSoon(async () => assert.deepEqual(await storedKeys(page), []));
  await page.goto(`${base}/#/s/a`);
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "");
});

check("with search text the fleet line says how many sessions are hidden", async (page) => {
  reset([session("a", { title: "Alpha" }), session("b", { title: "Beta" }), session("c", { title: "Gamma", status: "running" })]);
  await open(page);
  await page.locator(".fleet-group", { hasText: "2 resting" }).waitFor();
  await searchFor(page, "alpha");
  await page.locator(".fleet-count", { hasText: "1/3 · 2 hidden" }).waitFor();
  assert.deepEqual(await page.locator(".fleet-group").allTextContents(), ["1 resting"]);
  await removeChip(page, "Search: alpha");
  await page.locator(".fleet-count").waitFor({ state: "detached" });
  assert.deepEqual(await page.locator(".fleet-group").allTextContents(), ["1 working", "2 resting"]);
});

// ---- palette ----

const PAL_WORKFLOW = { steps: [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1 };

check("⌘K, : and / open the palette with the open session's actions first, then Go and Filter", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes", workflow: PAL_WORKFLOW }), session("b", { title: "Other" })]);
    world.skills = [{ name: "review", description: "" }];
    await openSession(wide, "a");
    for (const key of [`${MOD_KEY}+k`, ":", "/"]) {
      await wide.locator("#app .band-name").click();
      await wide.keyboard.press("Escape");
      await wide.keyboard.press(key);
      await palette(wide).waitFor();
      await palItem(wide, /^Reply/u).waitFor();
      assert.equal(await palField(wide).evaluate((el) => el === document.activeElement), true, `${key} focuses the field`);
      await wide.keyboard.press("Escape");
      await palette(wide).waitFor({ state: "detached" });
    }
    await wide.keyboard.press(":");
    await palItem(wide, /^Reply/u).waitFor();
    const heads = await palette(wide).locator(".pal-head").allTextContents();
    assert.deepEqual(heads, ["Project Notes", "Go", "Filter"], "no Sessions until text is typed");
    const labels = await palette(wide).locator(".pal-item .pal-label").allTextContents();
    assert.deepEqual(labels.slice(0, 18), ["Reply", "Next: /review", "Changed files", "Commit", "Rename…", "Move group…", "Restart…", "Fork…", "Fork and compact…", "Mark read", "Later…", "Wake", "Archive…", "Backlog", "Restore active", "Compact", "Reload Pi", "Delete…"]);
    for (const label of ["Next request", "Help", "Status: Waiting", "Lifecycle: Archived", "Group: default"]) assert.ok(labels.includes(label), label);
    // Dashboard-only, and Undo while this page holds no token.
    for (const label of ["Restart choices…", "Open in Pi", "Skills…", "Pin next free slot"]) assert.equal(labels.includes(label), false, label);
    assert.equal(labels.some((label) => label.startsWith("Undo")), false);
    // The dashboard's keys at the right.
    assert.equal(await palItem(wide, /^Reply/u).locator("kbd").textContent(), "p");
    assert.equal(await palItem(wide, /^Archive…/u).locator("kbd").textContent(), "A");
    // A configured shortcut's key is a terminal binding the page does not have: no key hint, and the key does nothing.
    assert.equal(await palItem(wide, /^Commit/u).locator("kbd").count(), 0);
    await wide.keyboard.press("Escape");
    await wide.keyboard.press("c");
    await wide.waitForTimeout(300);
    assert.equal(world.calls.some((call) => call.startsWith("shortcut:")), false);
  });
});

check("the palette's arrows and Enter run an action with its receipt, and an unavailable one only says why", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes", workflow: PAL_WORKFLOW })]);
    world.skills = [{ name: "review", description: "" }];
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Reply/u).waitFor();
    // Restore active is unavailable for an Active session: muted, its reason at the right.
    const restore = palItem(wide, /^Restore active/u);
    assert.equal(await restore.getAttribute("aria-disabled"), "true");
    assert.equal(await restore.locator(".pal-why").textContent(), "session already active");
    await wide.keyboard.type("restore");
    await wide.keyboard.press("Enter");
    await palette(wide).locator(".pal-foot", { hasText: "session already active" }).waitFor();
    assert.equal(await palette(wide).count(), 1, "the palette stays open");
    assert.deepEqual(world.calls.filter((call) => !call.startsWith("models:")), []);
    await palField(wide).fill("");
    // Down from Reply to Next: /review, then Enter.
    await wide.keyboard.press("ArrowDown");
    assert.match(await palette(wide).locator('[aria-selected="true"]').textContent(), /^Next: \/review/u);
    await wide.keyboard.press("Enter");
    await palette(wide).waitFor({ state: "detached" });
    await wide.locator(".dock").getByText(/^Accepted/u).waitFor();
    assert.deepEqual(sends(), ["send:a:send:/skill:review"]);
  });
});

check("a palette session result opens that session, and the search icons open the palette", async (page) => {
  reset([session("a", { title: "Auth fix" }), session("b", { title: "Billing" })]);
  await openSession(page, "a");
  // The chat band's search icon.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("bill");
  assert.deepEqual(await palette(page).locator(".pal-head").allTextContents(), ["Sessions", "Filter"]);
  await palItem(page, /Billing/u).click();
  await page.locator(".band-name", { hasText: "Billing" }).waitFor();
  assert.equal(await palette(page).count(), 0);
  // The list band's icon, with no session open: Go, Filter, then Sessions.
  await page.getByLabel("Back to inbox").click();
  await page.getByRole("button", { name: "Search" }).click();
  assert.deepEqual(await palette(page).locator(".pal-head").allTextContents(), ["Go", "Filter"]);
  await palField(page).fill("auth");
  await palItem(page, /Auth fix/u).click();
  await page.locator(".band-name", { hasText: "Auth fix" }).waitFor();
});

check("below 760 the palette is a full-height sheet, from 760 a centred 560px panel, and it replaces an open sheet", async (page) => {
  reset([session("a")]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await card(page).getByRole("button", { name: /^All actions/u }).waitFor();
  await card(page).getByRole("button", { name: /^All actions/u }).click();
  await palette(page).waitFor();
  assert.equal(await page.locator("dialog .card-sheet").count(), 0, "the summary sheet is replaced");
  const phone = await page.locator("dialog[open]").boundingBox();
  assert.equal(Math.round(phone.height), VIEWPORT.height);
  assert.equal(Math.round(phone.width), VIEWPORT.width);
  const field = await palField(page).boundingBox();
  assert.ok(field.y < 60, `field at the top: ${field.y}`);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.locator(".ro-summary").click();
  await host(page).getByRole("button", { name: /^All actions/u }).click();
  const box = await page.locator("dialog[open]").boundingBox();
  assert.equal(Math.round(box.width), 560);
  assert.ok(Math.abs(box.x + box.width / 2 - TABLET / 2) < 2, "centred");
});

check("B, A, U, >, a and p act on the open session, do nothing while typing, and say why when unavailable", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "waiting", workflow: PAL_WORKFLOW, ...attention("ready", "r1", "Plan is ready") })]);
    world.skills = [{ name: "review", description: "" }];
    await openSession(wide, "a");
    // While typing, the keys are text.
    await reply(wide).click();
    await wide.keyboard.type("BAU>a");
    assert.equal(await reply(wide).inputValue(), "BAU>a");
    await wide.keyboard.press("Control+u");
    await wide.keyboard.press("Escape");
    assert.deepEqual(world.calls.filter((call) => !call.startsWith("models:")), []);
    // a marks the request read.
    await wide.keyboard.press("a");
    await assertSoon(() => assert.deepEqual(world.calls, ["ack:a:r1"]));
    await wide.locator(".dock").getByText(/^Accepted/u).waitFor();
    // > sends the next skill.
    await wide.keyboard.press(">");
    await assertSoon(() => assert.deepEqual(sends(), ["send:a:send:/skill:review"]));
    await wide.locator(".dock .receipt.accepted").waitFor();
    // U on an Active session: the reason as a status line, nothing sent.
    await wide.keyboard.press("U");
    await wide.locator(".page-status", { hasText: "Restore active · session already active" }).waitFor();
    // p focuses the reply box.
    await wide.keyboard.press("p");
    assert.equal(await reply(wide).evaluate((el) => el === document.activeElement), true);
    await wide.keyboard.press("Escape");
    // A opens Archive's outcomes; B moves to Backlog; U then restores.
    await wide.keyboard.press("A");
    await palItem(wide, "Archive only").waitFor();
    await wide.keyboard.press("Escape");
    await palItem(wide, /^Archive…/u).waitFor();
    await wide.keyboard.press("Escape");
    await palette(wide).waitFor({ state: "detached" });
    await wide.keyboard.press("B");
    await assertSoon(() => assert.equal(world.calls.at(-1), "backlog:a:pi-a"));
    await wide.locator("#side").getByRole("button", { name: /^Backlog/u }).waitFor();
    await wide.waitForTimeout(300);
    await wide.keyboard.press("U");
    await assertSoon(() => assert.equal(world.calls.at(-1), "restore:a:pi-a:backlog:undefined"));
  });
});

// ---- session actions ----

/** The text step's field: one label per step, matched exactly. */
const stepField = (page, label) => palette(page).getByLabel(label, { exact: true });

check("Rename… and Move group… are text steps: Enter submits, Esc returns, the typed text never filters, and each shows its receipt", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes" }), session("b", { group: "ui" })]);
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("R");
    const name = stepField(wide, "New name");
    await name.waitFor();
    assert.equal(await name.evaluate((el) => el === document.activeElement), true);
    assert.equal(await name.inputValue(), "Project Notes");
    // The current title is selected, as in the dashboard: typing replaces it.
    assert.deepEqual(await name.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, "Project Notes".length]);
    assert.equal(await palField(wide).isVisible(), false, "the palette's own field hides");
    // Esc returns to the list with nothing sent; a second Esc closes.
    await wide.keyboard.press("Escape");
    await palItem(wide, /^Rename…/u).waitFor();
    await palItem(wide, /^Rename…/u).click();
    // Blank and over-long text cannot be sent; a pasted value is never cut short.
    const renameKey = palette(wide).getByRole("button", { name: "Rename", exact: true });
    await stepField(wide, "New name").fill("   ");
    assert.equal(await renameKey.isDisabled(), true);
    await stepField(wide, "New name").fill("é".repeat(121));
    assert.equal(await stepField(wide, "New name").inputValue(), "é".repeat(121));
    assert.equal(await renameKey.isDisabled(), true);
    await wide.keyboard.press("Enter");
    assert.equal(await palette(wide).count(), 1, "Enter with over-long text does nothing");
    await stepField(wide, "New name").fill("Better notes");
    assert.equal(await palette(wide).locator(".pal-item").count(), 0, "typing never shows the action list");
    await wide.keyboard.press("Enter");
    await palette(wide).waitFor({ state: "detached" });
    await wide.locator(".dock").getByText(/^Accepted · Renamed/u).waitFor();
    assert.deepEqual(world.calls, ["rename:a:Better notes:pi-a"]);
    // Move group: the fleet's other groups are choices under the field.
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("g");
    const groupField = stepField(wide, "Move to group");
    await groupField.waitFor();
    // Named, with a placeholder that says what may be typed, and the session's group now as muted text.
    assert.equal(await groupField.getAttribute("placeholder"), "Type a new or existing group");
    assert.equal(await groupField.inputValue(), "");
    const now = palette(wide).locator(".pal-step-now");
    assert.equal(await now.textContent(), "Now in default");
    const [nowColor, mutedColor] = await now.evaluate((el) => {
      const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "color: var(--muted)" }));
      const colors = [getComputedStyle(el).color, getComputedStyle(probe).color];
      probe.remove();
      return colors;
    });
    assert.equal(nowColor, mutedColor, "the current group reads muted");
    await palette(wide).getByRole("group", { name: "Groups" }).getByRole("button", { name: "ui" }).click();
    assert.equal(await stepField(wide, "Move to group").inputValue(), "ui");
    await palette(wide).getByRole("button", { name: "Move", exact: true }).click();
    await assertSoon(() => assert.equal(world.calls.at(-1), "group:a:ui:pi-a"));
    // A refusal is a rejected receipt.
    world.actionError = "linked ticket owns the session name";
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("R");
    await stepField(wide, "New name").fill("Other");
    await wide.keyboard.press("Enter");
    await wide.locator(".dock").getByText("Rejected · linked ticket owns the session name").waitFor();
  });
});

check("Restart… offers two rows, and the summary's slot shows it for a stopped session", async (page) => {
  reset([session("a", { status: "stopped", interaction: undefined })]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await card(page).getByRole("button", { name: "Restart…" }).click();
  await palette(page).getByText("Restart", { exact: true }).waitFor();
  assert.deepEqual(await palette(page).locator(".pal-item .pal-label").allTextContents(), ["Resume conversation", "New conversation"]);
  await palItem(page, "New conversation").click();
  await page.locator(".dock").getByText(/^Accepted · New conversation/u).waitFor();
  assert.deepEqual(world.calls, ["restart:a:new:pi-a"]);
});

check("Fork… opens the new session with its receipt, and a fork-and-compact note shows in it", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes", group: "beta" })]);
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("f");
    const group = stepField(wide, "Fork into group");
    await group.waitFor();
    assert.equal(await group.inputValue(), "beta");
    await wide.keyboard.press("Enter");
    await wide.locator("#app .band-name", { hasText: "Fork · Project Notes" }).waitFor();
    assert.match(await wide.evaluate(() => location.hash), /^#\/s\/fork\d+$/u);
    await wide.locator(".dock").getByText(/^Accepted · Forked/u).waitFor();
    assert.equal(world.calls.at(-1), "fork:a:beta:false:pi-a");
    // Fork and compact: a later step that failed is named in the receipt, and the new session still opens.
    await openSession(wide, "a");
    world.forkNote = "Forked; compaction did not finish: fork compaction timed out";
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("F");
    await stepField(wide, "Fork and compact into group").fill("ui");
    await wide.keyboard.press("Enter");
    await wide.locator(".dock").getByText("Forked; compaction did not finish: fork compaction timed out").waitFor();
    assert.equal(world.calls.at(-1), "fork:a:ui:true:pi-a");
    assert.notEqual(await wide.evaluate(() => location.hash), "#/s/a");
  });
});

check("at 810 and 390, Delete… is the session's last action, under a rule, and the only one in the error tone", async (page) => {
  for (const viewport of [{ width: 810, height: 700 }, VIEWPORT]) {
    reset([session("a", { title: "Project Notes", workflow: PAL_WORKFLOW }), session("b")]);
    world.skills = [{ name: "review", description: "" }];
    await page.setViewportSize(viewport);
    await openSession(page, "a");
    await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
    await palItem(page, /^Delete…/u).waitFor();
    const facts = await palette(page).locator(".pal-list").evaluate((list) => {
      const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "color: var(--error)" }));
      const error = getComputedStyle(probe).color;
      probe.remove();
      // The session's group: the items between its heading and the next heading.
      const group = [];
      let inSession = false;
      for (const node of list.children) {
        if (node.classList.contains("pal-head")) { if (inSession) break; inSession = node.textContent === "Project Notes"; continue; }
        if (inSession && node.classList.contains("pal-item")) group.push(node);
      }
      const all = [...list.querySelectorAll(".pal-item")];
      return {
        last: group.at(-1)?.querySelector(".pal-label").textContent,
        rule: getComputedStyle(group.at(-1)).borderTopStyle,
        tone: getComputedStyle(group.at(-1)).color === error,
        others: all.filter((item) => item !== group.at(-1) && [item, ...item.querySelectorAll("*")].some((el) => getComputedStyle(el).color === error)).map((item) => item.textContent),
      };
    });
    assert.deepEqual(facts, { last: "Delete…", rule: "solid", tone: true, others: [] }, `at ${viewport.width}`);
    await page.keyboard.press("Escape");
  }
});

check("the palette's fork step sends one request for a double press, a held Enter and a press during the write", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes" })]);
    await openSession(wide, "a");
    const forks = () => world.calls.filter((call) => call.startsWith("fork:")).length;
    // A double press on Fork.
    world.hold = null;
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("f");
    await stepField(wide, "Fork into group").waitFor();
    await palette(wide).getByRole("button", { name: "Fork", exact: true }).dblclick();
    await assertSoon(() => assert.equal(forks(), 1));
    // A press during the write: the key, the step and the palette are refused while it is in flight.
    await wide.keyboard.press("f");
    await wide.waitForTimeout(300);
    if (await palette(wide).count()) { await wide.keyboard.press("Enter"); await wide.keyboard.press("Enter"); }
    await wide.waitForTimeout(300);
    assert.equal(forks(), 1, "nothing while the first fork is in flight");
    world.hold();
    world.hold = undefined;
    await wide.locator("#app .band-name", { hasText: "Fork · Project Notes" }).waitFor();
    // A held Enter in the field: repeats are dropped and the palette closes with the first.
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("f");
    await stepField(wide, "Fork into group").waitFor();
    for (let n = 0; n < 5; n += 1) await wide.keyboard.down("Enter");
    await wide.keyboard.up("Enter");
    await wide.waitForTimeout(500);
    assert.equal(forks(), 2, "one more fork for the held Enter");
  });
});

check("Delete… is last, under a rule, and needs its second key; Keep deletes nothing and Delete returns to the list", async (page) => {
  reset([session("a", { title: "Project Notes", status: "running" }), session("b", { status: "running" })]);
  await open(page);
  await page.locator(".row .title", { hasText: "Project Notes" }).click();
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  await reply(page).waitFor();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  const remove = palItem(page, /^Delete…/u);
  await remove.waitFor();
  const labels = await palette(page).locator(".pal-item").evaluateAll((items) => items.filter((item) => !item.closest(".pal-head")).map((item) => item.querySelector(".pal-label").textContent));
  assert.equal(labels[labels.indexOf("Delete…") - 1], "Reload Pi", "Delete is the session's last action");
  const [tone, rule, error] = await remove.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).borderTopStyle, getComputedStyle(document.documentElement).getPropertyValue("--error").trim()]);
  assert.equal(rule, "solid");
  assert.ok(error, "the theme has an error tone");
  assert.notEqual(tone, await palItem(page, /^Rename…/u).evaluate((el) => getComputedStyle(el).color), "Delete reads in another tone");
  await remove.click();
  await palette(page).getByText("Delete stops this session and its helpers and forgets them in Hub. Pi conversations stay on disk.").waitFor();
  await palette(page).locator(".pal-step-title", { hasText: "Project Notes" }).waitFor();
  // Keep, with a finger's press: nothing is deleted.
  await press(page, palette(page).getByRole("button", { name: "Keep" }));
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  assert.deepEqual(world.calls, []);
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Delete…/u).click();
  const reads = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/sessions/a") reads.push(request.url()); });
  let deletedAt = 0;
  page.on("response", (response) => { if (response.url().endsWith("/api/sessions/a/delete")) deletedAt = reads.length; });
  await press(page, palette(page).getByRole("button", { name: "Delete", exact: true }));
  await assertSoon(() => assert.deepEqual(world.calls, ["delete:a:Project Notes:pi-a"]));
  // Back at the list, which no longer holds the session.
  await page.locator(".row .title", { hasText: "Session b" }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), "");
  assert.equal(await page.locator(".row .title", { hasText: "Project Notes" }).count(), 0);
  await page.locator(".page-status", { hasText: "Deleted · Project Notes" }).waitFor();
  await page.waitForTimeout(2_000);
  assert.equal(reads.length, deletedAt, "no read of the removed session after its delete");
  assert.equal(await page.getByText("This session is no longer in the inbox.").count(), 0);
  assert.equal(await page.locator(".receipt.rejected").count(), 0);
});

check("the direct keys R g r f F d z run the same entries and do nothing while typing", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    world.undoable = true;
    await openSession(wide, "a");
    await reply(wide).click();
    await wide.keyboard.type("RgrfFdz");
    assert.equal(await reply(wide).inputValue(), "RgrfFdz");
    await wide.keyboard.press("Control+u");
    await wide.keyboard.press("Escape");
    assert.equal(await palette(wide).count(), 0);
    for (const [key, heading] of [["R", "Rename"], ["g", "Move group"], ["r", "Restart"], ["f", "Fork"], ["F", "Fork and compact"], ["d", "Delete"]]) {
      await wide.locator("#app .band-name").click();
      await wide.keyboard.press(key);
      await palette(wide).locator(".pal-head", { hasText: new RegExp(`^${heading}$`, "u") }).waitFor();
      await wide.keyboard.press("Escape");
      await wide.keyboard.press("Escape");
      await palette(wide).waitFor({ state: "detached" });
    }
    assert.deepEqual(world.calls.filter((call) => !call.startsWith("models:")), []);
    // z with nothing to undo does nothing; after a Backlog it undoes it.
    await wide.keyboard.press("z");
    await wide.waitForTimeout(200);
    assert.deepEqual(world.calls.filter((call) => !call.startsWith("models:")), []);
    await wide.keyboard.press("B");
    await wide.locator(".dock").getByText("Backlog · Undo").waitFor();
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Undo: Backlog/u).waitFor();
    assert.equal(await palItem(wide, /^Undo: Backlog/u).locator("kbd").textContent(), "z");
    await wide.keyboard.press("Escape");
    await palette(wide).waitFor({ state: "detached" });
    await wide.keyboard.press("z");
    await wide.locator(".dock").getByText("Backlog undone", { exact: true }).waitFor();
    assert.equal(world.calls.at(-1), "undo:Backlog");
    assert.equal(world.sessions[0].bucket, undefined);
    // z after the server's token lifetime sends nothing.
    await wide.keyboard.press("B");
    await wide.locator(".dock").getByText("Backlog · Undo").waitFor();
    await wide.evaluate(() => { const now = Date.now; window.realNow = now; Date.now = () => now() + 10 * 60_000 + 1_000; });
    const before = world.calls.length;
    await wide.keyboard.press("z");
    await wide.waitForTimeout(300);
    assert.equal(world.calls.length, before, "an expired token is not sent");
    // The jump also makes the page's connection watch call it stale, and a stale page ignores keys: put the clock
    // back and let one watch tick pass.
    await wide.evaluate(() => { Date.now = window.realNow; });
    await wide.waitForTimeout(1_200);
    // While a write is in flight, a step key opens nothing.
    world.hold = null;
    await wide.keyboard.press("U");
    await assertSoon(() => assert.equal(world.calls.at(-1)?.startsWith("restore:"), true));
    await wide.keyboard.press("R");
    await wide.waitForTimeout(300);
    assert.equal(await palette(wide).count(), 0, "no step while the session's write is in flight");
    world.hold();
    world.hold = undefined;
  });
});

check("Undo restores an archived session from its receipt, whose Undo key is gone after 8 seconds", async (page) => {
  reset([session("a"), session("b")]);
  world.undoable = true;
  await openSession(page, "a");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Archive…/u).click();
  await palItem(page, "Done").click();
  const undo = page.locator(".dock .receipt").getByRole("button", { name: "Undo" });
  await page.locator(".dock").getByText("Archived · Done · Undo").waitFor();
  await press(page, undo);
  await page.locator(".dock").getByText("Archive undone", { exact: true }).waitFor();
  assert.equal(world.calls.at(-1), "undo:Archived · Done");
  assert.equal(world.sessions.find((row) => row.id === "a").bucket, undefined);
  // A second change offers Undo again, for eight seconds only.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Backlog/u).click();
  await undo.waitFor();
  await page.waitForTimeout(8_300);
  assert.equal(await undo.count(), 0);
  await page.locator(".dock").getByText("Backlog", { exact: true }).waitFor();
});

check("Answer in the palette focuses the preview form without opening chat", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") }), session("b")]);
    world.pending.set("ask", [QUESTION]);
    await openSession(wide, "b");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palField(wide).fill("Session ask");
    await wide.keyboard.press("Enter");
    await wide.locator(".band-name", { hasText: "Session ask" }).waitFor();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Answer/u).click();
    await wide.waitForURL(/#\/preview\/ask$/u);
    assert.deepEqual(world.opens, []);
    await assertSoon(async () => assert.equal(await wide.evaluate(() => document.activeElement?.closest?.("[data-answer]") !== null && document.activeElement?.closest?.("#app") !== null), true));
  });
});

// ---- filters, next request, summary keys, key footer ----

const FILTER_FLEET = () => [
  session("w1", { title: "Wait beta", group: "beta", status: "waiting" }),
  session("w2", { title: "Wait alpha", group: "alpha", status: "waiting" }),
  session("r1", { title: "Run beta", group: "beta", status: "running" }),
  session("r2", { title: "Run gamma", group: "gamma", status: "running" }),
  session("old", { title: "Old beta", group: "beta", status: "idle", bucket: "archived", bucketChangedAt: 5 }),
];
const listTitles = (page) => page.locator("main.list .row .title").allTextContents();
/** Toggle one palette filter and close the palette. */
async function applyFilter(page, label) {
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, label).click();
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
}

check("filters combine with AND across kinds and OR within one, show as chips with the hidden count, and remove on tap", async (page) => {
  reset(FILTER_FLEET());
  await open(page);
  // Unfiltered, the counts are the reading: no hidden count.
  await page.locator(".fleet-group").first().waitFor();
  assert.equal(await page.locator(".fleet-count").count(), 0);
  await applyFilter(page, "Status: Waiting");
  await applyFilter(page, "Group: beta");
  await assertSoon(async () => assert.deepEqual(await listTitles(page), ["Wait beta"]));
  assert.equal(await page.locator(".fleet-count").textContent(), "1/4 · 3 hidden");
  assert.deepEqual(await page.locator(".fleet-row .filter-chip").evaluateAll((chips) => chips.map((chip) => chip.getAttribute("aria-label"))), ["Remove Status: Waiting", "Remove Group: beta"]);
  // A tap removes a chip; a second group widens the list.
  await press(page, page.locator(".fleet-row").getByRole("button", { name: "Remove Status: Waiting" }));
  await applyFilter(page, "Group: gamma");
  await assertSoon(async () => assert.deepEqual((await listTitles(page)).sort(), ["Old beta", "Run beta", "Run gamma", "Wait beta"].sort()));
  // Lifecycle: Archived unfolds the archived section.
  await applyFilter(page, "Lifecycle: Archived");
  await assertSoon(async () => assert.deepEqual(await listTitles(page), ["Old beta"]));
  assert.equal(await page.locator(".fleet-count").textContent(), "0/4 · 4 hidden");
  // Chips show in the palette field too, in the order applied, and Backspace in an empty field removes the last.
  await page.getByRole("button", { name: "Search" }).first().click();
  assert.deepEqual(await palette(page).locator(".filter-chip").evaluateAll((chips) => chips.map((chip) => chip.textContent)), ["beta", "gamma", "Archived"]);
  assert.equal(await palItem(page, /^Lifecycle: Archived/u).locator(".pal-on").count(), 1, "applied filters are marked");
  await page.keyboard.press("Backspace");
  assert.deepEqual(await palette(page).locator(".filter-chip").evaluateAll((chips) => chips.map((chip) => chip.textContent)), ["beta", "gamma"]);
  await page.keyboard.press("Escape");
  await assertSoon(async () => assert.deepEqual(await page.locator(".fleet-row .filter-chip").count(), 2));
});

check("] from chat and the preview's Next request key select the next request in list order and wrap", async (page) => {
  await desktop(page, async (wide) => {
    reset([
      session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "One?") }),
      session("q2", { title: "Second ask", status: "waiting", ...attention("ready", "r2", "Two") }),
      session("plain", { title: "Plain" }),
    ]);
    await openSession(wide, "plain");
    const order = await wide.locator("#side .row .title").allTextContents();
    const asks = order.filter((title) => title.endsWith("ask"));
    const key = wide.locator("#app .next-request");
    await key.waitFor();
    assert.equal(await key.textContent(), "Next request · 2 ›");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("]");
    await wide.locator(".band-name", { hasText: asks[0] }).waitFor();
    assert.equal(await key.textContent(), "Next request · 1 ›");
    // The band key does the same, and wraps after the last.
    await press(wide, key);
    await wide.locator(".band-name", { hasText: asks[1] }).waitFor();
    await press(wide, key);
    await wide.locator(".band-name", { hasText: asks[0] }).waitFor();
    assert.deepEqual(world.opens, []);
    // With no other request, a status line says so.
    change(() => { world.sessions = world.sessions.map((row) => row.title === asks[1] ? { ...row, context: undefined, status: "idle" } : row); });
    await key.waitFor({ state: "detached" });
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("]");
    await wide.locator(".page-status", { hasText: "No other requests" }).waitFor();
  });
});

/** A real repository with one change of each kind and a second, clean one. */
function changedRepos() {
  const root = mkdtempSync(join(tmpdir(), "hub-browser-changes-"));
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  const at = (name) => {
    const cwd = join(root, name);
    mkdirSync(join(cwd, "src"), { recursive: true });
    const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", env });
    const write = (path, text) => writeFileSync(join(cwd, path), text);
    git("init", "-q");
    return { cwd, git, write, commit() { git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-qm", "base"); } };
  };
  const repo = at("pi-agent-hub"), clean = at("notes");
  clean.write("a.txt", "a\n");
  clean.commit();
  const long = Array.from({ length: 60 }, (_, index) => `line ${index} of a file that is long enough to scroll\n`);
  repo.write("src/application.js", long.join(""));
  repo.write("src/old-name.js", "1\n2\n3\n4\n5\n");
  repo.write("src/removed.js", "gone\n");
  repo.commit();
  repo.write("src/application.js", long.map((line, index) => index % 20 === 3 ? "const <b>changed</b> = true;\n" : line).join(""));
  repo.git("mv", "src/old-name.js", "src/new-name-that-is-rather-long-for-a-phone.js");
  rmSync(join(repo.cwd, "src/removed.js"));
  repo.write("src/prompt.ts", "export const added = 1;\n");
  repo.write(".env", "TOKEN=private\n");
  return { root, repo, clean };
}
const changeRow = (page, name) => page.locator("dialog .change", { hasText: name });

check("Changed files opens from the summary and All actions, lists every repository, and a file's patch opens under its row", async (page) => {
  const { root, repo, clean } = changedRepos();
  try {
    reset([session("a", { title: "Changer", cwd: repo.cwd, additionalCwds: [clean.cwd] }), session("s", { title: "Stopped", status: "stopped", cwd: repo.cwd })]);
    const reads = [];
    page.on("request", (req) => { if (req.url().endsWith("/changes")) reads.push(req.postDataJSON()); });
    await open(page, "/#/s/a");
    await page.getByRole("button", { name: "Changer, session card" }).click();
    assert.deepEqual(reads, []);
    await card(page).getByRole("button", { name: "Changed files" }).click();
    const sheet = page.getByRole("dialog", { name: "Changed files" });
    await changeRow(page, "application.js").waitFor();
    assert.deepEqual(reads, [{}]);
    assert.deepEqual(await sheet.locator("h3").allTextContents(), ["pi-agent-hub · not committed", "notes · not committed"]);
    await sheet.getByText("No changes", { exact: true }).waitFor();
    assert.deepEqual(await sheet.locator(".change").evaluateAll((keys) => keys.map((key) => [key.querySelector("[aria-hidden]").textContent, key.querySelector(".change-count").textContent])),
      [["M", "+3−3"], ["R", ""], ["D", "−1"], ["A", "Hidden"], ["A", "+1"]]);
    assert.equal(await sheet.locator(".changes-total").textContent(), "5 files+4−4");
    // One file at a time, in colour and with its sign, as text only.
    await changeRow(page, "application.js").click();
    await sheet.locator(".patch .diff-add").first().waitFor();
    assert.deepEqual(Object.keys(reads[1]), ["token"]);
    assert.equal(await sheet.locator(".patch .diff-add").first().textContent(), "+const <b>changed</b> = true;\n");
    assert.equal(await sheet.locator(".patch b").count(), 0);
    const colours = await sheet.locator(".patch").evaluate((el) => [".diff-add", ".diff-del", "pre"].map((name) => getComputedStyle(el.querySelector(name)).color));
    assert.equal(new Set(colours).size, 3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth), true);
    // The next file closes this one, and its row stays where it was tapped.
    await changeRow(page, "prompt.ts").scrollIntoViewIfNeeded();
    const before = (await changeRow(page, "prompt.ts").boundingBox()).y;
    await changeRow(page, "prompt.ts").click();
    await sheet.locator(".patch", { hasText: "+export const added" }).waitFor();
    assert.equal(await sheet.locator('.change[aria-expanded="true"]').count(), 1);
    assert.ok((await changeRow(page, "prompt.ts").boundingBox()).y <= before + 1);
    await changeRow(page, "prompt.ts").click();
    assert.equal(await sheet.locator(".patch").count(), 0);
    await changeRow(page, ".env").click();
    await sheet.getByText("Hidden: may hold secrets").waitFor();
    assert.equal(reads.length, 3);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" }).catch(() => {});
    assert.equal(new URL(page.url()).hash, "#/s/a");
    // A stopped session has its folder still.
    await open(page, "/#/s/s");
    await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
    await palItem(page, /Changed files/u).click();
    await changeRow(page, "application.js").waitFor();
    assert.deepEqual([...world.opens, ...world.calls], []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("Changed files at 1200 shows the patch beside the list; keys move, Refresh reads again, and a late or failed read says so", async (page) => {
  const { root, repo } = changedRepos();
  try {
    reset([session("a", { title: "Changer", cwd: repo.cwd })]);
    await page.setViewportSize(WIDE_1200);
    await open(page, "/#/s/a");
    await page.locator(".chat-band").waitFor();
    await page.keyboard.press(":");
    await palItem(page, /Changed files/u).click();
    const sheet = page.getByRole("dialog", { name: "Changed files" });
    await sheet.getByText("Choose a file to see its changes").waitFor();
    await changeRow(page, "application.js").press("Enter");
    await sheet.locator(".changes-pane .diff-add").first().waitFor();
    const [row, patch] = [await changeRow(page, "application.js").boundingBox(), await sheet.locator(".changes-pane .patch").boundingBox()];
    assert.ok(patch.x >= row.x + row.width);
    await page.keyboard.press("ArrowDown");
    assert.match(await page.evaluate(() => document.activeElement.textContent), /new-name/u);
    // The width can change while a file is open.
    await page.setViewportSize({ width: 820, height: 1180 });
    await sheet.locator(".changes-list .patch").waitFor();
    await page.setViewportSize(WIDE_1200);
    await sheet.locator(".changes-pane .patch").waitFor();
    // Changed since the list: the token is refused, and Refresh shows the state now.
    repo.git("checkout", "-q", "--", "src/application.js");
    await changeRow(page, "application.js").click();
    await sheet.getByText("Refresh the list").waitFor();
    await sheet.getByRole("button", { name: "Refresh" }).click();
    await changeRow(page, "application.js").waitFor({ state: "detached" });
    await sheet.getByText("Choose a file to see its changes").waitFor();
    // A list that arrives after the sheet closed changes nothing.
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    await page.route("**/changes", async (route) => { const response = await route.fetch(); held.resolve(); await release.promise; await route.fulfill({ response }).catch(() => {}); }, { times: 1 });
    await sheet.getByRole("button", { name: "Refresh" }).click();
    await held.promise;
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await page.getByRole("dialog", { name: "Help" }).waitFor();
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    assert.equal(await page.locator("dialog .change").count(), 0);
    await page.keyboard.press("Escape");
    rmSync(repo.cwd, { recursive: true });
    await page.keyboard.press(":");
    await palItem(page, /Changed files/u).click();
    await sheet.getByText("Folder no longer exists").waitFor();
    await page.route("**/changes", (route) => route.abort(), { times: 1 });
    await sheet.getByRole("button", { name: "Refresh" }).click();
    await sheet.getByRole("alert").waitFor();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

check("a diff block in a message colours its added and removed lines and stays text", async (page) => {
  reset([session("a")]);
  say("a", "assistant", "```diff\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old <i>line</i>\n+new line\n```\n\n```yaml\n- item\n```");
  await open(page, "/#/s/a");
  await page.locator(".md-code .diff-add", { hasText: "+new line" }).waitFor();
  assert.deepEqual(await page.locator(".md-code :is(.diff-add, .diff-del)").allTextContents(), ["-old <i>line</i>\n", "+new line"]);
  assert.equal(await page.locator(".md-code i").count(), 0);
});

check("the summary shows Rename, Compact or Restart, the lifecycle key and All actions, and they stay in view at 760", async (page) => {
  reset([session("a"), session("s", { status: "stopped" }), session("b", { bucket: "backlog", bucketChangedAt: 5 })]);
  const keys = async (where) => where.locator(".card-actions .card-buttons button").evaluateAll((buttons) => buttons.map((button) => button.textContent.replace(/⌘K|Ctrl\+K/u, "").trim()));
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Session a, session card" }).click();
  await card(page).getByRole("button", { name: /^All actions/u }).waitFor();
  assert.deepEqual(await keys(card(page)), ["Rename…", "Compact", "Archive…"]);
  await page.keyboard.press("Escape");
  await open(page, "/#/s/s");
  await page.getByRole("button", { name: "Session s, session card" }).click();
  await card(page).getByRole("button", { name: /^All actions/u }).waitFor();
  assert.deepEqual(await keys(card(page)), ["Restart…", "Archive…"]);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: TABLET, height: 700 });
  await open(page, "/#/s/b");
  await page.locator(".ro-summary").click();
  await host(page).getByRole("button", { name: /^All actions/u }).waitFor();
  assert.deepEqual(await keys(host(page)), ["Rename…", "Compact", "Restore", "All actions"]);
  const bottom = await host(page).locator(".card-actions").evaluate((el) => el.getBoundingClientRect().bottom);
  assert.ok(bottom <= 700, `actions in view: ${bottom}`);
});

check("the key footer shows at 1440 with a mouse, not at 1180 or on touch, and its keys work with a press", async (page) => {
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("ready", "r1", "Ready") }), session("a")]);
  await open(page);
  await page.locator(".row .title").first().waitFor();
  assert.equal(await page.locator(".key-foot").isVisible(), false, "never on touch");
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await page.locator(".key-foot").isVisible(), false, "never on touch, however wide");
  await desktop(page, async (wide) => {
    await openSession(wide, "a");
    assert.equal(await wide.locator("#side .key-foot").isVisible(), false, "not at 1180");
    await wide.setViewportSize({ width: 1440, height: 900 });
    const foot = wide.locator("#side .key-foot");
    await foot.waitFor();
    assert.deepEqual(await foot.locator(".foot-key").evaluateAll((keys) => keys.map((key) => [key.firstChild.textContent, key.querySelector("kbd").textContent])), [
      ["Next request", "]"], ["New", "n"], ["All actions", `${process.platform === "darwin" ? "⌘" : "Ctrl+"}K`], ["Help", "?"],
    ]);
    const box = await foot.boundingBox();
    assert.equal(Math.round(box.height), 56);
    assert.ok(box.y + box.height <= 900 + 0.5, "at the foot of the list pane");
    await press(wide, foot.getByRole("button", { name: /Next request/u }));
    await wide.locator(".band-name", { hasText: "First ask" }).waitFor();
    await press(wide, foot.getByRole("button", { name: /All actions/u }));
    await palette(wide).waitFor();
    // A filter rebuilds the list, footer included; closing returns focus to the footer key all the same.
    await palItem(wide, "Status: Idle").click();
    await wide.keyboard.press("Escape");
    await assertSoon(async () => assert.equal(await wide.evaluate(() => document.activeElement?.dataset.focus), "foot:palette"));
    await wide.locator(".fleet-row").getByRole("button", { name: "Remove Status: Idle" }).click();
    await press(wide, foot.getByRole("button", { name: /Help/u }));
    await wide.locator("dialog").getByRole("heading", { name: "Help" }).waitFor();
  });
});

check("the wide summary's WHERE starts its rail on the label's line, with every step", async (page) => {
  reset(MOCK_LIST());
  await page.setViewportSize({ width: 1440, height: 800 });
  await open(page, "/#/s/notes");
  await page.locator(".ro-summary").click();
  const where = host(page).locator(".card-field", { hasText: "Where" });
  await where.waitFor();
  const geo = await where.evaluate((field) => {
    const label = field.querySelector(".card-label").getBoundingClientRect();
    const marks = [...field.querySelectorAll(".rail-mark")].map((mark) => { const box = mark.getBoundingClientRect(); return { text: mark.textContent, top: box.top, left: box.left, right: box.right }; });
    const value = field.querySelector(".card-value").getBoundingClientRect();
    return { label: { top: label.top, bottom: label.bottom }, value: { left: value.left, right: value.right }, marks };
  });
  assert.deepEqual(geo.marks.map((mark) => mark.text), [`${nerd.ready}PL`, `${nerd.running}EX`, "·RV"]);
  assert.ok(geo.marks[0].top < geo.label.bottom, `first rail part on the label's line: ${JSON.stringify(geo)}`);
  for (const mark of geo.marks) assert.ok(mark.left >= geo.value.left - 0.5 && mark.right <= geo.value.right + 0.5, `${mark.text} inside the value: ${JSON.stringify(mark)}`);
});

check("a filter chip is a small key after the count, on its line, with a 44px hit box inside the fleet row", async (page) => {
  for (const viewport of [{ width: 1440, height: 800 }, VIEWPORT]) {
    reset(FILTER_FLEET());
    await page.setViewportSize(viewport);
    await open(page);
    await page.locator(".fleet-group").first().waitFor();
    await applyFilter(page, "Group: beta");
    const chip = page.locator(".fleet-row").getByRole("button", { name: "Remove Group: beta" });
    await chip.waitFor();
    const geo = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
      const row = document.querySelector(".fleet-row");
      const count = document.querySelector(".fleet-count");
      const button = row.querySelector(".filter-chip");
      return { row: box(row), count: box(count), chip: box(button), face: box(button.querySelector(".chip-face")),
        countSize: getComputedStyle(count).fontSize, faceSize: getComputedStyle(button.querySelector(".chip-face")).fontSize };
    });
    const at = `${viewport.width}: ${JSON.stringify(geo)}`;
    assert.ok(geo.chip.height >= 44 && geo.chip.width >= 44, `44px hit box at ${at}`);
    assert.ok(geo.face.height <= 24, `a small face at ${at}`);
    assert.equal(geo.faceSize, geo.countSize, `the count's size at ${at}`);
    for (const side of ["top", "left"]) assert.ok(geo.chip[side] >= geo.row[side] - 0.5, `${side} inside the row at ${at}`);
    for (const side of ["bottom", "right"]) assert.ok(geo.chip[side] <= geo.row[side] + 0.5, `${side} inside the row at ${at}`);
    if (viewport.width === 1440) {
      // Beside the count, on its line: the face's middle level with the count's, and no wide gap between them.
      assert.ok(Math.abs((geo.face.top + geo.face.bottom) / 2 - (geo.count.top + geo.count.bottom) / 2) < 2, `on the count's line at ${at}`);
      assert.ok(geo.face.left - geo.count.right < 16, `right after the count at ${at}`);
    }
  }
});

check("a long typed search chip stays inside the fleet row", async (page) => {
  reset(FILTER_FLEET());
  await open(page);
  await page.locator(".fleet-group").first().waitFor();
  await searchFor(page, "a very long pasted search text that goes on and on past the edge of any phone");
  const geo = await page.evaluate(() => ({ row: document.querySelector(".fleet-row").getBoundingClientRect().right, chip: document.querySelector(".fleet-row .filter-chip").getBoundingClientRect().right,
    scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(geo.chip <= geo.row + 0.5 && geo.scroll <= geo.width, JSON.stringify(geo));
});

check("an unavailable action's reason is never cut: on a phone it wraps under the label", async (page) => {
  reset([session("a", { title: "Project Notes", workflow: { ...PAL_WORKFLOW, currentStepComplete: false } })]);
  world.skills = [{ name: "review", description: "" }];
  await openSession(page, "a");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await hubFonts(page);
  for (const width of [390, 340, 820]) {
    await page.setViewportSize({ width, height: 844 });
    const why = palItem(page, /^Next skill/u).locator(".pal-why");
    await why.waitFor();
    assert.equal(await why.textContent(), "current workflow step is not complete");
    const fit = await why.evaluate((el) => {
      const item = el.closest(".pal-item");
      const row = item.getBoundingClientRect(), label = item.querySelector(".pal-label").getBoundingClientRect(), reason = el.getBoundingClientRect();
      return { fits: el.scrollWidth <= el.clientWidth && reason.right <= row.right, wrapped: reason.top >= label.bottom,
        above: label.top - row.top, below: row.bottom - reason.bottom };
    });
    assert.ok(fit.fits, `the whole reason shows at ${width}`);
    assert.equal(fit.wrapped, width < 760, `one line when there is room at ${width}`);
    if (fit.wrapped) assert.ok(fit.above >= 8 && Math.abs(fit.above - fit.below) < 1, `balanced at ${width}: ${JSON.stringify(fit)}`);
  }
});

check("direct keys ignore modifiers, repeats and a second quick press, and ] does nothing on a subagent's view", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Project Notes" }), session("q", { title: "Asker", status: "waiting", ...attention("ready", "r1", "Ready") }),
      session("kid", { kind: "subagent", parentId: "a", status: "running", agentName: "helper", piSessionId: undefined, interaction: undefined })]);
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    // Cmd+A, Ctrl+B and Alt+U are the browser's, never Archive, Backlog or Restore.
    for (const key of [`${MOD_KEY}+a`, "Control+b", "Alt+U", "Shift+Meta+B"]) await wide.keyboard.press(key);
    await wide.waitForTimeout(300);
    assert.equal(await palette(wide).count(), 0);
    assert.deepEqual(world.calls.filter((call) => !call.startsWith("models:")), []);
    // A held B and two quick presses move to Backlog once.
    await wide.keyboard.down("B"); await wide.keyboard.down("B"); await wide.keyboard.down("B"); await wide.keyboard.up("B");
    await wide.keyboard.press("B");
    await assertSoon(() => assert.ok(world.calls.includes("backlog:a:pi-a")));
    await wide.waitForTimeout(500);
    assert.equal(world.calls.filter((call) => call.startsWith("backlog:")).length, 1);
    // On a subagent's view ] stays put.
    await open(wide, "/#/s/a/a/kid");
    await wide.getByText("Read only").waitFor();
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("]");
    await wide.waitForTimeout(300);
    assert.match(wide.url(), /#\/s\/a\/a\/kid$/u);
  });
});

check("the palette closes with Back and with its Close key on touch, and focus returns to its opener", async (page) => {
  reset([session("a", { status: "running" }), session("b", { status: "running" })]);
  await open(page);
  await page.locator(".row .title").first().waitFor();
  await page.locator(".row-main").first().click();
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  await reply(page).waitFor();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  // Back leaves the session: the palette, which acts on it, closes.
  await page.goBack();
  await palette(page).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Search" }).click();
  await palette(page).getByRole("button", { name: "Close" }).click();
  await palette(page).waitFor({ state: "detached" });
  await assertSoon(async () => assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Search"));
});

// ---- views: board, repo grouping, usage, live details ----

const FLOW = (activeIndex) => ({ steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV", label: "Review" }], activeIndex, updatedAt: 1 });
const BOARD_FLEET = () => [
  session("spec", { title: "Spec web", group: "beta", status: "running", workflow: FLOW(0), cwd: "/src/hub" }),
  session("notes", { title: "Project Notes", group: "beta", workflow: FLOW(1), cwd: "/src/hub" }),
  session("pick", { title: "Pick Format", group: "alpha", status: "waiting", workflow: FLOW(1), cwd: "/src/web", ...attention("question", "r-pick", "Which output format?") }),
  session("helper", { kind: "subagent", parentId: "notes", status: "running", agentName: "helper-notes", workflow: FLOW(2), piSessionId: undefined, interaction: undefined }),
  session("slow", { title: "Slow Counter", group: "beta", status: "running", cwd: "/src/web", activity: { current: { tool: "bash", detail: "sleep 5", at: 1 } } }),
];
const lanes = (page) => page.locator(".board .lane");
// What the heading shows: columns name the step, stacked lanes its short.
const laneHeads = (page) => page.locator(".board .lane-head").evaluateAll((heads) => heads.map((head) => head.innerText.replace(/\s+/gu, " ").trim()));

check("S shows the board: lanes as columns from 1200 with counts and an empty lane's heading; a card opens its session and Back returns", async (page) => {
  await desktop(page, async (wide) => {
    reset(BOARD_FLEET());
    await wide.setViewportSize({ width: 1440, height: 900 });
    await open(wide);
    await wide.locator("#side .band-title").waitFor();
    await wide.keyboard.press("S");
    await lanes(wide).first().waitFor();
    assert.equal(new URL(wide.url()).hash, "#/board");
    assert.deepEqual(await laneHeads(wide), ["Plan 1", "Execute 2", "Review 0", "Other active 1"]);
    assert.equal(await wide.locator("#side").isVisible(), false, "the list pane hides while the board shows");
    // Columns across the width; the empty lane is narrower.
    const boxes = await lanes(wide).evaluateAll((all) => all.map((lane) => lane.getBoundingClientRect()));
    assert.ok(boxes.every((box, index) => index === 0 || Math.abs(box.top - boxes[0].top) < 2), "one row of columns");
    assert.ok(boxes[2].width < boxes[1].width * 0.75, `an empty lane keeps its heading at half width: ${boxes[2].width} vs ${boxes[1].width}`);
    // The parent's status line may name its subagent; no card or micro row is one.
    assert.equal(await wide.locator(".board .row .title", { hasText: "helper-notes" }).count() + await wide.locator(".board .micro").count(), 0, "no subagent card");
    // A card is the list row without its step; it keeps a state glyph, ⚑ for a ready request.
    assert.equal(await lanes(wide).nth(1).locator(".head > .step").count(), 0);
    assert.equal(await lanes(wide).first().locator(".head > .glyph").first().textContent(), nerd.running);
    await lanes(wide).nth(1).locator(".gsub").first().waitFor();
    await lanes(wide).nth(1).getByText("Project Notes").click();
    await wide.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
    await wide.goBack();
    await lanes(wide).first().waitFor();
    assert.equal(new URL(wide.url()).hash, "#/board");
    // S again returns to where the board was opened from.
    await wide.keyboard.press("S");
    await wide.locator("#side .band-title").waitFor();
    assert.equal(await lanes(wide).count(), 0);
  });
});

check("the board opened from a conversation closes back to it with its draft", async (page) => {
  await desktop(page, async (wide) => {
    reset(BOARD_FLEET());
    await wide.setViewportSize({ width: 1440, height: 900 });
    await open(wide, "/#/s/notes");
    await reply(wide).fill("keep this draft");
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("S");
    await lanes(wide).first().waitFor();
    await wide.keyboard.press("Escape");
    await reply(wide).waitFor();
    assert.equal(new URL(wide.url()).hash, "#/s/notes");
    assert.equal(await reply(wide).inputValue(), "keep this draft");
    // The close control does the same.
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("S");
    await wide.getByRole("button", { name: "Close board" }).click();
    await reply(wide).waitFor();
    assert.equal(await reply(wide).inputValue(), "keep this draft");
    // A card visited from the board and Back keep the conversation the board was opened from.
    const transcript = await wide.locator(".transcript").elementHandle();
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("S");
    await lanes(wide).nth(1).getByText("Pick Format").click();
    await wide.locator(".chat-band .band-name", { hasText: "Pick Format" }).waitFor();
    await wide.goBack();
    await lanes(wide).first().waitFor();
    await wide.keyboard.press("Escape");
    await wide.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
    assert.equal(await reply(wide).inputValue(), "keep this draft");
    assert.equal(await transcript.evaluate((el) => el.isConnected), false, "rebuilt from the kept transcript");
    // The same conversation's own card, then Back and close: still the conversation the board was opened from.
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("S");
    await lanes(wide).nth(1).getByText("Project Notes").click();
    await wide.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
    await wide.goBack();
    await lanes(wide).first().waitFor();
    await wide.keyboard.press("Escape");
    await reply(wide).waitFor();
    assert.equal(await reply(wide).inputValue(), "keep this draft");
    // While a write is in flight, S stays on its conversation.
    world.hold = null;
    await reply(wide).press("Enter");
    await wide.getByText("Submitting…").waitFor();
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("S");
    await wide.waitForTimeout(200);
    assert.equal(new URL(wide.url()).hash, "#/s/notes");
    world.hold();
    await wide.getByText(/^Accepted/u).waitFor();
  });
});

check("at 900 the board stacks its lanes, each row with its step rail", async (page) => {
  reset(BOARD_FLEET());
  await page.setViewportSize({ width: 900, height: 900 });
  await open(page, "/#/board");
  await lanes(page).first().waitFor();
  const boxes = await lanes(page).evaluateAll((all) => all.map((lane) => lane.getBoundingClientRect()));
  assert.ok(boxes[1].top > boxes[0].bottom - 1, "stacked");
  assert.equal(await lanes(page).nth(1).locator(".row").first().locator(".board-rail").textContent(), `${nerd.ready}PL ${nerd.running}EX ·RV`);
  // Opened from the palette, too.
  await open(page);
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Board/u).click();
  await lanes(page).first().waitFor();
});

const NARROW_BOARD = "The board needs more width. Rotate or use a wider screen.";
check("a phone's Board and Usage bands keep Search, the connection and Close on one row at 360, 375 and 390; the tabs move under them when needed", async (page) => {
  reset(BOARD_FLEET());
  world.usage = USAGE_DATA();
  for (const width of [360, 375, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/#/board", "/#/usage"]) {
      await open(page, path);
      await page.locator(".view-close").waitFor();
      await hubFonts(page);
      const band = await page.evaluate(() => {
        const top = (selector) => Math.round(document.querySelector(`.view-band .band-row > ${selector}`).getBoundingClientRect().top);
        const tabs = document.querySelector(".view-band .tabs").getBoundingClientRect();
        return { brand: top(".brand"), find: top(".find"), close: top(".view-close"), tabs: Math.round(tabs.top), tabsHeight: tabs.height, over: document.documentElement.scrollWidth - innerWidth };
      });
      assert.equal(band.find, band.close, `Search and Close share a row at ${width} on ${path}: ${JSON.stringify(band)}`);
      assert.ok(band.close <= band.brand, `Close stays on the brand's row at ${width} on ${path}: ${JSON.stringify(band)}`);
      assert.ok(band.tabsHeight >= 44 && band.over <= 0, `${width} on ${path}: ${JSON.stringify(band)}`);
    }
  }
});

check("a phone's Board tab, palette entry and S show the width the board needs; rotation swaps the message and the board without a new snapshot", async (page) => {
  reset(BOARD_FLEET());
  await open(page);
  await page.getByRole("button", { name: "Search" }).first().click();
  const entry = palItem(page, /^Board/u);
  await entry.waitFor();
  assert.equal(await entry.getAttribute("aria-disabled"), null, "the palette's Board entry opens the page");
  await entry.click();
  await page.waitForURL(/#\/board$/u);
  const message = page.locator(".board .empty", { hasText: NARROW_BOARD });
  await message.waitFor();
  assert.equal(await lanes(page).count(), 0);
  assert.equal(await page.locator(".board .row").count(), 0, "no cards below the tablet step");
  assert.equal(await page.locator(".band .tab[aria-current]").textContent(), "Board");
  // Rotation shows the board itself, with no extra tap; back below the step, the message again, from the snapshot the page holds.
  for (const [width, board] of [[759, false], [TABLET, true], [390, false], [820, true]]) {
    await page.setViewportSize({ width, height: 700 });
    if (board) await lanes(page).first().waitFor();
    else await message.waitFor();
    assert.equal(await lanes(page).count() > 0, board, `board at ${width}`);
    assert.equal(await message.count(), board ? 0 : 1, `message at ${width}`);
  }
  // The Inbox tab returns to the list; S from the list opens the page too.
  await page.setViewportSize(VIEWPORT);
  await page.locator(".band .tab", { hasText: "Inbox" }).click();
  await page.locator(".row .title", { hasText: "Spec web" }).waitFor();
  await page.keyboard.press("S");
  await message.waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".row .title", { hasText: "Spec web" }).waitFor();
});

check("stacked lanes show a long step name when it fits and its short when it does not, at 760, 820 and 1200; a card opens and Back returns", async (page) => {
  // The server bounds a step's name to 60 characters, so a stacked lane fits it from the tablet step at the default text size.
  const steps = [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute the approved implementation plan with every check and every review note" }, { id: "review", short: "RV", label: "Review" }];
  const long = "Execute the approved implementation plan with every check a…";
  reset(BOARD_FLEET().map((row) => row.workflow ? { ...row, workflow: { ...row.workflow, steps } } : row));
  for (const width of [TABLET, 820, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/board");
    await lanes(page).first().waitFor();
    assert.deepEqual(await laneHeads(page), ["Plan 1", `${long} 2`, "Review 0", "Other active 1"], `at ${width}`);
  }
  // Enlarged text: the long name no longer fits, so its lane keeps the short, named in full for assistive tech and the pointer.
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await assertSoon(async () => assert.deepEqual(await laneHeads(page), ["Plan 1", "EX 2", "Review 0", "Other active 1"]));
  assert.equal(await page.locator(".board .lane-name").nth(1).getAttribute("aria-label"), long);
  assert.equal(await page.locator(".board .lane-name").nth(1).getAttribute("title"), long);
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await assertSoon(async () => assert.deepEqual(await laneHeads(page), ["Plan 1", `${long} 2`, "Review 0", "Other active 1"]));
  // Columns from 1200 keep the full name, ending in an ellipsis when long, and never the short.
  await page.setViewportSize({ width: 1200, height: 900 });
  await assertSoon(async () => assert.equal(await page.locator(".board .lane-name:visible").count(), 0));
  assert.equal(await page.locator(".board .lane-title:visible").count(), 4);
  // A card opens its session, and Back returns to the board.
  await page.setViewportSize({ width: 820, height: 900 });
  await lanes(page).nth(1).getByText("Project Notes").click();
  await page.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
  await page.goBack();
  await lanes(page).first().waitFor();
  assert.deepEqual(await laneHeads(page), ["Plan 1", `${long} 2`, "Review 0", "Other active 1"]);
});

const LIFECYCLE = (state) => ({ worktreeLifecycle: { version: 1, recordId: "r", producer: "rules", revision: 1, updatedAt: 1,
  repositories: [{ sourcePath: "/src/hub", worktreePath: "/work/hub", branch: "feat/markers", role: "primary", state }] } });
const MARKED_FLEET = () => [
  session("hub", { title: "Hub Quality Audit", status: "running", cwd: "/src/hub", unopened: true, orchestration: { ticketIds: ["audit-003"] }, additionalCwds: ["/src/docs"],
    workflow: FLOW(1), ...LIFECYCLE("awaiting-merge") }),
  session("runner", { kind: "subagent", parentId: "hub", status: "running", agentName: "ticket-runner", piSessionId: undefined, interaction: undefined,
    workflow: { ...FLOW(2), ticketId: "audit-003" } }),
  session("asker", { kind: "subagent", parentId: "hub", status: "waiting", agentName: "helper", piSessionId: undefined, interaction: undefined, ...attention("blocked", "r-kid", "Which CDN?") }),
  // Nested under the runner: never a micro row of the parent, so its request stays hidden.
  session("nested", { kind: "subagent", parentId: "runner", status: "waiting", agentName: "deep", piSessionId: undefined, interaction: undefined, ...attention("question", "r-deep", "Deep?") }),
  session("check", { title: "Check Pending", status: "running", cwd: "/src/web", ...LIFECYCLE("check-needed") }),
];
const hubHead = (page) => page.locator(".row", { hasText: "Hub Quality Audit" }).locator(".head");

check("rows keep new only outside the NEW heading; micro rows name runners and child requests; WHERE names the markers and merge", async (page) => {
  reset(MARKED_FLEET());
  await open(page);
  await hubHead(page).waitFor();
  // Under the NEW heading the heading says new; the title line keeps the title, then its facts at the right.
  assert.deepEqual(await hubHead(page).evaluate((head) => [...head.children].map((el) => el.className)), ["title", "fill", "live mono", "request", "step", "state-dot live"]);
  assert.equal(await page.locator(".row", { hasText: "Check Pending" }).locator(".wt-mark").count(), 0, "the worktree check is the summary's");
  // Folded: both child requests are hidden.
  assert.equal(await hubHead(page).locator(".request").textContent(), "?2 helper");
  await page.getByRole("button", { name: "Hub Quality Audit: helpers" }).click();
  const micro = page.locator(".micro-list .micro");
  await micro.first().waitFor();
  assert.deepEqual(await micro.locator(".micro-name").allTextContents(), ["⊛ audit-003", "helper"]);
  assert.equal(await micro.nth(1).locator(".glyph.request").textContent(), nerd.requestBlocked);
  // The shown child's request is no longer counted; the nested one still is.
  assert.equal(await hubHead(page).locator(".request").textContent(), "?1 helper");
  // A runner is found by the ticket its micro row shows: folded, the search reveals only the matching child.
  await page.getByRole("button", { name: "Hub Quality Audit: helpers" }).click();
  await searchFor(page, "audit-003");
  assert.deepEqual(await micro.locator(".micro-name").allTextContents(), ["⊛ audit-003"]);
  // Repo grouping has no NEW heading, so the row says new; so does a board card.
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await hubHead(page).waitFor();
  assert.equal(await hubHead(page).locator(".new").count(), 0);
  await page.keyboard.press("v");
  await page.locator(".repo-head").first().waitFor();
  assert.equal(await hubHead(page).locator(".new").textContent(), "new");
  await open(page, "/#/board");
  await lanes(page).first().waitFor();
  assert.equal(await page.locator(".board .row", { hasText: "Hub Quality Audit" }).locator(".new").textContent(), "new");
  // WHERE names the repo count, the orchestrator and the worktree's state.
  await page.setViewportSize(VIEWPORT);
  await open(page, "/#/s/hub");
  await page.locator(".ro-summary").click();
  assert.equal((await card(page).locator(".where-place").textContent()).trim(), `hub ${nerd.repos}2 · ⊛ orchestrator · ${nerd.worktreeMerge} merge feat/markers`);
  await page.keyboard.press("Escape");
  // At 340 the title keeps its readable minimum and the line does not scroll sideways.
  await page.setViewportSize({ width: 340, height: 800 });
  await open(page);
  await hubHead(page).waitFor();
  const fit = await hubHead(page).evaluate((head) => {
    const title = head.querySelector(".title");
    const probe = document.createElement("span");
    probe.className = "title fit-probe"; probe.textContent = "0".repeat(12); head.append(probe);
    const twelve = probe.getBoundingClientRect().width; probe.remove();
    return { room: title.clientWidth + 0.5 >= Math.min(title.scrollWidth, twelve), over: head.scrollWidth - head.clientWidth, page: document.documentElement.scrollWidth - innerWidth };
  });
  assert.deepEqual(fit, { room: true, over: 0, page: 0 });
});

// ---- rows in words ----

/** A row's state word and its value, as the reader sees them. */
const stateOf = (row) => row.locator(".status-line").first().evaluate((line) => {
  const word = line.querySelector(".state-word");
  return { word: word?.textContent, value: line.querySelector(".line-text")?.textContent ?? line.querySelector(".row-value")?.textContent };
});
const STEPS_PEX = [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV", label: "Review" }];
const WORDS_FLEET = () => {
  const minutes = (n) => Date.now() - n * 60_000;
  return [
    session("q", { title: "Asks row", status: "waiting", lastActivityAt: minutes(4), ...attention("question", "r-q", "Should the policy ticket be built?") }),
    session("b", { title: "Blocked row", status: "waiting", lastActivityAt: minutes(5), ...attention("blocked", "r-b", "No access to the CDN") }),
    session("r", { title: "Ready row", status: "waiting", lastActivityAt: minutes(6), workflow: { steps: STEPS_PEX, activeIndex: 0, updatedAt: 1 },
      context: { version: 1, updatedAt: 10, attention: { requestId: "r-r", kind: "ready", text: "All 8 tickets are in PR 30.", recommendation: "Read the Rollout section" } } }),
    session("e", { title: "Error row", status: "error", error: "tmux session is missing" }),
    session("w", { title: "Working row", status: "running", lastActivityAt: minutes(0), activity: { current: { tool: "bash", detail: "mkdir -p /tmp/x", at: 1 } } }),
    session("s", { title: "Stepper row", status: "running", workflow: { steps: STEPS_PEX, activeIndex: 1, updatedAt: 1, lens: { stages: [{ label: "build", state: "active" }, { label: "verify", state: "pending" }] } } }),
    session("m", { title: "Mode stepper", status: "running", workflow: { steps: STEPS_PEX, activeIndex: 1, updatedAt: 1, activeMode: { id: "auto", short: "AUTO" }, lens: { stages: [{ label: "build", state: "active" }] } } }),
    session("d", { title: "Done row", status: "idle", workflow: { steps: STEPS_PEX, activeIndex: 2, updatedAt: 1, currentStepComplete: true }, context: { version: 1, updatedAt: 1, progress: { goal: "Write the docs", updatedAt: 1 } } }),
    session("u", { title: "Unread quiet", status: "waiting", context: { version: 1, updatedAt: 1, progress: { goal: "Ship rows", updatedAt: 1 } } }),
  ];
};

check("rows in words: each row leads with its state word in its tone; Ready stays muted", async (page) => {
  reset(WORDS_FLEET());
  await open(page);
  await page.getByRole("button", { name: /^Resting/u }).click();
  await rowOf(page, "Unread quiet").waitFor();
  for (const name of ["Done row", "Unread quiet"]) assert.equal(await rowOf(page, name).locator(".status-line").count(), 0);
  const expect = {
    "Asks row": ["Asks", "Should the policy ticket be built?", "--warning"], "Blocked row": ["Blocked", "No access to the CDN", "--warning"],
    "Ready row": ["Ready", "All 8 tickets are in PR 30.", "--muted"], "Error row": ["Error", "tmux session is missing", "--error"],
    "Working row": ["Working", "bash mkdir -p /tmp/x", "--success"],
  };
  for (const [title, [word, value, tone]] of Object.entries(expect)) {
    const row = rowOf(page, title);
    assert.deepEqual(await stateOf(row), { word, value }, title);
    assert.equal(await row.locator(".state-word").evaluate((el) => getComputedStyle(el).color), await resolved(page, tone), `${title} word tone`);
  }
  // A compact question row (with its Answer key, not the inline card) says Asks.
  assert.equal(await rowOf(page, "Asks row").getByRole("button", { name: "Answer Asks row" }).count(), 1);
  // Only the state word of a decision is amber.
  assert.equal(await rowOf(page, "Asks row").locator(".line-text").evaluate((el) => getComputedStyle(el).color), await resolved(page, "--ink"));
  const ready = rowOf(page, "Ready row");
  assert.equal(await ready.locator(".rec").textContent(), "Read the Rollout section");
  assert.equal(await ready.locator(".rec").evaluate((el) => getComputedStyle(el).color), await resolved(page, "--muted"));
  const amber = await resolved(page, "--warning");
  const amberText = await ready.locator(".row-main").evaluate((main, tone) => [...main.querySelectorAll("*")].filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(el).color === tone).map((el) => el.textContent), amber);
  assert.deepEqual(amberText, []);
  // A stepper line keeps the step's name and its nodes; without a mode the title names no step, with one it keeps the mode.
  const stepper = rowOf(page, "Stepper row");
  assert.equal(await stepper.locator(".status-line .step-name").textContent(), "Execute", "the producer's spelling");
  assert.equal(await stepper.locator(".state-word").count(), 0);
  assert.equal(await stepper.locator(".head > .step").count(), 0);
  assert.equal(await rowOf(page, "Mode stepper").locator(".head > .step").textContent(), "AUTO");
  // The step word is the producer's label; a completed step is checked.
  assert.equal(await ready.locator(".head > .step").textContent(), "Plan");
  assert.equal(await rowOf(page, "Done row").locator(".head > .step").textContent(), `Review ${nerd.ready}`);
  // No row says RDY, ASK or BLK.
  assert.equal(await page.locator(".list").evaluate((list) => /\b(RDY|ASK|BLK|DOING|SUB|SAID|NOW|ERR)\b/u.test(list.innerText)), false);
});

check("rows in words: parent rows carry no glyph, model tag, repo count or worktree mark, and the title keeps more room", async (page) => {
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
  reset([session("hub", { title: "Hub Quality Audit of the web inbox rows and band", group: "alpha", status: "running", model, cwd: "/src/hub", orchestration: { ticketIds: ["audit-003"] }, additionalCwds: ["/src/docs"],
    workflow: { steps: [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }], activeIndex: 1, updatedAt: 1 }, lastActivityAt: Date.now() - 240_000, ...LIFECYCLE("awaiting-merge") }),
    session("b", { group: "beta" })]);
  await open(page);
  const row = rowOf(page, "Hub Quality");
  await row.locator(".head").waitFor();
  assert.equal(await row.locator(".row-main .glyph").count(), 0, "no state glyph");
  assert.equal(await row.locator(".head").evaluate((head, marks) => marks.some((mark) => head.textContent.includes(mark)) || /haiku/u.test(head.textContent), [nerd.repos, nerd.orchestration, nerd.worktree, nerd.worktreeMerge, nerd.worktreeCheck]), false, `no markers: ${await row.locator(".head").textContent()}`);
  // Before this change the same title was 152.66px wide at 390 (the Where line keeps the markers: see the title-markers check).
  await assertSoon(async () => { const width = await row.locator(".title").evaluate((el) => el.getBoundingClientRect().width); assert.ok(width > 160, `the title is ${width}px`); });
  // A request row's hidden child requests read muted.
  change(() => { world.sessions = [{ ...world.sessions[0], status: "waiting", ...attention("ready", "r-hub", "Done") }, world.sessions[1],
    session("kid", { kind: "subagent", parentId: "hub", status: "waiting", agentName: "kid", piSessionId: undefined, interaction: undefined, ...attention("question", "r-kid", "Kid?") })]; });
  const child = row.locator(".head > .child-asks");
  await child.waitFor();
  assert.equal(await child.textContent(), "?1 helper");
  assert.equal(await child.evaluate((el) => getComputedStyle(el).color), await resolved(page, "--muted"));
});

check("rows in words: the state dot is live while the agent works, text while a turn is unread, absent otherwise", async (page) => {
  const at = { lastActivityAt: Date.now() - 60_000 };
  reset([session("w", { title: "Live", status: "running", ...at }), session("u", { title: "Unread", status: "waiting", ...at }), session("i", { title: "Idle", status: "idle", ...at })]);
  await open(page);
  await page.getByRole("button", { name: /^Resting/u }).click();
  await rowOf(page, "Idle").waitFor();
  const dot = (title) => rowOf(page, title).locator(".head > .state-dot");
  assert.equal(await dot("Live").getAttribute("aria-label"), "Working");
  assert.equal(await dot("Live").evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--success"));
  assert.notEqual(await dot("Live").evaluate((el) => getComputedStyle(el).animationName), "none", "it pulses");
  assert.equal(await dot("Unread").getAttribute("aria-label"), "Unread");
  assert.equal(await dot("Unread").evaluate((el) => getComputedStyle(el).backgroundColor), await resolved(page, "--text"));
  assert.equal(await dot("Idle").count(), 0);
  // A request is always unread; its word says it, so its row draws no dot.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "u" ? { ...row, ...attention("ready", "r-u", "Done") } : row); });
  await rowOf(page, "Unread").locator(".state-word", { hasText: "Ready" }).waitFor();
  assert.equal(await dot("Unread").count(), 0);
  // The dot sits right before the age.
  assert.equal(await dot("Live").evaluate((el) => el.nextElementSibling?.className), "age");
});

check("rows in words: a ready request's glyph is the flag in a micro row and the readout; a completed step keeps the check", async (page) => {
  reset([session("p", { title: "Parent", status: "running", workflow: { steps: STEPS_PEX, activeIndex: 1, updatedAt: 1, currentStepComplete: true } }),
    session("k", { kind: "subagent", parentId: "p", status: "idle", agentName: "kid", piSessionId: undefined, interaction: undefined, ...attention("ready", "r-k", "Kid ready") }),
    session("r", { title: "Ready", status: "waiting", ...attention("ready", "r-r", "Plan ready") })]);
  await open(page);
  await press(page, rowOf(page, "Parent").getByRole("button", { name: "Parent: helpers" }));
  assert.equal(await microsOf(page, "Parent").first().locator(".glyph.request").textContent(), nerd.requestReady);
  assert.equal(await rowOf(page, "Parent").locator(".head > .step").textContent(), `Execute ${nerd.ready}`);
  await open(page, "/#/s/r");
  await page.locator(".readout .ro-glyph").waitFor();
  assert.equal(await page.locator(".readout .ro-glyph").textContent(), nerd.requestReady);
  // A ready board card keeps its glyph, as the flag.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "r" ? { ...row, workflow: { steps: STEPS_PEX, activeIndex: 0, updatedAt: 1 } } : row); });
  await page.setViewportSize({ width: 1200, height: 800 });
  await open(page, "/#/board");
  await lanes(page).first().waitFor();
  assert.equal(await page.locator(".board .row", { hasText: "Ready" }).locator(".head > .glyph").textContent(), nerd.requestReady);
});

check("rows in words: Inbox, Board and Usage tabs mark the current view; Board shows from 760; a tab never stacks history", async (page) => {
  reset(BOARD_FLEET());
  world.usage = USAGE_DATA();
  const tabs = (p) => p.locator(".band .tabs .tab:visible").evaluateAll((all) => all.map((el) => `${el.textContent}${el.getAttribute("aria-current") ? "*" : ""}`));
  await open(page);
  await page.locator(".band .tabs").waitFor();
  assert.deepEqual(await tabs(page), ["Inbox*", "Board", "Usage"], "a phone shows Board too");
  assert.deepEqual(await page.locator(".tab[aria-current]").evaluate((el) => {
    const style = getComputedStyle(el);
    return [style.color, style.fontWeight, style.backgroundColor, style.boxShadow, style.textDecorationLine];
  }), [await resolved(page, "--accent"), "700", "rgba(0, 0, 0, 0)", "none", "none"], "the label alone marks the current view");
  await page.locator(".band .tab", { hasText: "Usage" }).click();
  await page.waitForURL(/#\/usage$/u);
  assert.deepEqual(await tabs(page), ["Inbox", "Board", "Usage*"]);
  // The current tab is inert; Back returns to the list in one step.
  await page.locator(".band .tab", { hasText: "Usage" }).click();
  await page.goBack();
  await page.waitForURL((url) => !url.hash || url.hash === "#/");
  await page.locator(".band-title").waitFor();
  for (const width of [TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await page.locator(".band .tabs").first().waitFor();
    assert.deepEqual(await tabs(page), ["Inbox*", "Board", "Usage"], `at ${width}`);
    const length = await page.evaluate(() => history.length);
    await page.locator(".band .tab", { hasText: "Board" }).click();
    await lanes(page).first().waitFor();
    assert.deepEqual(await tabs(page), ["Inbox", "Board*", "Usage"]);
    await page.locator(".band .tab", { hasText: "Usage" }).click();
    await page.waitForURL(/#\/usage$/u);
    assert.deepEqual(await tabs(page), ["Inbox", "Board", "Usage*"]);
    assert.equal(await page.evaluate(() => history.length), length + 1, "Board then Usage adds one entry");
    for (const box of await page.locator(".band .tab:visible").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))) assert.ok(box >= 44, `hit box ${box}`);
    await page.locator(".band .tab", { hasText: "Inbox" }).click();
    await page.locator(".band-title").waitFor();
    assert.deepEqual(await tabs(page), ["Inbox*", "Board", "Usage"]);
  }
  // A view opened from another view: Inbox goes to the list, not back to the first view.
  await page.setViewportSize({ width: 1200, height: 800 });
  await open(page);
  await page.locator(".band .tab", { hasText: "Board" }).click();
  await lanes(page).first().waitFor();
  await page.keyboard.press("u");
  await page.waitForURL(/#\/usage$/u);
  await page.locator(".band .tab", { hasText: "Inbox" }).click();
  await page.locator(".band-title").waitFor();
  assert.equal(new URL(page.url()).hash, "#/");
  // A board card has no disclosure key, so its glyph starts at the card's edge.
  await open(page, "/#/board");
  const cardRow = page.locator(".board .row").first();
  await cardRow.locator(".glyph").waitFor();
  const [cardBox, glyphBox] = await Promise.all([cardRow.boundingBox(), cardRow.locator(".glyph").boundingBox()]);
  assert.ok(glyphBox.x - cardBox.x < 24, `glyph ${glyphBox.x - cardBox.x}px from the card's edge`);
  // A view opened from a conversation: Inbox goes to the list, not back to the conversation.
  await page.setViewportSize(VIEWPORT);
  await openSession(page, "notes");
  await page.keyboard.press("Escape");
  await reply(page).evaluate((box) => box.blur());
  await page.keyboard.press("u");
  await page.waitForURL(/#\/usage$/u);
  await page.locator(".band .tab", { hasText: "Inbox" }).click();
  await page.locator(".band-title").waitFor();
  assert.equal(new URL(page.url()).hash, "#/");
  // Beside a session at 900 the 340px sidebar puts the tabs on their own row; nothing scrolls sideways.
  await page.setViewportSize({ width: 900, height: 800 });
  await open(page, "/#/s/notes");
  const side = await page.evaluate(() => { const tabs = document.querySelector("#side .tabs"); const title = document.querySelector("#side .band-title"); const s = document.querySelector("#side");
    return { below: tabs.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 1, over: s.scrollWidth - s.clientWidth }; });
  assert.deepEqual(side, { below: true, over: 0 });
});

check("v groups the list by repo with counts; the chip removes it; search still narrows; tier order holds inside a repo", async (page) => {
  await desktop(page, async (wide) => {
    reset([...BOARD_FLEET(), session("broken", { title: "Broken", group: "beta", status: "error", error: "boom", cwd: "/src/hub" })]);
    await open(wide);
    await wide.locator("#side .band-title").waitFor();
    // Unfold every tier, so the tier order covers every row.
    while (await wide.locator('#side .tier-head[aria-expanded="false"]').count()) await wide.locator('#side .tier-head[aria-expanded="false"]').first().click();
    const tierOrder = await wide.locator("#side .list .row .title").allTextContents();
    await wide.keyboard.press("v");
    await wide.locator(".repo-head").first().waitFor();
    const heads = await wide.locator(".repo-head").evaluateAll((all) => all.map((head) => head.textContent.replace(/\s+/gu, " ").trim()));
    // The dashboard's words: parents, then how many ask; a fault shows on its own row.
    assert.deepEqual(heads, ["hub 3", "web 2 · 1 needs you"]);
    assert.equal(await wide.locator(".tier-head:not(.repo-head)").count(), 0, "repo headings replace the tier headings");
    const hub = new Set(["Broken", "Spec web", "Project Notes"]);
    assert.deepEqual(await wide.locator("#side .list .row .title").allTextContents(), [...tierOrder.filter((title) => hub.has(title)), ...tierOrder.filter((title) => !hub.has(title))]);
    await searchFor(wide, "slow");
    assert.deepEqual(await wide.locator("#side .list .row .title").allTextContents(), ["Slow Counter"]);
    assert.deepEqual(await wide.locator(".repo-head").evaluateAll((all) => all.map((head) => head.textContent.trim())), ["web 1"]);
    await removeChip(wide, "Search: slow");
    await removeChip(wide, "Group by repo");
    await wide.locator(".tier-head:not(.repo-head)").first().waitFor();
    assert.equal(await wide.locator(".repo-head").count(), 0);
    // The palette toggles it too.
    await applyFilter(wide, /^Group by repo/u);
    await wide.locator(".repo-head").first().waitFor();
  });
});

const USAGE_DATA = () => {
  const now = Date.now();
  const day = (n) => new Date(now - n * 86_400_000).toISOString().slice(0, 10);
  // Uneven days, and one small one, so the bars show their scale and their minimum.
  const spent = (n) => n === 19 ? 0.05 : [1, 3, 2, 1, 4, 1, 2][n % 7];
  const daily = Array.from({ length: 20 }, (_, n) => [
    { day: day(n), provider: "anthropic", model: "opus-5.5", messages: 6, input: 50, output: 100, cacheRead: 4_000, cacheWrite: 900, cost: 0, estimatedCost: spent(n) },
    { day: day(n), provider: "local", model: "llama-local", messages: 2, input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: 0, estimatedCost: null },
  ]).flat();
  return {
    accounts: [{ producer: "pi-accounts", id: "c", provider: "x", label: "Codex 1", fetchedAt: now, windows: [
      { id: "5h", label: "5h", remainingPercent: 72, resetAt: now + 5_400_000, durationMs: 18_000_000 },
      // Half the week gone and 90% used: ahead of pace. The odd milliseconds put the run-out time at the start of a
      // minute, so two reads a moment apart show the same clock time.
      { id: "wk", label: "wk", remainingPercent: 10, resetAt: now + 302_400_000 + 9 * (now % 60_000), durationMs: 604_800_000 },
    ] }],
    histories: [{ generatedAt: now, source: "s", timeZone: "UTC", providers: [{ id: "anthropic", label: "Anthropic" }], daily,
      hourly: [{ hour: Math.floor(now / 3_600_000) * 3_600_000, provider: "anthropic", model: "opus-5.5", messages: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0, estimatedCost: 1 }],
      // One project holds each day's whole usage, so Projects adds up to Spend as a real snapshot does.
      projects: Array.from({ length: 20 }, (_, n) => ({ day: day(n), project: "/src/pi-agent-hub", sessions: 1, messages: 8, tokens: 5_060, cost: 0, estimatedCost: spent(n) })) }],
    producers: ["pi-accounts"], updatedAt: now - 120_000, hiddenTimeZones: 0,
  };
};
const usage = (page) => page.locator(".usage");

check("u, the quota chip and the palette open Usage; a period changes Spend and leaves Limits; an unpriced model shows a dash", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    world.usage = USAGE_DATA();
    await open(wide, "/#/s/a");
    await reply(wide).evaluate((box) => box.blur());
    await wide.keyboard.press("u");
    await usage(wide).waitFor();
    assert.equal(new URL(wide.url()).hash, "#/usage");
    for (const heading of ["Limits", "Spend", "Models", "Projects"]) await usage(wide).getByRole("heading", { name: heading }).waitFor();
    const spend = () => usage(wide).locator(".usage-spend-total").textContent();
    const limits = () => usage(wide).locator(".usage-limits").textContent();
    await assertSoon(async () => assert.match(await spend(), /\$39\.05/u));
    const limitsBefore = await limits();
    assert.match(limitsBefore, /72% left/u);
    // The dashboard's pace words: "room to spare" under pace, "fast: runs out ≈ <time>" ahead of it.
    assert.match(limitsBefore, /room to spare/u);
    assert.match(limitsBefore, /fast: runs out ≈ \d\d:\d\d/u);
    // Bars scale against the largest bucket: the $4 day is full, a $1 day lower, the $0.05 day the minimum but visible.
    const bars = await usage(wide).locator(".usage-bars i").evaluateAll((all) => all.map((bar) => ({ title: bar.title, height: bar.getBoundingClientRect().height })));
    const at = (cost) => bars.find((bar) => bar.title.endsWith(`· $${cost}`)).height;
    assert.ok(at("4.00") > at("2.00") && at("2.00") > at("1.00") && at("1.00") > at("0.05"), JSON.stringify(bars));
    assert.ok(at("0.05") > at("0.00"), "a small cost stands above an empty day");
    assert.match(await usage(wide).locator(".usage-models").textContent(), /llama-local.*—/su);
    assert.equal(await usage(wide).locator(".usage-bars i").count() > 0, true);
    await wide.locator(".periods").getByRole("button", { name: "7 days" }).click();
    await assertSoon(async () => assert.match(await spend(), /\$14\.00/u));
    assert.equal(await limits(), limitsBefore, "the period leaves Limits alone");
    // A slow read never shows the last period's numbers under the new key.
    world.usageDelayMs = 600;
    await wide.locator(".periods").getByRole("button", { name: "30 days" }).click();
    await usage(wide).getByText("Loading…").waitFor();
    assert.equal(await usage(wide).locator(".usage-spend-total").count(), 0);
    await assertSoon(async () => assert.match(await spend(), /\$39\.05/u));
    world.usageDelayMs = 0;
    await wide.locator(".periods").getByRole("button", { name: "24h" }).click();
    await usage(wide).getByText("Not available for 24h").waitFor();
    await usage(wide).getByText(/Updated 2m ago · pi-accounts/u).waitFor();
    // u again returns to the conversation.
    await wide.keyboard.press("u");
    await reply(wide).waitFor();
    assert.equal(new URL(wide.url()).hash, "#/s/a");
  });
  reset([session("a")]);
  world.usage = USAGE_DATA();
  await open(page);
  await page.locator(".quota").click();
  await usage(page).waitFor();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 390, `no sideways scroll at 390: ${width}`);
  await page.getByRole("button", { name: "Close usage" }).click();
  await page.locator(".band-title").waitFor();
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Usage/u).click();
  await usage(page).waitFor();
});

check("workspace: inspect Spend by touch or keyboard, including hours and merged days", async (page) => {
  reset([session("a")]);
  world.usage = USAGE_DATA();
  await open(page, "/#/usage");
  const chart = usage(page).getByRole("slider", { name: "Spend" });
  const bars = usage(page).locator(".usage-bars i");
  const checkReading = async (bar) => {
    const title = await bar.getAttribute("title");
    assert.equal(await chart.getAttribute("aria-valuetext"), title);
    assert.equal(await usage(page).locator(".spend-reading").textContent(), title);
  };
  await chart.tap({ position: { x: 2, y: 10 } });
  await checkReading(bars.first());
  await chart.press("ArrowRight");
  await checkReading(bars.nth(1));
  await chart.press("End");
  await checkReading(bars.last());
  // Near the right edge of a wide bar the native slider thumb would already round to the next day.
  await page.getByRole("button", { name: "7 days" }).click();
  await assertSoon(async () => assert.equal(await bars.count(), 7));
  const first = await bars.first().boundingBox();
  await chart.tap({ position: { x: first.width - 3, y: 10 } });
  await checkReading(bars.first());
  const last = await bars.last().boundingBox();
  await page.mouse.move(last.x + 3, last.y + 1);
  await checkReading(bars.last());
  await page.getByRole("button", { name: "90 days" }).click();
  await assertSoon(async () => assert.match(await chart.getAttribute("aria-valuetext"), /–/u));
  await checkReading(bars.last());
  await page.getByRole("button", { name: "24h" }).click();
  await assertSoon(async () => assert.match(await chart.getAttribute("aria-valuetext"), /\d\d:\d\d/u));
  await checkReading(bars.last());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

check("workspace: a live quota refresh keeps the Spend reading and keyboard focus", async (page) => {
  reset([session("a")]);
  world.usage = USAGE_DATA();
  await open(page, "/#/usage");
  const chart = usage(page).getByRole("slider", { name: "Spend" });
  await chart.press("ArrowLeft");
  const date = (await chart.getAttribute("aria-valuetext")).split(" · ")[0];
  change(() => {
    world.usage.accounts[0].windows[0].remainingPercent = 71;
    world.usage.histories[0].daily[2].estimatedCost = 9;
  });
  await usage(page).getByText("71% left").waitFor();
  assert.equal(await chart.getAttribute("aria-valuetext"), `${date} · $9.00`);
  assert.ok(await chart.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("ArrowRight");
  assert.equal(await chart.getAttribute("aria-valuetext"), await usage(page).locator(".usage-bars i").last().getAttribute("title"));
});

check("workspace: the 90-day Spend reading follows its date as grouped days roll forward", async (page) => {
  reset([session("a")]);
  world.usage = USAGE_DATA();
  let days = 0;
  await page.route("**/api/usage?period=90d", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const shift = (date) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
    for (const bucket of data.buckets) { bucket.key = shift(bucket.key); bucket.endKey = shift(bucket.endKey); }
    await route.fulfill({ response, json: data });
  });
  await open(page, "/#/usage");
  await page.getByRole("button", { name: "90 days" }).click();
  const chart = usage(page).getByRole("slider", { name: "Spend" });
  await assertSoon(async () => assert.match(await chart.getAttribute("aria-valuetext"), /–/u));
  await chart.press("ArrowLeft");
  const date = (await chart.getAttribute("aria-valuetext")).split("–")[0];
  for (days = 1; days <= 2; days++) {
    change(() => { world.usage.accounts[0].windows[0].remainingPercent = 72 - days; });
    await usage(page).getByText(`${72 - days}% left`).waitFor();
    const [start, end] = (await chart.getAttribute("aria-valuetext")).split(" · ")[0].split("–");
    assert.ok(start <= date && date <= end, `${date} is still in ${start}–${end}`);
  }
});

check("workspace: Spend bars and selection remain visible in forced colors", async (page) => {
  reset([session("a")]);
  world.usage = USAGE_DATA();
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, "/#/usage");
  const bars = usage(page).locator(".usage-bars");
  await bars.waitFor();
  const [base, bar, cursor] = await bars.evaluate((plot) => [document.body, plot.querySelector("i.h8"), plot.querySelector("i.current")].map((el) => getComputedStyle(el).backgroundColor));
  assert.notEqual(bar, base, "the bars contrast with the page");
  assert.notEqual(bar, cursor, "the selection stands apart");
});

check("Usage with no data says how to publish it", async (page) => {
  reset([session("a")]);
  await open(page, "/#/usage");
  await usage(page).getByText("No usage data. Install pi-accounts to publish it.").waitFor();
  assert.match(await usage(page).getByRole("link").getAttribute("href"), /CONFIG\.md#usage-snapshot/u);
});

check("Details is folded at rest in the summary and unfolds on tap and with i while the summary is open", async (page) => {
  const evidence = { observedAt: Date.now(), reason: "heartbeat-read", tmux: { state: "present" }, heartbeat: { freshness: "fresh", state: "waiting", updatedAt: Date.now() - 9_000 },
    acknowledgement: { state: "read" }, workflow: { source: "absent" } };
  reset([{ ...SUMMARY(), statusEvidence: evidence }]);
  await page.setViewportSize({ width: TABLET, height: 1000 });
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  const details = host(page).getByRole("button", { name: /^Details/u });
  await details.waitFor();
  assert.equal(await details.getAttribute("aria-expanded"), "false");
  assert.equal(await host(page).getByText("tmux session present").count(), 0);
  await details.click();
  await host(page).getByText(/heartbeat fresh · \d+s old.*latest agent result was read.*tmux session present.*placed: quiet/u).waitFor();
  // The fields end in Details, above the actions.
  assert.equal(await host(page).locator(".card-body > :last-child .card-label").textContent(), `Details ${nerd.expanded}`);
  await details.click();
  await host(page).getByText("tmux session present").waitFor({ state: "detached" });
  // With the summary open, i folds Details; with it closed, i opens the summary.
  await page.keyboard.press("i");
  await host(page).getByText("tmux session present").waitFor();
  await page.keyboard.press("i");
  await host(page).getByText("tmux session present").waitFor({ state: "detached" });
});

// ---- web-parity-007 findings ----

const EVIDENCE = () => ({ observedAt: Date.now(), reason: "heartbeat-read", tmux: { state: "present" }, heartbeat: { freshness: "fresh", state: "waiting", updatedAt: Date.now() - 9_000 },
  acknowledgement: { state: "read" }, workflow: { source: "absent" } });

check("F1: the summary's SUB and Details keys show their whole label at 390, 810 and 1440, and plain labels, Recent included, keep one column", async (page) => {
  for (const width of [390, 810, 1440]) {
    reset([{ ...SUMMARY(), statusEvidence: EVIDENCE() }, KIDS()[2]]);
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.locator(".readout").waitFor();
    await page.locator(".ro-summary").click();
    const body = page.locator(".card-body:visible");
    await body.locator(".details-key").waitFor();
    const fit = await body.evaluate((root) => {
      const keys = [...root.querySelectorAll(".sub-key")].map((key) => [key.textContent, key.scrollWidth <= key.clientWidth]);
      // Plain fields: every value starts at one x.
      const lefts = [...root.querySelectorAll(".card-field")].filter((field) => !field.querySelector(".sub-key")).map((field) => Math.round(field.querySelector(".card-value").getBoundingClientRect().left));
      return { keys, lefts: [...new Set(lefts)] };
    });
    assert.deepEqual(fit.keys, [["Helpers ›", true], ["Changed files ›", true], [`Details ${nerd.collapsed}`, true]], `whole keys at ${width}`);
    assert.equal(await body.locator(".card-label", { hasText: /^Recent$/u }).count(), 1, `Recent at ${width}`);
    assert.equal(fit.lefts.length, 1, `plain values align at ${width}: ${fit.lefts}`);
    if (process.env.SHOTS && width === 390) await page.waitForTimeout(500);
    if (process.env.SHOTS && width === 390) await page.screenshot({ path: join(process.env.SHOTS, "f1-summary-390.png") });
  }
});

check("F2: Steer, Queue, Stop and Compact name the action in the receipt with the dashboard's words", async (page) => {
  reset([session("a", { status: "running" })]);
  world.busy.add("a");
  await open(page, "/#/s/a");
  const receipt = page.locator(".dock .receipt");
  await reply(page).fill("later");
  await page.getByRole("button", { name: "Queue" }).click();
  await receipt.getByText(/^Accepted · Queued · /u).waitFor();
  await reply(page).fill("now");
  await page.getByRole("button", { name: "Steer" }).click();
  await receipt.getByText(/^Accepted · Steer requested · /u).waitFor();
  await page.getByRole("button", { name: "Stop" }).click();
  await receipt.getByText(/^Accepted · Stop requested · /u).waitFor();
  // A refused Stop reads as Rejected with the reason, never as the action.
  world.actionError = "Pi is not working";
  await page.getByRole("button", { name: "Stop" }).click();
  await receipt.getByText("Rejected · Pi is not working").waitFor();
  world.actionError = undefined;
  change(() => { world.busy.delete("a"); world.sessions = [session("a")]; });
  await page.getByRole("button", { name: "Send" }).waitFor();
  // An idle Send names no action: the receipt is the time only.
  await reply(page).fill("plain");
  await page.getByRole("button", { name: "Send" }).click();
  await assertSoon(async () => assert.match(await receipt.textContent(), /^Accepted · [^·]+$/u));
  // The readout gives way while the reply box has focus on a phone.
  await blurReply(page);
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: "Compact" }).click();
  await card(page).getByText(/^Accepted · Compact · /u).waitFor();
  assert.deepEqual(world.calls, ["send:a:followUp:later", "send:a:steer:now", "stop:a", "stop:a", "send:a:send:plain", "send:a:send:/compact"]);
});

check("F3: z and the palette's Undo outlive the receipt's key until the server's token lifetime ends, and a refused token shows the reason", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running" }), session("b", { status: "running" })]);
    world.undoable = true;
    await openSession(wide, "a");
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("B");
    await wide.locator(".dock").getByText("Backlog · Undo").waitFor();
    // The receipt's key fades after 8 seconds; the token stays.
    await wide.locator(".dock .undo-key").waitFor({ state: "detached", timeout: 10_000 });
    await wide.locator(".dock").getByText("Backlog", { exact: true }).waitFor();
    // From another session, nine minutes on, the palette's entry and z both name the session the undo is for.
    await wide.locator("#side .row-main", { hasText: "Session b" }).click();
    await wide.waitForURL(/#\/preview\/b$/u);
    await wide.locator("#app .band-name", { hasText: "Session b" }).waitFor();
    assert.deepEqual(world.opens, []);
    await wide.evaluate(() => { const now = Date.now; Date.now = () => now() + 9 * 60_000; });
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Undo: Backlog.*Session a/u).waitFor();
    await wide.keyboard.press("Escape");
    await palette(wide).waitFor({ state: "detached" });
    // A late token the server refuses shows its reason, named for its session.
    world.actionError = "Session a changed since; nothing undone";
    await wide.keyboard.press("z");
    await wide.locator(".page-status").getByText("Session a · Rejected · Session a changed since; nothing undone").waitFor();
    world.actionError = undefined;
    // Session a sits in the folded Backlog now: open it by its address, as the receipt is page memory.
    await wide.evaluate(() => { location.hash = "#/s/a"; });
    await wide.locator(".dock").getByText("Rejected · Session a changed since; nothing undone").waitFor();
    // Past the server's ten minutes the page offers nothing. The refused undo left it in Backlog.
    await wide.keyboard.press("U");
    await wide.locator(".dock").getByText("Active · Undo").waitFor();
    await wide.evaluate(() => { const now = Date.now; Date.now = () => now() + 10 * 60_000 + 1_000; });
    const before = world.calls.length;
    await wide.locator("#app .band-name").click();
    await wide.keyboard.press("z");
    await wide.waitForTimeout(300);
    assert.equal(world.calls.length, before, "an expired token is not sent");
    await wide.keyboard.press(`${MOD_KEY}+k`);
    await palItem(wide, /^Rename/u).waitFor();
    assert.equal(await palItem(wide, /^Undo/u).count(), 0);
  });
});

check("F4: Help lists Stop, Compact, opening a helper and the readout's model on desktop and touch, and touch lists the palette's session actions", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    await open(wide);
    await wide.locator("#side .band-title").waitFor();
    await wide.keyboard.press("?");
    const help = wide.locator("dialog");
    await help.getByRole("heading", { name: "Help" }).waitFor();
    const text = await help.textContent();
    for (const words of ["Stop turn", "Compact", "Open a helper", "model below the title"]) assert.ok(text.includes(words), words);
  });
  reset([session("a")]);
  await open(page);
  await page.getByRole("button", { name: "Notifications" }).click();
  await page.locator("dialog").getByRole("button", { name: "Help" }).click();
  const help = page.locator("dialog");
  await help.getByRole("heading", { name: "Help" }).waitFor();
  const text = await help.textContent();
  for (const words of ["Stop", "Compact", "Rename", "Move group", "Restart", "Fork", "Delete", "Undo", "Send answer", "helper"]) assert.ok(text.includes(words), words);
  assert.equal(text.includes("then Return"), false, "the touch answer line names Send answer");
  // The option line holds for one question (a tap chooses, Send answer sends) and for several (the next one opens).
  const option = await help.locator(".keys li", { has: page.locator(".key-control", { hasText: /^An option$/u }) }).locator(".muted").textContent();
  assert.match(option, /Send answer/u, `one question: ${option}`);
  assert.match(option, /next question/iu, `several questions: ${option}`);
  assert.doesNotMatch(option, /move on/u);
});

check("F5: the board's cards follow the list's filters, its chips remove them, and lane counts say what is shown", async (page) => {
  reset(BOARD_FLEET());
  await page.setViewportSize({ width: 900, height: 900 });
  await open(page);
  await applyFilter(page, "Group: alpha");
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Board/u).click();
  await lanes(page).first().waitFor();
  assert.deepEqual(await page.locator(".board .row .title").allTextContents(), ["Pick Format"]);
  assert.deepEqual(await laneHeads(page), ["Plan 0/1", "Execute 1/2", "Review 0", "Other active 0/1"]);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "f5-board-900.png") });
  await page.locator(".view-band").getByRole("button", { name: "Remove Group: alpha" }).click();
  await assertSoon(async () => assert.deepEqual(await laneHeads(page), ["Plan 1", "Execute 2", "Review 0", "Other active 1"]));
  assert.equal(await page.locator(".board .row").count(), 4);
  assert.equal(await page.locator(".view-band .filter-chip").count(), 0);
  // At 760 with three filters and repo grouping: the chips wrap under the keys, Close stays, and By repo is the list's only.
  await page.setViewportSize({ width: 760, height: 900 });
  await page.keyboard.press("Escape");
  await page.locator(".band-title").waitFor();
  await page.keyboard.press("v");
  for (const label of ["Group: alpha", "Group: beta", "Status: Waiting"]) await applyFilter(page, label);
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Board/u).click();
  await lanes(page).first().waitFor();
  assert.deepEqual(await page.locator(".view-band .filter-chip").evaluateAll((chips) => chips.map((chip) => chip.getAttribute("aria-label"))), ["Remove Group: alpha", "Remove Group: beta", "Remove Status: Waiting"]);
  const place = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const close = box(document.querySelector(".view-band .view-close"));
    return { closeRight: close.right, chipsBelow: [...document.querySelectorAll(".view-band .filter-chip")].every((chip) => box(chip).top >= close.bottom - 1), width: window.innerWidth };
  });
  assert.ok(place.closeRight <= place.width, `Close inside the window: ${JSON.stringify(place)}`);
  assert.equal(place.chipsBelow, true, "the chips take their own row under the keys");
});

check("F6: a conversation opened from the board names the board on its back link", async (page) => {
  reset(BOARD_FLEET());
  await page.setViewportSize({ width: 810, height: 900 });
  await open(page, "/#/board");
  await lanes(page).nth(1).getByText("Project Notes").click();
  await page.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
  await page.getByLabel("Back to board").click();
  await lanes(page).first().waitFor();
  await page.locator(".board .row-main").first().waitFor();
  // From the list the preview still says inbox and does not stamp an open. Conversation enters chat explicitly.
  await open(page);
  const opensBeforeList = [...world.opens];
  await page.getByText("Project Notes").click();
  await page.waitForURL(/#\/preview\/notes$/u);
  await page.getByLabel("Back to inbox").waitFor();
  assert.deepEqual(world.opens, opensBeforeList);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/notes$/u);
  await page.locator(".chat-band").getByLabel("Back to inbox").waitFor();
  await assertSoon(() => assert.deepEqual(world.opens, [...opensBeforeList, "notes:pi-notes"]));
  // Beside the list at 1440: a card from the board shows its back link; a row from the list shows none.
  await desktop(page, async (wide) => {
    reset(BOARD_FLEET());
    await wide.setViewportSize({ width: 1440, height: 900 });
    await open(wide, "/#/board");
    await lanes(wide).nth(1).getByText("Project Notes").click();
    await wide.locator("#side .band-title").waitFor();
    const back = wide.getByRole("link", { name: "Back to board" });
    await back.waitFor();
    // The link is a key's width beside the title, as a subagent's is.
    assert.ok(await back.evaluate((el) => el.getBoundingClientRect().width) <= 60, "the back link keeps a key's width");
    if (process.env.SHOTS) await wide.screenshot({ path: join(process.env.SHOTS, "r2-board-back-1440.png") });
    await back.click();
    await lanes(wide).first().waitFor();
    await open(wide);
    const opensBeforeList = [...world.opens];
    await wide.locator("#side .row-main", { hasText: "Spec web" }).click();
    await wide.waitForURL(/#\/preview\/spec$/u);
    assert.deepEqual(world.opens, opensBeforeList);
    await wide.locator("#app").getByRole("button", { name: "Conversation" }).click();
    await wide.locator(".chat-band .band-name", { hasText: "Spec web" }).waitFor();
    assert.equal(await wide.locator(".chat-band .back").evaluateAll((links) => links.filter((link) => link.checkVisibility()).length), 0, "no back link beside the list");
  });
});

check("F7: New session prefills Group only when exactly one group filter is applied", async (page) => {
  reset(FILTER_FLEET());
  await open(page);
  await applyFilter(page, "Group: gamma");
  await page.getByRole("button", { name: "New session" }).click();
  assert.equal(await page.getByLabel("Group", { exact: true }).inputValue(), "gamma");
  // Choosing a repository keeps the prefilled group.
  await page.getByRole("radio", { name: /beta/u }).check();
  assert.equal(await page.getByLabel("Group", { exact: true }).inputValue(), "gamma");
  await page.keyboard.press("Escape");
  await applyFilter(page, "Group: beta");
  await page.getByRole("button", { name: "New session" }).click();
  assert.equal(await page.getByLabel("Group", { exact: true }).inputValue(), "");
});

check("F8: a late fork answer opens the fork only when the reader is still on the source conversation", async (page) => {
  await desktop(page, async (wide) => {
    /** Submit a fork and wait until the fixture holds it, so the release below is this request's own. */
    const forkHeld = async () => {
      const before = world.calls.length;
      world.hold = null;
      await wide.locator("#app .band-name").click();
      await wide.keyboard.press("f");
      await stepField(wide, "Fork into group").waitFor();
      await wide.keyboard.press("Enter");
      await assertSoon(() => assert.equal(typeof world.hold, "function", "the fork is held"));
      assert.deepEqual(world.calls.slice(before), ["fork:a:default:false:pi-a"]);
    };
    /** Release the held fork and wait until the page has its answer. */
    const release = async () => {
      const answered = wide.waitForResponse((response) => response.url().endsWith("/api/sessions/a/fork"));
      world.hold();
      await answered;
    };
    // Running rows sit in an open tier, so the list shows both.
    reset([session("a", { title: "Project Notes", status: "running" }), session("b", { title: "Other", status: "running" })]);
    await openSession(wide, "a");
    await forkHeld();
    // The reader moves on before the answer arrives.
    await wide.locator("#side .row-main", { hasText: "Other" }).click();
    await wide.waitForURL(/#\/preview\/b$/u);
    await wide.locator("#app .band-name", { hasText: "Other" }).waitFor();
    assert.deepEqual(world.opens, []);
    await release();
    // The answer is applied once the page's pending write ends: the source's receipt then shows.
    await wide.locator("#side .row-main", { hasText: "Project Notes" }).click();
    await wide.waitForURL(/#\/preview\/a$/u);
    await wide.getByRole("button", { name: "Conversation" }).click();
    await wide.waitForURL(/#\/s\/a$/u);
    await wide.locator(".dock").getByText(/^Accepted · Forked/u).waitFor();
    assert.equal(world.sessions.length, 3);
    // Back to the list, or into the source's subagent: the reader stays there too.
    for (const stay of ["#/", "#/s/a/a/kid"]) {
      if (stay.includes("kid")) change(() => { world.sessions = [...world.sessions, session("kid", { kind: "subagent", parentId: "a", status: "running", agentName: "kid", piSessionId: undefined, interaction: undefined })]; });
      await forkHeld();
      await wide.evaluate((hash) => { location.hash = hash; }, stay);
      await wide.waitForFunction((hash) => location.hash === hash, stay);
      await release();
      // The page applies the answer in the response's own task; two frames later it has handled it, and stayed.
      await wide.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await wide.evaluate(() => location.hash), stay, `the fork does not open over ${stay}`);
      await openSession(wide, "a");
    }
    // Still on the source: the fork opens.
    await forkHeld();
    world.hold();
    await wide.waitForFunction(() => /^#\/s\/fork\d+$/u.test(location.hash));
    world.hold = undefined;
  });
});

check("F8: on a phone, a fork from the palette or the summary's All actions opens the fork while the reader stays on the source", async (page) => {
  reset([session("a", { title: "Project Notes" })]);
  await openSession(page, "a");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Fork…/u).click();
  await palette(page).getByRole("button", { name: "Fork", exact: true }).click();
  await page.waitForFunction(() => /^#\/s\/fork\d+$/u.test(location.hash));
  await openSession(page, "a");
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: /^All actions/u }).click();
  await palItem(page, /^Fork and compact…/u).click();
  await palette(page).getByRole("button", { name: "Fork and compact", exact: true }).click();
  await page.waitForFunction(() => /^#\/s\/fork\d+$/u.test(location.hash));
  assert.deepEqual(world.calls.filter((call) => call.startsWith("fork:")), ["fork:a:default:false:pi-a", "fork:a:default:true:pi-a"]);
});

check("F6: the board's back label follows the history entry through Back, Forward, a reload and a second session", async (page) => {
  reset(BOARD_FLEET());
  await page.setViewportSize({ width: 810, height: 900 });
  await open(page, "/#/board");
  await lanes(page).nth(1).getByText("Project Notes").click();
  await page.getByLabel("Back to board").waitFor();
  // A session found in the palette from the board names the board too.
  await page.goBack();
  await lanes(page).first().waitFor();
  await page.getByRole("button", { name: "Search" }).first().click();
  await palField(page).fill("Spec web");
  await palItem(page, /^Spec web/u).first().click();
  await page.waitForURL(/#\/preview\/spec$/u);
  assert.deepEqual(world.opens, ["notes:pi-notes"]);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.locator(".chat-band .band-name", { hasText: "Spec web" }).waitFor();
  await page.getByLabel("Back to board").waitFor();
  await page.goBack();
  await lanes(page).nth(1).getByText("Project Notes").click();
  // A session started with + from the board too.
  await page.goBack();
  await lanes(page).first().waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("n");
  await page.getByRole("radio", { name: /beta/u }).check();
  await page.getByRole("button", { name: "Start session" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  await page.getByLabel("Back to board").waitFor();
  await page.goBack();
  await lanes(page).nth(1).getByText("Project Notes").click();
  // A reload keeps the history entry's state, and with it the label.
  await page.reload();
  await page.getByLabel("Back to board").waitFor();
  await page.goBack();
  await lanes(page).first().waitFor();
  await page.goForward();
  await page.getByLabel("Back to board").waitFor();
  // j previews the next session in place of this entry without stamping; Conversation keeps the board behind it.
  await page.locator(".chat-band .band-name", { hasText: "Project Notes" }).waitFor();
  const opensBeforeJ = [...world.opens];
  await page.keyboard.press("j");
  await page.locator(".preview-body").waitFor();
  assert.deepEqual(world.opens, opensBeforeJ);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.locator(".chat-band .band-name").filter({ hasNotText: "Project Notes" }).waitFor();
  await page.getByLabel("Back to board").click();
  await lanes(page).first().waitFor();
  // A link to a session pushes a fresh entry: Back goes to the screen before it, so the label is the inbox's.
  await page.evaluate(() => { location.hash = "#/s/spec"; });
  await page.getByLabel("Back to inbox").waitFor();
});

check("F9: at 390 a subagent's read-only view shows a name like helper-notes whole", async (page) => {
  reset(MOCK_LIST());
  await open(page, "/#/s/notes/a/helper");
  const name = page.locator(".chat-band .band-name");
  await name.waitFor();
  await page.locator(".chat-band .readout").waitFor();
  assert.equal(await name.textContent(), "helper-notes");
  assert.ok(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), "the name is not cut");
  // Below 760 the next-request key gives its room to the names, with requests waiting elsewhere: both show whole.
  assert.ok(await page.locator(".chat-band .crumb-name").evaluate((el) => el.scrollWidth <= el.clientWidth), "the parent's name is not cut");
  assert.equal(await page.locator(".chat-band .crumb-name").textContent(), "Project Notes");
  assert.equal(await page.locator(".chat-band").getByRole("button", { name: /^Next request/u }).count(), 0, "no next-request key in a subagent's band below 760");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "f9-subagent-390.png") });
  // The palette's Next request still works from this view.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Next request/u).click();
  await page.waitForFunction(() => /^#\/preview\/(pick|one)$/u.test(location.hash));
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  // A normal conversation at 390 has the key in its readout; a subagent's view keeps the band key from 760.
  await phoneNext(page).waitFor();
  await page.setViewportSize({ width: 760, height: 900 });
  await open(page, "/#/s/notes/a/helper");
  await page.locator(".chat-band .next-request").waitFor({ state: "visible" });
});

// ---- phone flow (web-quiet-005) ----

const listDock = (page) => page.locator(".list-dock");
const sessionBar = (page) => page.locator(".dock-form");
const phoneNext = (page) => page.locator(".readout").getByRole("button", { name: /^Next request/u });
const boxOf = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });

check("phone dock: the list's Search, Next request and New sit in a bottom dock below 760, in the band from 760", async (page) => {
  reset([...Array.from({ length: 14 }, (_, index) => session(`s${index}`, { status: "running" })),
    session("q1", { title: "First ask", status: "waiting", ...attention("ready", "r1", "One") }), session("q2", { title: "Second ask", status: "waiting", ...attention("blocked", "r2", "Two") })]);
  await open(page);
  const dock = listDock(page);
  const next = dock.getByRole("button", { name: "Next request · 2" });
  await next.waitFor();
  for (const key of [dock.getByRole("button", { name: "Search" }), next, dock.getByRole("button", { name: "New session" })]) {
    const [width, height] = await boxOf(key);
    assert.ok(width >= 44 && height >= 44, `dock key box ${width}x${height}`);
  }
  for (const name of ["Search", "New session"]) assert.equal(await page.locator(".list-band").getByRole("button", { name }).count(), 0, `no ${name} in the band below 760`);
  await page.locator(".list-band").getByRole("button", { name: "Notifications" }).waitFor();
  // The last row scrolls clear of the dock.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(150);
  const [rowBottom, dockTop] = await page.evaluate(() => [[...document.querySelectorAll("main.list .row")].at(-1).getBoundingClientRect().bottom, document.querySelector(".list-dock").getBoundingClientRect().top]);
  assert.ok(rowBottom <= dockTop + 0.5, `the last row ends at ${rowBottom}, under the dock at ${dockTop}`);
  // Next request previews the first request without stamping; the palette opens from the dock's Search.
  // Blocked sorts before ready in For you.
  await next.click();
  await page.waitForURL(/#\/preview\/q2$/u);
  assert.deepEqual(world.opens, []);
  await page.goBack();
  await listDock(page).getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  // With no request the dock holds Search and New only.
  change(() => { world.sessions = world.sessions.filter((row) => !row.context); });
  await assertSoon(async () => assert.equal(await dock.getByRole("button", { name: /Next request/u }).count(), 0));
  assert.equal(await dock.getByRole("button").count(), 2);
  // From 760 nothing moves: no dock, and the band has its keys.
  await page.setViewportSize({ width: TABLET, height: 900 });
  await assertSoon(async () => assert.equal(await dock.isVisible(), false));
  for (const name of ["Search", "New session"]) await page.locator(".list-band").getByRole("button", { name }).waitFor();
});

check("phone dock: Next request stays in the readout for sessions and previews, never beside Next question", async (page) => {
  reset([session("a"), session("q1", { title: "First ask", status: "waiting", ...attention("ready", "r1", "One") }), session("q2", { title: "Second ask", status: "waiting", ...attention("ready", "r2", "Two") })]);
  await open(page, "/#/s/a");
  const next = phoneNext(page);
  await next.waitFor();
  assert.equal(await next.textContent(), "Next request · 2");
  assert.ok((await boxOf(next))[1] >= 44);
  assert.deepEqual(await filled(page), ["Send"], "Next request is never filled");
  await next.click();
  await page.waitForURL(/#\/preview\/q1$/u);
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/q1$/u);
  await phoneNext(page).waitFor();
  // Without a bridge the composer is absent; the key stays.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q1" ? { ...row, status: "stopped" } : row); });
  await page.getByRole("button", { name: "Resume" }).waitFor();
  assert.equal(await phoneNext(page).getAttribute("aria-label"), "Next request, 1 waiting");
  assert.equal(await page.locator(".compose").count(), 0);
  // From 760 the band keeps it and the dock has no bar.
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.locator(".chat-band .next-request").waitFor({ state: "visible" });
  assert.equal(await sessionBar(page).isVisible(), false);
});

check("phone dock: a multi-question form docks only its controls, hides the composer, and Reply instead / Answer instead switch", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") }), session("other", { status: "waiting", ...attention("ready", "r2", "Done") })]);
  world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await open(page, "/#/s/ask");
  const dock = page.locator(".dock");
  const nextQ = dock.getByRole("button", { name: "Next question" });
  await nextQ.waitFor();
  await phoneNext(page).waitFor();
  assert.deepEqual(await dock.getByRole("button").allTextContents(), ["Reply instead", "Next question"]);
  assert.equal((await nextQ.boundingBox()).y, (await dock.locator(".mode-key").boundingBox()).y);
  await page.locator(".q-head").getByText("0 answered").waitFor();
  assert.equal(await page.locator(".transcript .qform").getByRole("button", { name: "Next question" }).count(), 0, "the key is not inline");
  assert.equal(await reply(page).isVisible(), false, "the composer hides while the form is docked");
  assert.deepEqual(await filled(page), ["Next question"]);
  await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).check();
  await page.locator(".q-head").getByText("1 answered").waitFor();
  await nextQ.click();
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  await dock.getByRole("button", { name: "Back" }).waitFor();
  // The switch acts on the form shown now, after its page was rebuilt.
  // Reply instead: the composer returns, the form's keys go inline, and the draft is kept.
  await sessionBar(page).getByRole("button", { name: "Reply instead" }).click();
  await reply(page).waitFor();
  await reply(page).fill("a draft");
  // The bar gives way while the reply box has focus.
  await reply(page).evaluate((box) => box.blur());
  await page.locator(".transcript .qform").getByRole("button", { name: "Next question" }).waitFor();
  assert.equal(await dock.getByRole("button", { name: "Next question" }).count(), 0);
  await sessionBar(page).getByRole("button", { name: "Answer instead" }).click();
  await nextQ.waitFor();
  assert.equal(await reply(page).isVisible(), false);
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  await dock.getByRole("button", { name: "Back" }).click();
  assert.equal(await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).isChecked(), true, "the choice is kept");
  await sessionBar(page).getByRole("button", { name: "Reply instead" }).click();
  assert.equal(await reply(page).inputValue(), "a draft", "the draft is kept");
  // From 760 the row stays inline and the composer shows.
  await page.setViewportSize({ width: TABLET, height: 900 });
  await page.locator(".transcript .qform").getByRole("button", { name: "Next question" }).waitFor();
  await reply(page).waitFor();
});

check("phone dock: Use as reply, the palette's Reply and p reveal the hidden composer, and Answer instead returns to the same page", async (page) => {
  reset([session("ask", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r1", kind: "question", text: "Three questions", recommendation: "Pick bubbles." } } })]);
  world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await open(page, "/#/s/ask");
  const dock = page.locator(".dock");
  await dock.getByRole("button", { name: "Next question" }).waitFor();
  await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).check();
  await dock.getByRole("button", { name: "Next question" }).click();
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  assert.equal(await reply(page).isVisible(), false, "the composer hides while the form is docked");
  // Use as reply: the composer shows with the recommendation, focused.
  await page.locator(".block").getByRole("button", { name: "Use as reply" }).click();
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "Pick bubbles.");
  assert.equal(await reply(page).evaluate((box) => box === document.activeElement), true, "the reply box has focus");
  await blurReply(page);
  // Answer instead: the same page, the choice kept, and the draft kept.
  await sessionBar(page).getByRole("button", { name: "Answer instead" }).click();
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  assert.equal(await reply(page).isVisible(), false);
  await page.locator(".qform").getByRole("button", { name: "Back" }).or(dock.getByRole("button", { name: "Back" })).first().click();
  assert.equal(await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).isChecked(), true, "the choice is kept");
  await dock.getByRole("button", { name: "Next question" }).click();
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  // The palette's Reply: the composer shows and has focus, the draft kept.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Reply/u).click();
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "Pick bubbles.", "the draft is kept");
  await assertSoon(async () => assert.equal(await reply(page).evaluate((box) => box === document.activeElement), true, "the reply box has focus"));
  await blurReply(page);
  await sessionBar(page).getByRole("button", { name: "Answer instead" }).click();
  await page.locator(".qform").getByText("Question 2 of 3 Extras").waitFor();
  // p with a hardware keyboard: the same.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("p");
  await reply(page).waitFor();
  assert.equal(await reply(page).evaluate((box) => box === document.activeElement), true, "p focuses the reply box");
  assert.equal(await reply(page).inputValue(), "Pick bubbles.");
});

const releaseDetail = (fail) => { const held = world.detailHeld; world.detailHeld = []; for (const answer of held) answer(fail); };
const readState = (page) => page.locator(".read-state");

check("honest loading: a failed read shows its reason and Retry; Retry with the server healthy shows the session", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "assistant", "Hello there");
  world.detailStatus = 500;
  await open(page, "/#/s/a");
  await readState(page).getByText("Could not load · HTTP 500").waitFor();
  const retry = readState(page).getByRole("button", { name: "Retry" });
  // Retry while the server still fails: the reason shows again (the retry was not aborted by itself).
  world.calls = [];
  await retry.click();
  await readState(page).getByText("Could not load · HTTP 500").waitFor();
  world.detailStatus = 0;
  await readState(page).getByRole("button", { name: "Retry" }).click();
  await turnWith(page, "Hello there").waitFor();
  assert.equal(await readState(page).count(), 0, "success clears the state");
});

check("honest loading: a conversation that cannot be read shows why and Retry, and the transcript and draft stay", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "assistant", "Hello there");
  await openChat(page);
  await reply(page).fill("my draft");
  await blurReply(page);
  world.stateError = "Session interaction timed out";
  await readState(page).getByText("Conversation unavailable · Session interaction timed out").waitFor({ timeout: 6_000 });
  assert.equal(await turnWith(page, "Hello there").count(), 1, "the transcript stays");
  assert.equal(await reply(page).inputValue(), "my draft", "the draft stays");
  world.stateError = undefined;
  await readState(page).getByRole("button", { name: "Retry" }).click();
  await readState(page).waitFor({ state: "detached" });
  // A subagent view says it too, over its last good transcript.
  reset([session("p", { status: "running" }), session("k", { kind: "subagent", parentId: "p", status: "running", agentName: "kid" })]);
  world.bridges.set("k", "ik");
  say("k", "assistant", "Child note");
  await open(page, "/#/s/p/a/k");
  await turnWith(page, "Child note").waitFor();
  world.bridges.delete("k");
  await readState(page).getByText(/^Conversation unavailable/u).waitFor({ timeout: 6_000 });
  assert.equal(await turnWith(page, "Child note").count(), 1);
});

check("honest loading: a read held past its wait says Still loading, Retry reads again, and the late first answer is ignored", async (page) => {
  reset([session("a", { status: "running" })]);
  say("a", "assistant", "Hello there");
  world.detailHold = true;
  await open(page, "/#/s/a");
  await readState(page).getByText("Still loading…").waitFor({ timeout: 12_000 });
  world.detailHold = false;
  await readState(page).getByRole("button", { name: "Retry" }).click();
  await turnWith(page, "Hello there").waitFor();
  releaseDetail(true);
  await page.waitForTimeout(500);
  assert.equal(await readState(page).count(), 0, "the late failure is ignored");
  // Usage shares it: a failed read says why and Retry reads again.
  world.usageStatus = 503;
  await open(page, "/#/usage");
  await page.locator(".usage .read-state").getByText("Could not load · HTTP 503").waitFor();
  world.usageStatus = 0;
  await page.locator(".usage").getByRole("button", { name: "Retry" }).click();
  await page.locator(".usage").getByText(/No usage data/u).waitFor();
});

check("act and advance from the palette while its sheet's step back is still out carries the receipt and Undo onto the next request", async (page) => {
  reset([session("a", { status: "waiting", lastActivityAt: 30, ...attention("ready", "ra", "First done") }), session("b", { status: "waiting", lastActivityAt: 20, ...attention("ready", "rb", "Second done") })]);
  world.undoable = true;
  await openQueued(page, "/#/s/a");
  await page.locator(".block").getByRole("button", { name: "Mark read" }).waitFor();
  // The palette's step back lands only after the write is accepted.
  await page.evaluate(() => { const back = history.back.bind(history); history.back = () => setTimeout(back, 400); });
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Mark read/u).click();
  await page.waitForURL(/#\/preview\/b$/u);
  assert.deepEqual(world.opens, []);
  const receipt = page.locator(".dock .receipt", { hasText: "Session a · Marked read" });
  await receipt.getByRole("button", { name: "Undo" }).waitFor();
  await receipt.getByRole("button", { name: "Undo" }).click();
  await assertSoon(() => assert.ok(world.calls.includes("undo:Marked read")));
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), "#/preview/b", "Undo does not navigate back");
});

check("Earlier messages held past its wait says Still loading with Retry over the history; a failed one shows its reason and Retry", async (page) => {
  await page.clock.install();
  reset([session("a")]);
  fill("a", 65);
  await openChat(page);
  await scrollTo(page, 0);
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 40);
  await scrollTo(page, 0);
  // The next page is held at the server.
  let release;
  let hold = true;
  // Only the first request is held; unroute would release it.
  await page.route("**/conversation?before=*", async (route) => {
    if (hold) { hold = false; await new Promise((resolve) => { release = resolve; }); await route.fulfill({ status: 500, body: "{}" }); } else await route.continue();
  });
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await assertSoon(() => assert.ok(release));
  await page.clock.runFor(8_100);
  await readState(page).getByText("Still loading…").waitFor();
  assert.equal(await turns(page).count(), 40, "the history stays");
  // The fake clock also holds animation frames, which a click waits on.
  await page.clock.resume();
  await readState(page).getByRole("button", { name: "Retry" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 60);
  assert.equal(await readState(page).count(), 0, "success clears the state");
  // The first answer, late, is ignored.
  release();
  await page.waitForTimeout(500);
  assert.equal(await turns(page).count(), 60);
  assert.equal(await readState(page).count(), 0, "the late failure is ignored");
  // A failed one says why, with Retry.
  world.failEarlier = new Error("Session interaction timed out");
  await scrollTo(page, 0);
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await readState(page).getByText(/^Could not load earlier messages/u).waitFor();
  world.failEarlier = undefined;
  await readState(page).getByRole("button", { name: "Retry" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 65);
});

check("Usage keeps its data on a failed or slow refresh, beside the reason and Retry, and ignores a superseded answer", async (page) => {
  await page.clock.install();
  reset([session("a")]);
  world.usage = USAGE_DATA();
  await open(page, "/#/usage");
  await usage(page).locator(".usage-spend-total").waitFor();
  // A changed quota reads Usage again for the same period. The fake clock never runs past the stream's stale wait.
  const requota = (left) => change(() => { world.usage.accounts[0].windows[0].remainingPercent = left; });
  // A failed refresh: the data stays, with the reason and Retry.
  world.usageStatus = 503;
  requota(71);
  await usage(page).locator(".read-state").getByText("Could not load · HTTP 503").waitFor();
  assert.equal(await usage(page).locator(".usage-spend-total").count(), 1, "the data stays");
  world.usageStatus = 0;
  await usage(page).locator(".read-state").getByRole("button", { name: "Retry" }).click();
  await usage(page).locator(".read-state").waitFor({ state: "detached" });
  // A refresh held past its wait: Still loading and Retry beside the data; Retry's answer wins over the late one.
  let release;
  let hold = true;
  await page.route("**/api/usage*", async (route) => {
    if (hold) { hold = false; await new Promise((resolve) => { release = resolve; }); await route.fulfill({ status: 500, body: "{}" }); } else await route.continue();
  });
  requota(70);
  await assertSoon(() => assert.ok(release));
  await page.clock.runFor(8_100);
  await usage(page).locator(".read-state").getByText("Still loading…").waitFor();
  assert.equal(await usage(page).locator(".usage-spend-total").count(), 1, "the data stays");
  await page.clock.resume();
  await usage(page).locator(".read-state").getByRole("button", { name: "Retry" }).click();
  await usage(page).locator(".read-state").waitFor({ state: "detached" });
  release();
  await page.waitForTimeout(500);
  assert.equal(await usage(page).locator(".read-state").count(), 0, "the late failure is ignored");
  assert.equal(await usage(page).locator(".usage-spend-total").count(), 1);
});

check("text size: at a 200% root font size on a 390 phone nothing scrolls sideways and the session title shows", async (page) => {
  reset([session("a", { title: "Logistics Prospect Search", status: "waiting", ...attention("ready", "r1", "Plan is ready") }), session("b", { title: "Another one", status: "running" })]);
  await page.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }); });
  await open(page);
  await page.getByText("Plan is ready").waitFor();
  const [body, token, root] = await page.evaluate(() => { const style = getComputedStyle(document.documentElement); return [parseFloat(getComputedStyle(document.body).fontSize), parseFloat(style.getPropertyValue("--t-md")), parseFloat(style.fontSize)]; });
  assert.equal(root, 32, "the root size is doubled");
  assert.ok(Math.abs(body - token * root) < 0.01, `type follows the root size: ${body}px for ${token}rem`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the list does not scroll sideways");
  await openSession(page, "b");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the session does not scroll sideways");
  const title = await page.locator(".chat-band .band-name").evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(title >= 60, `the title keeps room: ${title}`);
});

check("session sheet: at 200% the context percent and model remain readable on a narrow phone", async (page) => {
  reset([READOUT(), ...READOUT_KIDS]);
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
  await page.setViewportSize({ width: 340, height: 740 });
  await open(page, "/#/s/a");
  await page.locator(".ro-model").waitFor();
  await hubFonts(page);
  for (const selector of [".ro-summary", ".ro-tag", ".readout"]) {
    assert.ok(await page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth), `${selector} fits`);
  }
});

check("workspace: enlarged text keeps header keys and Usage columns reachable", async (page) => {
  reset(REQUEST_FLEET());
  world.usage = USAGE_DATA();
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await page.locator(".answer-key").first().waitFor();
  const fits = async (name) => {
    await hubFonts(page);
    await assertSoon(async () => {
      const box = await page.getByRole("button", { name, exact: true }).boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width, `${name} fits`);
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no page-wide scroll");
  };
  await fits("Notifications");
  await open(page, "/#/usage");
  const model = usage(page).locator(".usage-models tbody th").first();
  await model.waitFor();
  await fits("Search");
  assert.ok((await model.boundingBox()).width > 44, "model names have room beside costs");
  await page.setViewportSize({ width: 820, height: 900 });
  await page.getByRole("button", { name: "Board", exact: true }).waitFor();
  await fits("Search");
});

check("landmarks: one main in the split view, and a polite status node announces receipts", async (page) => {
  reset([session("a", { status: "running" }), session("b", { status: "running" })]);
  await page.setViewportSize(WIDE);
  await openSession(page, "a");
  assert.equal(await page.locator("main").count(), 1, "one main");
  assert.equal(await page.locator("#side").getAttribute("aria-label"), "Sessions");
  await reply(page).fill("hello");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).first().waitFor();
  const live = page.locator('[aria-live="polite"]');
  assert.equal(await live.count(), 1, "one live node");
  await assertSoon(async () => assert.match(await live.textContent(), /Accepted/u));
  // One owner speaks the receipt: an implicit live region (role status or alert) holding it would speak it again.
  const speakers = await page.evaluate(() => [...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')]
    .filter((el) => /Accepted/u.test(el.textContent)).length);
  assert.equal(speakers, 1, "the receipt is announced once");
  await page.locator(".dock .receipt", { hasText: /^Accepted/u }).waitFor();
  assert.equal(await page.locator('.transcript[aria-live]').count(), 0);
  // A new agent turn is announced too.
  say("a", "assistant", "Fresh reply");
  await assertSoon(async () => assert.match(await live.textContent(), /Fresh reply/u), 5_000);
});

const sheet = (page) => page.locator("dialog[open]");
const historyLength = (page) => page.evaluate(() => history.length);
const sheetGone = (page) => sheet(page).waitFor({ state: "detached" });

check("sheets and Back: Back closes the summary, the palette and Help and keeps the route; Close leaves no stale entry", async (page) => {
  reset([session("a", { status: "running" }), session("b", { status: "running" })]);
  fill("a", 4);
  await open(page);
  await page.getByText("Session a", { exact: true }).click();
  await page.waitForURL(/#\/preview\/a$/u);
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  await reply(page).fill("kept draft");
  // The readout gives way while the box has focus.
  await reply(page).evaluate((box) => box.blur());
  await turns(page).first().waitFor();
  const openers = {
    summary: () => page.locator(".ro-summary").click(),
    palette: () => page.locator(".chat-band").getByRole("button", { name: "Search" }).click(),
    help: async () => { await page.locator(".chat-band").getByRole("button", { name: "Search" }).click(); await palItem(page, /^Help/u).click(); },
  };
  for (const [name, openIt] of Object.entries(openers)) {
    await openIt();
    await sheet(page).waitFor();
    assert.equal(await page.evaluate(() => history.state?.sheet), true, `${name} adds a sheet entry`);
    await page.goBack();
    await sheetGone(page);
    assert.equal(new URL(page.url()).hash, "#/s/a", `${name}: the route stays`);
    assert.equal(await reply(page).inputValue(), "kept draft", `${name}: the draft stays`);
    assert.equal(await turns(page).count(), 4, `${name}: the transcript stays`);
  }
  // Closed by its Close key: the entry is consumed, so one Back reaches the list.
  for (let round = 0; round < 5; round += 1) {
    await page.locator(".ro-summary").click();
    await sheet(page).locator(".card-body").waitFor();
    await sheet(page).getByRole("button", { name: "Close" }).first().click();
    await sheetGone(page);
    // The late close event of the last sheet must not close or drop the next one.
    await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
    await palette(page).waitFor();
    await page.keyboard.press("Escape");
    await sheetGone(page);
  }
  await page.waitForTimeout(200);
  assert.equal(new URL(page.url()).hash, "#/s/a");
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.getByText("Session b").waitFor();
  // Palette, then a sheet from it: one Back closes it.
  await page.goForward();
  await page.waitForURL(/#\/s\/a$/u);
  await openers.help();
  await sheet(page).locator(".help").waitFor();
  await page.goBack();
  await sheetGone(page);
  assert.equal(new URL(page.url()).hash, "#/s/a");
});

check("sheets and Back: navigating from a sheet keeps its destination, and Back from there does not reopen the sheet", async (page) => {
  reset([session("a", { title: "Auth fix", status: "running" }), session("b", { title: "Billing" }), session("q1", { title: "First ask", status: "waiting", ...attention("ready", "r1", "One") }), session("q2", { title: "Second ask", status: "waiting", ...attention("ready", "r2", "Two") })]);
  world.undoable = true;
  await open(page);
  await page.getByText("Auth fix").click();
  await page.waitForURL(/#\/preview\/a$/u);
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  // A palette session previews the destination after the sheet entry is consumed.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("bill");
  await palItem(page, /Billing/u).click();
  await page.locator(".preview-band .band-name", { hasText: "Billing" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).hash, "#/preview/b");
  assert.deepEqual(world.opens, ["a:pi-a"]);
  assert.equal(await sheet(page).count(), 0);
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.waitForTimeout(200);
  assert.equal(await sheet(page).count(), 0, "Back does not reopen the palette");
  // New session's success.
  await listDock(page).getByRole("button", { name: "New session" }).click();
  await page.getByRole("radio", { name: /beta/u }).check();
  await page.getByRole("button", { name: "Start session" }).click();
  await page.locator(".band-name", { hasText: "New · beta" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).hash, "#/s/fresh");
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.waitForTimeout(200);
  assert.equal(await sheet(page).count(), 0, "Back does not reopen New session");
  // A notification tap while a sheet is open.
  await page.getByRole("button", { name: "Notifications" }).click();
  await sheet(page).waitFor();
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { url: "/#/s/q2" } })));
  await page.locator(".band-name", { hasText: "Second ask" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).hash, "#/s/q2");
  assert.equal(await sheet(page).count(), 0);
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.waitForTimeout(200);
  assert.equal(await sheet(page).count(), 0, "Back does not reopen the bell's sheet");
  // Act and advance from Next request stays in previews and sends no open; Back from there returns to the list.
  const opensBeforeAdvance = [...world.opens];
  await listDock(page).getByRole("button", { name: /^Next request/u }).click();
  await page.waitForURL(/#\/preview\/q1$/u);
  await page.locator(".block").getByRole("button", { name: "Mark read" }).click();
  await page.waitForURL(/#\/preview\/q2$/u);
  assert.deepEqual(world.opens, opensBeforeAdvance);
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.getByText("Auth fix").waitFor();
  // A deep link opened cold, with a sheet: Back closes the sheet, then leaves the session.
  await openSession(page, "a");
  await page.locator(".ro-summary").click();
  await sheet(page).locator(".card-body").waitFor();
  await page.goBack();
  await sheetGone(page);
  assert.equal(new URL(page.url()).hash, "#/s/a");
  // A reload with the sheet's entry current lands on the same route with no sheet.
  await page.locator(".ro-summary").click();
  await sheet(page).locator(".card-body").waitFor();
  await page.reload();
  await reply(page).waitFor();
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).hash, "#/s/a");
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await page.evaluate(() => history.state?.sheet), undefined, "no sheet mark is left on the entry");
  // And no dead entry: one Back leaves the session.
  await page.goBack();
  await page.waitForURL((url) => !url.hash.startsWith("#/s/a"));
  // A row tapped right after a sheet closes opens, and is not undone by the sheet's step back.
  await open(page);
  await page.getByRole("button", { name: "Notifications" }).click();
  await sheet(page).waitFor();
  const opensBeforeTap = [...world.opens];
  await page.evaluate(() => { document.querySelector("dialog[open]").close(); [...document.querySelectorAll("main.list .row-main")].find((el) => el.textContent.includes("Auth fix")).click(); });
  await page.locator(".preview-band .band-name", { hasText: "Auth fix" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).hash, "#/preview/a");
  assert.deepEqual(world.opens, opensBeforeTap);
});

/** A finger drag by CDP touch input: down at `from`, moves in steps, then up. */
async function touchDrag(page, from, dy) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y) => [{ x: from.x, y }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from.y) });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from.y + dy * step / 8) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
const centerOf = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

check("sheets and Back: from a cold deep link, closing a sheet any way never leaves the session or a dead Back", async (page) => {
  reset([SUMMARY(), session("b", { status: "running" })]);
  // A fresh tab whose first entry is the session.
  const context = await page.context().browser().newContext({ viewport: VIEWPORT, hasTouch: true });
  const cold = await context.newPage();
  cold.setDefaultTimeout(8_000);
  const errors = [];
  cold.on("pageerror", (error) => errors.push(error.message));
  try {
    await cold.goto(`${base}/#/s/a`);
    await cold.locator(".readout").waitFor();
    // Make the session the tab's only entry, as a link opened cold is.
    await cold.evaluate(() => { history.replaceState(null, "", location.href); });
    const start = await historyLength(cold);
    const summary = () => cold.locator(".ro-summary").click();
    const closers = {
      close: async () => { await sheet(cold).getByRole("button", { name: "Close" }).first().click(); },
      escape: async () => { await cold.keyboard.press("Escape"); },
      outside: async () => { await cold.mouse.click(195, 20); },
      drag: async () => { await touchDrag(cold, await centerOf(sheet(cold).locator(".grabber")), 220); },
      back: async () => { await cold.goBack(); },
    };
    for (const [how, close] of Object.entries(closers)) {
      await summary();
      await sheet(cold).locator(".card-body").waitFor();
      await close();
      await sheetGone(cold);
      await cold.waitForTimeout(800);
      assert.equal(new URL(cold.url()).origin, base, `${how}: still in Hub`);
      assert.equal(new URL(cold.url()).hash, "#/s/a", `${how}: still on the session`);
      assert.equal(await cold.evaluate(() => history.state?.sheet), undefined, `${how}: no sheet entry left`);
      assert.ok(await historyLength(cold) <= start + 1, `${how}: at most the forward entry Back left, never a dead one before it`);
      // One Back from here leaves Hub's session entry: there is no entry in between that does nothing.
      const before = await cold.evaluate(() => history.length);
      assert.equal(before >= start, true);
      await cold.locator(".readout").waitFor();
    }
    // Close at history length 1: a tab whose only entry is the session.
    const solo = await context.newPage();
    solo.on("pageerror", (error) => errors.push(error.message));
    const cdp = await context.newCDPSession(solo);
    await solo.goto(`${base}/#/s/a`);
    await cdp.send("Page.resetNavigationHistory");
    assert.equal(await solo.evaluate(() => history.length), 1, "one entry");
    await solo.locator(".readout").waitFor();
    for (const how of ["close", "escape"]) {
      await solo.locator(".ro-summary").click();
      await solo.locator("dialog[open] .card-body").waitFor();
      if (how === "close") await solo.locator("dialog[open]").getByRole("button", { name: "Close" }).first().click(); else await solo.keyboard.press("Escape");
      await solo.locator("dialog[open]").waitFor({ state: "detached" });
      await solo.waitForTimeout(800);
      assert.equal(new URL(solo.url()).hash, "#/s/a", `${how} at length 1: still on the session`);
      assert.equal(await solo.evaluate(() => history.state?.sheet), undefined);
      // A Back from the session's own entry would leave the tab's history: the entry before it is none.
      const { currentIndex } = await cdp.send("Page.getNavigationHistory");
      assert.equal(currentIndex, 0, `${how} at length 1: the session is the current, first entry`);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

check("sheets and Back: a step back the browser swallows still lets the queued navigation and the next sheet run", async (page) => {
  reset([session("a", { title: "Auth fix", status: "running" }), session("b", { title: "Billing", status: "running" })]);
  await open(page, "/#/s/a");
  await page.locator(".readout").waitFor();
  // The browser drops every back: no popstate ever comes.
  await page.evaluate(() => { history.back = () => {}; });
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("bill");
  await palItem(page, /Billing/u).click();
  await page.locator(".preview-band .band-name", { hasText: "Billing" }).waitFor({ timeout: 2_000 });
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  // The next sheet still opens and closes, and gets its own entry.
  await page.locator(".ro-summary").click();
  await sheet(page).waitFor();
  assert.equal(await page.evaluate(() => history.state?.sheet), true, "a new sheet entry");
  await sheet(page).getByRole("button", { name: "Close" }).first().click();
  await sheetGone(page);
  await page.waitForTimeout(800);
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  await palField(page).fill("auth");
  await palItem(page, /Auth fix/u).click();
  await page.locator(".preview-band .band-name", { hasText: "Auth fix" }).waitFor({ timeout: 2_000 });
  // A back that was only slow, landing after the wait ended, steps back one entry inside Hub: never out, never stuck.
  await open(page, "/#/s/a");
  await page.locator(".readout").waitFor();
  await page.evaluate(() => { const back = history.back.bind(history); history.back = () => setTimeout(back, 1_000); });
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("bill");
  await palItem(page, /Billing/u).click();
  await page.locator(".preview-band .band-name", { hasText: "Billing" }).waitFor({ timeout: 2_000 });
  await page.waitForTimeout(1_500);
  assert.equal(new URL(page.url()).origin, base, "still in Hub");
  assert.match(new URL(page.url()).hash, /^#\/(?:s|preview)\/(a|b)$/u, "on a session preview or conversation");
  if (new URL(page.url()).hash.startsWith("#/preview/")) await page.getByRole("button", { name: "Conversation" }).click();
  await page.locator(".readout").waitFor();
  // Forward and Back still move: no entry does nothing.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  await page.keyboard.press("Escape");
  await sheetGone(page);
});

check("delete with a sheet opened while it runs: the sheet closes and the page returns to the list", async (page) => {
  reset([session("a", { title: "Auth fix", status: "running" }), session("b", { title: "Billing", status: "running" })]);
  await open(page);
  await page.getByText("Auth fix").click();
  await page.waitForURL(/#\/preview\/a$/u);
  assert.deepEqual(world.opens, []);
  await page.getByRole("button", { name: "Conversation" }).click();
  await page.waitForURL(/#\/s\/a$/u);
  world.hold = null;
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Delete…/u).click();
  await palette(page).getByRole("button", { name: "Delete", exact: true }).click();
  await sheetGone(page);
  await page.locator(".ro-summary").click();
  await sheet(page).waitFor();
  world.hold?.();
  world.hold = undefined;
  await page.waitForURL((url) => !url.hash.startsWith("#/s/a"));
  await page.waitForTimeout(800);
  assert.equal(new URL(page.url()).hash.startsWith("#/s/a"), false, "not left on the deleted session");
  assert.equal(await sheet(page).count(), 0);
  assert.equal(new URL(page.url()).origin, base);
});

check("phone dock: scroll clearance follows the header and answer bar after a resize at 200%", async (page) => {
  reset([{ ...READOUT(), status: "waiting", workflow: undefined, ...attention("question", "rq", "Choose") }, session("q", { status: "waiting", ...attention("ready", "r2", "Done") })]);
  world.pending.set("a", [POLICY]);
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
  await page.setViewportSize({ width: 610, height: 740 });
  await open(page, "/#/s/a");
  await page.locator(".dock-form .form-key").waitFor();
  await hubFonts(page);
  const heights = () => page.evaluate(() => [document.querySelector(".chat-band").offsetHeight, document.querySelector(".dock").offsetHeight]);
  const [header, dock] = await heights();
  await page.setViewportSize({ width: 340, height: 740 });
  // Give ResizeObserver one paint, not a detail poll that would redraw the header.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const resized = await heights();
  assert.ok(resized[0] > header && resized[1] > dock, "Next request and the answer bar each take a second line");
  assert.deepEqual(await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return [parseFloat(style.scrollPaddingTop), parseFloat(style.scrollPaddingBottom)];
  }), resized);
});

check("phone dock: with a form docked every action stays reachable at 360x740 and at 200% text", async (page) => {
  for (const big of [false, true]) {
    reset([session("ask", { title: "Logistics Prospect Search", status: "waiting", ...attention("question", "r1", "Three questions") }), session("q", { status: "waiting", ...attention("ready", "r2", "Two") })]);
    world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
    say("ask", "assistant", "Here is where I stand.");
    await page.setViewportSize({ width: 360, height: 740 });
    if (big) await page.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }); });
    await open(page, "/#/s/ask");
    await page.locator(".dock-form .form-key").waitFor();
    const reach = async (locator, what) => {
      await locator.scrollIntoViewIfNeeded();
      const hit = await locator.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const x = Math.min(innerWidth - 1, Math.max(0, box.left + Math.min(box.width / 2, 20)));
        const y = box.top + box.height / 2;
        const top = document.elementFromPoint(x, y);
        return { inView: box.bottom > 0 && box.top < innerHeight, mine: Boolean(top && (top === el || el.contains(top))) };
      });
      assert.ok(hit.inView && hit.mine, `${what} is reachable${big ? " at 200%" : ""}: ${JSON.stringify(hit)}`);
    };
    const form = page.locator(".transcript .qform");
    await reach(form.getByRole("radio").first(), "the first option");
    await reach(form.getByLabel("Type an answer"), "the typed answer");
    await reach(form.getByRole("button", { name: "Add a note" }), "Add a note");
    await reach(page.locator(".block").getByRole("button", { name: "Mark read" }), "Mark read");
    await reach(page.getByText("Here is where I stand."), "the last message");
    await reach(page.locator(".dock-form .form-key"), "the form's key");
    assert.ok((await boxOf(page.locator(".dock-form")))[1] <= 96, "at most two rows at 200%");
    await reach(sessionBar(page).getByRole("button", { name: "Reply instead" }), "Reply instead");
    await reach(phoneNext(page), "Next request");
    await reach(page.getByLabel("Back to inbox"), "Back to the list");
    await reach(page.locator(".ro-summary"), "the summary");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
    // And they work: the summary opens, Back returns to the list.
    await page.locator(".ro-summary").click();
    await sheet(page).locator(".card-body").waitFor();
    await page.keyboard.press("Escape");
    await sheetGone(page);
    await page.getByLabel("Back to inbox").click();
    await page.waitForURL((url) => !url.hash.startsWith("#/s/"));
  }
});

check("sheets and Back: a drag down on a grabber closes the sheet; a short drag or a drag in its body does not", async (page) => {
  reset([SUMMARY()]);
  await open(page, "/#/s/a");
  await page.locator(".ro-summary").click();
  const grabber = sheet(page).locator(".grabber");
  await grabber.waitFor();
  assert.equal(await grabber.evaluate((el) => getComputedStyle(el).touchAction), "none");
  // Short: it springs back.
  await touchDrag(page, await centerOf(grabber), 30);
  await page.waitForTimeout(400);
  assert.equal(await sheet(page).count(), 1, "a short drag keeps the sheet");
  assert.equal(await sheet(page).evaluate((el) => el.style.transform || "none"), "none", "it springs back");
  // From the body: the body scrolls, the sheet stays.
  await touchDrag(page, await centerOf(sheet(page).locator(".card-body")), 200);
  await page.waitForTimeout(400);
  assert.equal(await sheet(page).count(), 1, "a drag in the body keeps the sheet");
  // Long: it closes, and the entry is consumed.
  await touchDrag(page, await centerOf(grabber), 220);
  await sheetGone(page);
  await page.waitForTimeout(200);
  assert.equal(new URL(page.url()).hash, "#/s/a");
  // Every sheet with a grabber drags; the palette, a full screen, has none.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  assert.equal(await sheet(page).locator(".grabber").count(), 0);
  await palItem(page, /^Help/u).click();
  const helpGrab = sheet(page).locator(".grabber");
  await helpGrab.waitFor();
  await touchDrag(page, await centerOf(helpGrab), 220);
  await sheetGone(page);
});

check("chrome gives way: on a phone the readout and the dock's key rows hide while the reply box has focus", async (page) => {
  reset([session("a", { contextUsage: { tokens: 50_000, window: 200_000 } }), session("q", { status: "waiting", ...attention("ready", "r1", "One") })]);
  await open(page, "/#/s/a");
  await page.locator(".readout").waitFor();
  await phoneNext(page).waitFor();
  await reply(page).focus();
  await assertSoon(async () => assert.equal(await page.locator(".readout").isVisible(), false));
  assert.equal(await page.locator(".chat-band").evaluate((el) => getComputedStyle(el, "::after").borderBottomWidth), "1px", "the title keeps the hairline while typing");
  assert.equal(await phoneNext(page).isVisible(), false);
  await page.getByRole("button", { name: "Send" }).waitFor();
  await reply(page).evaluate((box) => box.blur());
  await page.locator(".readout").waitFor();
  await phoneNext(page).waitFor();
  // A keyboard reported by the visual viewport lifts the dock above it.
  await page.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, "height", { configurable: true, get: () => innerHeight - 300 }); vv.dispatchEvent(new Event("resize")); });
  await reply(page).focus();
  await assertSoon(async () => assert.ok(await page.locator(".dock .compose").evaluate((el) => innerHeight - el.getBoundingClientRect().bottom) >= 300, "the composer sits above the keyboard"));
  // From 760 the readout stays.
  await reply(page).evaluate((box) => box.blur());
  await page.setViewportSize({ width: TABLET, height: 900 });
  await reply(page).focus();
  await page.waitForTimeout(150);
  assert.equal(await page.locator(".readout").isVisible(), true);
});

// ---- list screenshots: `SHOTS=<dir> node scripts/web-check.mjs "list screenshots"` ----

/** The mockup's list: two questions, a working agent, a parent with a subagent, and a quiet one. */
const MOCK_LIST = () => {
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
  const minutes = (n) => Date.now() - n * 60_000;
  return [
    session("pick", { title: "Pick Format", group: "beta", status: "waiting", model, lastActivityAt: minutes(8), ...attention("question", "r-pick", "Which output format should the calc report use?") }),
    session("one", { title: "One Question", group: "beta", status: "waiting", model, lastActivityAt: minutes(8), ...attention("question", "r-one", "Which accent color?") }),
    session("slow", { title: "Slow Counter", group: "beta", status: "running", model, lastActivityAt: minutes(8),
      activity: { current: { tool: "bash", detail: "for i in $(seq 1 500); do echo tick $i; sleep 5; done", at: 1 } } }),
    session("notes", { title: "Project Notes", group: "beta", status: "waiting", model, lastActivityAt: minutes(4),
      workflow: { steps: [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 1, updatedAt: 1, lens: { doing: "Implementing", progress: { completed: 5, total: 8 } } } }),
    session("helper", { kind: "subagent", parentId: "notes", status: "running", agentName: "helper-notes", taskPreview: "Read README.md and calc.py, then summarize",
      workflow: { steps: [{ id: "review", short: "RV" }], activeIndex: 0, updatedAt: 1, lens: { doing: "review app.css against the spec" } }, piSessionId: undefined, interaction: undefined }),
    session("docs", { title: "Docs refresh", group: "alpha", status: "idle", model, lastActivityAt: minutes(31),
      workflow: { steps: [{ id: "commit", short: "CM" }], activeIndex: 0, updatedAt: 1, lens: { doing: "Archiving the plan" } } }),
  ];
};
const FORMAT = { toolCallId: "call-fmt", params: { questions: [
  { question: "Which output format should the calc report use?", header: "Format", options: [{ label: "Plain text", description: "simple lines" }, { label: "Markdown table", description: "a table per run" }, { label: "JSON", description: "machine readable" }] },
  { question: "Where should it go?", header: "Place", options: [{ label: "stdout", description: "" }, { label: "A file", description: "" }] },
] } };

/** The proposal's fleet: a three-question ask, three ready handoffs, one worker and quiet sessions. */
const REQUEST_FLEET = () => {
  const minutes = (n) => Date.now() - n * 60_000;
  const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "medium" };
  const ready = (id, title, group, at, text, recommendation) => session(id, { title, group, status: "waiting", model, lastActivityAt: minutes(at),
    context: { version: 1, updatedAt: 10, attention: { requestId: `r-${id}`, kind: "ready", text, ...(recommendation ? { recommendation } : {}) } } });
  return [
    ready("badge", "Orchestrator Count Badge", "pi-agent-hub", 2, "Hub and Rules are installed from the branch, merged with main. 2135 tests pass.", "Press q in the dashboard, run pi-hub, then /reload."),
    session("lps", { title: "Logistics Prospect Search", group: "plaza", status: "waiting", model, lastActivityAt: minutes(4), contextUsage: { tokens: 76_000, window: 200_000 },
      ...attention("question", "r-lps", "11 of 13 tickets are merged in draft PR #31; should the shipping-policy ticket (prospect-004) be built after its measurement came in under the go line?") }),
    ready("dqr", "Data Quality Review", "plaza", 4, "All 8 tickets are in PR 30. Two features stay off until you decide.", "Read the \"Rollout\" and \"Questions\" sections of PR 30"),
    ready("map", "Map Trail Mode", "homepage", 13 * 60, "All eight study fixes are built and tested in one PR."),
    session("fork", { title: "Fork · Terminal Parity", group: "pi-agent-hub", status: "running", model, lastActivityAt: minutes(0), activity: { current: { tool: "bash", detail: "mkdir -p /tmp/parity", at: 1 } } }),
    session("q1", { title: "Docs refresh", group: "homepage", lastActivityAt: minutes(60) }),
    session("q2", { title: "Old spike", group: "plaza", lastActivityAt: minutes(120) }),
  ];
};
const POLICY = { toolCallId: "call-policy", params: { questions: [
  { question: "11 of 13 tickets are merged in draft PR #31; should the shipping-policy ticket (prospect-004) be built after its measurement came in under the go line?", header: "004 Policy", options: [
    { label: "Stop, keep the measurement (Recommended)", description: "The go line was not met. Close the ticket with the measurement as its result." },
    { label: "Build for Shopify, VTEX and Magento only", description: "The three platforms that cleared the line." },
    { label: "Build for all platforms", description: "As first planned. Adds about two days." }] },
  { question: "Should the draft PR stay a draft until the policy ticket closes?", header: "Draft", options: [{ label: "Keep it a draft", description: "" }, { label: "Mark it ready", description: "" }] },
  { question: "Anything for the release notes?", header: "Notes", options: [{ label: "Nothing", description: "" }, { label: "Write a line", description: "" }] },
] } };

check("workspace: a long phone questionnaire opens at the question, not its last options", async (page) => {
  reset(REQUEST_FLEET());
  // Two tall pages: a short second page would scroll back to the top even if we lost the prompt.
  const [first, second, third] = POLICY.params.questions;
  const tall = { ...first, header: second.header, question: `${second.question}\n\n${first.question.repeat(5)}` };
  world.pending.set("lps", [{ ...POLICY, params: { questions: [first, tall, third] } }]);
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await page.getByRole("button", { name: "Answer Logistics Prospect Search" }).click();
  await page.locator(".dock-form .form-key").waitFor();
  await hubFonts(page);
  const visible = () => page.evaluate(() => {
    const title = document.querySelector(".block-head, .q-head").getBoundingClientRect();
    const prompt = document.querySelector(".q-head").getBoundingClientRect();
    return title.top >= document.querySelector("#app .band").getBoundingClientRect().bottom - 1 && prompt.bottom < document.querySelector(".dock").getBoundingClientRect().top;
  });
  assert.equal(await visible(), true);
  await page.locator(".qform").getByRole("radio").first().check();
  await scrollTo(page, 100);
  await page.locator(".dock-form .form-key").click();
  await page.getByText("Question 2 of 3 Draft").waitFor();
  assert.equal(await visible(), true, "an off-screen first choice must not pull the prompt behind the band");
  assert.ok(await page.evaluate(() => document.activeElement?.closest(".question") !== null), "focus stays in the question");
  await page.locator(".dock-form .q-back").click();
  assert.equal(await visible(), true);
  await page.locator("#app").getByRole("button", { name: "Conversation" }).click();
  await page.locator(".chat-band").waitFor();
  await page.locator(".dock-form .form-key").waitFor();
  assert.equal(await visible(), true, "the conversation also opens at the prompt");
  // Returning to the end by hand must not make every change in dock height restart the question.
  await scrollTo(page, 100_000);
  await page.getByRole("button", { name: "Reply instead" }).click();
  await reply(page).waitFor();
  assert.ok(await fromEnd(page) <= 2, "the reader stays at the end when switching to reply");
  for (const viewport of [{ width: 360, height: 740 }, VIEWPORT]) {
    await page.setViewportSize(viewport);
    await page.reload();
    await page.locator(".dock-form .form-key").waitFor();
    await hubFonts(page);
    assert.equal(await visible(), true, `a direct link also starts at the prompt at ${viewport.width}`);
  }
});

check("workspace: Answer keeps the prompt visible above off-screen preview choices", async (page) => {
  reset(REQUEST_FLEET());
  const [first] = POLICY.params.questions;
  const tall = { ...first, question: first.question.repeat(6) };
  world.pending.set("lps", [{ ...POLICY, params: { questions: [tall] } }]);
  await open(page);
  await page.getByRole("button", { name: "Answer Logistics Prospect Search" }).click();
  const title = page.locator(".preview-body .q-head");
  await title.waitFor();
  await hubFonts(page);
  const band = await page.locator(".preview-band").boundingBox();
  assert.ok((await title.boundingBox()).y >= band.y + band.height - 1, "Answer starts at the prompt");
  assert.ok(await title.evaluate((node) => node === document.activeElement), "focus is in view");
  assert.deepEqual(world.opens, []);
});

check("workspace: paging a scrolled split pane shows the next prompt before its choices", async (page) => {
  reset(REQUEST_FLEET());
  const [first] = POLICY.params.questions;
  const tall = { ...first, question: first.question.repeat(6) };
  world.pending.set("lps", [{ ...POLICY, params: { questions: [tall, { ...tall, header: "Second" }] } }]);
  await page.setViewportSize({ width: 1100, height: 560 });
  await open(page);
  const form = page.locator(".preview-body .qform");
  await form.getByRole("button", { name: "Next question" }).click();
  await form.getByText("Question 2 of 2 Second").waitFor();
  const band = await page.locator(".preview-band").boundingBox();
  assert.ok((await form.locator(".q-head").boundingBox()).y >= band.y + band.height - 1, "the next prompt is visible");
});

check("workspace: a live question replaces its transcript item and shows the prompt", async (page) => {
  reset([session("lps", { status: "running" })]);
  say("lps", "user", "Go ahead.");
  await page.setViewportSize({ width: 360, height: 740 });
  await openChat(page, "lps");
  change(() => {
    world.sessions = REQUEST_FLEET();
    world.pending.set("lps", [POLICY]);
    world.branches.get("lps").push({ type: "message", id: "ask", message: { role: "assistant", content: [
      { type: "toolCall", id: POLICY.toolCallId, name: "ask_user_question", arguments: POLICY.params }] } });
  });
  await page.locator(".dock-form .form-key").waitFor();
  const prompt = await page.locator(".q-head").boundingBox();
  const band = await page.locator(".chat-band").boundingBox();
  assert.ok(prompt.y >= band.y + band.height - 1, "the newly arrived prompt is not behind the band");
});

check("request screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const shots = [
    // The list with requests, and the right pane's request at 1440.
    ["list", "/", async (p, wide) => { await p.locator(".answer-key").first().waitFor(); if (wide) await p.locator("#app .qform").waitFor(); }],
    // The paged form on its last question.
    ["form-last", "/#/s/lps", async (p) => {
      const form = p.locator("#app .qform");
      // Next is in the phone dock or inline on a wide screen.
      const next = p.locator("#app").getByRole("button", { name: "Next question" });
      await form.getByRole("radio").first().check();
      await next.click();
      await form.getByRole("radio").first().check();
      await next.click();
      await form.getByText("Question 3 of 3").waitFor();
    }],
    // A ready request in the right pane (1440) or its session (390).
    ["ready", "/", async (p, wide) => {
      change(() => { world.sessions = world.sessions.filter((row) => row.id !== "lps"); });
      if (!wide) await p.goto(`${base}/#/preview/badge`);
      await p.locator("#app .conversation-key").waitFor();
      await p.locator("#app .read-key").waitFor();
    }],
  ];
  for (const [name, path, show] of shots) for (const scheme of ["light", "dark"]) for (const [vp, n] of [[VIEWPORT, 390], [{ width: 1440, height: 900 }, 1440]]) {
    reset(REQUEST_FLEET());
    world.pending.set("lps", [POLICY]);
    await shoot(page, { viewport: vp, colorScheme: scheme, hasTouch: n === 390, deviceScaleFactor: 1 }, path, (p) => show(p, n === 1440), `request-${name}-${n}-${scheme}.png`);
  }
});

// `SHOTS=<dir> node scripts/web-check.mjs "phone screenshots"`: the phone flow at 360 and 390 in both schemes.
check("phone screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const shots = [
    ["list", "/", async (p) => { await p.locator(".list-dock .next-key").waitFor(); }],
    ["session", "/#/s/badge", async (p) => { await reply(p).waitFor(); }],
    ["focused", "/#/s/badge", async (p) => { await reply(p).focus(); await p.locator(".readout").waitFor({ state: "hidden" }); }, 480],
    ["form-first", "/#/s/lps", async (p) => { await p.locator(".dock-form .form-key").waitFor(); }],
    ["form-last", "/#/s/lps", async (p) => {
      for (let i = 0; i < 2; i += 1) { await p.locator(".qform").getByRole("radio").first().check(); await p.locator(".dock-form").getByRole("button", { name: "Next question" }).click(); }
      await p.locator(".qform").getByRole("radio").first().check();
      await p.locator(".dock-form").getByRole("button", { name: "Send answers" }).waitFor();
    }],
    ["summary", "/#/s/badge", async (p) => { await p.locator(".ro-summary").click(); await p.locator("dialog[open] .grabber").waitFor(); await p.waitForTimeout(300); }],
    ["failed", "/#/s/badge", async (p) => { world.detailStatus = 502; await p.locator(".read-state").waitFor(); }],
  ];
  for (const [name, path, show, height] of shots) for (const scheme of ["light", "dark"]) for (const width of [360, 390]) {
    reset(REQUEST_FLEET());
    world.pending.set("lps", [POLICY]);
    await shoot(page, { viewport: { width, height: height ?? (width === 360 ? 740 : 844) }, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 1 }, path, show, `phone-${name}-${width}-${scheme}.png`);
  }
});

check("list screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    for (const [name, viewport, path] of [["list-390", VIEWPORT, "/"], ["list-1180", WIDE, "/#/s/notes"]]) {
      reset(MOCK_LIST());
      world.pending.set("pick", [FORMAT]);
      world.pending.set("one", [{ toolCallId: "call-one", params: { questions: [{ question: "Which accent color?", header: "Accent", options: [{ label: "Teal", description: "" }, { label: "Amber", description: "" }] }] } }]);
      await inScheme(page, scheme, async (themed) => {
        await open(themed, path);
        await themed.locator(".answer-key").first().waitFor();
        await themed.locator(".disclose").first().click();
        await themed.locator(".micro").first().waitFor();
        await themed.waitForTimeout(200);
        await themed.screenshot({ path: join(process.env.SHOTS, `${name}-${scheme}.png`) });
      }, viewport);
    }
  }
});

// ---- step nodes screenshots: `SHOTS=<dir> node scripts/web-check.mjs "step nodes screenshots"` ----

/** One session in each workflow step, as Rules publishes its lens, plus a request, a long plan and a chat without a workflow. */
const STEP_FLEET = () => {
  const steps = [["plan-md", "PL", "Plan"], ["execute", "EX", "Execute"], ["review", "RV", "Review"], ["reflect", "RF", "Reflect"], ["commit", "CM", "Commit"]].map(([id, short, label]) => ({ id, short, label }));
  const node = (label, state, completed, total) => ({ label, state, ...(total === undefined ? {} : { progress: { completed, total } }) });
  const gate = (label, state, completed, total) => ({ ...node(label, state, completed, total), gate: true });
  const items = (...rows) => rows.map(([state, text]) => ({ state, text }));
  const at = (id, title, activeIndex, lens, extra = {}) => session(id, { title, group: "hub", status: "running", lastActivityAt: Date.now() - 60_000,
    activity: { current: { tool: "edit", detail: "src/tui/layout.ts", at: Date.now() }, recent: [{ tool: "read", detail: "src/tui/render-model.ts", at: Date.now() - 60_000 }, { tool: "bash", detail: "npm run typecheck", at: Date.now() - 120_000 }] },
    workflow: { steps, activeIndex, updatedAt: 1, lens }, ...extra });
  const phases = (active, count) => [["Types", 4], ["Producer", 6], ["Render", 7], ["Docs", 4]].map(([label, total], index) => node(label, index < active ? "done" : index === active ? "active" : "pending", index < active ? total : index === active ? count : 0, total));
  return [
    at("plan", "Web inbox filters", 0, { doing: "critic pass 2", pass: 2, stages: [node("inspect", "done"), node("scope", "done"), node("write", "done"), node("critic", "active"), gate("confirm", "pending")],
      list: { label: "DRAFT", head: "3 phases · 10 tasks · 5 criteria", items: items(["done", "plan written"], ["done", "3 answered"], ["active", "critic pass 2"]), before: 0, after: 0 } }),
    at("execute", "Step nodes on card", 1, { doing: "Fit the stepper into the 50-cell roster row", stages: [...phases(2, 3), gate("accept", "pending", 0, 5)], progress: { completed: 13, total: 21, unit: "tasks" },
      list: { label: "TASKS", items: items(["done", "Draw node glyphs from lens stages"], ["done", "Show the count on the active node"], ["done", "Wrap the stepper at card width"], ["active", "Fit the stepper into the 50-cell roster row"],
        ["pending", "Collapse done nodes below 80 columns"], ["pending", "Update layout tests"], ["pending", "Verify: npm test"]), before: 0, after: 0, progress: { completed: 3, total: 7 } } }),
    at("gate", "Quota strip fit", 1, { doing: "Chips keep their hit ranges at 80 columns", stages: [...phases(4, 0), gate("accept", "active", 3, 5)], progress: { completed: 21, total: 21, unit: "tasks" },
      list: { label: "ACCEPT", items: items(["done", "Quotas fit after the tier chips"], ["done", "No chip moves when a quota appears"], ["done", "NO_COLOR output keeps the same text"], ["active", "Chips keep their hit ranges at 80 columns"], ["pending", "Usage opens from every quota click"]),
        before: 0, after: 0, progress: { completed: 3, total: 5 } } }),
    at("many", "Thirty one phases", 1, { doing: "Task of phase thirteen", progress: { completed: 63, total: 157, unit: "tasks" },
      stages: [...Array.from({ length: 31 }, (_, index) => node(`Phase number ${index + 1}`, index < 12 ? "done" : index === 12 ? "active" : "pending", index === 12 ? 3 : index < 12 ? 5 : 0, index === 12 ? 7 : 5)), gate("accept", "pending", 0, 5)] }),
    at("review", "Roster windowing fix", 2, { doing: "Stale stepper after a plan edit", pass: 2, stages: [node("review", "done"), node("fix", "active", 2, 4), gate("accept", "pending", 5, 5)],
      list: { label: "FOUND", head: "1 deferred", items: items(["done", "Missing NO_COLOR guard"], ["skipped", "Rename a helper"], ["active", "Stale stepper after a plan edit"], ["attention", "Gate count hidden below 80 columns"]), before: 0, after: 0, progress: { completed: 2, total: 4 } } }),
    at("reflect", "Docs refresh", 3, { doing: "AGENTS.md: replace the stage wording", stages: [node("review", "done"), node("update", "active", 1, 3)],
      list: { label: "CANDS", items: items(["done", "STRUCTURE.md: node shape"], ["active", "AGENTS.md: replace the stage wording"], ["pending", "plan-md skill: short phase titles"]), before: 0, after: 0, progress: { completed: 1, total: 3 } } }),
    at("commit", "Worktree finish prompt", 4, { doing: "Committing changes", stages: [node("archive", "done"), node("commit", "active"), node("push", "pending")],
      list: { label: "CLOSE", head: "1 commit", items: items(["done", "Plan archived"], ["done", "rules a1b2c3d Publish plan phases as lens nodes"]), before: 0, after: 0 } }),
    at("ask", "Release decision", 1, { doing: "Waiting", stages: [...phases(1, 2), gate("accept", "pending", 0, 5)] }, { status: "waiting", ...attention("question", "r-ask", "Approve the package rollout?") }),
    session("open", { title: "Card Summary Idea", group: "hub", status: "idle", lastActivityAt: Date.now() - 120_000,
      context: { version: 1, updatedAt: 10, progress: { goal: "Assess card summaries", updatedAt: 10 } } }),
  ];
};

check("step nodes: every workflow step's row and summary fit at 390 and 1180 without clipping a node", async (page) => {
  for (const viewport of [VIEWPORT, WIDE]) {
    reset(STEP_FLEET());
    await page.setViewportSize(viewport);
    await open(page);
    await page.locator(".row", { hasText: "Thirty one phases" }).locator(".step-nodes").waitFor();
    const rows = await page.locator(".row .status-line:has(.step-nodes)").evaluateAll((lines) => lines.map((line) => {
      const nodes = line.querySelector(".step-nodes");
      const edge = nodes.getBoundingClientRect().right;
      return { label: line.querySelector(".step-name").textContent, text: [...nodes.querySelectorAll(".sp-node")].map((node) => node.textContent).join(" "),
        cut: [...nodes.querySelectorAll(".sp-node")].some((node) => node.getBoundingClientRect().right > edge + 0.5), tall: line.getBoundingClientRect().height > 30 };
    }));
    // The rows were active within the same millisecond or two, so their order among themselves is not fixed.
    assert.deepEqual(rows.map((row) => `${row.label} ${row.text}`).sort(), [
      `Plan ${nerd.ready}${nerd.ready}${nerd.ready} ${nerd.activeStep} critic pass 2 ◇`,
      `Execute ${nerd.ready}${nerd.ready} ${nerd.activeStep} Render 3/7 · ◇ 0/5`,
      `Execute ${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready} ◈ accept 3/5`,
      `Execute ${nerd.ready}12 ${nerd.activeStep} Phase n… 3/7 ·18 ◇ 0/5`,
      `Review ${nerd.ready} ${nerd.activeStep} fix 2/4 pass 2 ◇ 5/5`,
      `Reflect ${nerd.ready} ${nerd.activeStep} update 1/3`,
      `Commit ${nerd.ready} ${nerd.activeStep} commit ·`,
    ].sort(), `rows at ${viewport.width}`);
    for (const row of rows) assert.deepEqual([row.cut, row.tall], [false, false], `${row.label} ${row.text} at ${viewport.width}`);
    // A request takes the line, so that row names its step in the title again.
    const asking = page.locator(".row", { hasText: "Release decision" });
    assert.equal(await asking.locator(".step-nodes").count(), 0);
    if (viewport.width > 600) assert.equal(await asking.locator(".head .step").textContent(), "Execute");
    // Resting keeps one identity line. The goal stays in the preview.
    await page.getByRole("button", { name: /Resting/u }).click();
    const open_ = page.locator(".row", { hasText: "Card Summary Idea" });
    assert.equal(await open_.locator(".status-line, .step-nodes").count(), 0);
    await open_.locator(".row-main").click();
    await page.locator(".card-context").filter({ hasText: "Assess card summaries" }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `no sideways scroll at ${viewport.width}`);
  }
  // The summary: every node whole, wrapping between nodes, values in one column.
  for (const [id, label, first] of [["plan", "Plan", `${nerd.ready} inspect`], ["execute", "Execute", `${nerd.ready} Types`], ["gate", "Execute", `${nerd.ready} Types`], ["many", "Execute", `${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}${nerd.ready}`], ["review", "Review", `${nerd.ready} review`], ["reflect", "Reflect", `${nerd.ready} review`], ["commit", "Commit", `${nerd.ready} archive`]]) {
    await page.setViewportSize(VIEWPORT);
    await open(page, `/#/s/${id}`);
    await page.locator(".ro-summary").click();
    const sheet = card(page);
    const field = sheet.locator(".card-field", { has: page.locator(".step-name") });
    await field.waitFor();
    assert.equal(await field.locator(".card-label").textContent(), label, id);
    const fit = await field.evaluate((el) => {
      const nodes = [...el.querySelectorAll(".sp-node")];
      const edge = el.querySelector(".card-value").getBoundingClientRect().right;
      return { first: nodes[0].textContent, cut: nodes.some((node) => node.getBoundingClientRect().right > edge + 0.5), labelCut: el.querySelector(".card-label").scrollWidth > el.querySelector(".card-label").clientWidth };
    });
    assert.deepEqual(fit, { first, cut: false, labelCut: false }, id);
    const columns = await sheet.locator(".card-field > .card-label").evaluateAll((labels) => [...new Set(labels.map((item) => Math.round(item.nextElementSibling.getBoundingClientRect().left)))]);
    assert.equal(columns.length, 1, `one value column for ${id}: ${columns}`);
    await page.keyboard.press("Escape");
  }
});

check("step nodes: a board card shows its nodes from the card's edge, wrapped, never clipped", async (page) => {
  reset(STEP_FLEET());
  for (const width of [1200, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/board");
    const cards = page.locator(".board .row:has(.step-nodes)");
    await cards.first().waitFor();
    const fit = await cards.evaluateAll((rows) => rows.map((row) => {
      const nodes = row.querySelector(".step-nodes");
      const box = nodes.getBoundingClientRect();
      const title = row.querySelector(".title").getBoundingClientRect();
      return { labels: row.querySelectorAll(".state-word").length, text: [...nodes.querySelectorAll(".sp-node")].map((node) => node.textContent).join(" "),
        cut: [...nodes.querySelectorAll(".sp-node")].some((node) => node.getBoundingClientRect().right > box.right + 0.5 || node.getBoundingClientRect().bottom > box.bottom + 0.5),
        indent: Math.round(box.left - title.left) };
    }));
    // The lane names the step, so a card has no step name or word: its nodes start under its title.
    for (const row of fit) assert.deepEqual([row.labels, row.cut, row.indent], [0, false, 0], `${row.text} at ${width}`);
    // The board's full form, as the dashboard's board card draws it: labels kept where they fit.
    assert.ok(fit.some((row) => row.text === `${nerd.ready}12 ${nerd.activeStep} Phase number 13 3/7 ·18 ◇ 0/5`), JSON.stringify(fit.map((row) => row.text)));
    assert.ok(fit.some((row) => row.text === `${nerd.ready} review ${nerd.activeStep} fix 2/4 pass 2 ◇ accept 5/5`), JSON.stringify(fit.map((row) => row.text)));
    // A step's lane names it. OTHER ACTIVE names none, so a card there leads its nodes with its own step's name.
    assert.equal(await page.locator(".board .lane", { hasText: "EX" }).first().locator(".step-name").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `no sideways scroll at ${width}`);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `steps-board-${width}.png`) });
  }
});

check("step nodes: an orchestrator's run leads its row and its summary shows every ticket id, never clipped", async (page) => {
  const lens = ORCHESTRATION_RUN_ENTRY.lens;
  // A dense run keeps its gate in the narrowest row: a 340px phone and the 900px sidebar.
  const dense = { run: { label: "RUN", nodes: [...Array.from({ length: 22 }, (_, index) => ({ label: String(index + 1).padStart(3, "0"), state: "active" })),
    { label: "023", state: "attention" }, { label: "024", state: "pending" }, { label: "PR #41", state: "pending", gate: true }] } };
  for (const width of [340, 900]) {
    // Enough rows to scroll, so a classic scrollbar takes its width too.
    reset([session("dense", { title: "Dense run", group: "web", status: "running", lens: dense }), ...Array.from({ length: 30 }, (_, index) => session(`q${index}`, { title: `Quiet ${index}`, group: "web", status: "running" }))]);
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    const nodes = page.locator(".row", { hasText: "Dense run" }).locator(".step-nodes");
    await nodes.waitFor();
    const cut = await nodes.evaluate((el) => [...el.querySelectorAll(".sp-node")].some((node) => node.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5));
    assert.equal(cut, false, `dense run at ${width}`);
    assert.deepEqual(await nodes.locator(".sp-node").allTextContents(), [`${nerd.activeStep}22`, "!", "·", "◇"]);
  }
  for (const viewport of [VIEWPORT, WIDE]) {
    reset([session("run", { title: "Web parity epic", group: "web", status: "running", lastActivityAt: Date.now() - 60_000, lens })]);
    await page.setViewportSize(viewport);
    await open(page);
    const row = page.locator(".row", { hasText: "Web parity epic" });
    await row.locator(".step-nodes").waitFor();
    assert.equal(await row.locator(".status-line .step-name").textContent(), "RUN");
    assert.deepEqual(await row.locator(".sp-node").allTextContents(), [`${nerd.ready}${nerd.ready}`, `${nerd.activeStep} 003`, `${nerd.activeStep} 004`, "! 005", "·", "◇"]);
    const fit = await row.locator(".step-nodes").evaluate((nodes) => ({ cut: [...nodes.querySelectorAll(".sp-node")].some((node) => node.getBoundingClientRect().right > nodes.getBoundingClientRect().right + 0.5),
      lines: new Set([...nodes.querySelectorAll(".sp-node")].map((node) => Math.round(node.getBoundingClientRect().top))).size }));
    assert.deepEqual(fit, { cut: false, lines: 1 }, `row at ${viewport.width}`);
    await open(page, "/#/s/run");
    // A phone opens the summary as a sheet, a wider page as a drop-down.
    await page.locator(".ro-summary").click();
    const sheet = viewport.width < TABLET ? card(page) : host(page);
    const field = sheet.locator(".card-field", { has: page.locator(".step-name") });
    await field.waitFor();
    assert.equal(await field.locator(".card-label").textContent(), "RUN");
    assert.deepEqual(await field.locator(".sp-node").allTextContents(), [`${nerd.ready} 001`, `${nerd.ready} 002`, `${nerd.activeStep} 003 EX`, `${nerd.activeStep} 004 RV`, "! 005", "· 006", "◇ PR #41"]);
    const cut = await field.evaluate((el) => {
      const edge = el.querySelector(".card-value").getBoundingClientRect().right;
      return [...el.querySelectorAll(".sp-node")].some((node) => node.getBoundingClientRect().right > edge + 0.5);
    });
    assert.equal(cut, false, `summary at ${viewport.width}`);
    // WHERE keeps no summary text: the nodes say it.
    const where = await sheet.locator(".card-field", { hasText: "Where" }).textContent();
    // A lens-only run has no rail: WHERE names only the place.
    assert.match(where, /^Where\s*tmp$/u);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `run-${viewport.width}.png`) });
    await page.keyboard.press("Escape");
  }
});

check("a board card shows its ticket line, the full stepper with the meter, count and unit, and a run keeps its label in a step lane", async (page) => {
  const stages = [{ label: "Types", state: "done" }, { label: "Render", state: "active", progress: { completed: 3, total: 7 } }, { label: "Docs", state: "pending" }];
  const run = { label: "RUN", nodes: [{ label: "001", state: "done" }, { label: "002", state: "active" }, { label: "003", state: "pending" }] };
  reset([
    session("full", { title: "Board card", group: "hub", status: "running", context: { version: 1, updatedAt: 10, ticket: { id: "web-012", subtitle: "Board and summary" } },
      workflow: { ...FLOW(1), lens: { stages, progress: { completed: 3, total: 8, unit: "tasks" } } } }),
    session("run", { title: "Run card", group: "hub", status: "running", workflow: { ...FLOW(1), lens: { run } } }),
    // Its ticket copy is the row's TASK: the board names it once, on the ticket line.
    session("task", { title: "Task card", group: "hub", context: { version: 1, updatedAt: 10, ticket: { id: "web-013", subtitle: "Only the task" } }, workflow: FLOW(0) }),
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/#/board");
  const card = (title) => page.locator(".board .row", { has: page.locator(".title", { hasText: title }) });
  await card("Board card").locator(".step-nodes").waitFor();
  // Columns name the step in full.
  assert.deepEqual(await laneHeads(page), ["Plan 1", "Execute 2", "Review 0"]);
  const full = card("Board card");
  assert.equal(await full.locator(".ticket-line").textContent(), "web-012 · Board and summary");
  assert.deepEqual(await full.locator(".sp-node").allTextContents(), [`${nerd.ready} Types`, `${nerd.activeStep} Render 3/7`, "· Docs"]);
  assert.equal(await full.locator(".row-tasks .count").textContent(), "3/8 tasks");
  assert.equal(await full.locator(".row-tasks").isVisible(), true);
  // A run in a step lane names itself before its nodes.
  assert.equal(await card("Run card").locator(".step-name.inline").textContent(), "RUN");
  // A live tool call does not replace the producer's recap on a board card.
  change(() => { world.sessions = [...world.sessions, session("live", { title: "Live recap", group: "hub", status: "running", activity: { current: { tool: "read", detail: "README.md", at: Date.now() } },
    workflow: { ...FLOW(0), activity: { id: "wr", label: "Writing plan" }, lens: { progress: { completed: 1, total: 4, unit: "tasks" } } } })]; });
  await assertSoon(async () => assert.equal(await card("Live recap").locator(".recap").textContent(), "Writing plan"));
  const task = card("Task card");
  assert.equal(await task.locator(".ticket-line").textContent(), "web-013 · Only the task");
  assert.equal(await task.locator(".status-line").count(), 0);
  // Stacked lanes name the step in full when it fits; the short keeps the name for assistive tech and the pointer.
  await page.setViewportSize({ width: 900, height: 900 });
  await assertSoon(async () => assert.deepEqual(await laneHeads(page), ["Plan 2", "Execute 2", "Review 0"]));
  assert.equal(await page.locator(".board .lane-name").nth(1).getAttribute("title"), "Execute");
  assert.equal(await page.locator(".board .lane-name").nth(1).getAttribute("aria-label"), "Execute");
  // Many columns: the meter wraps under the nodes with its unit rather than squeezing them or dropping.
  const many = Array.from({ length: 10 }, (_, index) => ({ id: `s${index}`, short: `S${index}`, label: `Step ${index}` }));
  change(() => { world.sessions = world.sessions.map((row) => row.workflow ? { ...row, workflow: { ...row.workflow, steps: many } } : row); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await assertSoon(async () => assert.equal(await page.locator(".board .lane").count(), 10));
  const narrow = await full.locator(".status-line").evaluate((line) => ({ value: line.querySelector(".row-value").getBoundingClientRect().width, tasks: getComputedStyle(line.querySelector(".row-tasks")).display, unit: getComputedStyle(line.querySelector(".unit")).display }));
  assert.ok(narrow.value >= 60, `nodes keep their width: ${narrow.value}`);
  assert.ok(narrow.tasks !== "none" && narrow.unit !== "none", JSON.stringify(narrow));
  // Twelve lanes at 1200, seven occupied: columns wrap to a second row, and no card spills or scrolls sideways.
  const twelve = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, short: `T${index}`, label: `Step ${index}` }));
  // Five lanes stay empty: their headings keep a readable width too.
  change(() => { world.sessions = twelve.slice(0, 7).map((_, index) => session(`t${index}`, { title: `Card ${index}`, status: "running", workflow: { steps: twelve, activeIndex: index, updatedAt: 1, lens: { stages, progress: { completed: 3, total: 8, unit: "tasks" } } } })); });
  await page.setViewportSize({ width: 1200, height: 900 });
  await assertSoon(async () => assert.equal(await page.locator(".board .row").count(), 7));
  const spill = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth, rows: Math.max(...[...document.querySelectorAll(".board .row")].map((row) => row.scrollWidth - row.clientWidth)),
    tops: new Set([...document.querySelectorAll(".board .lane")].map((lane) => Math.round(lane.getBoundingClientRect().top))).size }));
  assert.deepEqual([spill.page, spill.rows], [0, 0]);
  const empty = await page.locator(".board .lane.empty-lane").evaluateAll((all) => Math.min(...all.map((lane) => lane.getBoundingClientRect().width)));
  assert.ok(empty >= 90, `empty lane width ${empty}`);
  assert.ok(spill.tops > 1, "columns wrap");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
});

check("the summary keeps the goal and live tool, ignores legacy notes, says Thinking…, shows the whole fault and names the idle age", async (page) => {
  const progress = { goal: "Review the card", done: "Read the renderer", next: "Compare the fields", updatedAt: 10 };
  const long = `pi exited: ${"stack frame ".repeat(40)}end of trace`;
  reset([
    session("live", { title: "Live card", status: "running", context: { version: 1, updatedAt: 10, progress }, activity: { current: { tool: "read", detail: "a.ts", at: Date.now() } } }),
    session("think", { title: "Thinking", status: "running" }),
    session("err", { title: "Broken", status: "error", error: long }),
    session("quiet", { title: "Quiet", status: "idle", lastActivityAt: Date.now() - 3 * 3_600_000 }),
  ]);
  const summary = async (id) => {
    await open(page, `/#/s/${id}`);
    await page.locator(".ro-summary").click();
    await card(page).locator(".card-body").waitFor();
  };
  await summary("live");
  const body = card(page).locator(".card-body");
  await body.getByText(progress.goal).waitFor();
  await body.getByText("read a.ts").waitFor();
  assert.doesNotMatch(await body.innerText(), /Read the renderer|Compare the fields/);
  await page.keyboard.press("Escape");
  await summary("think");
  assert.equal(await card(page).locator(".card-field", { hasText: "Now" }).locator(".card-value").textContent(), "Thinking…");
  await page.keyboard.press("Escape");
  await summary("quiet");
  assert.equal(await card(page).locator(".notice").textContent(), "Idle 3h · nothing reported yet");
  await page.keyboard.press("Escape");
  await open(page, "/#/s/err");
  const fault = page.locator(".block.fault .pre");
  await fault.waitFor();
  assert.equal(await fault.textContent(), long);
});

check("tier and repo headings show hidden child requests; SUB hides over open micro rows; an error row has no task meter", async (page) => {
  const kid = (id, parentId, extra = {}) => session(id, { kind: "subagent", parentId, status: "running", agentName: `kid-${id}`, taskPreview: "map checks", piSessionId: undefined, interaction: undefined, ...extra });
  reset([
    session("p1", { title: "Parent one", status: "running", cwd: "/src/hub" }),
    kid("k1", "p1"),
    kid("k2", "p1", { status: "waiting", ...attention("blocked", "rk2", "Which CDN?") }),
    session("p2", { title: "Parent two", status: "running", cwd: "/src/web" }),
    kid("k3", "p2", { status: "waiting", ...attention("question", "rk3", "Deep?") }),
    session("p3", { title: "Parent three", status: "running", cwd: "/src/hub" }),
    kid("k4", "p3"),
    session("bad", { title: "Broken", status: "error", error: "boom", cwd: "/src/web", lens: { progress: { completed: 2, total: 5 } } }),
  ]);
  await open(page);
  const active = page.locator('.tier-head[data-tier="active"]');
  await active.waitFor();
  assert.equal(await active.locator(".request").textContent(), "?2 helper");
  // The parent's line names its running subagent while folded, and leaves it to the micro rows once open.
  const p1 = rowOf(page, "Parent one");
  assert.deepEqual(await stateOf(p1), { word: "Helper", value: "kid-k1 map checks" });
  await page.getByRole("button", { name: "Parent one: helpers" }).click();
  await microsOf(page, "Parent one").first().waitFor();
  // The line falls to what the row shows without a SUB: a working parent is thinking.
  assert.deepEqual(await stateOf(p1), { word: undefined, value: "Thinking" });
  // The open child's request shows on its micro row, so the heading counts only the hidden one.
  assert.equal(await active.locator(".request").textContent(), "?1 helper");
  // Folded, the tier shows no micro rows: every child request is hidden again.
  await active.click();
  await assertSoon(async () => assert.equal(await active.locator(".request").textContent(), "?2 helper"));
  await active.click();
  // A parent whose children ask nothing still drops SUB when unfolded, and gets it back when folded.
  const p3 = rowOf(page, "Parent three");
  assert.equal((await stateOf(p3)).word, "Helper");
  await page.getByRole("button", { name: "Parent three: helpers" }).click();
  await microsOf(page, "Parent three").first().waitFor();
  await assertSoon(async () => assert.deepEqual(await stateOf(p3), { word: undefined, value: "Thinking" }));
  await page.getByRole("button", { name: "Parent three: helpers" }).click();
  await assertSoon(async () => assert.equal((await stateOf(p3)).word, "Helper"));
  const bad = rowOf(page, "Broken");
  assert.deepEqual(await stateOf(bad), { word: "Error", value: "boom" });
  assert.equal(await bad.locator(".row-tasks").count(), 0);
  // Repo headings use the dashboard's words.
  await page.keyboard.press("v");
  await page.locator(".repo-head").first().waitFor();
  assert.deepEqual(await page.locator(".repo-head").evaluateAll((all) => all.map((head) => head.textContent.replace(/\s+/gu, " ").trim())), ["hub 2", "web 2 · ?1 helper"]);
  // A long repo name gives way before the counts; nothing scrolls sideways at 340.
  change(() => { world.sessions = world.sessions.map((row) => row.cwd === "/src/web" ? { ...row, cwd: "/src/a-very-long-repository-name-for-phones", ...(row.id === "p2" ? attention("question", "rp2", "Ship?") : {}), status: row.id === "p2" ? "waiting" : row.status } : row); });
  await page.setViewportSize({ width: 340, height: 800 });
  const longHead = page.locator(".repo-head", { hasText: "a-very-long" });
  await assertSoon(async () => assert.match(await longHead.textContent(), /needs you/u));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "no sideways scroll at 340");
  const box = await longHead.evaluate((head) => ({ over: head.scrollWidth - head.clientWidth, height: head.getBoundingClientRect().height }));
  assert.equal(box.over, 0);
  assert.ok(box.height >= 44, `heading height ${box.height}`);
});

check("a folded ACTIVE or QUIET heading counts its unread sessions after its hidden child requests", async (page) => {
  const kid = (id, parentId, extra = {}) => session(id, { kind: "subagent", parentId, status: "running", agentName: `kid-${id}`, piSessionId: undefined, interaction: undefined, ...extra });
  reset([
    // QUIET: one turn ended unread, one idle and read.
    session("q1", { title: "Quiet unread", status: "waiting" }),
    session("q2", { title: "Quiet read", status: "idle" }),
    // ACTIVE: an unread parent kept active by its running child, and a running parent.
    session("a1", { title: "Active unread", status: "waiting" }),
    kid("ak", "a1"),
    kid("ak2", "a1"),
    session("a2", { title: "Active running", status: "running" }),
    session("n1", { title: "Needs me", status: "waiting", ...attention("question", "rn1", "Ship?") }),
  ]);
  await open(page);
  const text = (locator) => locator.evaluate((head) => head.textContent.replace(/\s+/gu, " ").trim());
  const quiet = page.locator('.tier-head[data-tier="quiet"]');
  const active = page.locator('.tier-head[data-tier="active"]');
  const needs = page.locator('.tier-head[data-tier="needs-you"]');
  await quiet.waitFor();
  // QUIET starts folded and names its unread session; ACTIVE is open, so its rows say it.
  assert.match(await text(quiet), new RegExp(`^Resting ?2 · ${nerd.waiting} 1 unread`, "u"));
  assert.equal(await quiet.locator(".tier-count.request").textContent(), `${nerd.waiting} 1 unread`);
  assert.doesNotMatch(await text(active), /unread/u);
  assert.doesNotMatch(await text(needs), /unread/u);
  // Folded ACTIVE shows it too, after its hidden child requests.
  await active.click();
  await assertSoon(async () => assert.match(await text(active), new RegExp(`^Working ?2 · ${nerd.waiting} 1 unread`, "u")));
  change(() => { world.sessions = world.sessions.map((row) => row.id === "ak" ? { ...row, status: "waiting", ...attention("blocked", "rak", "Which CDN?") } : row); });
  await assertSoon(async () => assert.match(await text(active), new RegExp(`^Working ?2 · \\?1 helper · ${nerd.waiting} 1 unread`, "u")));
  // Unfolded, the rows show their state and the cue goes.
  await active.click();
  await assertSoon(async () => assert.doesNotMatch(await text(active), /unread/u));
  // A filter shows every match, so no heading is folded.
  await searchFor(page, "Quiet");
  await assertSoon(async () => assert.doesNotMatch(await text(quiet), /unread/u));
  await removeChip(page, "Search: Quiet");
  await assertSoon(async () => assert.ok((await text(quiet)).includes(`${nerd.waiting} 1 unread`)));
  // A read session drops out without a reload.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q1" ? { ...row, status: "idle", acknowledgedAt: Date.now() } : row); });
  await assertSoon(async () => assert.doesNotMatch(await text(quiet), /unread/u));
});

check("step nodes: an OTHER ACTIVE board card names its own step before its nodes", async (page) => {
  const other = { steps: [{ id: "draft", short: "DR", label: "Draft" }, { id: "ship", short: "SH", label: "Ship" }], activeIndex: 1, updatedAt: 1,
    lens: { stages: [{ label: "pack", state: "done" }, { label: "sign", state: "active", progress: { completed: 1, total: 2 } }] } };
  reset([...STEP_FLEET(), session("alt", { title: "Other pipeline", group: "hub", status: "running", workflow: other })]);
  await page.setViewportSize({ width: 1200, height: 900 });
  await open(page, "/#/board");
  const card = page.locator(".board .lane", { hasText: "Other active" }).locator(".row", { hasText: "Other pipeline" });
  await card.locator(".step-nodes").waitFor();
  assert.equal(await card.locator(".step-name.inline").textContent(), "Ship");
  assert.deepEqual(await card.locator(".sp-node").allTextContents(), [`${nerd.ready} pack`, `${nerd.activeStep} sign 1/2`]);
  assert.equal(await card.locator(".state-word").count(), 0);
});

check("step nodes screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    for (const [name, viewport, path, summary] of [["steps-list-390", VIEWPORT, "/", false], ["steps-card-390", VIEWPORT, "/#/s/execute", true], ["steps-gate-390", VIEWPORT, "/#/s/gate", true], ["steps-1180", WIDE, "/#/s/review", false]]) {
      reset(STEP_FLEET());
      await inScheme(page, scheme, async (themed) => {
        await open(themed, path);
        if (summary) { await themed.locator(".ro-summary").click(); await card(themed).locator(".step-nodes").waitFor(); }
        else await themed.locator(".step-nodes").first().waitFor();
        await themed.waitForTimeout(300);
        await themed.screenshot({ path: join(process.env.SHOTS, `${name}-${scheme}.png`) });
      }, viewport);
    }
  }
});

check("palette screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    // The palette from a session at 810 and on a phone; the 1440 desktop with filters, the key footer and the summary.
    for (const [name, viewport, path, run] of [
      ["palette-810", { width: 810, height: 700 }, "/#/s/notes", async (themed) => { await themed.locator(".ro-summary").waitFor(); await themed.keyboard.press(`${MOD_KEY}+k`); }],
      ["palette-390", VIEWPORT, "/#/s/notes", async (themed) => { await themed.locator(".chat-band").getByRole("button", { name: "Search" }).click(); }],
      ["desk-1440", { width: 1440, height: 800 }, "/#/s/notes", async (themed) => { await applyFilter(themed, "Group: beta"); }],
      // Session actions: the list with Delete last, Delete's confirm on a phone, and the Move group text step.
      ["actions-810", { width: 810, height: 1100 }, "/#/s/notes", async (themed) => { await themed.locator(".ro-summary").waitFor(); await themed.keyboard.press(`${MOD_KEY}+k`); await palItem(themed, /^Delete…/u).scrollIntoViewIfNeeded(); }],
      ["delete-390", VIEWPORT, "/#/s/notes", async (themed) => { await themed.locator(".chat-band").getByRole("button", { name: "Search" }).click(); await palItem(themed, /^Delete…/u).click(); }],
      ["group-810", { width: 810, height: 700 }, "/#/s/notes", async (themed) => { await themed.locator(".ro-summary").waitFor(); await themed.locator("#app .band-name").click(); await themed.keyboard.press("g"); }],
      // Help with its keys on a desktop and its controls on a phone; New session with a repository chosen.
      ["help-1440", { width: 1440, height: 900 }, "/#/s/notes", async (themed) => { await themed.locator(".ro-summary").waitFor(); await themed.locator("#app .band-name").click(); await themed.keyboard.press("?"); }],
      ["help-390", VIEWPORT, "/", async (themed) => { await themed.getByRole("button", { name: "Notifications" }).click(); await themed.locator("dialog").getByRole("button", { name: "Help" }).click(); }],
      ["new-390", VIEWPORT, "/", async (themed) => { await themed.getByRole("button", { name: "New session" }).click(); await themed.getByRole("radio", { name: /beta/u }).check(); }],
      ["new-1440", { width: 1440, height: 900 }, "/#/s/notes", async (themed) => { await themed.locator("#side").getByRole("button", { name: "New session" }).click(); await themed.getByRole("radio", { name: /beta/u }).check(); }],
      // A favorite with a worktree, over a list with a missing folder and enough choices for the filter.
      ...[["new-favorite-390", VIEWPORT, "/"], ["new-favorite-820", { width: 820, height: 1180 }, "/"], ["new-favorite-1440", { width: 1440, height: 900 }, "/#/s/notes"]].map(([name, viewport, path]) => [name, viewport, path, async (themed) => {
        world.newOptions = { ...FORM, missing: ["/old/tools", "/gone/lib"], repos: ["/src/alpha", "/src/beta", "/src/pi-agent-hub", "/src/plaza", "/src/records", "/src/rules", "/old/tools"] };
        await themed.getByRole("button", { name: "New session" }).first().click();
        await themed.getByRole("radio", { name: /^hub/u }).check();
        await themed.getByRole("checkbox", { name: "New worktree" }).check();
        await themed.getByLabel("Branch").fill("fix-timeout");
      }]),
      ["rename-810", { width: 810, height: 700 }, "/#/s/notes", async (themed) => { await themed.locator(".ro-summary").waitFor(); await themed.locator("#app .band-name").click(); await themed.keyboard.press("R"); }],
    ]) {
      reset(MOCK_LIST());
      await shoot(page, { viewport, colorScheme: scheme, hasTouch: ["palette-390", "help-390", "new-390", "new-favorite-390", "new-favorite-820"].includes(name) }, path, async (themed) => {
        if (path === "/") await themed.locator(".tier-head").first().waitFor();
        else await reply(themed).waitFor();
        await run(themed);
      }, `${name}-${scheme}.png`, 400);
    }
  }
});

// ---- README screenshots: `SHOTS=<dir> node scripts/web-check.mjs "readme screenshots"` ----

/** The README dashboard image's sample fleet, as the web app shows it. */
const README_FLEET = () => {
  const minutes = (n) => Date.now() - n * 60_000;
  const steps = [["plan-md", "PL", "Plan"], ["execute", "EX", "Execute"], ["review", "RV", "Review"], ["reflect", "RF", "Reflect"], ["commit", "CM", "Commit"]].map(([id, short, label]) => ({ id, short, label }));
  const opus = { provider: "anthropic", id: "claude-opus-4-5", thinking: "medium" };
  const ask = (kind, requestId, text, extra = {}) => ({ context: { version: 1, updatedAt: 10, attention: { requestId, kind, text, ...extra } } });
  return [
    session("docs", { title: "Docs refresh", group: "data", status: "waiting", model: opus, lastActivityAt: minutes(4), workflow: { steps, activeIndex: 2, updatedAt: 1 },
      ...ask("question", "r-docs", "Which changelog section wins when two releases touch the same feature?") }),
    session("sched", { title: "Nightly jobs", group: "data", status: "idle", model: opus, lastActivityAt: minutes(4),
      ...ask("ready", "r-sched", "Fixed the recurring scheduler error causes since last week.", { recommendation: "Review the three commits, then restart the runner." }) }),
    session("qa", { title: "Flaky test hunt", group: "core", status: "error", error: "provider returned 529 three times", lastActivityAt: minutes(4) }),
    session("panel", { title: "Checkout flow", group: "storefront", status: "running", model: opus, lastActivityAt: minutes(1),
      workflow: { steps, activeIndex: 1, updatedAt: 1, lens: { doing: "Wire the payment form to the tokenizer", progress: { completed: 6, total: 15, unit: "tasks" },
        list: { label: "TASKS", items: [{ state: "done", text: "Validate addresses before payment" }, { state: "active", text: "Wire the payment form to the tokenizer" }, { state: "pending", text: "Save the cart when the session expires" }], before: 5, after: 7, progress: { completed: 6, total: 15 } } } },
      context: { version: 1, updatedAt: 10, ticket: { id: "shop-042", subtitle: "Guest checkout for mobile shoppers" } },
      activity: { current: { tool: "bash", detail: "npm run test -- payment", at: Date.now() }, recent: [{ tool: "edit", detail: "src/checkout/PaymentForm.tsx", at: minutes(0.4) }, { tool: "read", detail: "src/checkout/address.ts", at: minutes(0.8) }] } }),
    session("critic", { kind: "subagent", parentId: "panel", status: "running", agentName: "code-critic", taskPreview: "Review the address validation diff", piSessionId: undefined, interaction: undefined }),
    session("map", { title: "Map tiles review", group: "maps", status: "running", model: { provider: "anthropic", id: "claude-sonnet-4-5" }, lastActivityAt: minutes(2),
      workflow: { steps, activeIndex: 2, updatedAt: 1, lens: { doing: "Reviewing changes" } } }),
    session("job", { title: "Export pipeline", group: "data", status: "running", model: { provider: "openai", id: "gpt-5.1-codex" }, lastActivityAt: minutes(3),
      activity: { current: { tool: "bash", detail: "uv run python scripts/export_reports.py --dry-run", at: Date.now() } } }),
    session("ipad", { title: "Tablet navigation", group: "mobile", status: "idle", lastActivityAt: minutes(40), acknowledgedAt: Date.now(),
      context: { version: 1, updatedAt: 5, progress: { goal: "Open menu rows with one tap on tablets", updatedAt: 5 } } }),
  ];
};
const DOCS_QUESTION = { toolCallId: "call-docs", params: { questions: [{ question: "Which changelog section wins when two releases touch the same feature?", header: "Changelog", options: [
  { label: "Newest release", description: "where it shipped last" }, { label: "First release", description: "where it first appeared" }] }] } };

check("readme screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  for (const [name, viewport, path, ready] of [
    ["readme-web-1280", { width: 1280, height: 760 }, "/#/s/panel", (themed) => themed.getByText("show inline card errors").waitFor()],
    ["readme-web-390", VIEWPORT, "/", (themed) => themed.getByRole("button", { name: "Answer Docs refresh" }).waitFor()],
  ]) {
    reset(README_FLEET());
    world.pending.set("docs", [DOCS_QUESTION]);
    world.busy.add("panel");
    say("panel", "user", "Add guest checkout. Validate the address before payment, and keep the cart if payment fails.", Date.now() - 600_000);
    say("panel", "assistant", "Guest checkout now **skips account creation** and validates the address before payment.\n\nNext I connect the payment form:\n- tokenize the card on submit\n- show inline card errors\n- keep the cart if payment fails", Date.now() - 120_000);
    await shoot(page, { viewport, colorScheme: "dark", hasTouch: viewport === VIEWPORT, deviceScaleFactor: 2 }, path, ready, `${name}.png`);
  }
});

check("view screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    for (const [name, viewport, path, run] of [
      ["board-1440", { width: 1440, height: 800 }, "/#/board", async (themed) => { await lanes(themed).first().waitFor(); }],
      ["board-900", { width: 900, height: 800 }, "/#/board", async (themed) => { await lanes(themed).first().waitFor(); }],
      ["usage-390", VIEWPORT, "/#/usage", async (themed) => { await usage(themed).locator(".usage-bars").waitFor(); }],
      ["usage-810", { width: 810, height: 700 }, "/#/usage", async (themed) => { await usage(themed).locator(".usage-bars").waitFor(); }],
      ["repo-1180", WIDE, "/#/s/notes", async (themed) => { await reply(themed).waitFor(); await reply(themed).evaluate((box) => box.blur()); await themed.keyboard.press("v"); await themed.locator(".repo-head").first().waitFor(); }],
    ]) {
      reset(BOARD_FLEET());
      world.usage = USAGE_DATA();
      await shoot(page, { viewport, colorScheme: scheme, hasTouch: name === "usage-390" }, path, run, `${name}-${scheme}.png`);
    }
  }
});

// ---- session screenshots: `SHOTS=<dir> node scripts/web-check.mjs "session screenshots"` ----

check("session screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const ready = { requestId: "r1", kind: "ready", text: "Hub and Rules are installed from the branch.", recommendation: "Press q in the dashboard, run pi-hub, then /reload each orchestrator session.",
    artifact: "/Users/me/.local/share/agent-worktrees/orch-view-001/hub/agent-work/workflow-display-install.md" };
  const finished = () => {
    const start = Date.now() - 7 * 60_000;
    say("a", "user", "install it so I can test", start);
    work("a", "", [["bash", { command: "git merge main" }], ["bash", { command: "npm test" }]], start + 1000);
    work("a", "Tests pass; building the package.", [["bash", { command: "npm pack" }], ["bash", { command: "npm install -g ./pi-agent-hub-1.2.0.tgz" }], ...Array.from({ length: 30 }, (_, index) => ["read", { path: `/repo/src/f${index}.ts` }])], start + 2000);
    for (let index = 0; index < 7; index += 1) work("a", ["Rules installed too.", "Checking the reload path.", "Orchestrators reload cleanly.", "Writing the install notes.", "Notes written.", "Last test run.", "All green."][index], [["edit", { path: `/repo/web/e${index}.js` }]], start + 3000 + index);
    say("a", "assistant", "**To test**\n\n1. Press `q` in the dashboard, then run `pi-hub`. Your sessions keep running.\n2. Run `/reload` in each orchestrator session.\n\nHub and Rules are installed from the branch. The branch is not pushed and has no PR. That waits until you have tested it.", start + 6 * 60_000 + 30_000);
  };
  const shots = [
    // Finished turn with the request footer, line closed; the composer at rest.
    ["closed", () => { reset([session("a", { status: "waiting", context: { version: 1, updatedAt: 10, attention: ready }, workflow: { steps: [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }], activeIndex: 0, currentStepComplete: true, updatedAt: 1 } })]); world.skills = [{ name: "review" }]; finished(); },
      async (p) => { await p.locator(".block").waitFor(); }],
    // The same turn opened.
    ["open", () => { reset([session("a", { status: "waiting", context: { version: 1, updatedAt: 10, attention: ready } })]); finished(); },
      async (p) => { await p.locator(".turn-head").first().click(); await p.locator(".tool-run").first().waitFor(); await p.locator(".turn-head").first().scrollIntoViewIfNeeded(); }],
    // A running turn; the composer while the agent works.
    ["running", () => { reset([session("a", { status: "running", activity: { current: { tool: "bash", detail: "npm test", at: 1 }, calls: 13 } })]); world.busy.add("a");
      say("a", "user", "fix the flaky test"); work("a", "Reading the test first.", [["read", { path: "/repo/test/lock.test.ts" }]]); work("a", "Running it in a loop to reproduce.", [["bash", { command: "for i in 1 2 3; do npm test; done" }]]); },
      async (p) => { await p.locator(".turn-line.running").waitFor(); }],
  ];
  for (const [name, setup, show] of shots) for (const scheme of ["light", "dark"]) for (const [vp, n] of [[VIEWPORT, 390], [{ width: 1440, height: 900 }, 1440]]) {
    setup();
    await shoot(page, { viewport: vp, colorScheme: scheme, hasTouch: n === 390, deviceScaleFactor: 1 }, "/#/s/a", show, `session-${name}-${n}-${scheme}.png`);
  }
});

async function assertSoon(fn, ms = 3_000) {
  const end = Date.now() + ms;
  for (;;) {
    try { await fn(); return; } catch (error) { if (Date.now() > end) throw error; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// ---- mobile-supervision-004: screenshot replies ----

/**
 * A synthetic image drawn in the page: a gradient, or noise that defeats compression. `orientation` adds an EXIF
 * rotation to a JPEG, as a phone camera writes one. Returns Playwright's file payload.
 */
async function synthImage(page, { width = 320, height = 200, type = "image/png", noise = false, orientation, name } = {}) {
  const data = await page.evaluate(async ({ width, height, type, noise, orientation }) => {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (noise) {
      const pixels = context.createImageData(width, height);
      for (let at = 0; at < pixels.data.length; at += 65536) crypto.getRandomValues(pixels.data.subarray(at, at + 65536));
      for (let index = 3; index < pixels.data.length; index += 4) pixels.data[index] = 255;
      context.putImageData(pixels, 0, 0);
    } else {
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, "#225e66"); gradient.addColorStop(1, "#f4d35e");
      context.fillStyle = gradient; context.fillRect(0, 0, width, height);
    }
    let bytes = new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer());
    if (orientation) {
      // APP1 Exif with one IFD entry: Orientation (0x0112), SHORT, the value given.
      const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
      const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
      const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
      bytes = new Uint8Array([0xff, 0xd8, ...app1, ...bytes.subarray(2)]);
    }
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, { width, height, type, noise, orientation });
  return { name: name ?? `shot.${type.split("/")[1]}`, mimeType: type, buffer: Buffer.from(data, "base64") };
}
/** Width and height from a PNG, JPEG or WebP the bridge received. */
const { imageDimensions } = await import(pathToFileURL(join(repo, "dist/src/core/image-header.js")).href);
const received = (image) => { const bytes = Buffer.from(image.data, "base64"); return { mimeType: image.mimeType, bytes: bytes.length, ...imageDimensions(bytes, image.mimeType) }; };
const imageKey = (page) => page.locator(".dock .compose").getByRole("button", { name: "Image", exact: true });
const shotTiles = (page) => page.locator(".dock .shots .shot");
/** Pick files through the Image key, as the device's picker would hand them over. */
async function pickImages(page, files) {
  const chooser = page.waitForEvent("filechooser");
  await imageKey(page).click();
  await (await chooser).setFiles(files);
}
/** Every POST the page makes, with its content type and body size. */
function watchPosts(page) {
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST") posts.push({ url: request.url(), type: request.headers()["content-type"], size: request.postDataBuffer()?.length ?? 0 }); });
  return posts;
}
/** Wait until each tile is ready or failed: no tile still preparing. */
const shotsSettled = (page) => page.waitForFunction(() => !document.querySelector(".dock .shots .shot.pending"));

check("screenshots: on a phone the Image key picks, previews and removes images, and nothing uploads before Send", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  const posts = watchPosts(page);
  await openSession(page, "a");
  await imageKey(page).waitFor();
  assert.equal(await page.locator(".dock .shots").isHidden(), true, "no strip until an image is added");
  // A cancelled picker adds nothing.
  const cancelled = page.waitForEvent("filechooser");
  await imageKey(page).click();
  await (await cancelled).setFiles([]);
  await page.waitForTimeout(150);
  assert.equal(await shotTiles(page).count(), 0);

  await pickImages(page, [await synthImage(page, { width: 390, height: 844 }), await synthImage(page, { type: "image/jpeg" })]);
  await shotsSettled(page);
  assert.equal(await shotTiles(page).count(), 2);
  await page.locator(".dock .shots").getByRole("button", { name: "Preview Image 1" }).waitFor();
  await page.locator(".dock .shot-note", { hasText: "Kept on this page only: a reload drops them" }).waitFor();
  assert.deepEqual(posts, [], "picking never uploads");
  const tile = await page.locator(".dock .shot-open").first().boundingBox();
  assert.ok(tile.width >= 44 && tile.height >= 44, "a tile is a full tap target");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll on a phone");

  // The full preview opens in a sheet and can remove the image.
  await page.locator(".dock .shots").getByRole("button", { name: "Preview Image 1" }).click();
  const sheet = page.locator("dialog[open]");
  await sheet.getByText("Image 1 of 2").waitFor();
  await sheet.getByText(/^390 × 844/u).waitFor();
  await sheet.getByRole("button", { name: "Remove" }).click();
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await shotTiles(page).count(), 1);
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 1" }).click();
  assert.equal(await shotTiles(page).count(), 0);
  assert.equal(await page.locator(".dock .shots").isHidden(), true);
  assert.deepEqual(posts, [], "previewing and removing never upload");
  assert.deepEqual(sends(), []);
});

check("screenshots: a wrong type, a damaged file and a fifth image are refused with a reason, and the valid images stay", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  const good = await synthImage(page);
  const truncated = { ...good, name: "cut.png", buffer: good.buffer.subarray(0, 60) };
  const text = { name: "notes.png", mimeType: "image/png", buffer: Buffer.from("not an image at all") };
  await pickImages(page, [good, truncated, text]);
  await shotsSettled(page);
  assert.equal(await page.locator(".dock .shot.ready").count(), 1);
  assert.equal(await page.locator(".dock .shot.failed").count(), 2);
  await page.locator(".dock .shots").getByRole("button", { name: "Image 2: Image is incomplete or damaged" }).waitFor();
  await page.locator(".dock .shots").getByRole("button", { name: "Image 3: Only PNG, JPEG and WebP images" }).waitFor();
  await page.locator(".dock .shot-note.fault", { hasText: "Not added: Image is incomplete or damaged" }).waitFor();
  // A failed tile blocks the reply until it is removed: the caption never goes alone.
  await reply(page).fill("see attached");
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator(".dock .shot-note", { hasText: "Remove the image that could not be added" }).waitFor();
  assert.deepEqual(sends(), []);
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 3" }).click();
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 2" }).click();
  assert.equal(await page.locator(".dock .shot.ready").count(), 1, "the valid image stays");

  // Four at most: the rest are named and not added.
  await pickImages(page, [good, good, good, good]);
  await shotsSettled(page);
  assert.equal(await shotTiles(page).count(), 4);
  await page.locator(".dock .shot-note", { hasText: "Up to 4 images; 1 not added" }).waitFor();
  assert.equal(await imageKey(page).isHidden(), true, "no Image key once four are attached");
});

check("screenshots: images over the tab's budget are failed tiles, so the caption cannot go without them", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  // Hold the first read, so its bytes still count when the next file arrives.
  await page.evaluate(() => { window.slowRead = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { return new Promise((done) => setTimeout(() => done(window.slowRead.call(this)), 1_500)); }; });
  const big = (name) => ({ name, mimeType: "image/png", buffer: Buffer.alloc(24 * 1024 * 1024, 1) });
  await pickImages(page, [big("one.png"), big("two.png")]);
  await page.locator(".dock .shots").getByRole("button", { name: "Image 2: This tab holds enough images; send or remove some first" }).waitFor();
  // Only the refused tile is left, so it alone must hold the caption back.
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 1" }).click();
  assert.equal(await page.locator(".dock .shot.failed").count(), 1);
  await reply(page).fill("caption");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.locator(".dock .shot-note.fault").waitFor();
  assert.deepEqual(sends(), []);
});

/** Hold every file read in the page until `release()` runs in it. */
const holdReads = (page) => page.evaluate(() => {
  window.heldReads = [];
  window.slowRead = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = function () { return new Promise((done) => window.heldReads.push(() => done(window.slowRead.call(this)))); };
  window.release = () => { Blob.prototype.arrayBuffer = window.slowRead; for (const run of window.heldReads.splice(0)) run(); };
});
const MIB = 1024 * 1024;
const blob = (name, bytes) => ({ name, mimeType: "image/png", buffer: Buffer.alloc(bytes, 1) });
const refusedTile = (page) => page.locator(".dock .shot.failed .shot-open[aria-label$='This tab holds enough images; send or remove some first']");

check("screenshots: a removed image still being read keeps its bytes counted until the read ends", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  await holdReads(page);
  await pickImages(page, [blob("one.png", 24 * MIB)]);
  await page.locator(".dock .shot.pending").waitFor();
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 1" }).click();
  assert.equal(await shotTiles(page).count(), 0);
  // Its file is still held by the queued read: a second large file does not fit yet.
  await pickImages(page, [blob("two.png", 24 * MIB)]);
  await refusedTile(page).waitFor();
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 1" }).click();
  await page.evaluate(() => window.release());
  await page.waitForFunction(() => window.heldReads.length === 0);
  await page.waitForTimeout(200);
  // Once the read ends the bytes are free again.
  await pickImages(page, [blob("three.png", 24 * MIB)]);
  await shotsSettled(page);
  assert.equal(await refusedTile(page).count(), 0);
});

check("screenshots: a pending image reserves room for its prepared copy, not just its file", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  const small = await synthImage(page, { width: 40, height: 40 });
  await holdReads(page);
  // 39.3 MiB of files plus a small one fits by file size (40 MiB), but not with 1 MiB reserved for the small one's prepared copy.
  const third = Math.round(13.1 * MIB);
  await pickImages(page, [blob("one.png", third), blob("two.png", third), blob("three.png", third), small]);
  await page.locator(".dock .shot.pending").first().waitFor();
  await page.locator(".dock .shots").getByRole("button", { name: "Image 4: This tab holds enough images; send or remove some first" }).waitFor();
  await page.evaluate(() => window.release());
  await shotsSettled(page);
  // Prepared or failed, an image counts only what it now holds: after removal new images fit again.
  for (const index of [4, 3, 2, 1]) await page.locator(".dock .shots").getByRole("button", { name: `Remove Image ${index}` }).click();
  await pickImages(page, [await synthImage(page), await synthImage(page)]);
  await shotsSettled(page);
  assert.equal(await page.locator(".dock .shot.ready").count(), 2);
});

check("screenshots: an edit made while an image reply is sending survives it, even back to the same text or only spaces", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  for (const [label, edit] of [["away and back", async () => { await reply(page).press("End"); await page.keyboard.type("!"); await page.keyboard.press("Backspace"); }],
    ["a trailing space", async () => { await reply(page).press("End"); await page.keyboard.type(" "); }]]) {
    await pickImages(page, [await synthImage(page)]);
    await shotsSettled(page);
    await reply(page).fill("same caption");
    world.hold = null;
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Submitting…").waitFor();
    await edit();
    const kept = await reply(page).inputValue();
    world.hold();
    await page.getByText(/^Accepted · 1 image handed to Pi/u).waitFor();
    assert.equal(await reply(page).inputValue(), kept, `the edit ${label} stays`);
    assert.equal(await shotTiles(page).count(), 0, "the sent image leaves");
    await page.waitForFunction(() => !document.querySelector(".receipt.submitting"));
  }
  // Away to another session and back mid-send: no edit clears the caption; an edit on return stays.
  reset([session("a"), session("b")]);
  world.imageInput = true;
  for (const [label, edit, expected] of [["no edit", async () => {}, ""], ["an edit on return", async () => { await reply(page).press("End"); await page.keyboard.type(" "); await page.keyboard.press("Backspace"); }, "trip"]]) {
    await openSession(page, "a");
    await pickImages(page, [await synthImage(page)]);
    await shotsSettled(page);
    await reply(page).fill("trip");
    world.hold = null;
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Submitting…").waitFor();
    await page.evaluate(() => { location.hash = "#/s/b"; });
    await page.locator(".dock textarea[data-draft='b:pi-b']").waitFor();
    await page.evaluate(() => { location.hash = "#/s/a"; });
    await page.locator(".dock textarea[data-draft='a:pi-a']").waitFor();
    await edit();
    world.hold();
    await page.waitForFunction(() => !document.querySelector(".receipt.submitting"));
    await assertSoon(async () => assert.equal(await reply(page).inputValue(), expected, `after ${label}`));
    assert.equal(await shotTiles(page).count(), 0);
  }
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  // Without an edit, an accepted image reply clears its caption.
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await reply(page).fill("plain");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText(/^Accepted · 1 image handed to Pi/u).waitFor();
  await assertSoon(async () => assert.equal(await reply(page).inputValue(), ""));
  assert.deepEqual(sends(), ["send:a:send:plain:1 images"]);
});

check("screenshots: a large screenshot is resized under 1 MiB and a rotated phone photo is sent upright", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  const big = await synthImage(page, { width: 2400, height: 1600, noise: true, name: "big.png" });
  assert.ok(big.buffer.length > 1024 * 1024, "the fixture is over 1 MiB");
  const photo = await synthImage(page, { width: 400, height: 300, type: "image/jpeg", orientation: 6, name: "photo.jpg" });
  const webp = await synthImage(page, { width: 200, height: 120, type: "image/webp", name: "small.webp" });
  await pickImages(page, [big, photo, webp]);
  await shotsSettled(page);
  assert.equal(await page.locator(".dock .shot.ready").count(), 3);
  await reply(page).fill("three images");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted · 3 images handed to Pi/u).waitFor();
  const [resized, upright, small] = world.images[0].images.map(received);
  assert.ok(resized.bytes <= 1024 * 1024, `resized to ${resized.bytes} bytes`);
  assert.ok(Math.abs(resized.width / resized.height - 1.5) < 0.01, "the aspect ratio stays");
  assert.deepEqual([upright.width, upright.height], [300, 400], "EXIF rotation is applied");
  assert.deepEqual(small, { mimeType: "image/webp", bytes: webp.buffer.length, width: 200, height: 120 }, "a small WebP goes as it is");
});

check("screenshots: on a desktop a pasted or dropped image joins the reply; a text paste stays text", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await page.setViewportSize(WIDE_1200);
  await openSession(page, "a");
  const file = await synthImage(page, { width: 1440, height: 900 });
  const dispatch = (kind, withText) => page.evaluate(({ data, kind, withText }) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const transfer = new DataTransfer();
    if (withText) transfer.setData("text/plain", "copied words");
    transfer.items.add(new File([bytes], "screen.png", { type: "image/png" }));
    const box = document.querySelector(".dock textarea");
    if (kind === "paste") box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    else {
      const compose = document.querySelector(".dock .compose");
      compose.dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      compose.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }
  }, { data: file.buffer.toString("base64"), kind, withText });
  await reply(page).focus();
  await dispatch("paste", false);
  await dispatch("drop", false);
  await shotsSettled(page);
  assert.equal(await page.locator(".dock .shot.ready").count(), 2);
  // Copied text with an image beside it is still a text paste.
  await dispatch("paste", true);
  await page.waitForTimeout(150);
  assert.equal(await shotTiles(page).count(), 2);
  await reply(page).fill("");
  await page.keyboard.insertText("plain words");
  assert.equal(await reply(page).inputValue(), "plain words");
  // The keyboard reaches each tile and its remove key; Ctrl+Enter in the box sends.
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 2" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await shotTiles(page).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Remove Image 1", "focus moves to the next remove key");
  await reply(page).focus();
  await page.keyboard.press("Control+Enter");
  await page.getByText(/^Accepted · 1 image handed to Pi/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:plain words:1 images"]);
});

check("screenshots: Send posts the caption and images once under the image type; Steer and Queue carry them while busy", async (page) => {
  reset([session("a")]);
  fill("a", 3);
  world.imageInput = true;
  const posts = watchPosts(page);
  await openChat(page);
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await reply(page).fill("  what is this error?  ");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted · 1 image handed to Pi/u).waitFor();
  const replies = posts.filter((post) => post.url.endsWith("/api/sessions/a/reply"));
  assert.equal(replies.length, 1, "sent once");
  assert.equal(replies[0].type, "application/vnd.pi-hub.image-reply+json");
  assert.deepEqual(sends(), ["send:a:send:what is this error?:1 images"]);
  await page.locator(".turn.local .turn-state", { hasText: "Sent · 1 image" }).waitFor();
  assert.equal(await reply(page).inputValue(), "");
  assert.equal(await shotTiles(page).count(), 0, "sent images leave the draft");

  change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" })]; });
  await page.getByRole("button", { name: "Stop" }).waitFor({ state: "attached" });
  for (const [key, delivery, word] of [["Steer", "steer", "Steer requested"], ["Queue", "followUp", "Queued"]]) {
    await pickImages(page, [await synthImage(page)]);
    await shotsSettled(page);
    await reply(page).fill(`${key} with image`);
    await page.getByRole("button", { name: key }).click();
    await page.getByText(new RegExp(`^Accepted · ${word} · 1 image handed to Pi`, "u")).waitFor();
    assert.equal(sends().at(-1), `send:a:${delivery}:${key} with image:1 images`);
  }
  assert.equal(world.images.length, 3);
});

check("screenshots: no caption, a slash command or a picture still preparing never sends, and the caption never goes alone", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  world.skills = [{ name: "review", description: "Review it" }];
  await openSession(page, "a");
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator(".dock .shot-note", { hasText: "Add a caption to send images" }).waitFor();
  await reply(page).fill("/review the screen");
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator(".dock .shot-note", { hasText: "Images cannot go with a slash command" }).waitFor();
  assert.deepEqual(sends(), []);
  // A large picture still preparing holds the reply.
  await reply(page).fill("look");
  await page.evaluate(() => { window.slowDecode = createImageBitmap; window.createImageBitmap = (...args) => new Promise((done) => setTimeout(() => done(window.slowDecode(...args)), 800)); });
  await pickImages(page, [await synthImage(page)]);
  await page.locator(".dock .shot.pending").waitFor();
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator(".dock .shot-note", { hasText: "Preparing images…" }).waitFor();
  assert.deepEqual(sends(), []);
  await shotsSettled(page);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted · 2 images handed to Pi/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:look:2 images"]);
});

check("screenshots: unsent images follow their conversation across switching, not into another session, a reload or a new conversation", async (page) => {
  reset([session("a"), session("b")]);
  world.imageInput = true;
  await openSession(page, "a");
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await reply(page).fill("for a only");
  await page.evaluate(() => { location.hash = "#/s/b"; });
  await page.locator(".dock textarea[data-draft='b:pi-b']").waitFor();
  assert.equal(await shotTiles(page).count(), 0, "another session has none");
  await page.evaluate(() => { location.hash = "#/s/a"; });
  await page.locator(".dock textarea[data-draft='a:pi-a']").waitFor();
  assert.equal(await page.locator(".dock .shot.ready").count(), 1, "kept on return");
  // Nothing about the image reaches storage: only the text draft does.
  await page.waitForTimeout(500);
  const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
  assert.ok(!/image|iVBOR|\/9j\//u.test(stored), "no image in storage");
  assert.ok(stored.includes("for a only"), "the caption draft is stored as before");
  assert.equal(await page.evaluate(async () => (await caches.keys()).length), 0, "no cache holds images");

  // A new conversation in the same session drops them.
  change(() => { world.sessions = [session("a", { piSessionId: "pi-a2" }), session("b")]; });
  await page.locator(".dock textarea[data-draft='a:pi-a2']").waitFor();
  assert.equal(await shotTiles(page).count(), 0, "a replaced conversation drops its images");

  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  await page.reload();
  await reply(page).waitFor();
  assert.equal(await shotTiles(page).count(), 0, "a reload drops them");
  assert.deepEqual(sends(), []);
});

check("screenshots: a rejected or unknown send keeps the images and is not retried; text typed and images added during a send survive", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  await openSession(page, "a");
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  world.fail = new Error("Pi started working; choose Steer now or Queue for later");
  await reply(page).fill("first try");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Rejected · Pi started working/u).waitFor();
  assert.equal(await page.locator(".dock .shot.ready").count(), 1, "kept after rejection");
  assert.equal(await reply(page).inputValue(), "first try");

  world.fail = new Error(DELIVERY_UNCONFIRMED);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Delivery unknown/u).first().waitFor();
  await page.locator(".dock .shot-note", { hasText: "Images kept: check Pi before sending them again" }).waitFor();
  await page.waitForTimeout(2_000);
  assert.equal(sends().length, 2, "never resent by itself");

  world.fail = undefined;
  world.hold = null;
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Submitting…").waitFor();
  await reply(page).fill("a newer thought");
  await pickImages(page, [await synthImage(page, { width: 100, height: 100 })]);
  await shotsSettled(page);
  world.hold();
  await page.getByText(/^Accepted · 1 image handed to Pi/u).waitFor();
  assert.equal(await reply(page).inputValue(), "a newer thought", "newer text stays");
  assert.equal(await page.locator(".dock .shot.ready").count(), 1, "the image added during the send stays");
  assert.equal(world.images.at(-1).images.length, 1);
});

check("screenshots: no Image key without image support; images left when support goes are held back until removed", async (page) => {
  reset([session("a"), session("b", { parentId: "a", kind: "subagent", tmuxSession: "pi-agent-hub-b" })]);
  await openSession(page, "a");
  await page.waitForTimeout(300);
  assert.equal(await imageKey(page).isVisible(), false, "no key while Pi's model takes no images");
  change(() => { world.imageInput = true; });
  await imageKey(page).waitFor();
  await pickImages(page, [await synthImage(page)]);
  await shotsSettled(page);
  // The bridge stops offering images (a text-only model): the reply is held, never sent as caption only.
  world.imageInput = false;
  await page.locator(".dock .shot-note.fault", { hasText: "Images unavailable here" }).waitFor();
  await reply(page).fill("caption");
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(sends(), []);
  await page.locator(".dock .shots").getByRole("button", { name: "Remove Image 1" }).click();
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/^Accepted/u).waitFor();
  assert.deepEqual(sends(), ["send:a:send:caption"], "text alone goes once the images are removed");
  // A subagent is read only: no reply box, no Image key.
  await open(page, "/#/s/a/a/b");
  await page.getByText("Read only").waitFor();
  assert.equal(await imageKey(page).count(), 0);
});

check("screenshots: from the tablet step the strip and Image key sit in the reply box and keep the chip row", async (page) => {
  reset([session("a")]);
  world.imageInput = true;
  for (const width of [TABLET, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openSession(page, "a");
    await pickImages(page, [await synthImage(page), await synthImage(page)]);
    await shotsSettled(page);
    const box = await page.locator(".dock .compose").boundingBox();
    const strip = await page.locator(".dock .shots").boundingBox();
    const field = await reply(page).boundingBox();
    assert.ok(strip.y >= box.y && strip.y + strip.height <= field.y + 1, `the strip sits above the field at ${width}`);
    await page.locator(".dock .compose-keys").waitFor({ state: "attached" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
});

// ---- web-quiet-007: the terminal's font ----

const HUB_FACES = ['400 13px "Hub Mono"', '500 13px "Hub Mono"', '700 13px "Hub Mono"', 'italic 400 13px "Hub Mono"'];
const FONT_FILES = ["hub-mono-400.v1.woff2", "hub-mono-500.v1.woff2", "hub-mono-700.v1.woff2", "hub-mono-400i.v1.woff2"];
/** Load every bundled face, then let the page refit. */
async function hubFonts(page) {
  await page.evaluate(async (faces) => { await Promise.all(faces.map((face) => document.fonts.load(face, "Mg\u{F42E}"))); await document.fonts.ready; }, HUB_FACES);
}
/** The first family an element computes to, unquoted. */
const familyOf = (locator) => locator.first().evaluate((el) => getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/gu, ""));
/** Width of `text` set in `font`, measured in the page. */
const advance = (page, font, text) => page.evaluate(([font, text]) => {
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${font}`;
  probe.textContent = text;
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}, [font, text]);

check("font: titles, status lines, buttons, the readout and agent replies are set in the bundled Hub Mono, and its four faces load", async (page) => {
  reset([session("a", { title: "Logistics Prospect Search", status: "waiting", ...attention("ready", "r1", "Plan is ready") })]);
  say("a", "user", "install it");
  say("a", "assistant", "The branch is installed and every check passes.");
  await open(page);
  await page.getByText("Plan is ready").waitFor();
  await hubFonts(page);
  const loaded = await page.evaluate(() => [...document.fonts].filter((face) => face.family.replace(/["']/gu, "") === "Hub Mono").map((face) => `${face.weight} ${face.style} ${face.status}`).sort());
  assert.deepEqual(loaded, ["400 italic loaded", "400 normal loaded", "500 600 normal loaded", "700 normal loaded"]);
  // `document.fonts.check()` is true for a family that does not exist, so measure: the face must change the advance.
  const sample = "Hub wi il mm 0123";
  assert.notEqual(await advance(page, '13px "Hub Mono", serif', sample), await advance(page, "13px serif", sample), "the bundled face draws the text");
  assert.equal(await advance(page, '13px "Hub Mono"', "iiii"), await advance(page, '13px "Hub Mono"', "MMMM"), "every cell is one width");
  assert.equal(await familyOf(page.locator(".row .title")), "Hub Mono");
  assert.equal(await familyOf(page.locator(".row .state-word")), "Hub Mono");
  assert.equal(await familyOf(page.locator(".row .line-text")), "Hub Mono");
  assert.equal(await familyOf(page.locator(".tier-head")), "Hub Mono");
  await open(page, "/#/s/a");
  await page.getByText("every check passes").waitFor();
  assert.equal(await familyOf(page.locator(".turn-body p")), "Hub Mono", "agent replies too");
  assert.equal(await familyOf(page.locator(".readout .ro-state")), "Hub Mono");
  assert.equal(await familyOf(page.locator(".chat-band .band-name")), "Hub Mono");
  assert.equal(await familyOf(page.locator("button.send")), "Hub Mono");
  assert.equal(await familyOf(reply(page)), "Hub Mono");
});

check("font: no visible text on the list or a session falls to a system sans face", async (page) => {
  reset([session("a", { title: "Session a", status: "waiting", ...attention("question", "r1", "Which layout?") }), session("b", { title: "Working one", status: "running" })]);
  world.pending.set("a", [QUESTION]);
  say("a", "user", "pick one");
  say("a", "assistant", "## Options\n\nTwo layouts fit:\n\n- *Transcript*, full width\n- **Bubbles**\n\n| Layout | Width |\n|---|---|\n| Transcript | full |\n\n> A quote.\n\n`inline` and\n\n```js\nconst a = 1;\n```");
  const stray = () => page.evaluate(() => {
    const out = new Set();
    for (const el of document.querySelectorAll("body *")) {
      if (!el.checkVisibility() || ![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())) continue;
      const family = getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/gu, "");
      if (family !== "Hub Mono") out.add(`${el.tagName.toLowerCase()}.${el.className} → ${family}`);
    }
    return [...out];
  });
  await open(page);
  await page.getByText("Which layout?").first().waitFor();
  assert.deepEqual(await stray(), [], "the list");
  await open(page, "/#/s/a");
  await page.getByText("Two layouts fit").waitFor();
  assert.deepEqual(await stray(), [], "a session with Markdown and a question form");
});

check("font: the four subset files are served as woff2, cached for good, and weigh under 300 KB together", async () => {
  let total = 0;
  for (const file of FONT_FILES) {
    const response = await fetch(`${base}/fonts/${file}`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get("content-type"), "font/woff2", file);
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", file);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.subarray(0, 4).toString("latin1"), "wOF2", `${file} is a woff2 file`);
    total += body.length;
  }
  assert.ok(total < 300 * 1024, `the four files weigh ${Math.round(total / 1024)} KB`);
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /rel="preload" href="\/fonts\/hub-mono-400\.v1\.woff2" as="font" type="font\/woff2" crossorigin/u);
});

/**
 * Whether the page draws `pair` as its two glyphs side by side. A ligature in a mono face still fills two cells, so
 * width cannot tell; the pixels can. At 20px a Hub Mono cell is exactly 12px, so both drawings land on whole pixels.
 */
const drawnApart = (page, pair, style) => page.evaluate(([pair, style]) => {
  const draw = (paint) => {
    const canvas = document.createElement("canvas");
    canvas.width = 48; canvas.height = 32;
    const context = canvas.getContext("2d");
    context.font = `${style} 20px "Hub Mono"`;
    context.textBaseline = "alphabetic";
    paint(context);
    return context.getImageData(0, 0, 48, 32).data.join();
  };
  const together = draw((context) => context.fillText(pair, 4, 24));
  const apart = draw((context) => { context.fillText(pair[0], 4, 24); context.fillText(pair[1], 16, 24); });
  return together === apart && together.includes("255");
}, [pair, style]);

check("font: -> and != stay two glyphs in a reply and in a code block", async (page) => {
  reset([session("a")]);
  say("a", "user", "go");
  say("a", "assistant", "It maps a -> b when a != b.\n\n```js\nif (a != b) a -> b;\n```");
  await open(page, "/#/s/a");
  await page.getByText("It maps").waitFor();
  await hubFonts(page);
  for (const [name, selector] of [["a reply", ".turn-body p"], ["a code block", ".turn-body pre"]]) {
    const style = await page.locator(selector).first().evaluate((el) => { const computed = getComputedStyle(el); return [computed.fontFamily.split(",")[0].replace(/["']/gu, ""), computed.fontVariantLigatures, `${computed.fontStyle} ${computed.fontWeight}`]; });
    assert.equal(style[0], "Hub Mono", name);
    for (const pair of ["->", "!=", "=>", ">=", "<=", "=="]) assert.ok(await drawnApart(page, pair, style[2]), `${pair} is two glyphs in ${name}`);
  }
});

// ---- web-quiet-007: the terminal's icons ----

/** The element's text is exactly `expected`, set in the bundled face, one cell per character: no fallback glyph. */
async function drawsCells(page, locator, expected, name) {
  await locator.first().waitFor();
  const got = await locator.first().evaluate((el) => {
    const style = getComputedStyle(el);
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    probe.textContent = "M";
    document.body.append(probe);
    const cell = probe.getBoundingClientRect().width;
    probe.textContent = el.dataset.icon ?? el.textContent;
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return { text: el.dataset.icon ?? el.textContent, family: style.fontFamily.split(",")[0].trim().replace(/^["']|["']$/gu, ""), width, cell };
  });
  assert.equal(got.text, expected, name);
  assert.equal(got.family, "Hub Mono", `${name} is set in the bundled face`);
  assert.ok(Math.abs(got.width - got.cell * [...expected].length) < 0.05, `${name} takes ${[...expected].length} cell(s): ${got.width} against a cell of ${got.cell}`);
}

check("icons: request, state, worktree, repo and subagent marks and the band icons are the terminal's Nerd Font icons from the bundled font", async (page) => {
  reset([...MARKED_FLEET(), session("ready", { title: "Ready one", status: "waiting", ...attention("ready", "r1", "Plan is ready") }), session("wait", { title: "Waiting one", status: "waiting" })]);
  await open(page);
  await hubHead(page).waitFor();
  await hubFonts(page);
  for (const [name, glyph] of [["Search", webIcons.search], ["New session", webIcons.plus], ["Notifications", webIcons.bell]]) {
    await drawsCells(page, page.locator(".band, .list-dock").getByRole("button", { name, exact: true }).locator(".icon"), glyph, name);
  }
  // One of the hub's two children runs; the other waits.
  await drawsCells(page, hubHead(page).locator(".live.mono"), `${nerd.subagents}1`, "running subagents");
  // Micro rows: a blocked child's request, and a running child's state.
  await page.getByRole("button", { name: "Hub Quality Audit: helpers" }).click();
  const micro = page.locator(".micro-list .micro");
  await drawsCells(page, micro.nth(1).locator(".glyph.request"), nerd.requestBlocked, "a blocked child");
  await drawsCells(page, micro.nth(0).locator(".glyph"), nerd.running, "a running child");
  // The readout: a ready request, then a turn that waits unread.
  await open(page, "/#/s/ready");
  await drawsCells(page, page.locator(".readout .ro-glyph"), nerd.requestReady, "a ready request");
  await drawsCells(page, page.locator(".block-head .glyph"), nerd.requestReady, "the request card");
  await drawsCells(page, page.locator(".chat-band .back .icon"), webIcons.back, "Back");
  await open(page, "/#/s/wait");
  await drawsCells(page, page.locator(".readout .ro-glyph"), nerd.waiting, "a waiting session");
  // The summary's Where line: the repo count, the orchestrator mark and the worktree awaiting merge.
  await open(page, "/#/s/hub");
  await page.locator(".ro-summary").click();
  await drawsCells(page, card(page).locator(".card-where .wt-mark"), nerd.worktreeMerge, "a worktree awaiting merge");
  await drawsCells(page, card(page).locator(".card-where .repo-count"), `${nerd.repos}2`, "the repo count");
  assert.ok((await card(page).locator(".card-where").textContent()).includes(`${nerd.orchestration} orchestrator`));
});

check("icons: the page draws no SVG, and every icon button keeps its name and a 44px box", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Plan is ready") }), session("b", { status: "running" })]);
  say("a", "user", "go");
  say("a", "assistant", "Done.");
  const svgs = () => page.evaluate(() => document.querySelectorAll("svg").length);
  const named = () => page.evaluate(() => [...document.querySelectorAll("button, a")].filter((el) => el.getClientRects().length && el.querySelector(".icon") && !el.innerText.replace(/[\uE000-\uF8FF\u{F0000}-\u{FFFFD}]/gu, "").trim())
    .map((el) => [el.getAttribute("aria-label") ?? "", Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)]));
  await open(page);
  await page.getByText("Plan is ready").waitFor();
  assert.equal(await svgs(), 0, "the list");
  for (const [label, width, height] of await named()) { assert.ok(label, "an icon-only control has a name"); assert.ok(width >= 44 && height >= 44, `${label} is ${width}×${height}`); }
  await open(page, "/#/s/a");
  await page.getByText("Done.").waitFor();
  assert.equal(await svgs(), 0, "a session");
  for (const [label, width, height] of await named()) { assert.ok(label, "an icon-only control has a name"); assert.ok(width >= 44 && height >= 44, `${label} is ${width}×${height}`); }
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palette(page).waitFor();
  assert.equal(await svgs(), 0, "the palette");
});

check("icons: a stepper row draws the terminal's step marks from the bundled font and still fits at 390", async (page) => {
  reset([session("a", { title: "Stepper row", status: "running", workflow: { ...FLOW(1), lens: { stages: [{ label: "plan", state: "done" }, { label: "build", state: "active" }, { label: "verify", state: "pending" }] } } })]);
  await open(page);
  const nodes = page.locator(".row", { hasText: "Stepper row" }).locator(".step-nodes");
  await nodes.waitFor();
  await hubFonts(page);
  const text = await nodes.textContent();
  assert.ok(text.includes(nerd.activeStep), `the active step's mark: ${text}`);
  assert.ok(text.includes(nerd.ready), `a finished step's mark: ${text}`);
  assert.equal(/[\u2691\u25D0\u21B3\u29C9\u2387\u21E1]/u.test(await page.locator("#app").textContent()), false, "no mark the bundled font lacks");
  assert.equal(await familyOf(nodes), "Hub Mono");
  assert.ok(await nodes.evaluate((el) => el.scrollWidth <= el.clientWidth + 0.5), "the nodes fit their row");
});

// ---- web-quiet-007: the Pi theme ----

const PI_DARK = {
  vars: { panel: "#1E2A1A", panelAlt: "#29371E", selected: "#3B5020", border: "#5B7138", accent: "#C6E64A", green: "#A6D957", red: "#FF8274", yellow: "#F2D36B", text: "#EEF3D9", muted: "#BBC8A0" },
  colors: { accent: "accent", border: "border", success: "green", error: "red", warning: "yellow", muted: "muted", text: "", selectedBg: "selected", userMessageBg: "panel", toolPendingBg: "panelAlt" },
  export: { pageBg: "#172016", cardBg: "#1E2A1A" },
};
const PI_LIGHT = {
  vars: { panel: "#F1F4DE", panelAlt: "#E6EDC7", selected: "#D2E38D", border: "#B8C68A", accent: "#547714", green: "#3F7B17", red: "#B94139", yellow: "#966300", text: "#28382D", muted: "#5F6D5B" },
  colors: { accent: "accent", border: "border", success: "green", error: "red", warning: "yellow", muted: "muted", text: "", userMessageText: "text", selectedBg: "selected", userMessageBg: "panel", toolPendingBg: "panelAlt" },
  export: { pageBg: "#FAFBEF", cardBg: "#F1F4DE" },
};
const PI_INDIGO = { ...PI_DARK, vars: { ...PI_DARK.vars, panel: "#18243a", panelAlt: "#22304a", accent: "#79B9E6" }, export: { pageBg: "#121C2A", cardBg: "#18243A" } };
/** The picker's themes: Pi's built-ins, which have no web palette, and the three above. */
function PI_THEMES() { return { dark: undefined, light: undefined, "pi-dark": PI_DARK, "pi-light": PI_LIGHT, "pi-indigo": PI_INDIGO }; }
function piSheet(setting) {
  const palette = (name) => PI_THEMES()[name] && webTheme(PI_THEMES()[name]);
  const [light, dark] = setting.split("/");
  return dark ? webThemeSheet({ light: palette(light), dark: palette(dark) }) : webThemeSheet({ fixed: palette(light) });
}
const rgbText = (hex) => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;
const themeColor = (page) => page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((meta) => meta.content));
const pageColors = async (page) => [await resolved(page, "--page"), await resolved(page, "--accent"), await page.locator(".band").first().evaluate((el) => getComputedStyle(el).backgroundColor)];

check("theme: ink reads on all surfaces in both grey and Pi palettes", async (page) => {
  reset([session("a")]);
  for (const [scheme, source] of [["light"], ["dark"], ["light", PI_DARK], ["dark", PI_LIGHT]]) {
    world.theme = source && webThemeSheet({ fixed: webTheme(source) });
    await inScheme(page, scheme, async (themed) => {
      await open(themed);
      await themed.locator(".brand").waitFor();
      const ink = await resolved(themed, "--ink");
      for (const surface of ["--page", "--band", "--plate", "--soft", "--chosen", "--rail", "--paper"]) {
        const background = await resolved(themed, surface);
        assert.ok(contrast(ink, background) >= 4.5, `ink on ${surface}: ${ink}, ${background}`);
      }
    });
  }
});

check("theme: with a Pi theme the page, rail and accent are the theme's in light and dark device settings; without one the grey palette shows", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Plan is ready") })]);
  const palette = webTheme(PI_DARK);
  for (const scheme of ["light", "dark"]) {
    await inScheme(page, scheme, async (themed) => {
      world.theme = undefined;
      await open(themed);
      await themed.getByText("Plan is ready").waitFor();
      assert.deepEqual(await pageColors(themed), scheme === "dark" ? [rgbText("#1b1c1f"), rgbText("#74b6bc"), rgbText("#232428")] : [rgbText("#ececea"), rgbText("#225e66"), rgbText("#ececea")], `the grey palette in ${scheme}`);
      world.theme = webThemeSheet({ fixed: palette });
      await open(themed);
      await themed.getByText("Plan is ready").waitFor();
      assert.deepEqual(await pageColors(themed), [rgbText("#172016"), rgbText("#c6e64a"), rgbText("#1e2a1a")], `the Pi theme whatever the device says: ${scheme}`);
      assert.deepEqual(await themeColor(themed), ["#1e2a1a"], "the browser's chrome takes the band");
      assert.equal(await themed.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "dark");
    });
  }
});

check("theme: a changed theme reaches the open page without a reload, never through the grey palette, and only the newest one lands", async (page) => {
  reset(Array.from({ length: 30 }, (_, index) => session(`s${index}`, { title: `Session ${index}`, status: "running" })));
  world.theme = webThemeSheet({ fixed: webTheme(PI_DARK) });
  await open(page);
  await page.getByText("Session 29").waitFor();
  await page.evaluate(() => scrollTo(0, 240));
  const place = await page.evaluate(() => scrollY);
  assert.equal(place, 240, "the list is long enough to scroll");
  const dark = [rgbText("#172016"), rgbText("#c6e64a"), rgbText("#1e2a1a")];
  assert.deepEqual(await pageColors(page), dark);
  const held = [];
  await page.route(/\/theme\.css\?v=/u, (route) => { held.push(route); });
  // A light theme arrives; its sheet is still loading: the page keeps the theme it has.
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_LIGHT) }); });
  await assertSoon(() => assert.equal(held.length, 1));
  assert.deepEqual(await pageColors(page), dark, "the old theme stays while the new sheet loads");
  // A second change overtakes it: the first sheet, landing late, is dropped.
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_INDIGO) }); });
  await assertSoon(() => assert.equal(held.length, 2));
  await held[0].continue();
  await page.waitForTimeout(300);
  assert.deepEqual(await pageColors(page), dark, "a superseded sheet never shows");
  await held[1].continue();
  await assertSoon(async () => assert.deepEqual(await pageColors(page), [rgbText("#121c2a"), rgbText("#79b9e6"), rgbText("#18243a")]));
  assert.deepEqual(await themeColor(page), ["#18243a"]);
  assert.equal(await page.evaluate(() => scrollY), place, "the reader keeps their place");
  assert.equal(await page.locator("link[data-theme]").count(), 1, "one theme sheet is left");
  await page.unroute(/\/theme\.css\?v=/u);
  // An automatic pair follows the device, and the browser's chrome with it.
  change(() => { world.theme = webThemeSheet({ light: webTheme(PI_LIGHT), dark: webTheme(PI_DARK) }); });
  await page.emulateMedia({ colorScheme: "light" });
  await assertSoon(async () => assert.deepEqual(await themeColor(page), ["#f1f4de"]));
  assert.equal((await pageColors(page))[0], rgbText("#fafbef"));
  await page.emulateMedia({ colorScheme: "dark" });
  await assertSoon(async () => assert.deepEqual(await themeColor(page), ["#1e2a1a"]));
  // Back to no theme: the grey palette returns.
  change(() => { world.theme = undefined; });
  await assertSoon(async () => assert.equal((await pageColors(page))[0], rgbText("#1b1c1f")));
});

check("theme: a sheet that was replaced never lands, even when the theme changes back to it, and a failed sheet is asked for again with no new snapshot", async (page) => {
  reset([session("a", { title: "Only one", status: "running" })]);
  world.theme = webThemeSheet({ fixed: webTheme(PI_DARK) });
  await open(page);
  await page.getByText("Only one").waitFor();
  const dark = [rgbText("#172016"), rgbText("#c6e64a"), rgbText("#1e2a1a")];
  const indigo = [rgbText("#121c2a"), rgbText("#79b9e6"), rgbText("#18243a")];
  // The page asks for indigo; the request reaches the server only after the theme moved to light, and its answer
  // arrives once the theme is back on indigo. The page wants indigo again, but that answer must not land.
  const held = [];
  await page.route(/\/theme\.css\?v=/u, (route) => { held.push(route); });
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_INDIGO) }); });
  await assertSoon(() => assert.equal(held.length, 1));
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_LIGHT) }); });
  await assertSoon(() => assert.equal(held.length, 2));
  const late = await held[0].fetch();
  const lateBody = await late.text();
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_INDIGO) }); });
  await page.waitForTimeout(300);
  await held[0].fulfill({ status: late.status(), headers: late.headers(), body: lateBody });
  await held[1].continue().catch(() => {});
  await page.unroute(/\/theme\.css\?v=/u);
  await page.waitForTimeout(300);
  assert.notDeepEqual((await pageColors(page))[0], rgbText("#fafbef"), "the light sheet never lands under indigo's key");
  await assertSoon(async () => assert.deepEqual(await pageColors(page), indigo), 12_000);
  assert.equal(await page.locator("link[data-theme]").count(), 1, "one theme sheet is left");
  // A sheet that fails to load is asked for again on the next keep-alive, with the fleet quiet.
  let failed = 0;
  await page.route(/\/theme\.css\?v=/u, (route) => failed++ ? route.continue() : route.abort());
  change(() => { world.theme = webThemeSheet({ fixed: webTheme(PI_DARK) }); });
  await assertSoon(async () => assert.deepEqual(await pageColors(page), dark), 12_000);
  assert.ok(failed >= 2, "the failed sheet was asked for again");
  await page.unroute(/\/theme\.css\?v=/u);
});

check("theme: under a dark and a light Pi theme, text, muted, accent and state colours read at 4.5:1 and control edges at 3:1 on the page's own surfaces", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Plan is ready") })]);
  for (const source of [PI_DARK, PI_LIGHT]) {
    world.theme = webThemeSheet({ fixed: webTheme(source) });
    await open(page, "/#/s/a");
    await page.locator(".readout").waitFor();
    const color = (name) => resolved(page, name);
    for (const removed of ["--lcd", "--lcd-text", "--you-wash", "--skirt", "--d-press"]) assert.equal(await token(page, removed), "");
    for (const surface of ["--page", "--band", "--plate", "--paper", "--soft", "--chosen"]) {
      for (const ink of ["--text", "--muted", "--accent", "--success", "--warning", "--error"]) assert.ok(contrast(await color(ink), await color(surface)) >= 4.5, `${ink} on ${surface}`);
    }
    for (const surface of ["--page", "--band", "--plate"]) assert.ok(contrast(await color("--edge"), await color(surface)) >= 3, `--edge on ${surface}`);
    assert.ok(contrast(await color("--on-accent"), await color("--accent")) >= 4.5);
    // The drawn Send key and a request's state word, not only the tokens.
    const send = await page.locator("button.send.primary").evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    assert.ok(contrast(send[0], send[1]) >= 4.5, `Send reads: ${send}`);
  }
});

check("theme: /theme.css is a same-origin stylesheet that is never cached, and the page's content policy is unchanged", async () => {
  reset([session("a")]);
  world.theme = webThemeSheet({ fixed: webTheme(PI_DARK) });
  const sheet = await fetch(`${base}/theme.css?v=${world.theme.key}`);
  assert.equal(sheet.status, 200);
  assert.equal(sheet.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(sheet.headers.get("cache-control"), "no-cache");
  assert.equal(await sheet.text(), world.theme.css);
  world.theme = undefined;
  assert.equal(await (await fetch(`${base}/theme.css`)).text(), "");
  const html = await fetch(`${base}/`);
  assert.equal(html.headers.get("content-security-policy"), "default-src 'self'; frame-ancestors 'none'");
  assert.match(await html.text(), /<link rel="stylesheet" href="\/app\.css">\n<link rel="stylesheet" href="\/theme\.css" data-theme>/u);
});

/** What `pageColors()` reads under a theme: the list's band sits on the rail, page in a light theme and band in a dark one. */
const piLook = (source) => { const { scheme, tokens } = webTheme(source); return [tokens["--page"], tokens["--accent"], tokens[scheme === "dark" ? "--band" : "--page"]].map(rgbText); };
const DARK_LOOK = piLook(PI_DARK);
const INDIGO_LOOK = piLook(PI_INDIGO);
const themeSheet = (page) => page.getByRole("dialog", { name: "Theme" });
const looks = (page, colors, why) => assertSoon(async () => assert.deepEqual(await pageColors(page), colors, why));
const themeWrites = () => world.calls.filter((call) => call.startsWith("theme:"));
/** The picker over a fleet, with `pi-dark` saved, opened from the bell. */
async function openThemes(page) {
  world.theme ??= piSheet("pi-dark");
  await open(page);
  await page.locator(".list .row").first().waitFor();
  await page.getByRole("button", { name: "Notifications" }).click();
  await page.locator("dialog").getByRole("button", { name: "Theme…" }).click();
  await themeSheet(page).getByRole("radio", { name: "pi-dark" }).waitFor();
}

check("theme picker: a row previews on this page only, and Cancel, Esc, Back, a tap outside and another sheet restore the saved theme", async (page) => {
  reset([session("a", { status: "running" })]);
  world.theme = piSheet("pi-dark");
  await withPage(page, { viewport: VIEWPORT, hasTouch: true }, async (other) => {
    await open(other);
    await other.locator(".list .row").first().waitFor();
    const ways = [
      () => themeSheet(page).getByRole("button", { name: "Cancel" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.goBack(),
      () => page.mouse.click(195, 100),
      () => page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+k`),
    ];
    for (const [index, leave] of ways.entries()) {
      await openThemes(page);
      assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-dark" }).isChecked(), true);
      await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
      await looks(page, INDIGO_LOOK, `previewed ${index}`);
      assert.deepEqual(await themeColor(page), ["#18243a"]);
      assert.equal(await resolved(page, "--diff-del"), rgbText(webTheme(PI_INDIGO).tokens["--diff-del"]), "diff lines preview too");
      // A built-in has no web palette: the preview is the page's own.
      await themeSheet(page).getByRole("radio", { name: /^light/u }).check();
      await assertSoon(async () => assert.notEqual((await pageColors(page))[1], INDIGO_LOOK[1]));
      assert.notEqual((await pageColors(page))[0], DARK_LOOK[0]);
      await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
      await looks(page, INDIGO_LOOK);
      await leave();
      await looks(page, DARK_LOOK, `restored ${index}`);
      assert.deepEqual(await themeColor(page), ["#1e2a1a"]);
      assert.equal(await page.locator('link[href*="theme-preview"]').count(), 0);
    }
    assert.deepEqual(await pageColors(other), DARK_LOOK, "another device never changes");
  });
  assert.deepEqual(themeWrites(), []);
});

check("theme picker: Use theme saves the choice with the sync choice, for every page, and the look never flashes back", async (page) => {
  reset([session("a", { status: "running" })]);
  await openThemes(page);
  await withPage(page, { viewport: VIEWPORT, hasTouch: true }, async (other) => {
    await open(other);
    await looks(other, DARK_LOOK);
    await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
    await looks(page, INDIGO_LOOK);
    await themeSheet(page).getByRole("checkbox", { name: "Same theme in Pi and all sessions" }).uncheck();
    // The saved sheet arrives late: the preview stands in for it.
    const late = [];
    await page.route(/\/theme\.css\?v=/u, (route) => { late.push(route); });
    await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
    await page.getByText("Theme saved").waitFor();
    assert.equal(await themeSheet(page).count(), 0);
    await assertSoon(() => assert.ok(late.length));
    assert.deepEqual(await pageColors(page), INDIGO_LOOK, "while the saved sheet loads");
    for (const route of late) await route.continue();
    await page.unroute(/\/theme\.css\?v=/u);
    await assertSoon(async () => assert.equal(await page.locator('link[href*="theme-preview"]').count(), 0));
    assert.deepEqual(await pageColors(page), INDIGO_LOOK);
    await looks(other, INDIGO_LOOK, "the other device follows");
  });
  assert.deepEqual(themeWrites(), ["theme:pi-indigo:false"]);
  // Opened again it shows what is saved; a note on a saved theme is told.
  world.themeNote = "running sessions keep their theme: disk full";
  await page.getByRole("button", { name: "Notifications" }).click();
  await page.locator("dialog").getByRole("button", { name: "Theme…" }).click();
  assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).isChecked(), true);
  assert.equal(await themeSheet(page).getByRole("checkbox", { name: "Same theme in Pi and all sessions" }).isChecked(), false);
  await themeSheet(page).getByRole("radio", { name: "pi-light" }).check();
  await looks(page, piLook(PI_LIGHT));
  // Another device saves a newer theme before this one's sheet lands: the preview gives way to it.
  const overtaken = [];
  await page.route(/\/theme\.css\?v=/u, (route) => { overtaken.push(route); });
  await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
  await page.getByText("Theme saved · running sessions keep their theme: disk full").waitFor();
  await assertSoon(() => assert.ok(overtaken.length));
  change(() => { world.theme = piSheet("pi-dark"); });
  await assertSoon(() => assert.ok(overtaken.length > 1));
  for (const route of overtaken) await route.continue().catch(() => {});
  await page.unroute(/\/theme\.css\?v=/u);
  await looks(page, DARK_LOOK, "the newer theme shows");
  assert.equal(await page.locator('link[href*="theme-preview"]').count(), 0);
});

check("theme picker: a saved sheet that is refused or fails never leaves the preview behind", async (page) => {
  reset([session("a", { status: "running" })]);
  await openThemes(page);
  await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
  await looks(page, INDIGO_LOOK);
  // Another device's newer theme is on this page before the save's own answer arrives.
  let answer;
  await page.route("**/api/theme", async (route) => { const response = await route.fetch(); answer = () => route.fulfill({ response }); });
  await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
  await assertSoon(() => assert.ok(answer));
  change(() => { world.theme = piSheet("pi-light"); });
  await assertSoon(async () => assert.equal(await page.locator("link[data-theme]").getAttribute("href"), `/theme.css?v=${world.theme.key}`));
  await answer();
  await page.getByText("Theme saved").waitFor();
  await looks(page, piLook(PI_LIGHT), "the newer theme shows");
  assert.equal(await page.locator('link[href*="theme-preview"]').count(), 0);
});

check("theme picker: a late second read of the choices never redraws a picker in use, and an offline preview says so", async (page) => {
  reset([session("a", { status: "running" })]);
  world.theme = piSheet("pi-dark");
  await open(page);
  await page.locator(".list .row").first().waitFor();
  const reads = [];
  await page.route("**/api/themes", (route) => { reads.push(route); });
  const start = async () => { await page.getByRole("button", { name: "Notifications" }).click(); await page.locator("dialog").getByRole("button", { name: "Theme…" }).click(); };
  await start();
  await assertSoon(() => assert.equal(reads.length, 1));
  await page.keyboard.press("Escape");
  await start();
  await assertSoon(() => assert.equal(reads.length, 2));
  await reads[1].continue();
  await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
  await reads[0].continue();
  await page.waitForTimeout(200);
  assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).isChecked(), true);
  await looks(page, INDIGO_LOOK);
  await page.context().setOffline(true);
  await themeSheet(page).getByRole("radio", { name: "pi-light" }).check();
  await themeSheet(page).getByText(/^This theme could not be shown/u).waitFor();
  await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
  await themeSheet(page).getByText(/^Not confirmed/u).waitFor();
  // Back to the saved theme with no connection: its sheet never left the page.
  await themeSheet(page).getByRole("button", { name: "Cancel" }).click();
  await looks(page, DARK_LOOK);
  await page.context().setOffline(false);
  assert.deepEqual(themeWrites(), []);
});

check("theme picker: t is text in a reply and starts a typed answer in the answer form", async (page) => {
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  world.pending.set("ask", [QUESTION]);
  await desktop(page, async (wide) => {
    await openSession(wide, "ask");
    await wide.locator(".qform [type=radio]").first().focus();
    await wide.keyboard.press("t");
    await assertSoon(async () => assert.equal(await wide.evaluate(() => document.activeElement.matches("textarea, input[type=text]") && Boolean(document.activeElement.closest("[data-answer]"))), true));
    await wide.keyboard.type("text");
    assert.equal(await wide.evaluate(() => document.activeElement.value), "text");
    change(() => { world.pending.clear(); world.sessions = [session("a")]; });
    await openSession(wide, "a");
    await reply(wide).focus();
    await wide.keyboard.type("that");
    assert.equal(await reply(wide).inputValue(), "that");
    assert.equal(await themeSheet(wide).count(), 0);
    await wide.keyboard.press("Escape");
    await wide.keyboard.press("t");
    await themeSheet(wide).getByRole("radio", { name: "pi-dark" }).waitFor();
  });
});

check("theme picker: Automatic takes a light and a dark theme, and each device shows its own side", async (page) => {
  reset([session("a", { status: "running" })]);
  await page.emulateMedia({ colorScheme: "dark" });
  await openThemes(page);
  const picker = themeSheet(page);
  await picker.getByLabel("Dark theme").selectOption("pi-indigo");
  assert.equal(await picker.getByRole("radio", { name: /^Automatic/u }).isChecked(), true, "choosing a side chooses Automatic");
  await looks(page, INDIGO_LOOK);
  await picker.getByLabel("Light theme").selectOption("pi-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await looks(page, DARK_LOOK);
  // The pair stays while a fixed theme is looked at.
  await picker.getByRole("radio", { name: "pi-light" }).check();
  await picker.getByRole("radio", { name: /^Automatic/u }).check();
  await picker.getByRole("button", { name: "Use theme" }).click();
  await page.getByText("Theme saved").waitFor();
  assert.deepEqual(themeWrites(), ["theme:pi-dark/pi-indigo:true"]);
});

check("theme picker: a failed save says why, keeps the choice, and changes no other page", async (page) => {
  reset([session("a", { status: "running" })]);
  await openThemes(page);
  await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
  world.actionError = "global settings: disk full";
  await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
  await themeSheet(page).getByText("Not saved · global settings: disk full").waitFor();
  assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).isChecked(), true);
  await themeSheet(page).getByRole("button", { name: "Cancel" }).click();
  await looks(page, DARK_LOOK);
  // The answer to a picker already closed still arrives.
  await openThemes(page);
  world.hold = null;
  await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
  await themeSheet(page).getByRole("button", { name: "Use theme" }).click();
  await assertSoon(() => assert.ok(world.hold));
  // While it saves the choice cannot change, by finger or key; Esc still leaves.
  await themeSheet(page).getByText("Saving…").waitFor();
  await themeSheet(page).getByRole("radio", { name: "pi-light", includeHidden: true }).click({ force: true });
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(200);
  assert.deepEqual(await pageColors(page), INDIGO_LOOK);
  await page.keyboard.press("Escape");
  await looks(page, DARK_LOOK);
  world.hold();
  await page.getByText("Theme: Not saved · global settings: disk full").waitFor();
});

check("theme picker: a theme saved elsewhere moves an untouched picker, never a preview, and Cancel then leads to it", async (page) => {
  reset([session("a", { status: "running" })]);
  await openThemes(page);
  const elsewhere = (setting) => change(() => { world.saved = { setting, syncPi: true }; world.theme = piSheet(setting); });
  elsewhere("pi-light");
  await assertSoon(async () => assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-light" }).isChecked(), true));
  await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).check();
  await looks(page, INDIGO_LOOK);
  elsewhere("pi-dark");
  await assertSoon(async () => assert.equal(await page.locator('link[data-theme]').getAttribute("href"), `/theme.css?v=${world.theme.key}`));
  await page.waitForTimeout(200);
  assert.deepEqual(await pageColors(page), INDIGO_LOOK, "the preview stays");
  assert.equal(await themeSheet(page).getByRole("radio", { name: "pi-indigo" }).isChecked(), true);
  await themeSheet(page).getByRole("button", { name: "Cancel" }).click();
  await looks(page, DARK_LOOK);
});

check("theme picker: on desktop it opens with t and from All actions, arrows preview and Enter saves; the page beside it is not dimmed", async (page) => {
  reset([session("a", { status: "running" })]);
  world.theme = piSheet("pi-dark");
  await desktop(page, async (wide) => {
    await open(wide);
    await wide.locator(".list .row").first().waitFor();
    await wide.keyboard.press("t");
    const picker = themeSheet(wide);
    await picker.getByRole("radio", { name: "pi-dark" }).waitFor();
    await wide.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await wide.keyboard.press(":");
    await palItem(wide, /^Theme…/u).click();
    await assertSoon(async () => assert.equal(await picker.getByRole("radio", { name: "pi-dark" }).evaluate((el) => el === document.activeElement), true));
    await wide.keyboard.press("ArrowDown");
    await wide.keyboard.press("ArrowDown");
    await looks(wide, INDIGO_LOOK);
    assert.equal(await wide.locator("dialog").evaluate((el) => getComputedStyle(el, "::backdrop").backgroundColor), "rgba(0, 0, 0, 0)");
    await wide.keyboard.press("Enter");
    await wide.getByText("Theme saved").waitFor();
    await picker.waitFor({ state: "hidden" });
  });
  assert.deepEqual(themeWrites(), ["theme:pi-indigo:true"]);
});

check("theme picker: a phone keeps a third of the page in view, every control is 44px, and a theme without web colours says so", async (page) => {
  reset([session("a", { status: "running" })]);
  await openThemes(page);
  const picker = themeSheet(page);
  await page.waitForTimeout(300);
  assert.ok((await picker.boundingBox()).y > VIEWPORT.height / 3);
  const small = await picker.locator("button, .option, select").evaluateAll((all) => all.map((el) => [el.textContent.slice(0, 20), Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
  assert.deepEqual(small, []);
  assert.equal(await picker.getByText("The web keeps its own colours").count(), 2, "Pi's two built-ins");
  assert.equal(await picker.locator(".theme-marks").count(), 3);
  const wide = await picker.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(wide <= 0, `no sideways scroll: ${wide}`);
  // A saved theme that is gone is named, and nothing can be saved before a choice.
  await picker.getByRole("button", { name: "Cancel" }).click();
  world.saved = { setting: "gone", syncPi: true };
  await openThemes(page);
  await picker.getByText("gone is not installed").waitFor();
  assert.equal(await picker.getByRole("button", { name: "Use theme" }).isDisabled(), true);
  await picker.getByRole("radio", { name: "pi-light" }).check();
  assert.equal(await picker.getByRole("button", { name: "Use theme" }).isDisabled(), false);
});

// `SHOTS=<dir> node scripts/web-check.mjs "theme screenshots"`: every screen under a dark and a light Pi theme, and the
// list under the page's own palette.
check("theme screenshots", async (page) => {
  if (!process.env.SHOTS) return;
  const desk = { width: 1440, height: 900 };
  const talk = () => {
    const start = Date.now() - 7 * 60_000;
    say("badge", "user", "install it so I can test", start);
    work("badge", "Tests pass; building the package.", [["bash", { command: "git merge main" }], ["bash", { command: "npm test" }], ["read", { path: "/repo/src/web/theme.ts" }]], start + 1000);
    say("badge", "assistant", "**To test**\n\n1. Press `q` in the dashboard, then run `pi-hub`. Your sessions keep running.\n2. Run `/reload` in each orchestrator session.\n\nIt maps `a -> b` when `a != b`:\n\n```js\nconst next = (a) => a + 1;\n```\n\n| Suite | Result |\n|---|---|\n| unit | 2167 pass |\n\nHub and Rules are installed from the branch.", Date.now() - 60_000);
  };
  const shots = [
    ["list", VIEWPORT, "/", REQUEST_FLEET, async (p) => { await p.locator(".list-dock .next-key").waitFor(); }],
    ["list", desk, "/", REQUEST_FLEET, async (p) => { await p.locator("#app .qform, #app .conversation-key").first().waitFor(); }],
    ["list", { width: 820, height: 1000 }, "/", REQUEST_FLEET, async (p) => { await p.locator(".answer-key").first().waitFor(); }],
    ["session", VIEWPORT, "/#/s/badge", REQUEST_FLEET, async (p) => { await p.locator(".block").waitFor(); }],
    ["session", desk, "/#/s/badge", REQUEST_FLEET, async (p) => { await p.locator(".block").waitFor(); await p.locator(".turn-head").first().click(); await p.locator(".tool-run").first().waitFor(); }],
    ["palette", VIEWPORT, "/#/s/badge", REQUEST_FLEET, async (p) => { await p.locator(".chat-band").getByRole("button", { name: "Search" }).click(); await palette(p).waitFor(); }],
    ["form", VIEWPORT, "/#/s/lps", REQUEST_FLEET, async (p) => { await p.locator(".dock-form .form-key").waitFor(); }],
    ["board", { width: TABLET, height: 900 }, "/#/board", BOARD_FLEET, async (p) => { await lanes(p).first().waitFor(); }],
    ["board", desk, "/#/board", BOARD_FLEET, async (p) => { await lanes(p).first().waitFor(); }],
    ["usage", VIEWPORT, "/#/usage", BOARD_FLEET, async (p) => { await usage(p).locator(".usage-bars").waitFor(); }],
    ["usage", desk, "/#/usage", BOARD_FLEET, async (p) => { await usage(p).locator(".usage-bars").waitFor(); }],
    ["new", VIEWPORT, "/", MOCK_LIST, async (p) => { await p.getByRole("button", { name: "New session" }).click(); await p.getByRole("radio", { name: /beta/u }).check(); }],
    ["help", VIEWPORT, "/", MOCK_LIST, async (p) => { await p.getByRole("button", { name: "Notifications" }).click(); await p.locator("dialog").getByRole("button", { name: "Help" }).click(); }],
    ...[VIEWPORT, { width: 820, height: 1000 }, desk].map((viewport) => ["picker", viewport, "/", REQUEST_FLEET, async (p) => { await p.getByRole("button", { name: "Notifications" }).click(); await p.locator("dialog").getByRole("button", { name: "Theme…" }).click(); await themeSheet(p).getByRole("radio", { name: "pi-dark" }).waitFor(); }]),
  ];
  const themes = [["dark", PI_DARK, "dark"], ["light", PI_LIGHT, "light"], ["grey", undefined, "dark"]];
  for (const [theme, source, scheme] of themes) for (const [name, viewport, path, fleet, show] of shots) {
    if (!source && !(name === "list" && viewport === VIEWPORT)) continue;
    reset(fleet());
    world.theme = source && webThemeSheet({ fixed: webTheme(source) });
    world.pending.set("lps", [POLICY]);
    world.usage = USAGE_DATA();
    talk();
    await shoot(page, { viewport, colorScheme: scheme, hasTouch: viewport === VIEWPORT, deviceScaleFactor: 1 }, path, async (p) => { await show(p); await hubFonts(p); },
      `theme-${name}-${viewport.width}-${theme}.png`, 400);
  }
});

// ---- web-quiet-007: page widths ----

/** An element's left edge, width and right margin in the window. */
const spanOf = (page, selector) => page.locator(selector).first().evaluate((el) => { const box = el.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.width), Math.round(innerWidth - box.right)]; });

check("widths: Hub and the tabs stay put across Inbox, Board and Usage", async (page) => {
  reset(BOARD_FLEET());
  world.usage = USAGE_DATA();
  const positions = () => page.locator(".brand:visible, .tabs .tab:visible").evaluateAll((items) => items.map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height, getComputedStyle(el).fontSize];
  }));
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await page.locator(".list-band").waitFor();
    await hubFonts(page);
    const inbox = await positions();
    if (width === 1440) {
      await page.getByRole("button", { name: "Hide session list" }).click();
      await page.locator("#app > .list").waitFor();
      assert.deepEqual(await positions(), inbox, "standalone Inbox");
      assert.deepEqual(await spanOf(page, "#app > .list"), [360, 720, 360], "the list keeps its reading width");
    }
    for (const view of ["Board", "Usage"]) {
      await page.locator(".tabs").getByRole("button", { name: view }).click();
      await page.locator(".view-band .tab[aria-current]", { hasText: view }).waitFor();
      assert.deepEqual(await positions(), inbox, `${view} at ${width}`);
    }
  }
});

check("widths: Usage is one column up to 1100 points, centred on a wide window and edge to edge below that", async (page) => {
  reset(BOARD_FLEET());
  world.usage = USAGE_DATA();
  for (const [width, expected] of [[1440, [170, 1100, 170]], [1920, [410, 1100, 410]], [1100, [0, 1100, 0]], [820, [0, 820, 0]], [390, [0, 390, 0]]]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/usage");
    await usage(page).locator(".usage-bars").waitFor();
    assert.deepEqual(await spanOf(page, ".usage"), expected, `Usage at ${width}`);
    assert.deepEqual(await spanOf(page, "#app .view-band"), [0, width, 0], `full-width header at ${width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
});

check("widths: the Inbox fills the window from the tablet step up to the split layout", async (page) => {
  reset([session("a", { title: "Session a", status: "waiting", ...attention("ready", "r1", "Plan is ready") }), session("b", { status: "running" })]);
  for (const width of [760, 820, 899]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await page.getByText("Plan is ready").waitFor();
    assert.deepEqual(await spanOf(page, "#app .list"), [0, width, 0], `the list at ${width}`);
    assert.deepEqual(await spanOf(page, "#app .list-band"), [0, width, 0], `its band at ${width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
  // A session keeps its reading column below the split layout.
  await page.setViewportSize({ width: 880, height: 900 });
  await openSession(page, "a");
  assert.deepEqual(await spanOf(page, "#app"), [80, 720, 80], "a session at 880");
});

check("session sheet: preview and conversation share one centred column without shifting the title, prose, request or reply", async (page) => {
  reset([{ ...MODEL(), status: "waiting", ...attention("ready", "r1", "Ready for review.") }]);
  say("a", "assistant", "The checks passed.");
  for (const width of [390, TABLET, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, width >= 900 ? "/" : "/#/preview/a");
    await page.locator(".preview-headline").waitFor();
    await hubFonts(page);
    assert.equal(await page.locator(".preview-band button:is(.ro-summary, .all-actions)").count(), 0);
    await page.locator(".preview-band button.ro-model").waitFor();
    await page.keyboard.press("i");
    assert.equal(await page.locator(".card-body").count(), 0, "no interactive summary in a preview");
    const [start, stage] = await spanOf(page, "#stage");
    const inset = width < TABLET ? 16 : 24;
    const left = start + Math.max(0, (stage - 720) / 2) + inset;
    const right = start + stage - (left - start);
    const edges = async (selectors) => {
      for (const selector of selectors) {
        const [x, w] = await spanOf(page, `#app ${selector}`);
        assert.ok(Math.abs(x - left) <= 1 && Math.abs(x + w - right) <= 1, `${selector} at ${width}: ${x}–${x + w}, expected ${left}–${right}`);
      }
    };
    await edges([".band-row", ".readout", ".preview-headline", ".compose"]);
    const title = await spanOf(page, "#app .band-name");
    await page.locator(".conversation-key").click();
    await page.locator(".turn.is-assistant p").waitFor();
    await edges([".band-row", ".readout", ".turn.is-assistant p", ".block", ".compose"]);
    assert.equal((await spanOf(page, "#app .band-name"))[0], title[0], `title at ${width}`);
  }
});

// ---- web-quiet-007: session text size ----

check("type: a session's replies and your own messages are set at 15px on a phone and 16px from the tablet step, with code and tables a step under; the reply box stays 16px", async (page) => {
  reset([session("a", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r1", kind: "ready", text: "A different closing line.", recommendation: "Review the PR." } } })]);
  say("a", "user", "install it so I can test");
  say("a", "assistant", "The branch is installed and every check passes.\n\n- one\n- two\n\n```js\nconst next = (a) => a + 1;\n```\n\n| Suite | Result |\n|---|---|\n| unit | pass |");
  const size = (selector) => page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  for (const [width, prose] of [[390, 15], [TABLET, 16], [1440, 16]]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/#/s/a");
    await page.getByText("every check passes").waitFor();
    assert.equal(await size(".turn.is-assistant .turn-body p"), prose, `a reply at ${width}`);
    assert.equal(await size(".turn.is-assistant .turn-body li"), prose, `a list item at ${width}`);
    assert.equal(await size(".turn.is-user .turn-body"), prose, `your message at ${width}`);
    assert.equal(await size(".block .pre"), prose, `the request card's text at ${width}`);
    for (const [name, selector] of [["a code block", ".md-code pre"], ["a table", ".md table"]]) {
      const got = await size(selector);
      assert.ok(got >= prose * 0.85 && got < prose, `${name} at ${width} is ${got}px beside ${prose}px prose`);
    }
    assert.equal(await size(".dock textarea"), 16, `the reply box at ${width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}`);
  }
});

// ---- mobile-supervision-002: jump to a turn ----

const SKILL_ONLY = '<skill name="review" location="/s/review/SKILL.md">\nReview body\n</skill>';
/** A conversation of `pages` twenty-item pages: prompts with repeated text, a skill-only prompt, an untimed prompt, notes, tool calls and replies. */
function turnsFixture(id, rounds) {
  const start = Date.now() - rounds * 10 * 60_000;
  for (let round = 1; round <= rounds; round += 1) {
    const at = start + round * 10 * 60_000;
    if (round === 3) say(id, "user", SKILL_ONLY, at);
    else if (round === 5) {
      // No time: an extension older than message times.
      const entry = say(id, "user", `Prompt ${round}: check the leak`);
      delete entry.timestamp;
    } else say(id, "user", round % 4 === 0 ? "Same words" : `Prompt ${round}: check the leak`, at);
    work(id, `Looking ${round}`, [["bash", { command: `npm test ${round}` }]], at + 1_000);
    say(id, "assistant", `Answer ${round}\nsecond line\nthird line`, at + 2_000);
  }
}
const turnList = (page) => palette(page).locator(".pal-item");
const turnLabels = (page) => palette(page).locator(".pal-item .pal-prompt").allTextContents();
async function openTurnsStep(page) {
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, "Jump to turn…").click();
  await palette(page).locator(".pal-head", { hasText: "Jump to turn" }).waitFor();
}
/** The prompt's place under the band and the summary drop: just under, never behind them. */
const underBand = (page, text) => page.evaluate((words) => {
  const turn = [...document.querySelectorAll(".turn.is-user")].find((el) => el.textContent.includes(words));
  const band = document.querySelector(".chat-band").getBoundingClientRect().bottom;
  return Math.round(turn.getBoundingClientRect().top - band);
}, text);

for (const [width, name] of [[VIEWPORT.width, "phone"], [WIDE.width, "desktop"]]) {
  check(`turns (${name}): Jump to turn lists loaded prompts oldest first, jumps to the exact one, keeps the draft and writes nothing`, async (page) => {
    await withPage(page, width === WIDE.width ? { viewport: WIDE } : { viewport: VIEWPORT, hasTouch: true }, async (view) => {
      reset([session("a", { title: "Leak hunt" })]);
      turnsFixture("a", 12);
      world.extraItems = [];
      await openChat(view);
      await reply(view).fill("half a thought");
      await reply(view).evaluate((box) => box.blur());
      const writes = world.calls.length;
      const opens = world.opens.length;
      await openTurnsStep(view);
      // The newest page holds the last 20 items, rounds 7–12: their prompts, oldest first, none from notes, tools or replies.
      const labels = await turnLabels(view);
      assert.deepEqual(labels, ["Prompt 7: check the leak", "Same words", "Prompt 9: check the leak", "Prompt 10: check the leak", "Prompt 11: check the leak", "Same words"]);
      // The newest prompt is picked first; the step starts with Earlier and ends with Latest.
      assert.equal(await turnList(view).first().locator(".pal-label").textContent(), "Earlier prompts");
      assert.equal(await turnList(view).last().locator(".pal-label").textContent(), "Latest");
      assert.equal(await palette(view).locator('.pal-item[aria-selected="true"] .pal-prompt').textContent(), "Same words");
      assert.match(await palette(view).locator(".pal-item .pal-lead").first().textContent(), /\d/u, "a time beside a timed prompt");
      // The first of the two repeated prompts: the exact item, not the first match of its text.
      const firstSame = turnList(view).filter({ hasText: "Same words" }).first();
      await firstSame.click();
      await palette(view).waitFor({ state: "detached" });
      await view.waitForTimeout(200);
      const target = await view.evaluate(() => {
        const prompts = [...document.querySelectorAll(".turn.is-user")];
        const band = document.querySelector(".chat-band").getBoundingClientRect().bottom;
        const same = prompts.filter((el) => el.textContent.includes("Same words"));
        return { first: Math.round(same[0].getBoundingClientRect().top - band), second: Math.round(same[1].getBoundingClientRect().top - band), focused: document.activeElement === same[0] };
      });
      assert.ok(target.first >= 0 && target.first <= 16, `the first Same words sits under the band: ${JSON.stringify(target)}`);
      assert.ok(target.second > target.first + 50, "not the later Same words");
      assert.equal(target.focused, true, "the jumped-to prompt takes focus");
      await view.locator(".pill", { hasText: "Latest" }).waitFor();
      // Earlier prompts loads one page, keeps the pick and lists the skill-only prompt by its folded name.
      await openTurnsStep(view);
      await palItem(view, "Earlier prompts").click();
      await view.waitForFunction(() => [...document.querySelectorAll(".pal-prompt")].some((el) => el.textContent === "/review"));
      const more = await turnLabels(view);
      assert.deepEqual(more.slice(0, 4), ["Prompt 1: check the leak", "Prompt 2: check the leak", "/review", "Same words"]);
      assert.equal(more.includes("Prompt 5: check the leak"), true, "an untimed prompt is listed");
      const untimed = turnList(view).filter({ hasText: "Prompt 5: check the leak" });
      assert.equal(await untimed.locator(".pal-lead").textContent(), "", "no time for an untimed prompt");
      assert.equal(await palette(view).locator(".pal-item", { hasText: "Earlier prompts" }).count(), 0, "the start of the conversation has no Earlier");
      // Typing narrows the prompts and picks the first match; Enter jumps there.
      await palField(view).fill("Prompt 2");
      assert.equal(await palette(view).locator('.pal-item[aria-selected="true"] .pal-prompt').textContent(), "Prompt 2: check the leak");
      await palField(view).fill("");
      await turnList(view).filter({ hasText: "/review" }).click();
      await palette(view).waitFor({ state: "detached" });
      await view.waitForTimeout(200);
      const skill = await view.evaluate(() => {
        const turn = [...document.querySelectorAll(".turn.is-user")].find((el) => el.querySelector(".attach summary")?.textContent === "/review");
        return Math.round(turn.getBoundingClientRect().top - document.querySelector(".chat-band").getBoundingClientRect().bottom);
      });
      assert.ok(skill >= 0 && skill <= 16, `the skill-only prompt sits under the band: ${skill}`);
      // Latest returns to the live end; the draft stays, nothing was written or stamped.
      await view.locator(".pill", { hasText: "Latest" }).click();
      await view.waitForTimeout(300);
      assert.ok(await fromEnd(view) <= 2, "Latest returns to the end");
      assert.equal(await view.locator(".pill").count(), 0);
      assert.equal(await reply(view).inputValue(), "half a thought");
      assert.equal(world.calls.length, writes, `no writes: ${world.calls.slice(writes)}`);
      assert.equal(world.opens.length, opens, "no open stamps");
    });
  });
}

check("turns: a live arrival while reading a jumped-to prompt near the end shows New messages and keeps the place", async (page) => {
  reset([session("a")]);
  turnsFixture("a", 3);
  await openChat(page);
  await openTurnsStep(page);
  // The newest prompt sits inside the follow margin: the jump must still hold the reader there.
  await turnList(page).filter({ hasText: "Prompt 2: check the leak" }).click();
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  const y = await page.evaluate(() => window.scrollY);
  const at = await underBand(page, "Prompt 2: check the leak");
  // Reopened, the step picks the prompt jumped to, though it sits below the line near the end.
  await openTurnsStep(page);
  assert.equal(await palette(page).locator('.pal-item[aria-selected="true"] .pal-prompt').textContent(), "Prompt 2: check the leak");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.scrollY), y, "closing the step keeps the place");
  say("a", "assistant", "Arrived while reading");
  await page.locator(".pill", { hasText: "New messages" }).waitFor({ timeout: 4_000 });
  assert.equal(await page.evaluate(() => window.scrollY), y, "the reader stays");
  assert.equal(await underBand(page, "Prompt 2: check the leak"), at);
  await page.locator(".pill").click();
  await page.waitForTimeout(300);
  assert.ok(await fromEnd(page) <= 2);
  await turnWith(page, "Arrived while reading").waitFor();
});

check("turns: an empty or failed earlier page offers Retry in the step without looping; a changed chat drops the step", async (page) => {
  reset([session("a")]);
  // Only agent output on the newest page: no prompt loaded.
  say("a", "user", "Very first prompt");
  for (let index = 0; index < 22; index += 1) say("a", "assistant", `Note ${index}`);
  await openChat(page);
  // Every Earlier request the page sends, also those the stub refuses.
  let earlierSent = 0;
  page.on("request", (request) => { if (request.url().includes("/conversation?before=")) earlierSent += 1; });
  await openTurnsStep(page);
  await palette(page).getByText("No prompts loaded").waitFor();
  world.failEarlier = new Error("Session interaction timed out");
  const before = earlierSent;
  await palItem(page, "Earlier prompts").click();
  await palItem(page, /^Retry earlier prompts/u).waitFor();
  await palette(page).getByText(/Could not load earlier messages · /u).waitFor();
  await page.waitForTimeout(1_500);
  assert.equal(earlierSent, before + 1, "one request, no automatic retries");
  world.failEarlier = undefined;
  await palItem(page, /^Retry earlier prompts/u).click();
  await palette(page).locator(".pal-prompt", { hasText: "Very first prompt" }).waitFor();
  assert.equal(earlierSent, before + 2, "one more request for Retry");
  // A new conversation under the open step: the step and its prompts go, as any step bound to the old one does.
  change(() => { world.sessions = [session("a", { piSessionId: "pi-a-new", interaction: { version: 1, instanceId: "inst-a-new" } })]; });
  await palette(page).locator(".pal-head", { hasText: "Jump to turn" }).waitFor({ state: "detached", timeout: 4_000 });
  assert.equal(await palette(page).locator(".pal-prompt").count(), 0);
});

check("turns: a subagent's read-only chat jumps too and writes nothing; a preview offers no Jump to turn", async (page) => {
  reset([session("p", { status: "running" }), session("k", { kind: "subagent", parentId: "p", status: "running", agentName: "kid" })]);
  world.bridges.set("k", "ik");
  say("k", "user", "Child task prompt");
  for (let index = 0; index < 8; index += 1) say("k", "assistant", `Child note ${index}\nsecond\nthird`);
  await open(page, "/#/s/p/a/k");
  await turnWith(page, "Child note 7").waitFor();
  const writes = world.calls.filter((call) => !call.startsWith("identify:")).length;
  await openTurnsStep(page);
  await turnList(page).filter({ hasText: "Child task prompt" }).click();
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  const at = await underBand(page, "Child task prompt");
  assert.ok(at >= 0 && at <= 16, `the child's prompt sits under the band: ${at}`);
  await page.locator(".dock .pill", { hasText: "Latest" }).click();
  await page.waitForTimeout(300);
  assert.ok(await fromEnd(page) <= 2);
  assert.equal(world.calls.filter((call) => !call.startsWith("identify:")).length, writes, "no writes");
  // A preview is not a conversation: no step to jump in.
  await open(page, "/#/preview/p");
  await page.getByRole("button", { name: "Search" }).first().click();
  await palette(page).locator(".pal-head", { hasText: "Go" }).waitFor();
  assert.equal(await palItem(page, "Jump to turn…").count(), 0);
});

check("turns: J and K step through prompts on a fine pointer, never while typing, and K at the first loaded prompt says so", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a")]);
    turnsFixture("a", 6);
    await openChat(wide);
    await wide.evaluate(() => document.activeElement?.blur());
    /** The prompt that has focus: its typed words, or its folded skill name. */
    const focused = () => wide.evaluate(() => {
      const el = document.activeElement;
      if (!el?.matches(".turn.is-user")) return undefined;
      return el.querySelector(".attach summary")?.textContent ?? el.querySelector(".turn-body").textContent;
    });
    const steps = [];
    for (const key of ["Shift+K", "Shift+K", "Shift+K", "Shift+K"]) {
      await wide.keyboard.press(key);
      await wide.waitForTimeout(120);
      steps.push(await focused());
    }
    assert.deepEqual(steps, ["Prompt 6: check the leak", "Prompt 5: check the leak", "Same words", "/review"], "K from the end goes back one prompt at a time");
    // A prompt with history above it sits just under the band.
    const at = await wide.evaluate(() => Math.round(document.activeElement.getBoundingClientRect().top - document.querySelector(".chat-band").getBoundingClientRect().bottom));
    assert.ok(at >= 0 && at <= 16, `the prompt sits under the band: ${at}`);
    await wide.keyboard.press("Shift+K");
    await wide.keyboard.press("Shift+K");
    await wide.waitForTimeout(120);
    assert.equal(await focused(), "Prompt 1: check the leak");
    await wide.keyboard.press("Shift+K");
    await wide.locator(".page-status", { hasText: "First prompt" }).waitFor();
    await wide.keyboard.press("Shift+J");
    await wide.waitForTimeout(120);
    assert.equal(await focused(), "Prompt 2: check the leak", "J goes to the next prompt");
    const y = await wide.evaluate(() => window.scrollY);
    // Typing: J and K are letters in the reply box.
    await reply(wide).click();
    await wide.keyboard.type("JK");
    assert.equal(await reply(wide).inputValue(), "JK");
    // Past the newest prompt, J returns to the live end.
    await reply(wide).evaluate((box) => box.blur());
    await wide.evaluate((top) => window.scrollTo(0, top), y);
    for (let index = 0; index < 6; index += 1) await wide.keyboard.press("Shift+J");
    await wide.waitForTimeout(300);
    assert.ok(await fromEnd(wide) <= 2, "J past the newest prompt goes to Latest");
    // At the live end J has nothing after it, and the place stays.
    await wide.keyboard.press("Shift+J");
    await wide.waitForTimeout(200);
    assert.ok(await fromEnd(wide) <= 2, "J at the live end stays");
    // Help names the keys.
    await wide.keyboard.press("?");
    await wide.locator("dialog").getByText("Next or previous prompt in the conversation").waitFor();
  });
});

// ---- web-polish-013: find your way ----

const promptsHead = (page) => palette(page).locator(".pal-head", { hasText: /^Your prompts in / });
const selectedLabel = (page) => palette(page).locator('.pal-item[aria-selected="true"] .pal-label').textContent();
/** Earlier pages read: the palette must never load history by itself. */
const promptReads = () => world.reads.filter((read) => read.options.before).length;

check("find: typing in an open conversation lists its loaded prompts above the filter, and a tap lands on that exchange", async (page) => {
  reset([session("a", { title: "Docs refresh" })]);
  turnsFixture("a", 12);
  say("a", "user", "Can we restore from backups?");
  say("a", "assistant", "Yes: the nightly backup restores in about ten minutes.");
  say("a", "user", "Same words");
  for (let index = 0; index < 8; index += 1) say("a", "assistant", `Later note ${index}\nsecond line\nthird line\nfourth line\nfifth line`);
  await openChat(page);
  const writes = world.calls.length;
  const opens = world.opens.length;
  const reads = promptReads();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  // The field names what it finds here: your prompts too.
  assert.deepEqual(await palField(page).evaluate((el) => [el.placeholder, el.getAttribute("aria-label")]), ["Prompt, session or action", "Find a prompt, session or action"]);
  await palField(page).fill("backup");
  await promptsHead(page).waitFor();
  assert.equal(await promptsHead(page).textContent(), "Your prompts in Docs refresh");
  // The prompts sit directly above the filters; the filter names what it does.
  const order = await palette(page).locator(".pal-head, .pal-item .pal-label").allTextContents();
  assert.deepEqual(order, ["Your prompts in Docs refresh", "Can we restore from backups?", "Filter", "Filter sessions by “backup”"]);
  // Only the prompt matches, so it takes Enter; Enter shows that exchange.
  assert.equal(await selectedLabel(page), "Can we restore from backups?");
  assert.match(await palette(page).locator(".pal-item .pal-lead").first().textContent(), /\d/u, "its time leads it");
  await palette(page).locator(".pal-item", { hasText: "Can we restore from backups?" }).click();
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  const at = await underBand(page, "Can we restore from backups?");
  assert.ok(at >= 0 && at <= 16, `the prompt sits under the band: ${at}`);
  await page.locator(".pill", { hasText: "Latest" }).waitFor();
  // Nothing written, stamped or read for the search: the palette loads no history by itself.
  assert.equal(world.calls.length, writes);
  assert.equal(world.opens.length, opens);
  assert.equal(promptReads(), reads, "no earlier page read");
  // A prompt outside the loaded page is not found: Jump to turn keeps Earlier.
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("Prompt 2:");
  await palette(page).locator(".pal-item", { hasText: "Filter sessions by" }).waitFor();
  assert.equal(await promptsHead(page).count(), 0);
  // Repeated words list each loaded prompt once, oldest first.
  await palField(page).fill("same words");
  await promptsHead(page).waitFor();
  const loaded = await page.locator(".turn.is-user", { hasText: "Same words" }).count();
  assert.ok(loaded >= 2, `two loaded repeats: ${loaded}`);
  assert.deepEqual(await palette(page).locator(".pal-item .pal-prompt").allTextContents(), Array(loaded).fill("Same words"));
  await palette(page).locator(".pal-item", { hasText: "Same words" }).first().click();
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  const same = await page.evaluate(() => {
    const band = document.querySelector(".chat-band").getBoundingClientRect().bottom;
    return [...document.querySelectorAll(".turn.is-user")].filter((el) => el.textContent.includes("Same words")).map((el) => Math.round(el.getBoundingClientRect().top - band));
  });
  // Near the end the page cannot scroll further, so the first one is on screen above the second.
  assert.ok(same[0] >= 0 && same[0] < same[1], `the first of the two: ${same}`);
});

check("find: Enter keeps a matching session or action, an empty page and a preview list no prompts, and a new conversation drops them", async (page) => {
  reset([session("a", { title: "Docs refresh" }), session("b", { title: "Backup audit" })]);
  say("a", "user", "Please rename the backup job");
  say("a", "user", "Check the leak");
  say("a", "assistant", "Done");
  await openChat(page);
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  // A session matches: it keeps Enter, the prompt is listed below it.
  await palField(page).fill("backup");
  await promptsHead(page).waitFor();
  assert.equal(await selectedLabel(page), "Backup audit");
  // An action matches: it keeps Enter over the prompt that holds the same word.
  await palField(page).fill("rename");
  await promptsHead(page).waitFor();
  await palette(page).locator(".pal-item .pal-label", { hasText: "Rename…" }).waitFor();
  assert.equal(await selectedLabel(page), "Rename…");
  // While the actions load, no prompt is listed, so Enter cannot pick one that a loaded action would have beaten.
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  let release;
  await page.route("**/api/commands*", async (route) => { await new Promise((done) => { release = done; }); await route.continue(); });
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("rename");
  await palette(page).locator(".pal-item", { hasText: "Filter sessions by" }).waitFor();
  assert.equal(await promptsHead(page).count(), 0, "no prompts before the actions arrive");
  await assertSoon(() => assert.ok(release));
  release();
  await palette(page).locator(".pal-item .pal-label", { hasText: "Rename…" }).waitFor();
  await promptsHead(page).waitFor();
  assert.equal(await selectedLabel(page), "Rename…");
  await page.unroute("**/api/commands*");
  // A Go entry matches: it keeps Enter too.
  say("a", "user", "Show the usage numbers");
  await turnWith(page, "Show the usage numbers").waitFor();
  await palField(page).fill("usage");
  await promptsHead(page).waitFor();
  assert.equal(await selectedLabel(page), "Usage");
  // No text, no prompts.
  await palField(page).fill("");
  assert.equal(await promptsHead(page).count(), 0);
  // A new conversation under the open palette drops the old one's prompts.
  await palField(page).fill("leak");
  await promptsHead(page).waitFor();
  change(() => { world.sessions = [session("a", { title: "Docs refresh", piSessionId: "pi-a-new", interaction: { version: 1, instanceId: "inst-a-new" } }), world.sessions[1]]; });
  await assertSoon(async () => assert.equal(await promptsHead(page).count(), 0));
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  // A preview is not an open conversation, nor is the list.
  for (const path of ["/#/preview/a", "/"]) {
    await open(page, path);
    await page.getByRole("button", { name: "Search" }).first().click();
    assert.deepEqual(await palField(page).evaluate((el) => [el.placeholder, el.getAttribute("aria-label")]), ["Session, action or filter", "Find a session, action or filter"], path);
    await palField(page).fill("leak");
    await palette(page).locator(".pal-item", { hasText: "Filter sessions by" }).waitFor();
    assert.equal(await promptsHead(page).count(), 0, path);
    await page.keyboard.press("Escape");
  }
  // An empty conversation lists none.
  reset([session("e", { title: "Empty" })]);
  await openSession(page, "e");
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("leak");
  await palette(page).locator(".pal-item", { hasText: "Filter sessions by" }).waitFor();
  assert.equal(await promptsHead(page).count(), 0);
});

check("find: a helper's read-only conversation lists its prompts and writes nothing", async (page) => {
  reset([session("p", { title: "Parent", status: "running" }), session("k", { kind: "subagent", parentId: "p", status: "running", agentName: "kid" })]);
  world.bridges.set("k", "ik");
  say("k", "user", "Map the backup scripts");
  for (let index = 0; index < 8; index += 1) say("k", "assistant", `Child note ${index}\nsecond\nthird`);
  await open(page, "/#/s/p/a/k");
  await turnWith(page, "Child note 7").waitFor();
  const writes = world.calls.filter((call) => !call.startsWith("identify:")).length;
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palField(page).fill("backup");
  await promptsHead(page).waitFor();
  assert.equal(await promptsHead(page).textContent(), "Your prompts in kid");
  await palette(page).locator(".pal-item", { hasText: "Map the backup scripts" }).click();
  await palette(page).waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  const at = await underBand(page, "Map the backup scripts");
  assert.ok(at >= 0 && at <= 16, `the child's prompt sits under the band: ${at}`);
  assert.equal(world.calls.filter((call) => !call.startsWith("identify:")).length, writes, "no writes");
});

/** A long reply with headed sections, as frame C32: the reader stops at Verification. */
function placeFixture(id) {
  say(id, "user", "Summarize the import");
  const section = (name) => `## ${name}\n\n${"Load merchants first. Next, load purchases, then linked refunds. Pause the exporter while the checkpoint changes hands. ".repeat(3)}`;
  const table = "## Verification\n\n| Region | Receipts | Duplicates |\n| --- | ---: | ---: |\n| North | 16,920 | 0 |\n| Central | 25,311 | 0 |\n| South | 8,404 | 0 |";
  say(id, "assistant", [section("Scope"), section("Import order"), table, section("Rollback"), section("Follow-up")].join("\n\n"));
  say(id, "user", "Thanks");
  say(id, "assistant", "You're welcome.");
}
/** A block's top under the band and its first text line's bottom against the dock, as the reader sees them. */
const placeOf = (page, text) => page.evaluate((words) => {
  const el = [...document.querySelectorAll(".transcript .md > *")].find((node) => node.textContent.trim() === words);
  const band = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
  const dock = document.querySelector(".dock").getBoundingClientRect().top;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
  const range = document.createRange();
  range.selectNodeContents(walker.nextNode());
  const line = range.getClientRects()[0];
  return { top: Math.round(el.getBoundingClientRect().top - band), line: Math.round(line.bottom), dock: Math.round(dock) };
}, text);
const placeAt = async (page, text, gap) => {
  await page.evaluate(([words, offset]) => {
    const el = [...document.querySelectorAll(".transcript .md > *")].find((node) => node.textContent.trim() === words);
    const band = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
    window.scrollBy(0, el.getBoundingClientRect().top - band - offset);
  }, [text, gap]);
  await page.waitForTimeout(200);
};
const settle = (page) => page.waitForFunction(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))).then(() => page.waitForTimeout(150));
const readable = (place) => place.top >= -1 && place.line <= place.dock;
/** The first block at or under the reading top: the one whose place a reflow keeps. */
const firstBlock = (page) => page.evaluate(() => {
  const band = (document.querySelector(".card-host") ?? document.querySelector(".chat-band")).getBoundingClientRect().bottom;
  return [...document.querySelectorAll(".transcript .md > *")].find((node) => node.getBoundingClientRect().top >= band)?.textContent.trim();
});
/** Change the layout with `act`; the block the reader was at keeps its first line between the band and the dock. */
async function keepsFirst(page, act, what) {
  const text = await firstBlock(page);
  await act();
  await settle(page);
  const place = await placeOf(page, text);
  assert.ok(readable(place), `${what}: ${text.slice(0, 20)} ${JSON.stringify(place)}`);
  return place;
}

check("place: a phone rotated with the reader at a heading far down keeps that heading between the header and the reply box, and back", async (page) => {
  reset([session("a", { title: "Docs refresh" })]);
  placeFixture("a");
  await openChat(page);
  await placeAt(page, "Verification", 139);
  assert.ok(readable(await placeOf(page, "Verification")));
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page);
  const wide = await placeOf(page, "Verification");
  assert.ok(readable(wide), `Verification is readable after rotation: ${JSON.stringify(wide)}`);
  assert.ok(wide.top <= 16, `it sits just under the header: ${JSON.stringify(wide)}`);
  // Back to portrait: the heading still fits where it is, so its offset stays.
  await page.setViewportSize(VIEWPORT);
  await settle(page);
  const back = await placeOf(page, "Verification");
  assert.ok(readable(back), `Verification is readable again: ${JSON.stringify(back)}`);
  // A short offset that still fits is kept as it was.
  await placeAt(page, "Verification", 40);
  await page.setViewportSize({ width: 844, height: 390 });
  await settle(page);
  const kept = await placeOf(page, "Verification");
  assert.ok(Math.abs(kept.top - 40) <= 2, `an offset that fits stays: ${JSON.stringify(kept)}`);
});

check("place: a reader inside a tall note, with the next block far below, stays on the same part of that note after rotation, both ways", async (page) => {
  reset([session("a", { title: "Docs refresh" })]);
  say("a", "user", "Summarize the import");
  const tall = Array.from({ length: 24 }, (_, index) => `Sentence ${index + 1} of the long note about the import order and its checks.`).join(" ");
  say("a", "assistant", `## Notes\n\n${tall}\n\n## After\n\nShort closing line.`);
  say("a", "user", "Thanks");
  say("a", "assistant", "You're welcome.");
  await openChat(page);
  /** The tall paragraph against the band, and which sentence sits at the band. */
  const at = () => page.evaluate(() => {
    const note = [...document.querySelectorAll(".transcript .md > p")].find((el) => el.textContent.startsWith("Sentence 1 "));
    const band = document.querySelector(".chat-band").getBoundingClientRect().bottom;
    const box = note.getBoundingClientRect();
    const hit = document.caretRangeFromPoint(innerWidth / 2, band + 4);
    const words = hit?.startContainer.textContent ?? "";
    const before = words.slice(0, hit?.startOffset ?? 0).match(/Sentence (\d+)/gu)?.at(-1);
    return { top: Math.round(box.top - band), bottom: Math.round(box.bottom - band), sentence: Number(before?.split(" ")[1] ?? 0) };
  });
  // The band cuts the note well inside it; the next heading is far below the band.
  await page.evaluate(() => {
    const note = [...document.querySelectorAll(".transcript .md > p")].find((el) => el.textContent.startsWith("Sentence 1 "));
    const band = document.querySelector(".chat-band").getBoundingClientRect().bottom;
    window.scrollBy(0, note.getBoundingClientRect().top - band + note.getBoundingClientRect().height * 0.4);
  });
  await page.waitForTimeout(200);
  const before = await at();
  assert.ok(before.top < -100 && before.bottom > 300, `inside a tall note: ${JSON.stringify(before)}`);
  for (const size of [{ width: 844, height: 390 }, VIEWPORT]) {
    await page.setViewportSize(size);
    await settle(page);
    const after = await at();
    assert.ok(after.top < 0 && after.bottom > 0, `the note still covers the band at ${size.width}: ${JSON.stringify(after)}`);
    assert.ok(Math.abs(after.sentence - before.sentence) <= 2, `the same part of the note at ${size.width}: ${before.sentence} then ${after.sentence}`);
  }
});

check("place: a sidebar change, an open summary and a tall note keep the first line readable; a follower keeps following", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { title: "Docs refresh", status: "running" }), session("b")]);
    placeFixture("a");
    await openChat(wide);
    await wide.setViewportSize({ width: 1180, height: 420 });
    await settle(wide);
    await placeAt(wide, "Verification", 60);
    await keepsFirst(wide, () => wide.getByRole("button", { name: "Hide session list" }).click(), "hidden list");
    await placeAt(wide, "Verification", 60);
    await keepsFirst(wide, () => wide.getByRole("button", { name: "Show session list" }).click(), "shown list");
    // With the summary open in place, the reading top is under it.
    await wide.setViewportSize({ width: 1180, height: 760 });
    await wide.locator(".ro-summary").click();
    await wide.locator(".card-host").waitFor();
    await placeAt(wide, "Verification", 120);
    await keepsFirst(wide, () => wide.setViewportSize({ width: 1000, height: 760 }), "under the open summary");
    await wide.locator(".ro-summary").click();
    await wide.locator(".card-host").waitFor({ state: "detached" });
    // A tall block placed under the band keeps its first line there, not its last.
    await wide.setViewportSize({ width: 1180, height: 420 });
    await settle(wide);
    await placeAt(wide, "Rollback", 0);
    const next = await wide.evaluate(() => [...document.querySelectorAll(".transcript .md > *")].find((node) => node.textContent.trim() === "Rollback").nextElementSibling.textContent.trim());
    await placeAt(wide, next, 0);
    const tall = await keepsFirst(wide, () => wide.setViewportSize({ width: 900, height: 420 }), "a tall paragraph");
    assert.ok(tall.top <= 2, `its first line stays under the band: ${JSON.stringify(tall)}`);
    // A reader at the end keeps following.
    await wide.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await wide.waitForTimeout(200);
    await wide.setViewportSize({ width: 1180, height: 600 });
    await settle(wide);
    assert.ok(await fromEnd(wide) <= 2, "the follower stays at the end");
    say("a", "assistant", "Arrived after resize");
    await turnWith(wide, "Arrived after resize").waitFor();
    await wide.waitForTimeout(200);
    assert.ok(await fromEnd(wide) <= 2, "and follows the next message");
  });
});

check("names: a phone's header shows Actions and Helpers 2 with full touch targets; narrow or enlarged views keep the compact form", async (page) => {
  reset([{ ...READOUT(), workflow: undefined, title: "Fork · Terminal Parity" }, ...READOUT_KIDS, session("other", { status: "waiting", ...attention("question", "q-o", "Which?") })]);
  await page.setViewportSize(VIEWPORT);
  await open(page, "/#/s/a");
  await page.locator(".readout .ro-model").waitFor();
  const actions = page.locator(".chat-band .all-actions");
  assert.equal(await actions.isVisible(), true, "Actions at 390");
  assert.equal(await actions.textContent(), "Actions");
  const sub = page.locator(".readout .ro-sub");
  assert.equal(await sub.innerText(), "Helpers 2");
  assert.equal(await sub.getAttribute("aria-label"), "2 running helpers");
  const header = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    return { actions: box(".chat-band .all-actions").height, sub: box(".readout .ro-sub").height, title: box(".chat-band .band-name").width, next: Boolean(box(".readout .next-key")?.width) };
  });
  assert.ok(header.actions >= 44 && header.sub >= 44, `touch targets: ${JSON.stringify(header)}`);
  assert.ok(header.title >= 100, `the title keeps a readable width: ${JSON.stringify(header)}`);
  const { seen } = await readoutShows(page);
  for (const name of ["state", "ctx", "sub", "model"]) assert.ok(seen.includes(name), `${name}: ${seen}`);
  assert.ok(await page.locator(".readout .next-key").isVisible(), "Next request keeps its place");
  // A long title and model: the title shortens, the controls keep their size.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, title: "A very long session title about the terminal parity of everything", model: { provider: "anthropic", id: "claude-opus-4-5-with-a-very-long-model-name", thinking: "high" } } : row); });
  await page.locator(".chat-band .band-name", { hasText: "A very long" }).waitFor();
  assert.equal(await actions.isVisible(), true);
  assert.ok((await page.locator(".readout .ro-state").boundingBox()).width > 0, "state stays");
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await settle(page);
    const narrow = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, title: document.querySelector(".chat-band .band-name").getBoundingClientRect().width }));
    assert.ok(narrow.over <= 0, `no sideways scroll at ${width}`);
    assert.ok(narrow.title >= 60, `title at ${width}: ${narrow.title}`);
    const shown = await readoutShows(page);
    for (const name of ["state", "ctx", "model"]) assert.ok(shown.seen.includes(name), `${name} at ${width}: ${shown.seen}`);
    // Narrower than 390 Helpers gives way last: at 360 still whole, at 320 its compact count.
    // Narrower than 390 Helpers gives way last: the compact count at 360, gone at 320, after the step's place.
    if (width === 360) assert.equal(await sub.innerText(), `${nerd.subagents}2`, "compact count at 360");
    else assert.equal(await sub.isVisible(), false, "the count drops at 320");
    assert.ok(await page.locator(".readout").evaluate((el) => el.classList.contains("drop-pos")), `the step's place goes first at ${width}`);
    assert.equal(await page.locator(".readout .next-key").innerText(), "Next · 1", `Next keeps its text at ${width}`);
    assert.ok((await page.locator(".readout .ro-tag").innerText()).length > 0, `the model keeps its text at ${width}`);
  }
  assert.equal(await actions.isVisible(), false, "a narrow phone keeps Actions in Search and the summary");
  // Enlarged text keeps the compact form.
  await page.setViewportSize(VIEWPORT);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await settle(page);
  assert.equal(await actions.isVisible(), false, "enlarged text keeps the compact header");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll at 200%");
});

check("names: finished helpers open from the summary, a preview's count is text, and the web says Helpers wherever a reader sees subagents", async (page) => {
  reset([session("a", { status: "waiting", title: "Parent" }), session("k3", { kind: "subagent", parentId: "a", status: "stopped", agentName: "old-scout", taskPreview: "done long ago", piSessionId: undefined, interaction: undefined })]);
  await page.setViewportSize(VIEWPORT);
  await open(page, "/#/s/a");
  await page.locator(".readout .ro-summary").waitFor();
  assert.equal(await page.locator(".readout .ro-sub").count(), 0, "no running count");
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: "Helpers, 1" }).click();
  await subs(page).getByText("old-scout").waitFor();
  assert.match(await subs(page).locator("h2").textContent(), /^Helpers · Parent$/u);
  await page.keyboard.press("Escape");
  // A preview's running count reads as text, not a key.
  reset([session("a", { status: "running", title: "Parent" }), ...KIDS()]);
  await page.setViewportSize(WIDE_1200);
  await open(page, "/#/preview/a");
  const count = page.locator(".preview-readout .ro-sub");
  await count.waitFor();
  assert.equal(await count.textContent(), "2 helpers active");
  assert.equal(await count.evaluate((el) => el.tagName), "SPAN");
  // Every word a reader can see or hear on the parent's screens, the list and Help.
  await page.setViewportSize(VIEWPORT);
  const seen = [];
  const collect = async () => seen.push(await page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll("[aria-label], [title]")].flatMap((el) => [el.getAttribute("aria-label"), el.getAttribute("title")])].join("\n")));
  await open(page);
  await page.getByRole("button", { name: "Parent: helpers" }).click();
  await collect();
  await open(page, "/#/s/a");
  await page.locator(".readout .ro-sub").click();
  await subs(page).getByText("critic").waitFor();
  await collect();
  await page.keyboard.press("Escape");
  await page.locator(".ro-summary").click();
  await card(page).getByRole("button", { name: /^Helpers, 3$/u }).waitFor();
  await collect();
  await page.keyboard.press("Escape");
  await page.keyboard.press("?");
  await page.locator("dialog .help").waitFor();
  await collect();
  await page.keyboard.press("Escape");
  for (const text of seen) assert.equal(/subagent|\bSub\b|worker/iu.test(text), false, `no other word: ${text.match(/.{0,40}(subagent|\bSub\b|worker).{0,40}/iu)?.[0]}`);
  assert.ok(seen.some((text) => /Helpers/u.test(text)));
});

// ---- mobile-supervision-001: selective notifications ----

/**
 * A browser push stack the page reads as the real one: a registration, its push manager and a subscription with real
 * P-256 keys, kept in localStorage so a reload finds it. `window.prompts` counts permission prompts; `window.permission`
 * is what the prompt answers.
 */
async function fakePush(page, name, { permission = "granted" } = {}) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const keys = { endpoint: `https://push.example.net/send/${name}`, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
  await page.addInitScript(({ keys, permission }) => {
    if (!navigator.serviceWorker) return;
    window.permission ??= permission;
    window.prompts = 0;
    window.subscribes = 0;
    const subscription = () => localStorage.getItem("fake-sub") ? {
      endpoint: keys.endpoint,
      options: { applicationServerKey: Uint8Array.from(JSON.parse(localStorage.getItem("fake-sub"))).buffer },
      toJSON: () => ({ endpoint: keys.endpoint, expirationTime: null, keys: { p256dh: keys.p256dh, auth: keys.auth } }),
      unsubscribe: async () => { localStorage.removeItem("fake-sub"); return true; },
    } : null;
    const registration = {
      pushManager: { getSubscription: async () => subscription(), subscribe: async (options) => { window.subscribes += 1; localStorage.setItem("fake-sub", JSON.stringify([...options.applicationServerKey])); return subscription(); } },
      getNotifications: async () => [],
    };
    navigator.serviceWorker.register = async () => registration;
    navigator.serviceWorker.getRegistration = async () => registration;
    Object.defineProperty(navigator.serviceWorker, "ready", { get: () => Promise.resolve(registration) });
    Object.defineProperty(Notification, "permission", { get: () => window.permission });
    Notification.requestPermission = async () => { window.prompts += 1; return window.permission; };
  }, { keys, permission });
  return keys.endpoint;
}

const alertSheet = (page) => page.locator("dialog[open]");
const alertRadio = (page, name) => alertSheet(page).getByRole("radio", { name: new RegExp(`^${name}`, "u") });
async function openAlerts(page) {
  await page.getByRole("button", { name: "Notifications" }).click();
  await alertSheet(page).getByText("Notify this device").waitFor();
  await alertSheet(page).locator(".alert-modes input:not([disabled])").first().waitFor();
}
async function checkedChoice(page) {
  await alertSheet(page).locator(".alert-modes input:not([disabled])").first().waitFor();
  return alertSheet(page).locator(".alert-modes input:checked").getAttribute("value");
}
const recipientsOf = async (kind) => {
  pushed.length = 0;
  await pushSender.notify({ title: "T", body: "B", tag: "t", url: "/#/" }, kind);
  return pushed.map((url) => url.slice(url.lastIndexOf("/") + 1)).sort();
};

check("alerts: each device keeps its own choice of all, questions and blockers, or off, and reloads it", async (page) => {
  reset([session("a")]);
  // An older Hub's device: no choice stored, so it hears every request.
  const legacy = createECDH("prime256v1");
  legacy.generateKeys();
  writeFileSync(pushPath, JSON.stringify({ version: 1, subscriptions: [{ endpoint: "https://push.example.net/send/legacy", p256dh: legacy.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url"), createdAt: 1 }] }));
  const phoneEndpoint = await fakePush(page, "phone");
  await open(page);
  await openAlerts(page);
  assert.equal(await checkedChoice(page), "off");
  await alertRadio(page, "Questions and blockers").check();
  await assertSoon(async () => assert.equal(await checkedChoice(page), "asks"));
  assert.equal(await page.evaluate(() => window.prompts), 1, "one permission prompt for a new subscription");
  assert.equal(await pushSender.status(phoneEndpoint), "asks");

  await withPage(page, { viewport: { width: 1200, height: 820 } }, async (laptop) => {
    await fakePush(laptop, "laptop");
    await open(laptop);
    await openAlerts(laptop);
    await alertRadio(laptop, "All requests").check();
    await assertSoon(async () => assert.equal(await checkedChoice(laptop), "all"));
  });
  assert.deepEqual(await recipientsOf("ready"), ["laptop", "legacy"]);
  assert.deepEqual(await recipientsOf("question"), ["laptop", "legacy", "phone"]);
  assert.deepEqual(await recipientsOf("blocked"), ["laptop", "legacy", "phone"]);

  // Switching reuses the subscription: no prompt, no new subscribe, and nothing is sent by the switch itself.
  pushed.length = 0;
  await alertRadio(page, "All requests").check();
  await assertSoon(async () => assert.equal(await checkedChoice(page), "all"));
  assert.deepEqual(await page.evaluate(() => [window.prompts, window.subscribes]), [1, 1]);
  assert.deepEqual(pushed, []);
  await page.reload();
  await openAlerts(page);
  assert.equal(await checkedChoice(page), "all", "a reload reads the stored choice");
  assert.equal(await page.evaluate(() => window.prompts), 0, "reading the choice never prompts");

  // Off removes this device only.
  await alertRadio(page, "Off").check();
  await assertSoon(async () => assert.equal(await checkedChoice(page), "off"));
  assert.equal(await pushSender.status(phoneEndpoint), "off");
  assert.equal(await page.evaluate(() => localStorage.getItem("fake-sub")), null);
  assert.deepEqual(await recipientsOf("question"), ["laptop", "legacy"]);
  assert.equal(world.calls.filter((call) => call.startsWith("ack:")).length + world.opens.length, 0, "no read or open");
});

check("alerts: a failed change keeps the stored choice, a denied permission says so, and a device Hub lost recovers without a prompt", async (page) => {
  reset([session("a")]);
  const endpoint = await fakePush(page, "phone");
  await open(page);
  await openAlerts(page);
  await alertRadio(page, "All requests").check();
  await assertSoon(async () => assert.equal(await checkedChoice(page), "all"));
  world.pushFail = "store is read only";
  await alertRadio(page, "Questions and blockers").click();
  await alertSheet(page).getByText("store is read only").waitFor();
  assert.equal(await checkedChoice(page), "all", "a refused change is not shown as made");
  assert.equal(await pushSender.status(endpoint), "all");
  world.pushFail = undefined;

  // Hub forgot this device (its file was deleted); the browser still holds the subscription.
  rmSync(pushPath, { force: true });
  await page.reload();
  await openAlerts(page);
  assert.equal(await checkedChoice(page), "off");
  await alertSheet(page).getByText("Hub no longer has this device").waitFor();
  await alertRadio(page, "Questions and blockers").check();
  await assertSoon(async () => assert.equal(await checkedChoice(page), "asks"));
  // Hub's keys went with the file, so the old subscription cannot deliver: it is replaced for the new key, without a prompt.
  assert.deepEqual(await page.evaluate(() => [window.prompts, window.subscribes]), [0, 1], "a new subscription, no prompt");
  const boundKey = Buffer.from(await page.evaluate(() => JSON.parse(localStorage.getItem("fake-sub")))).toString("base64url");
  assert.equal(boundKey, await pushSender.publicKey(), "bound to Hub's current key");
  assert.equal(await pushSender.status(endpoint), "asks");
  // Closing while the redraw after a change reads the stored choice leaves the sheet closed.
  await page.evaluate(() => { const real = window.fetch; window.fetch = (url, init) => String(url).endsWith("/api/push/status") ? new Promise((done) => setTimeout(() => done(real(url, init)), 600)) : real(url, init); });
  await alertRadio(page, "All requests").click();
  await assertSoon(async () => assert.equal(await pushSender.status(endpoint), "all"));
  await page.keyboard.press("Escape");
  await sheetGone(page);
  await page.waitForTimeout(1_000);
  assert.equal(await sheet(page).count(), 0, "a late status read does not reopen a closed sheet");

  await withPage(page, { viewport: VIEWPORT, hasTouch: true }, async (denied) => {
    await fakePush(denied, "denied", { permission: "denied" });
    await open(denied);
    await openAlerts(denied);
    await alertSheet(denied).getByText(/blocked for Hub in this device's settings\. Allow them there/u).waitFor();
    await alertRadio(denied, "All requests").click();
    await alertSheet(denied).locator(".receipt.rejected", { hasText: "Notifications are blocked" }).waitFor();
    assert.equal(await checkedChoice(denied), "off");
    assert.equal(await pushSender.status("https://push.example.net/send/denied"), "off");
  });
});

check("alerts: the choices are full-width radio rows on a phone and wide, and work from the keyboard", async (page) => {
  reset([session("a")]);
  await fakePush(page, "phone");
  for (const viewport of [VIEWPORT, { width: 1200, height: 820 }]) {
    await page.setViewportSize(viewport);
    await open(page);
    await openAlerts(page);
    const rowsAt = await alertSheet(page).locator(".alert-modes .option").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((box) => [box.height, box.width]));
    assert.equal(rowsAt.length, 3);
    for (const [height, width] of rowsAt) assert.ok(height >= 44 && width >= rowsAt[0][1] - 1, `a full-width tap row at ${viewport.width}: ${rowsAt}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${viewport.width}`);
    await alertSheet(page).getByRole("button", { name: "Help" }).waitFor();
    assert.doesNotMatch(await alertSheet(page).textContent(), /undefined|false|null/u, "no stray values in the sheet");
    await page.keyboard.press("Escape");
    await sheetGone(page);
  }
  await page.setViewportSize({ width: 1200, height: 820 });
  await openAlerts(page);
  await alertRadio(page, "Off").focus();
  await page.keyboard.press("ArrowUp");
  await assertSoon(async () => assert.equal(await checkedChoice(page), "asks"));
  await assertSoon(async () => assert.equal(await page.evaluate(() => document.activeElement?.value), "asks"), 3_000);
  // The focused choice shows the page's focus ring.
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "none");
});

/** Deliver a notification tap to an open page, as the service worker does. */
const tap = (page, url) => page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { url } })), url);
const alertUrl = (id, piSessionId, requestId) => `/#/alert/${id}?${new URLSearchParams({ c: piSessionId, r: requestId })}`;
const noWrites = () => assert.deepEqual([world.opens, world.calls.filter((call) => /^(ack|answer|send|open):/u.test(call))], [[], []], "a tap opens, reads and answers nothing");

check("alert taps: an open page previews the exact request, from a sheet too, and Back returns", async (page) => {
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") }),
    session("b", { title: "Builder", status: "waiting", ...attention("blocked", "r2", "Need a key") }), session("a", { title: "Auth fix" })]);
  await openSession(page, "a");
  await reply(page).fill("half a thought");
  await blurReply(page);
  await tap(page, alertUrl("b", "pi-b", "r2"));
  await page.locator(".preview-band .band-name", { hasText: "Builder" }).waitFor();
  assert.equal(new URL(page.url()).hash, "#/preview/b");
  await page.getByText("Need a key").first().waitFor();
  noWrites();
  // The preview's own Back returns to the chat it interrupted, without adding an entry.
  const depth = await historyLength(page);
  await page.locator(".preview-band .back").click();
  await reply(page).waitFor();
  assert.equal(new URL(page.url()).hash, "#/s/a");
  assert.equal(await historyLength(page), depth);
  assert.equal(await reply(page).inputValue(), "half a thought", "the draft stays");
  // From the list with a sheet open: the sheet goes and does not come back.
  await open(page);
  await page.getByRole("button", { name: "Notifications" }).click();
  await sheet(page).waitFor();
  await tap(page, alertUrl("q1", "pi-q1", "r1"));
  await page.locator(".preview-band .band-name", { hasText: "First ask" }).waitFor();
  assert.equal(await sheet(page).count(), 0);
  noWrites();
  await page.goBack();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  await page.waitForTimeout(200);
  assert.equal(await sheet(page).count(), 0, "Back does not reopen the bell's sheet");
  // Afterwards a row is the normal preview.
  await rowOf(page, "Builder").locator(".row-main").click();
  await page.waitForURL(/#\/preview\/b$/u);
  noWrites();
});

check("alert taps: a replaced, answered or vanished request stays in the inbox and says why", async (page) => {
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r9", "Newer question") }),
    session("d", { title: "Done one", status: "idle", ...attention("ready", "r3", "Shipped"), dismissedRequestId: "r3", acknowledgedAt: 20 }),
    session("n", { title: "New convo", status: "waiting", piSessionId: "pi-n2", ...attention("question", "r4", "Again?") })]);
  await open(page);
  await rowOf(page, "First ask").waitFor();
  const stays = async (url, note) => {
    await tap(page, url);
    await page.locator(".alert-note", { hasText: note }).waitFor();
    assert.ok(["", "#/"].includes(new URL(page.url()).hash), `still on the list for ${url}`);
    assert.equal(await page.locator(".preview-band").count(), 0);
  };
  await stays(alertUrl("q1", "pi-q1", "r1"), "replaced by a newer one");
  await stays(alertUrl("d", "pi-d", "r3"), "answered or marked read");
  await stays(alertUrl("n", "pi-n", "r4"), "conversation was replaced");
  await stays(alertUrl("gone", "pi-gone", "r5"), "no longer in the inbox");
  noWrites();
  // The note goes with the next navigation.
  await rowOf(page, "First ask").locator(".row-main").click();
  await page.waitForURL(/#\/preview\/q1$/u);
  assert.equal(await page.locator(".alert-note").count(), 0);
});

check("alert taps: a request deferred before its notification cleared says it is under Later, never answered; a deferred replacement says replaced", async (page) => {
  const until = Date.now() + 3_600_000;
  reset([snoozedRow("q1", "r1", until, { title: "Deferred ask" }),
    snoozedRow("q2", "r9", until, { title: "Replaced ask" }),
    session("d", { title: "Done one", status: "idle", ...attention("ready", "r3", "Shipped"), dismissedRequestId: "r3", acknowledgedAt: 20 })]);
  await open(page);
  await page.getByRole("button", { name: /^Resting/u }).waitFor();
  const stays = async (url, note) => {
    await tap(page, url);
    await page.locator(".alert-note", { hasText: note }).waitFor();
    assert.ok(["", "#/"].includes(new URL(page.url()).hash), `still on the list for ${url}`);
    assert.equal(await page.locator(".preview-band").count(), 0, "a deferred request is not previewed");
  };
  // The exact tapped request is still outstanding, only deferred: the note says so and names where to find it.
  await stays(alertUrl("q1", "pi-q1", "r1"), "deferred with Later");
  assert.doesNotMatch(await page.locator(".alert-note").textContent(), /answered|marked read/u);
  // Another request, deferred now, replaced the tapped one.
  await stays(alertUrl("q2", "pi-q2", "r1"), "replaced by a newer one");
  await stays(alertUrl("d", "pi-d", "r3"), "answered or marked read");
  noWrites();
  assert.deepEqual(laterCalls(), []);
});

check("alert taps: a request replaced while its detail is read is not opened as the tapped one", async (page) => {
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  await open(page);
  await rowOf(page, "First ask").waitFor();
  world.detailHold = true;
  await tap(page, alertUrl("q1", "pi-q1", "r1"));
  await assertSoon(() => assert.equal(world.detailHeld.length, 1));
  change(() => { world.sessions = [session("q1", { title: "First ask", status: "waiting", ...attention("question", "r2", "Another question") })]; });
  await page.getByText("Another question").first().waitFor();
  world.detailHold = false;
  releaseDetail(false);
  await page.locator(".alert-note", { hasText: "replaced by a newer one" }).waitFor();
  assert.equal(await page.locator(".preview-band").count(), 0);
  noWrites();
  // The replacement snapshot arrives while the old answer is still on its way: it is read again, and said gone.
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  await open(page);
  await rowOf(page, "First ask").waitFor();
  world.detailHold = true;
  await tap(page, alertUrl("q1", "pi-q1", "r1"));
  await assertSoon(() => assert.equal(world.detailHeld.length, 1));
  world.detailHold = false;
  const oldAnswer = world.detailHeld;
  world.detailHeld = [];
  change(() => { world.sessions = [session("q1", { title: "First ask", status: "waiting", ...attention("question", "r2", "Another question") })]; });
  await page.getByText("Another question").first().waitFor();
  // The old answer, read before the change, still names r1.
  world.sessions = [session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") })];
  world.detailHold = true;
  for (const answer of oldAnswer) answer(false);
  await assertSoon(() => assert.equal(world.detailHeld.length, 1));
  world.detailHold = false;
  world.sessions = [session("q1", { title: "First ask", status: "waiting", ...attention("question", "r2", "Another question") })];
  releaseDetail(false);
  await page.locator(".alert-note", { hasText: "replaced by a newer one" }).waitFor();
  assert.equal(await page.locator(".preview-band").count(), 0);
  noWrites();
  // A sheet opened during the read: the preview waits for it to close and checks the request again then.
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  await open(page);
  await rowOf(page, "First ask").waitFor();
  world.detailHold = true;
  await tap(page, alertUrl("q1", "pi-q1", "r1"));
  await assertSoon(() => assert.equal(world.detailHeld.length, 1));
  await page.getByRole("button", { name: "Notifications" }).click();
  await sheet(page).waitFor();
  world.detailHold = false;
  releaseDetail(false);
  await page.locator(".preview-band .band-name", { hasText: "First ask" }).waitFor();
  assert.equal(await sheet(page).count(), 0);
  noWrites();
});

check("alert taps: a restarted bridge waits for the matching list snapshot and a fresh read", async (page) => {
  const row = session("a", { status: "waiting", ...attention("ready", "r1", "Check changes") });
  reset([row]);
  await open(page);
  await rowOf(page, row.title).waitFor();
  row.interaction = { version: 1, instanceId: "restarted" };
  row.title = "Restarted";
  const read = () => page.waitForResponse((response) => response.url().endsWith("/sessions/a?conversation=0"));
  await Promise.all([read(), tap(page, alertUrl("a", "pi-a", "r1"))]);
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".preview-band, .alert-note").count(), 0);
  const fresh = read();
  web.publish();
  await fresh;
  await page.locator(".preview-band .band-name", { hasText: "Restarted" }).waitFor();
  await page.locator("#request-pane .preview-headline", { hasText: "Check changes" }).waitFor();
  noWrites();
});

check("alert taps: a warm tap that outruns the event stream previews once the list shows the request; the preview's Back returns to the list", async (page) => {
  reset([session("a", { title: "Auth fix" })]);
  await open(page);
  await page.locator(".fleet-row").first().waitFor();
  // The request exists on the server, but this page's stream is silent, so its list does not show it yet.
  stall();
  try {
    world.sessions = [session("a", { title: "Auth fix", status: "waiting", ...attention("question", "r1", "Which layout?") })];
    await tap(page, alertUrl("a", "pi-a", "r1"));
    await page.waitForTimeout(600);
    assert.equal(await page.locator(".alert-note").count(), 0, "not called gone before the list catches up");
    assert.equal(await page.locator(".preview-band").count(), 0);
  } finally { resume(); }
  await page.locator(".preview-band .band-name", { hasText: "Auth fix" }).waitFor({ timeout: 20_000 });
  noWrites();
  const before = await historyLength(page);
  await page.locator(".preview-band .back").click();
  await page.waitForURL((url) => url.hash === "#/" || url.hash === "");
  assert.equal(await historyLength(page), before, "Back steps back rather than adding an entry");
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".preview-band").count(), 0);
});

check("alert taps: a cold start waits for the first live snapshot, then previews; a later route drops the intent", async (page) => {
  reset([session("q1", { title: "First ask", status: "waiting", ...attention("question", "r1", "Which layout?") }), session("a", { title: "Auth fix" })]);
  stall();
  try {
    await open(page, alertUrl("q1", "pi-q1", "r1"));
    await page.waitForTimeout(600);
    assert.equal(new URL(page.url()).hash, "#/", "the alert address becomes the list at once");
    assert.equal(await page.locator(".preview-band").count(), 0, "nothing opens before a snapshot");
  } finally { resume(); }
  await page.locator(".preview-band .band-name", { hasText: "First ask" }).waitFor({ timeout: 15_000 });
  assert.equal(new URL(page.url()).hash, "#/preview/q1");
  noWrites();
  // Leaving before the snapshot lets the intent go.
  stall();
  try {
    await open(page, alertUrl("q1", "pi-q1", "r1"));
    await page.waitForTimeout(300);
    await page.evaluate(() => { location.hash = "#/s/a"; });
    await reply(page).waitFor();
  } finally { resume(); }
  await page.locator(".conn.on").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(500);
  assert.equal(new URL(page.url()).hash, "#/s/a", "a late snapshot never steals the screen");
});

check("alert taps: the service worker keeps alert addresses, opens a cold window and messages a warm one", async () => {
  const source = readFileSync(join(repo, "web/sw.js"), "utf8");
  const run = (clients) => {
    const handlers = {};
    const log = [];
    const self = {
      addEventListener: (type, fn) => { handlers[type] = fn; },
      skipWaiting() {},
      registration: { showNotification: async (title, options) => { log.push(["show", title, options.data.url, options.tag]); } },
      clients: {
        claim: async () => {},
        matchAll: async () => clients.map((name) => ({ focus: async () => { log.push(["focus", name]); }, postMessage: (data) => { log.push(["message", name, data.url]); } })),
        openWindow: async (url) => { log.push(["open", url]); },
      },
    };
    runInNewContext(source, { self, String });
    const event = (extra) => { let wait; return [{ waitUntil: (promise) => { wait = promise; }, ...extra }, () => wait]; };
    return {
      log,
      async push(message) { const [e, wait] = event({ data: { json: () => message } }); handlers.push(e); await wait(); },
      async click(url) { const [e, wait] = event({ notification: { close: () => log.push(["close"]), data: { url } } }); handlers.notificationclick(e); await wait(); },
    };
  };
  const url = "/#/alert/q1?c=pi-q1&r=r1";
  const cold = run([]);
  await cold.push({ title: "Ask", body: "Question · Which?", tag: "q1:r1", url });
  await cold.push({ title: "Evil", url: "https://evil.example.com/" });
  await cold.click(url);
  assert.deepEqual(cold.log, [["show", "Ask", url, "q1:r1"], ["show", "Evil", "/", undefined], ["close"], ["open", url]]);
  const warm = run(["tab"]);
  await warm.click(url);
  assert.deepEqual(warm.log, [["close"], ["focus", "tab"], ["message", "tab", url]]);
});


// ---- Later and Wake (mobile-supervision-006) ----

/** The fixture's snooze, as the controller leaves it on the row: deferred until `until`. */
const snoozedRow = (id, requestId, until, extra = {}) => session(id, { status: "waiting", ...attention("question", requestId, `Defer ${id}?`),
  snooze: { piSessionId: `pi-${id}`, requestId, revision: `rev-${id}`, until }, deferred: true, ...extra });
const laterCalls = () => world.calls.filter((call) => /^(later|wake|ack):/u.test(call));

check("Later from the session card offers three presets, posts the shown request once, and the row shows its wake time", async (page) => {
  reset([session("a", { status: "waiting", ...attention("ready", "r1", "Plan is ready") }), session("b", { status: "waiting", ...attention("question", "r2", "Which?") })]);
  await open(page, "/#/s/a");
  await page.getByText("Plan is ready").first().waitFor();
  await page.getByRole("button", { name: "Later…" }).click();
  await palette(page).getByText("Later", { exact: true }).first().waitFor();
  for (const label of ["30 minutes", "2 hours", "Tomorrow at 9 AM"]) await palItem(page, label).waitFor();
  await palette(page).getByText("Hub's clock").waitFor();
  // Esc goes back to the list without a write; a second Esc closes.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  assert.deepEqual(laterCalls(), []);
  await page.getByRole("button", { name: "Later…" }).click();
  // The list owns the choice keys, as Archive's outcomes do.
  await page.keyboard.press("2");
  await page.locator(".dock").getByText(/^Later · /u).waitFor();
  const [call] = laterCalls();
  assert.match(call, /^later:a:\d+:r1:$/u);
  assert.equal(laterCalls().length, 1, "posted once");
  assert.ok(Math.abs(Number(call.split(":")[2]) - (Date.now() + 2 * 3_600_000)) < 60_000, "the host computed two hours");
  // Not a read: no ack, and the row moves to its ordinary tier (Resting, folded) with a muted time instead of its age.
  await open(page);
  await page.getByRole("button", { name: /^Resting/u }).click();
  const row = rowOf(page, "Session a");
  await row.locator(".age.later").getByText(/^Later \d\d:\d\d$|^Later [A-Z][a-z]{2} \d\d:\d\d$/u).waitFor();
  assert.equal(await row.locator(".state-word.request").count(), 0, "no longer a request row");
  assert.equal(await page.locator(".next-request").count(), 0, "Next request skips it");
});

check("Later · N finds deferred requests in the palette filter, and Wake brings the request back at once", async (page) => {
  reset([snoozedRow("a", "r1", Date.now() + 3_600_000), session("b", { status: "waiting", ...attention("question", "r2", "Which?") }), session("c", { status: "running" })]);
  await open(page);
  // Resting folds the deferred row: the filter is how it is found.
  await page.getByRole("button", { name: /^Resting/u }).waitFor();
  assert.equal(await rowOf(page, "Session a").count(), 0);
  await page.keyboard.press(":");
  await palField(page).fill("later");
  await palItem(page, "Later · 1").click();
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "detached" });
  await rowOf(page, "Session a").locator(".age.later").waitFor();
  assert.deepEqual(await page.locator(".row .title").allTextContents(), ["Session a"]);
  await page.getByRole("button", { name: "Remove Later" }).waitFor();
  // Wake on the deferred session's request block: bound to the exact revision shown.
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Wake" }).click();
  await page.locator(".dock").getByText(/^Accepted · Woke/u).waitFor();
  assert.deepEqual(laterCalls(), ["wake:a:r1:rev-a"]);
  await page.getByRole("button", { name: "Later…" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Wake" }).count(), 0);
});

check("a stale Later or Wake is refused: the request or its snooze changed since the page listed it", async (page) => {
  reset([session("a", { status: "waiting", ...attention("question", "r1", "First?") })]);
  await open(page, "/#/s/a");
  await page.getByRole("button", { name: "Later…" }).click();
  await palItem(page, "30 minutes").waitFor();
  // Another surface defers it before this choice lands.
  change(() => { world.sessions = [snoozedRow("a", "r1", Date.now() + 600_000)]; });
  await page.waitForTimeout(200);
  if (await palette(page).count()) await palItem(page, "30 minutes").click().catch(() => {});
  await page.waitForTimeout(300);
  assert.deepEqual(laterCalls(), [], "nothing written for an unseen snooze");
  // A stale Wake for an older revision is refused by the route.
  const answer = await page.evaluate(async () => (await fetch("/api/sessions/a/wake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ piSessionId: "pi-a", requestId: "r1", revision: "old" }) })).status);
  assert.equal(answer, 409);
  assert.deepEqual(laterCalls(), []);
});

check("narrow phone: the request block keeps Mark read and Later on screen without overflow", async (page) => {
  reset([session("a", { status: "waiting", ...attention("blocked", "r1", "Need the staging token before continuing with the deploy") })]);
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, "/#/s/a");
  const later = page.getByRole("button", { name: "Later…" });
  await later.waitFor();
  await page.getByRole("button", { name: "Mark read" }).waitFor();
  const box = await later.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320, "inside the screen");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
});

check("split preview: a deferred held handoff keeps only displayed copy and a completed diff", async (page) => {
  await page.setViewportSize(WIDE_1200);
  const pane = page.locator("#request-pane");
  const reads = [];
  page.on("request", (req) => { if (req.url().endsWith("/diff")) reads.push(req.postDataJSON()); });
  for (const late of [false, true]) {
    const row = handoffSession("models.py");
    reset([row]);
    const release = Promise.withResolvers();
    await page.route("**/diff", async (route) => {
      if (late) await release.promise;
      await route.fulfill({ json: { patch: "@@ changes @@\n+displayed line" } });
    });
    await open(page);
    await pane.getByRole("button", { name: "Review diff" }).click();
    if (late) await pane.getByText("Reading changes…").waitFor();
    else await pane.getByText("+displayed line").waitFor();
    change(() => { Object.assign(row, { snooze: { piSessionId: "pi-a", requestId: "ra", revision: "rev-t", until: Date.now() + 600_000 }, deferred: true }); });
    await pane.getByRole("button", { name: "Wake" }).waitFor();
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await page.keyboard.press("V");
    await page.waitForTimeout(200);
    for (const text of [row.context.attention.title, row.context.attention.text, row.context.attention.recommendation]) {
      assert.equal(await pane.getByText(text, { exact: true }).count(), 1);
    }
    assert.equal(await pane.getByText("+displayed line").count(), late ? 0 : 1);
    assert.equal(await pane.getByText("Reading changes…").count(), 0);
    assert.equal(await pane.getByRole("button", { name: /Review diff|Use as reply|Later…/u }).count(), 0);
    await pane.getByRole("button", { name: "Mark read" }).waitFor();
    if (late) {
      change(() => { world.sessions = [session("a", { status: "waiting", ...attention("ready", "rb", "Replacement") })]; });
      await pane.getByText("Replacement", { exact: true }).waitFor();
    } else {
      change(() => { row.interaction = { version: 1, instanceId: "restarted" }; });
      await pane.locator(".patch").waitFor({ state: "detached" });
    }
    assert.equal(await pane.locator(".patch").count(), 0);
    assert.equal(await pane.getByText(row.context.attention.text).count(), 0);
    noWrites();
  }
  assert.equal(reads.length, 2);
});

check("split preview: Later moves the pane on; a note on the held request survives a snooze from another surface", async (page) => {
  reset([ASK("q", "Asker"), session("r", { status: "waiting", ...attention("ready", "rr", "Plan is ready") })]);
  world.pending.set("q", [{ toolCallId: "call-3", params: { questions: THREE } }]);
  await page.setViewportSize(WIDE_1200);
  await open(page);
  const pane = page.locator("#app");
  const form = pane.locator(".qform");
  await form.getByText("Question 1 of 3 Layout").waitFor();
  // The reader engages the form and writes a note.
  await form.getByRole("radio", { name: /Bubbles/u }).check();
  await form.getByRole("button", { name: "Add a note" }).click();
  await form.getByLabel("Note").fill("keep this");
  await form.getByLabel("Note").evaluate((input) => { input.hubTag = true; input.setSelectionRange(4, 4); });
  // The terminal defers the same request: the pane keeps it, with the same form, its note, focus and caret.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "q" ? { ...row, snooze: { piSessionId: "pi-q", requestId: "r-q", revision: "rev-t", until: Date.now() + 1_800_000 }, deferred: true } : row); });
  await pane.getByRole("button", { name: "Wake" }).waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await form.getByLabel("Note").evaluate((input) => [input.hubTag, document.activeElement === input, input.selectionStart]), [true, true, 4]);
  await page.locator("#side").getByRole("button", { name: /^Resting/u }).click();
  await rowOf(page, "Asker").locator(".age.later").waitFor();
  assert.equal(await pane.locator(".band-name").textContent(), "Asker");
  assert.equal(await form.getByLabel("Note").inputValue(), "keep this");
  assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).isChecked(), true);
  assert.deepEqual(world.calls, [], "the refresh sent nothing");
  // Wake from the pane brings it back as due; Later from the pane lets it go and the next request shows.
  await pane.getByRole("button", { name: "Wake" }).click();
  await pane.getByText(/Accepted · Woke/u).waitFor();
  await pane.getByRole("button", { name: "Later…" }).click();
  await palItem(page, "30 minutes").click();
  await pane.locator(".band-name", { hasText: "Session r" }).waitFor();
  assert.deepEqual(world.calls.map((call) => call.split(":").slice(0, 2).join(":")), ["wake:q", "later:q"]);
  assert.deepEqual(world.opens, [], "the pane opened nothing");
});

check("observations: deferring closes the request's notification; the other request's stays; after Wake a new one may show", async (page) => {
  reset([session("a", { status: "waiting", ...attention("question", "r1", "Which?") }), session("b", { status: "waiting", ...attention("ready", "r2", "Ready") })]);
  await stubNotifications(page);
  await open(page);
  await page.locator(".fleet-row").first().waitFor();
  await page.evaluate(() => { window.notify("a:r1"); window.notify("b:r2"); });
  // Deferred elsewhere: Later means not now, so its notification leaves this device on the next snapshot.
  change(() => { world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, snooze: { piSessionId: "pi-a", requestId: "r1", revision: "rev-a", until: Date.now() + 600_000 }, deferred: true } : row); });
  await page.waitForFunction(() => window.closedTags.includes("a:r1"));
  assert.deepEqual(await page.evaluate(() => window.shown.map((n) => n.tag)), ["b:r2"]);
  // Woken: a reminder notification with the same tag is open again and stays.
  change(() => { world.sessions = world.sessions.map((row) => { if (row.id !== "a") return row; const { snooze, deferred, ...rest } = row; return rest; }); });
  await rowOf(page, "Session a").locator(".state-word.request").waitFor();
  await page.evaluate(() => window.notify("a:r1"));
  change(() => { world.sessions = world.sessions.map((row) => row.id === "b" ? { ...row, title: "B renamed" } : row); });
  await rowOf(page, "B renamed").waitFor();
  await page.waitForTimeout(200);
  assert.deepEqual((await page.evaluate(() => window.shown.map((n) => n.tag))).sort(), ["a:r1", "b:r2"]);
});

// ---- Fork from message: edit an earlier prompt in a new session ----

/** A saved session whose prompts can be edited. `outcome` stands in for the engine; by default the fork is accepted. */
function editable(overrides = {}, id = "src") {
  reset([session(id, { title: "Storage", sessionFile: `/tmp/${id}.jsonl`, ...overrides })]);
  const forks = { edits: [], made: new Map(), changed: false, found: undefined };
  forks.make = (input, status = "accepted") => {
    const forkId = `edit${world.next += 1}`;
    const forkPiSessionId = `pi-${forkId}`;
    forks.made.set(input.submissionId, { forkId, forkPiSessionId });
    world.branches.set(forkId, [...world.branches.get(input.source.managedId).slice(0, world.branches.get(input.source.managedId).findIndex((entry) => entry.id === input.selection.entryId))]);
    if (status === "accepted") say(forkId, "user", input.text);
    change(() => { world.sessions = [...world.sessions, session(forkId, { title: "Fork · Storage", sessionFile: `/tmp/${forkId}.jsonl` })]; });
    return { status, forkId };
  };
  forks.outcome = (input) => forks.make(input);
  world.forks = forks;
  return forks;
}
/** Compare options, Use SQLite, then later work: the newest editable prompt is the last one. */
function storage() {
  say("src", "user", "Compare storage options");
  say("src", "assistant", "SQLite or DuckDB.");
  const pick = say("src", "user", "Use SQLite");
  say("src", "assistant", "Done with SQLite.");
  say("src", "user", "Add tests");
  say("src", "assistant", "Tests added.");
  return pick;
}
const pencil = (page) => page.getByRole("button", { name: "Edit in new session" });
const editBox = (page) => page.getByLabel("Edited message");
const sendEdit = (page) => page.getByRole("button", { name: "Send in new session" });
const bubble = (page, text) => page.locator(".turn.is-user .turn-body", { hasText: text });
const editRow = (page) => page.locator(".dock .edit-row");
const storedEdits = (page) => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("hub.edit:")).map((key) => sessionStorage.getItem(key)));
async function editPrompt(page, text) {
  await bubble(page, text).click();
  await pencil(page).click();
  await editBox(page).waitFor();
}
const posts = (page, path) => { const seen = []; page.on("request", (request) => { if (request.method() === "POST" && request.url().includes(path)) seen.push(request.postDataJSON()); }); return seen; };

check("Fork from message: the pencil sits on the newest editable prompt, moves with a tap, and shifts nothing", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  const onPrompt = () => pencil(page).evaluate((el) => el.closest(".turn").querySelector(".turn-body").textContent);
  assert.equal(await onPrompt(), "Add tests");
  const box = await pencil(page).boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
  const tops = () => page.locator(".turn").evaluateAll((turns) => turns.map((el) => el.getBoundingClientRect().top + scrollY));
  const before = await tops();
  await bubble(page, "Use SQLite").click();
  assert.equal(await onPrompt(), "Use SQLite");
  assert.deepEqual(await tops(), before);
  const at = await pencil(page).boundingBox();
  const text = await bubble(page, "Use SQLite").boundingBox();
  assert.ok(at.x + at.width <= text.x + 0.5 && at.x >= 0, "beside the bubble, never over it");
  // Selecting the bubble's words is not a choice.
  await page.evaluate(() => { const el = [...document.querySelectorAll(".turn.is-user .turn-body")].find((item) => item.textContent === "Compare storage options"); getSelection().selectAllChildren(el); el.click(); });
  assert.equal(await onPrompt(), "Use SQLite");
  await page.evaluate(() => getSelection().removeAllRanges());
  // A new turn moves neither a chosen pencil nor the page.
  say("src", "user", "One more");
  await bubble(page, "One more").waitFor();
  assert.equal(await onPrompt(), "Use SQLite");
  assert.equal(await editBox(page).count(), 0);
  assert.deepEqual(world.calls, []);
});

check("Fork from message: with Reply focused in a short chat, the first press picks the prompt and the pencil", async (page) => {
  const onPrompt = () => pencil(page).evaluate((el) => el.closest(".turn").querySelector(".turn-body").textContent);
  for (const part of ["prompt", "pencil"]) {
    editable();
    storage();
    await open(page, "/#/s/src");
    await pencil(page).waitFor();
    await reply(page).click();
    await page.waitForTimeout(300);
    await press(page, part === "prompt" ? bubble(page, "Use SQLite") : pencil(page));
    if (part === "prompt") await assertSoon(async () => assert.equal(await onPrompt(), "Use SQLite"));
    else await editBox(page).waitFor();
  }
});

check("Fork from message: a text selection, a drag, a scroll or a folded file never picks a prompt; a finger tap does", async (page) => {
  editable();
  fill("src", 20);
  const target = say("src", "user", "Choose me by hand");
  say("src", "user", '<file name="/tmp/notes.md">\nfile body\n</file>\nRead this file');
  say("src", "user", "The newest prompt");
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  await page.waitForTimeout(300);
  const onPrompt = () => pencil(page).evaluate((el) => el.closest(".turn").dataset.turn);
  const newest = await onPrompt();
  assert.notEqual(newest, target.id);
  const box = await bubble(page, "Choose me by hand").boundingBox();
  const y = box.y + box.height / 2;
  // Across its words: they are selected, and nothing is chosen.
  await page.mouse.move(box.x + 14, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
  assert.ok((await page.evaluate(() => String(getSelection()))).length > 3);
  assert.equal(await onPrompt(), newest);
  await page.evaluate(() => getSelection().removeAllRanges());
  // Along its edge, where no words are selected.
  await page.evaluate(() => { document.body.style.userSelect = "none"; });
  await page.mouse.move(box.x + 14, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
  assert.equal(await onPrompt(), newest);
  await page.evaluate(() => { document.body.style.userSelect = ""; });
  await bubble(page, "Read this file").locator("summary").click();
  await page.getByText("file body").waitFor();
  assert.equal(await onPrompt(), newest);
  const before = await page.evaluate(() => scrollY);
  await touchDrag(page, await centerOf(bubble(page, "Choose me by hand")), 160);
  await assertSoon(async () => assert.ok(await page.evaluate(() => scrollY) < before));
  assert.equal(await onPrompt(), newest);
  await page.waitForTimeout(300);
  await reply(page).focus();
  await bubble(page, "Choose me by hand").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const at = await centerOf(bubble(page, "Choose me by hand"));
  await page.touchscreen.tap(at.x, at.y);
  await assertSoon(async () => assert.equal(await onPrompt(), target.id));
});

check("Fork from message: only a whole, typed, recorded prompt can be edited", async (page) => {
  editable();
  const raw = (content) => { const entry = say("src", "user", "x"); entry.message.content = content; return entry; };
  say("src", "user", "Keep @notes.md literal");
  say("src", "assistant", "ok");
  for (const text of ['<file name="/repo/a.md">\nhidden file body\n</file>\nSummarize it', '<skill name="review" location="/s/SKILL.md">\nhidden\n</skill>\n\nplease', `long ${"x".repeat(70_000)}`]) say("src", "user", text);
  raw([{ type: "text", text: "with image" }, { type: "image", data: "", mimeType: "image/png" }]);
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  assert.equal(await pencil(page).evaluate((el) => el.closest(".turn").querySelector(".turn-body").textContent), "Keep @notes.md literal");
  for (const text of ["Summarize it", "please", "with image"]) {
    await bubble(page, text).click({ position: { x: 6, y: 6 } });
    assert.equal(await pencil(page).count(), 0, `${text}: no pencil, and none that acts on another prompt`);
  }
  await bubble(page, "Keep @notes.md").click();
  await pencil(page).click();
  assert.equal(await editBox(page).inputValue(), "Keep @notes.md literal");
});

check("Fork from message: the picker searches prompts, tells equal ones apart, loads earlier ones and offers no Latest", async (page) => {
  const forks = editable();
  say("src", "user", "Use SQLite", Date.now() - 9e6);
  const first = world.branches.get("src")[0];
  fill("src", 24);
  say("src", "user", '<file name="/repo/a.md">\nbody\n</file>\nAbout the file');
  const second = say("src", "user", "Use SQLite");
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, "Fork from message…").click();
  const options = palette(page).getByRole("option");
  assert.equal(await options.filter({ hasText: "Latest" }).count(), 0);
  assert.equal(await options.filter({ hasText: "About the file" }).count(), 0);
  await palField(page).fill("sqlite");
  assert.equal(await options.filter({ hasText: "Use SQLite" }).count(), 1);
  world.failEarlier = new Error("bridge closed");
  await palItem(page, "Earlier prompts").click();
  await palette(page).getByText("Retry earlier prompts").waitFor();
  world.failEarlier = undefined;
  await palette(page).getByText("Retry earlier prompts").click();
  await assertSoon(async () => assert.equal(await options.filter({ hasText: "Use SQLite" }).count(), 2));
  await options.filter({ hasText: "Use SQLite" }).first().click();
  await editBox(page).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Edited message");
  await page.locator(".cut", { hasText: "No earlier messages" }).waitFor();
  await assertSoon(async () => assert.equal(await sendEdit(page).isEnabled(), true));
  await sendEdit(page).click();
  await page.waitForURL(/#\/s\/edit/u);
  assert.equal(forks.edits[0].selection.entryId, first.id);
  assert.notEqual(first.id, second.id);
});

check("Fork from message: unavailable sources, previews and subagents offer no edit and say why", async (page) => {
  editable({ sessionFile: undefined, status: "waiting", ...attention("ready", "r1", "Done") });
  storage();
  await open(page, "/#/s/src");
  await bubble(page, "Add tests").waitFor();
  assert.equal(await pencil(page).count(), 0);
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Fork from message….*not saved this conversation/u).waitFor();
  await page.keyboard.press("Escape");
  world.sessions = world.sessions.map((row) => ({ ...row, sessionFile: "/tmp/src.jsonl" }));
  await pencil(page).waitFor();
  change(() => { world.sessions = [...world.sessions, session("kid", { kind: "subagent", parentId: "src", agentName: "helper", status: "running" })]; });
  world.bridges.set("kid", "inst-kid");
  world.branches.set("kid", []);
  say("kid", "user", "Child task");
  await open(page, "/#/s/src/a/kid");
  await bubble(page, "Child task").waitFor();
  await bubble(page, "Child task").click();
  assert.equal(await pencil(page).count(), 0);
  await open(page, "/#/preview/src");
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Next request/u).waitFor();
  assert.equal(await palette(page).getByText("Fork from message").count(), 0);
});

check("Fork from message: the cut, the source and the shared-file warning show, and live turns never move the edit", async (page) => {
  editable();
  fill("src", 8);
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  const order = await page.locator(".transcript > *").evaluateAll((els) => els.map((el) => el.textContent));
  const cut = order.indexOf("Copied up to here");
  assert.ok(order[cut - 1].includes("SQLite or DuckDB.") && order[cut + 1].includes("Use SQLite"), order.join("|"));
  await page.locator(".dock").getByRole("button", { name: /Replacing “Use SQLite”/u }).waitFor();
  await page.locator(".dock .edit-note", { hasText: "Later messages left out. Both sessions can change the same files." }).waitFor();
  assert.equal(await page.locator(".dock :is(.send, .btn).primary").count(), 1);
  for (const name of ["Send", "Steer", "Queue", "Stop", "Commit", "Image"]) assert.equal(await page.locator(".dock").getByRole("button", { name, exact: true }).count(), 0, name);
  await editBox(page).fill("Use DuckDB");
  await editBox(page).evaluate((el) => { el.setSelectionRange(2, 5); el.hubMark = true; });
  const y = await page.evaluate(() => scrollY);
  change(() => { world.busy.add("src"); world.sessions = world.sessions.map((row) => ({ ...row, status: "running" })); });
  say("src", "assistant", "A long live reply\n\nwith more\n\nlines");
  await page.locator(".dock .edit-note", { hasText: "Later messages left out. Original still working. Both can change the same files." }).waitFor();
  await page.getByText("A long live reply", { exact: true }).waitFor();
  await page.getByRole("button", { name: "New messages ↓" }).waitFor();
  assert.equal(await page.evaluate(() => scrollY), y);
  assert.deepEqual(await editBox(page).evaluate((el) => [el.hubMark, document.activeElement === el, el.selectionStart, el.selectionEnd, el.value]), [true, true, 2, 5, "Use DuckDB"]);
  // The excerpt brings the prompt back from anywhere.
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator(".dock").getByRole("button", { name: /Replacing/u }).click();
  assert.equal(await page.locator(".cut").evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= document.querySelector(".band").getBoundingClientRect().bottom && box.bottom < innerHeight; }), true);
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("fork-selection:")), []);
});

check("Fork from message: palette and direct skills cannot send to the original while editing", async (page) => {
  editable({ workflow: PAL_WORKFLOW });
  world.skills = [{ name: "review", description: "" }];
  storage();
  await open(page, "/#/s/src");
  await page.getByRole("button", { name: "Next: /review" }).waitFor();
  await editPrompt(page, "Use SQLite");
  await editBox(page).evaluate((el) => el.blur());
  await page.keyboard.press(">");
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Reply/u).waitFor();
  const labels = await palette(page).locator(".pal-item .pal-label").allTextContents();
  for (const name of ["Next: /review", "Commit", "Compact", "Reload Pi"]) assert.equal(labels.includes(name), false, name);
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("fork-selection:")), []);
});

check("Fork from message: Pause and Esc return the reply, its images and place; an untouched prompt is never kept", async (page) => {
  editable();
  world.imageInput = true;
  fill("src", 12);
  storage();
  await open(page, "/#/s/src");
  await reply(page).fill("ordinary draft");
  await pickImages(page, [await synthImage(page)]);
  await page.getByRole("button", { name: "Preview Image 1" }).waitFor();
  // Typing hides the readout, which moves the page: measure without it, as the palette finds it.
  await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 200); });
  await page.waitForTimeout(100);
  const y = await page.evaluate(() => scrollY);
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, "Fork from message…").click();
  await palette(page).getByRole("option", { name: /Use SQLite/u }).click();
  await editBox(page).waitFor();
  assert.deepEqual(await storedEdits(page), []);
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  assert.deepEqual(await storedEdits(page), [], "the prompt itself is never stored");
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  await reply(page).waitFor();
  assert.equal(await reply(page).inputValue(), "ordinary draft");
  await page.getByRole("button", { name: "Preview Image 1" }).waitFor();
  assert.equal(Math.round(await page.evaluate(() => scrollY)), Math.round(y));
  assert.equal(await editRow(page).count(), 0);
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  await editBox(page).press("Escape");
  assert.equal(await reply(page).inputValue(), "ordinary draft");
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  // Reply from the palette or `p` goes to the reply box, never into the edit.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("p");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Reply");
  await page.evaluate(() => document.activeElement.blur());
  await editRow(page).getByRole("button", { name: "Discard" }).click();
  assert.equal(await editRow(page).count(), 0);
  assert.deepEqual(await storedEdits(page), []);
  assert.equal(await reply(page).inputValue(), "ordinary draft");
  assert.deepEqual(sends(), []);
});

check("Fork from message: a changed edit survives a reload, another session and Back, and a different one asks first", async (page) => {
  editable({ status: "waiting", ...attention("ready", "r1", "Done") });
  storage();
  change(() => { world.sessions = [...world.sessions, session("other")]; });
  await open(page, "/");
  await rowOf(page, "Storage").waitFor();
  await page.evaluate(() => { location.hash = "#/s/src"; });
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB\n  @file  ");
  await page.goBack();
  await rowOf(page, "Storage").waitFor();
  await page.goForward();
  await editRow(page).getByText("Edit of “Use SQLite” paused").waitFor();
  await page.reload();
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB\n  @file  ");
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  await bubble(page, "Add tests").click();
  await pencil(page).click();
  await page.getByRole("button", { name: "Keep edit" }).click();
  await editRow(page).getByText("Edit of “Use SQLite” paused").waitFor();
  await bubble(page, "Add tests").click();
  await pencil(page).click();
  await page.getByRole("button", { name: "Replace edit" }).click();
  await editBox(page).waitFor();
  assert.equal(await editBox(page).inputValue(), "Add tests");
  // Emptied on purpose is a change too.
  await editBox(page).fill("");
  await page.reload();
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "");
  assert.equal(await sendEdit(page).isDisabled(), true);
});

check("Fork from message: an edit of an earlier page resumes once that page is loaded", async (page) => {
  editable();
  storage();
  fill("src", 30);
  await open(page, "/#/s/src");
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  await page.reload();
  await editRow(page).getByRole("button", { name: "Load earlier to resume" }).click();
  await page.route("**/fork-selection", (route) => route.fulfill({ status: 503, json: { error: "Bridge unavailable" } }), { times: 1 });
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  await page.locator(".edit-note.fault").waitFor();
  assert.equal(await sendEdit(page).isDisabled(), true);
  await page.getByRole("button", { name: "Pause" }).click();
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  await assertSoon(async () => assert.equal(await sendEdit(page).isEnabled(), true));
});

check("Fork from message: a changed prompt, branch, bridge or conversation keeps the edit for copying only", async (page) => {
  const forks = editable();
  storage();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const start = async () => { await open(page, "/#/s/src"); await editPrompt(page, "Use SQLite"); await editBox(page).fill("Use DuckDB"); };
  await start();
  world.branchId = "branch2";
  await page.locator(".dock .edit-note", { hasText: "Conversation changed" }).waitFor();
  assert.equal(await sendEdit(page).isDisabled(), true);
  assert.equal(await editBox(page).inputValue(), "Use DuckDB", "the text is not taken away");
  await page.locator(".dock").getByRole("button", { name: "Copy edit" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Use DuckDB");
  await page.locator(".dock").getByRole("button", { name: "Discard" }).click();
  // The bridge says the prompt changed when the edit is resumed.
  await start();
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  forks.changed = true;
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  await page.locator(".dock .edit-note", { hasText: "Conversation changed" }).waitFor();
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  forks.changed = false;
  assert.equal(await editRow(page).getByRole("button", { name: "Resume edit" }).count(), 0);
  // A new conversation under the same session, after a reload too: never its draft.
  change(() => { world.sessions = world.sessions.map((row) => ({ ...row, piSessionId: "pi-new", interaction: { version: 1, instanceId: "inst-new" } })); world.branches.set("src", []); });
  say("src", "user", "Fresh start");
  await page.reload();
  await editRow(page).getByText("Edit from an earlier conversation").waitFor();
  assert.equal(await reply(page).inputValue(), "");
  assert.equal(await editRow(page).getByRole("button", { name: "Resume edit" }).count(), 0);
  // Without the clipboard the text is offered for selection.
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } }); });
  await editRow(page).getByRole("button", { name: "Copy edit" }).click();
  assert.deepEqual(await page.locator("dialog[open] textarea").evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), ["Use DuckDB", 0, 10]);
  await page.getByRole("button", { name: "Close" }).click();
  await editRow(page).getByRole("button", { name: "Discard" }).click();
  assert.deepEqual(await storedEdits(page), []);
  assert.deepEqual(forks.edits, []);
});

check("Fork from message: a question that arrives while editing waits; Answer instead keeps the edit and the answers", async (page) => {
  editable({ status: "waiting" });
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  change(() => { world.pending.set("src", [{ toolCallId: "call-3", params: { questions: THREE } }]); world.sessions = world.sessions.map((row) => ({ ...row, ...attention("question", "r1", "Which?") })); });
  await page.locator(".qform").waitFor();
  assert.deepEqual(await editBox(page).evaluate((el) => [document.activeElement === el, el.value]), [true, "Use DuckDB"]);
  await page.evaluate(() => document.activeElement.blur());
  await page.getByRole("button", { name: "Answer instead" }).click();
  await page.locator(".dock-form .form-key").waitFor();
  await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).check();
  assert.equal(await editBox(page).count(), 0);
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  await page.locator(".dock-form .form-key").waitFor();
  assert.equal(await page.locator(".qform").getByRole("radio", { name: /Bubbles/u }).isChecked(), true);
  assert.deepEqual(world.calls.filter((call) => !call.startsWith("fork-selection:")), []);
});

for (const [name, viewport, touch] of [["phone", VIEWPORT, true], ["desktop", { width: 1440, height: 900 }, false]]) {
  check(`Fork from message (${name}): Enter writes a line; only Send or Ctrl+Enter sends, once, and opens the new session`, async (page) => {
    const context = touch ? undefined : await browser.newContext({ viewport });
    const p = context ? await context.newPage() : page;
    const forks = editable();
    const pick = storage();
    const sent = posts(p, "/fork-from-message");
    await open(p, "/#/s/src");
    await editPrompt(p, "Use SQLite");
    await editBox(p).fill("Use DuckDB");
    await editBox(p).press("Enter");
    await editBox(p).press("Shift+Enter");
    await editBox(p).pressSequentially("  @file ");
    assert.equal(await editBox(p).inputValue(), "Use DuckDB\n\n  @file ");
    await editBox(p).dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true });
    await editBox(p).dispatchEvent("keydown", { key: "Enter", ctrlKey: true, repeat: true });
    for (const [text, why] of [["/compact", "Commands cannot be sent in a new session"], ['<skill name="x">', "Skills cannot be sent in a new session"], ["é".repeat(32_769), "Longer than 64 KiB"], ["  \n", ""]]) {
      await editBox(p).fill(text);
      assert.equal(await sendEdit(p).isDisabled(), true, text.slice(0, 20));
      if (why) await p.locator(".dock .edit-note", { hasText: why }).waitFor();
      await editBox(p).press("Control+Enter");
    }
    assert.deepEqual(sent, []);
    await editBox(p).fill("Use DuckDB\n\n  @file ");
    // The page first asks the bridge whether the prompt is still current; until then Send is off and the key does nothing.
    await assertSoon(async () => assert.equal(await sendEdit(p).isEnabled(), true));
    world.hold = null;
    await editBox(p).press("Control+Enter");
    await assertSoon(async () => assert.equal(typeof world.hold, "function"));
    // While it is out nothing sends again or changes the text.
    await editBox(p).press("Control+Enter");
    await sendEdit(p).click({ force: true, timeout: 500 }).catch(() => {});
    assert.equal(await editBox(p).evaluate((el) => el.readOnly), true);
    world.hold();
    await p.waitForURL(/#\/s\/edit/u);
    await p.getByText("Compare storage options").waitFor();
    assert.equal(sent.length, 1);
    assert.deepEqual(forks.edits, [{ source: { managedId: "src", piSessionId: "pi-src", instanceId: "inst-src" }, selection: { branchId: "branch", entryId: pick.id, forkToken: sent[0].forkToken }, submissionId: sent[0].submissionId, text: "Use DuckDB\n\n  @file " }]);
    const forkId = forks.made.get(sent[0].submissionId).forkId;
    await assertSoon(async () => assert.deepEqual(world.opens.filter((call) => call.startsWith(forkId)), [`${forkId}:pi-${forkId}`]));
    await p.locator(".dock .receipt", { hasText: "Accepted · New session" }).waitFor();
    assert.deepEqual(await storedEdits(p), []);
    assert.deepEqual(world.calls.filter((call) => /^(send|fork|ack|stop):/u.test(call)), [], "the original got nothing");
    await context?.close();
  });
}

check("Fork from message: Ctrl+Enter while the prompt is still being checked says so and sends nothing", async (page) => {
  const forks = editable();
  storage();
  const sent = posts(page, "/fork-from-message");
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/fork-selection", async (route) => { await gate; await route.continue(); });
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  const words = page.getByText("Checking the message · Try again in a moment");
  assert.equal(await words.isVisible(), false, "opening an edit says nothing");
  await editBox(page).press("Control+Enter");
  await words.waitFor();
  release();
  await assertSoon(async () => assert.equal(await sendEdit(page).isEnabled(), true));
  await page.waitForTimeout(200);
  assert.deepEqual(sent, [], "the early key is not queued");
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  await editBox(page).press("Control+Enter");
  await page.waitForURL(/#\/s\/edit/u);
  assert.equal(sent.length, 1);
  assert.equal(forks.edits[0].text, "Use DuckDB");
});

check("Fork from message: an unchanged prompt can be sent on purpose", async (page) => {
  const forks = editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await assertSoon(async () => assert.equal(await sendEdit(page).isEnabled(), true));
  await sendEdit(page).click();
  await page.waitForURL(/#\/s\/edit/u);
  assert.equal(forks.edits[0].text, "Use SQLite");
});

check("Fork from message: a bridge replaced just before Send refuses the edit without a lost answer", async (page) => {
  const forks = editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  // Restart after the last poll. The real route sees the new bridge before the page does.
  await page.route("**/fork-from-message", (route) => {
    world.sessions[0].interaction = { version: 1, instanceId: "reloaded" };
    return route.continue();
  });
  const answer = page.waitForResponse("**/fork-from-message");
  await sendEdit(page).click();
  assert.equal((await answer).status(), 409);
  await page.locator(".edit-note.fault", { hasText: "This edit can only be copied" }).waitFor();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  assert.equal(await sendEdit(page).isDisabled(), true);
  await page.getByRole("button", { name: "Copy edit" }).waitFor();
  assert.equal(await page.getByText("The answer was lost").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Check for my fork" }).count(), 0);
  assert.equal(JSON.parse((await storedEdits(page))[0]).attempt, undefined);
  assert.deepEqual(forks.edits, []);
});

check("Fork from message: a refusal keeps the edit for a correction; a stale one can only be copied", async (page) => {
  const forks = editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  forks.outcome = () => ({ status: "refused", reason: "Another fork is being prepared" });
  await sendEdit(page).click();
  await page.locator(".dock .edit-note", { hasText: "Another edit is being prepared; try again" }).waitFor();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
  assert.match(page.url(), /#\/s\/src$/u);
  forks.outcome = () => ({ status: "refused", reason: "The selected prompt changed" });
  await sendEdit(page).click();
  await page.locator(".dock .edit-note", { hasText: "Conversation changed" }).waitFor();
  assert.equal(await sendEdit(page).isDisabled(), true);
  assert.equal(new Set(forks.edits.map((edit) => edit.submissionId)).size, 2, "each deliberate send is its own attempt");
});

for (const [status, words] of [["saved-not-sent", "Not sent"], ["unconfirmed", "Check this fork before resending"]]) {
  check(`Fork from message: ${status} keeps the text and opens the exact fork without a resend`, async (page) => {
    const forks = editable();
    storage();
    forks.outcome = (input) => forks.make(input, status);
    await open(page, "/#/s/src");
    await editPrompt(page, "Use SQLite");
    await editBox(page).fill("Use DuckDB");
    await sendEdit(page).click();
    await editRow(page).getByText(words).waitFor();
    assert.match(page.url(), /#\/s\/src$/u, "no navigation without a confirmed send");
    assert.equal(await sendEdit(page).count(), 0);
    await page.reload();
    await editRow(page).getByText(words).waitFor();
    await editRow(page).getByRole("button", { name: "Copy edit" }).waitFor();
    // Replaced since: never shown, never stamped.
    forks.found = { status: "not-confirmed" };
    await editRow(page).getByRole("button", { name: "Open fork" }).click();
    await editRow(page).getByRole("button", { name: "Check for my fork" }).waitFor();
    assert.match(page.url(), /#\/s\/src$/u);
    forks.found = undefined;
    await editRow(page).getByRole("button", { name: "Check for my fork" }).click();
    await editRow(page).getByRole("button", { name: "Open fork" }).click();
    await page.waitForURL(/#\/s\/edit/u);
    assert.equal(await reply(page).inputValue(), "", "the fork's reply is not prefilled");
    assert.equal(forks.edits.length, 1);
  });
}

check("Fork from message: a reservation is not described as a saved copy", async (page) => {
  const forks = editable();
  storage();
  forks.outcome = (input) => forks.make(input, "saved-not-sent");
  forks.found = { status: "pending" };
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await sendEdit(page).click();
  await editRow(page).getByRole("button", { name: "Check for my fork" }).click();
  await editRow(page).getByText(/still being saved/u).waitFor();
  assert.match(await editRow(page).textContent(), /Not sent/u);
  assert.doesNotMatch(await editRow(page).textContent(), /was saved/u);
});

for (const how of ["dropped", "malformed", "null", "4xx", "5xx", "reload"]) {
  check(`Fork from message: a lost answer (${how}) is checked on request and never sent again`, async (page) => {
    const forks = editable();
    storage();
    await open(page, "/#/s/src");
    await page.route("**/fork-from-message", async (route) => {
      if (how === "reload") { await route.fetch().catch(() => {}); return; }
      await route.fetch();
      if (how === "dropped") await route.abort();
      else if (how === "4xx") await route.fulfill({ status: 409, json: { error: "Unknown response" } });
      else if (how === "5xx") await route.fulfill({ status: 503, json: { status: "refused", error: "Unknown response" } });
      else await route.fulfill({ status: 200, contentType: "application/json", body: how === "null" ? "null" : '{"status":"accepted"}' });
    });
    await editPrompt(page, "Use SQLite");
    await editBox(page).fill("Use DuckDB");
    forks.found = { status: "pending" };
    await sendEdit(page).click();
    if (how === "reload") { await assertSoon(async () => assert.equal(forks.edits.length, 1)); await page.reload(); }
    await editRow(page).getByText("The answer was lost").waitFor();
    const calls = world.calls.filter((call) => call === "fork-check:src").length;
    await page.waitForTimeout(400);
    assert.equal(world.calls.filter((call) => call === "fork-check:src").length, calls, "no check by itself");
    await editRow(page).getByRole("button", { name: "Check for my fork" }).click();
    await editRow(page).getByText(/still being saved/u).waitFor();
    assert.equal(await editRow(page).getByRole("button", { name: "Open fork" }).count(), 0);
    forks.found = { status: "not-confirmed" };
    await editRow(page).getByRole("button", { name: "Check for my fork" }).click();
    await editRow(page).getByText(/does not prove it failed/u).waitFor();
    forks.found = undefined;
    await editRow(page).getByRole("button", { name: "Check for my fork" }).click();
    await editRow(page).getByText("Found your new session").waitFor();
    assert.match(page.url(), /#\/s\/src$/u);
    await editRow(page).getByRole("button", { name: "Open fork" }).click();
    await page.waitForURL(/#\/s\/edit/u);
    assert.equal(forks.edits.length, 1, how);
    assert.deepEqual(sends(), []);
    await page.unroute("**/fork-from-message");
  });
}

check("Fork from message: an answer never moves a reader who left, paused or opened a sheet", async (page) => {
  for (const how of ["left", "returned", "paused", "sheet"]) {
    const forks = editable();
    storage();
    change(() => { world.sessions = [...world.sessions, session("other")]; });
    await open(page, "/#/s/src");
    await editPrompt(page, "Use SQLite");
    await editBox(page).fill("Use DuckDB");
    world.hold = null;
    await sendEdit(page).click();
    await assertSoon(async () => assert.equal(typeof world.hold, "function"));
    if (how === "paused") await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
    if (how === "sheet") { await page.getByRole("button", { name: "Search" }).first().click(); await palField(page).waitFor(); }
    if (how === "left" || how === "returned") { await page.evaluate(() => { location.hash = "#/s/other"; }); await page.locator(".band-name", { hasText: "Session other" }).waitFor(); }
    if (how === "returned") { await page.evaluate(() => { location.hash = "#/s/src"; }); await editRow(page).getByText("Creating a new session").waitFor(); }
    const url = page.url();
    world.hold();
    await assertSoon(async () => assert.deepEqual(await storedEdits(page), []));
    await page.waitForTimeout(250);
    assert.equal(page.url(), url, how);
    if (how === "sheet") assert.equal(await page.evaluate(() => document.querySelector("dialog").contains(document.activeElement)), true);
    assert.equal(forks.edits.length, 1);
    assert.equal(world.opens.some((call) => call.startsWith("edit")), false);
  }
});

check("Fork from message: a fork replaced as it opens is neither shown nor stamped", async (page) => {
  const forks = editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  forks.outcome = (input) => { const made = forks.make(input); world.sessions = world.sessions.map((row) => row.id === made.forkId ? { ...row, piSessionId: "pi-other" } : row); return made; };
  await sendEdit(page).click();
  await page.locator(".dock .receipt", { hasText: "New session" }).waitFor();
  await page.waitForTimeout(250);
  assert.match(page.url(), /#\/s\/src$/u);
  assert.deepEqual(world.opens.filter((call) => call.startsWith("edit")), []);
});

check("Fork from message: guarded polls never show a replacement after a refused read", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  let reads = 0;
  await page.route(/\/api\/sessions\/edit\d+(?:\?|$)/u, (route) => {
    const url = new URL(route.request().url());
    if (++reads === 2) {
      const id = url.pathname.split("/").at(-1);
      world.sessions = world.sessions.map((row) => row.id === id ? { ...row, piSessionId: "another" } : row);
      say(id, "user", "Private replacement");
    }
    return route.continue();
  });
  await sendEdit(page).click();
  await page.getByText("This session is no longer in the inbox.").waitFor();
  const next = page.waitForResponse(/\/api\/sessions\/edit\d+(?:\?|$)/u);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.equal((await next).status(), 409);
  assert.equal(await bubble(page, "Private replacement").count(), 0);
});

check("Fork from message: Back from Usage restores the fork's guarded transcript", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await sendEdit(page).click();
  await page.waitForURL(/#\/s\/edit/u);
  await bubble(page, "Use SQLite").waitFor();
  const id = page.url().split("/").at(-1);
  await page.keyboard.press("u");
  await page.waitForURL(/#\/usage/u);
  world.sessions = world.sessions.map((row) => row.id === id ? { ...row, piSessionId: "another" } : row);
  const next = page.waitForResponse(/\/api\/sessions\/edit\d+(?:\?|$)/u);
  await page.goBack();
  assert.equal((await next).status(), 409);
  await page.getByText("This session is no longer in the inbox.").waitFor();
});

check("Fork from message: the edit stays locked while reading the destination; a branch change cancels navigation", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  const release = Promise.withResolvers();
  const reading = page.waitForRequest(/\/api\/sessions\/edit\d+\?/u);
  await page.route(/\/api\/sessions\/edit\d+\?/u, async (route) => { await release.promise; await route.continue(); }, { times: 1 });
  await sendEdit(page).click();
  await reading;
  world.branchId = "other";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator(".edit-note.fault", { hasText: "Conversation changed" }).waitFor();
  const locked = await editBox(page).evaluate((el) => el.readOnly);
  release.resolve();
  await assertSoon(async () => assert.deepEqual(await storedEdits(page), []));
  assert.equal(locked, true);
  assert.match(page.url(), /#\/s\/src$/u);
  assert.deepEqual(world.opens, []);
});

check("Fork from message: a replaced conversation sets the open edit aside and has its own pencil", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Keep me");
  change(() => { world.sessions = [session("src", { sessionFile: "/tmp/new.jsonl", piSessionId: "pi-new" })]; world.branches.set("src", []); });
  say("src", "user", "Fresh start");
  await editRow(page).getByRole("button", { name: "Copy edit" }).waitFor();
  await bubble(page, "Fresh start").waitFor();
  assert.equal(await pencil(page).count(), 1);
  await pencil(page).click();
  assert.equal(await editBox(page).inputValue(), "Fresh start");
  assert.match((await storedEdits(page))[0], /Keep me/u);
});

check("Fork from message: discarding a delayed inspection or changing the bridge never opens the fork", async (page) => {
  for (const how of ["discard", "bridge"]) {
    const forks = editable();
    storage();
    forks.outcome = (input) => forks.make(input, "unconfirmed");
    await open(page, "/#/s/src");
    await editPrompt(page, "Use SQLite");
    await sendEdit(page).click();
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    await page.route("**/fork-check", async (route) => { const response = await route.fetch(); held.resolve(); await release.promise; await route.fulfill({ response }); }, { times: 1 });
    await editRow(page).getByRole("button", { name: "Open fork" }).click();
    await held.promise;
    if (how === "discard") await editRow(page).getByRole("button", { name: "Discard" }).click();
    else {
      change(() => { world.sessions = world.sessions.map((row) => row.id === "src" ? { ...row, title: "Restarted", interaction: { version: 1, instanceId: "other" } } : row); });
      await page.locator(".band-name", { hasText: "Restarted" }).waitFor();
    }
    const checked = page.waitForResponse("**/fork-check");
    release.resolve();
    await checked;
    await page.waitForTimeout(200);
    assert.match(page.url(), /#\/s\/src$/u, how);
    assert.deepEqual(world.opens, []);
  }
});

check("Fork from message: without tab storage an edit lasts for the visit", async (page) => {
  editable();
  storage();
  await page.addInitScript(() => { Object.defineProperty(window, "sessionStorage", { get() { throw new Error("denied"); } }); });
  await open(page, "/#/s/src");
  await editPrompt(page, "Use SQLite");
  await editBox(page).fill("Use DuckDB");
  await page.locator(".dock").getByRole("button", { name: "Pause" }).click();
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Use DuckDB");
});

check("Fork from message: the edit fits narrow, short, keyboard, tablet and desktop screens without sideways scroll", async () => {
  for (const [name, viewport, kb] of [["340", { width: 340, height: 640 }, 0], ["390-keyboard", VIEWPORT, 336], ["375-keyboard", { width: 375, height: 667 }, 260], ["760", { width: 760, height: 900 }, 0], ["1440", { width: 1440, height: 900 }, 0]]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1000, colorScheme });
      const p = await context.newPage();
      p.setDefaultTimeout(8_000);
      editable();
      fill("src", 6);
      storage();
      await open(p, "/#/s/src");
      await editPrompt(p, "Use SQLite");
      await editBox(p).fill(Array.from({ length: 14 }, (_, index) => `line ${index}`).join("\n"));
      if (kb) await p.evaluate((height) => { const vv = window.visualViewport; Object.defineProperty(vv, "height", { configurable: true, get: () => innerHeight - height }); vv.dispatchEvent(new Event("resize")); }, kb);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, name);
      const band = await p.locator(".chat-band").boundingBox();
      for (const part of [p.locator(".dock").getByRole("button", { name: /Replacing/u }), p.locator(".edit-note"), sendEdit(p)]) {
        const box = await part.boundingBox();
        assert.ok(box.y >= band.y + band.height && box.y + box.height <= viewport.height - kb, `${name}: ${JSON.stringify(box)}`);
      }
      const dock = await p.locator(".dock").boundingBox();
      for (const part of [p.locator(".cut"), bubble(p, "Use SQLite")]) {
        const box = await part.boundingBox();
        assert.ok(box.y >= band.y + band.height && box.y + box.height <= dock.y, `${name}: the dock covers it: ${JSON.stringify([box, dock])}`);
      }
      for (const button of await p.locator(".dock .edit-compose button:visible").all()) assert.ok((await button.boundingBox()).height >= 44, name);
      if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await editBox(p).fill("Use DuckDB"); await p.waitForTimeout(300); await p.screenshot({ path: join(process.env.SHOTS, `edit-${name}-${colorScheme}.png`) }); await p.locator(".dock").getByRole("button", { name: "Pause" }).click(); await p.screenshot({ path: join(process.env.SHOTS, `paused-${name}-${colorScheme}.png`) }); }
      await context.close();
    }
  }
});

check("Fork from message: at 200% text the edit stays reachable, and Tab reaches the pencil with a visible ring", async (page) => {
  editable();
  storage();
  await open(page, "/#/s/src");
  await pencil(page).waitFor();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  for (let press = 0; press < 40 && !await pencil(page).evaluate((el) => el === document.activeElement); press += 1) await page.keyboard.press("Tab");
  assert.equal(await pencil(page).evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== "none"), true);
  await page.keyboard.press("Enter");
  await editBox(page).fill("Use DuckDB");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  for (const part of [page.locator(".edit-note"), page.locator(".dock").getByRole("button", { name: "Pause" }), sendEdit(page)]) {
    const box = await part.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= VIEWPORT.width && box.y >= 0 && box.y + box.height <= VIEWPORT.height, JSON.stringify(box));
  }
  if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(process.env.SHOTS, "edit-390-200pct.png") }); }
});

// ---- Fork links: between an original and the sessions made from its messages ----

/** `Storage` with the prompts of `storage()` and one fork of `Use SQLite` per given row. */
function linked(...forks) {
  editable();
  const pick = storage();
  const rows = forks.map(({ id, entryId = pick.id, ...overrides }, index) => session(id, { title: `Fork ${id}`, createdAt: Date.UTC(2026, 0, 2 + index, 12), sessionFile: `/tmp/${id}.jsonl`,
    forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId, piSessionId: `pi-${id}`, submissionId: `s-${id}` }, ...overrides }));
  for (const row of rows) say(row.id, "user", `Prompt of ${row.id}`);
  change(() => { world.sessions = [...world.sessions, ...rows]; });
  return pick;
}
const forkMark = (page) => page.locator(".fork-mark");
const fromLink = (page) => page.locator(".from-link");
const replaceSession = (id) => { world.sessions = world.sessions.map((row) => row.id === id ? { ...row, piSessionId: `pi-${id}-new` } : row); };
const openCardOf = async (page, title) => { await page.getByRole("button", { name: `${title}, session card` }).click(); };
async function goTo(page, name) {
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, name).click();
}

for (const [name, viewport] of [["phone", VIEWPORT], ["desktop", { width: 1440, height: 900 }]]) {
  check(`Fork links (${name}): the mark, FROM and the palette go both ways and stamp the exact conversation`, async () => {
    const context = await browser.newContext({ viewport, hasTouch: name === "phone" });
    const p = await context.newPage();
    p.setDefaultTimeout(8_000);
    linked({ id: "a" });
    await open(p, "/#/s/src");
    await forkMark(p).waitFor();
    assert.equal(await forkMark(p).textContent(), "1 fork ›");
    assert.equal(await forkMark(p).evaluate((el) => el.closest(".turn").querySelector(".turn-body").textContent), "Use SQLite");
    assert.ok((await forkMark(p).boundingBox()).height >= 44);
    await forkMark(p).click();
    await p.waitForURL(/#\/s\/a$/u);
    await bubble(p, "Prompt of a").waitFor();
    // The summary opens on demand at every width (007), so the desktop opens it too.
    await openCardOf(p, "Fork a");
    await p.locator(".card-field", { hasText: "From" }).getByRole("button", { name: "Storage" }).click();
    await p.waitForURL(/#\/s\/src$/u);
    await forkMark(p).waitFor();
    await goTo(p, /^Go to fork.*Fork a/u);
    await p.waitForURL(/#\/s\/a$/u);
    await bubble(p, "Prompt of a").waitFor();
    await goTo(p, /^Go to original.*Storage/u);
    await p.waitForURL(/#\/s\/src$/u);
    await assertSoon(async () => assert.deepEqual(world.opens, ["a:pi-a", "src:pi-src", "a:pi-a", "src:pi-src"]));
    assert.deepEqual(world.calls, [], "links write nothing");
    await context.close();
  });
}

check("Fork links: several are listed oldest first with status and time, from the mark and the palette", async (page) => {
  const pick = linked({ id: "a" }, { id: "b", status: "running" }, { id: "c", bucket: "archived", bucketChangedAt: 1 });
  const first = world.branches.get("src")[0];
  assert.notEqual(first.id, pick.id);
  change(() => { world.sessions = [...world.sessions, session("d", { title: "Fork d", createdAt: Date.UTC(2026, 0, 1), forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: first.id, piSessionId: "pi-d", submissionId: "s-d" } })]; });
  await open(page, "/#/s/src");
  await forkMark(page).nth(1).waitFor();
  assert.deepEqual(await forkMark(page).allTextContents(), ["1 fork ›", "3 forks ›"]);
  await forkMark(page).nth(1).click();
  const labels = () => palette(page).locator(".pal-label").allTextContents();
  await palItem(page, /Fork a/u).waitFor();
  assert.deepEqual(await labels(), ["Fork a", "Fork b", "Fork c"], "this prompt's forks only");
  assert.match(await palItem(page, /Fork b/u).textContent(), /Working · Jan 3/u);
  await palField(page).fill("fork c");
  assert.deepEqual(await labels(), ["Fork c"]);
  await palField(page).press("Enter");
  await page.waitForURL(/#\/s\/c$/u);
  await open(page, "/#/s/src");
  await goTo(page, /^Go to fork….*4 forks/u);
  await palItem(page, /Fork d/u).waitFor();
  assert.deepEqual(await labels(), ["Fork d", "Fork a", "Fork b", "Fork c"]);
  await palField(page).press("Escape");
  await palItem(page, "Jump to turn…").waitFor();
  assert.equal(await palette(page).locator('[aria-selected="true"]').count(), 1);
  assert.equal(await palette(page).getByText("Fork changed").count(), 0, "a list left by choice reports no change");
});

check("Fork links: an archived fork past the list's cap opens, and its FROM leads back", async (page) => {
  linked({ id: "old", bucket: "archived", bucketChangedAt: 1 });
  change(() => { world.sessions = [...world.sessions, ...Array.from({ length: 25 }, (_, index) => session(`z${index}`, { bucket: "archived", bucketChangedAt: 100 + index }))]; });
  await open(page, "/#/s/src");
  await forkMark(page).waitFor();
  assert.equal(buildInboxSnapshot(world.sessions, Date.now()).archived.some((row) => row.id === "old"), false, "the list does not carry it");
  await forkMark(page).click();
  await page.waitForURL(/#\/s\/old$/u);
  await bubble(page, "Prompt of old").waitFor();
  await openCardOf(page, "Fork old");
  await fromLink(page).click();
  await page.waitForURL(/#\/s\/src$/u);
  await assertSoon(async () => assert.deepEqual(world.opens, ["old:pi-old", "src:pi-src"]));
  // The palette too, where the open session has no row of its own.
  await forkMark(page).click();
  await bubble(page, "Prompt of old").waitFor();
  await goTo(page, /^Go to original/u);
  await page.waitForURL(/#\/s\/src$/u);
});

check("Fork links: previews name the original without a link; whole forks and replaced ends show nothing", async (page) => {
  linked({ id: "a" });
  await open(page, "/#/preview/a");
  await page.locator(".details-key").click();
  await page.locator(".preview-details .card-field", { hasText: "From" }).getByText("Storage").waitFor();
  assert.equal(await fromLink(page).count(), 0);
  await open(page, "/#/preview/src");
  await page.locator(".conversation-key").waitFor();
  await page.getByRole("button", { name: "Search" }).first().click();
  await palItem(page, /^Help/u).waitFor();
  assert.equal(await palette(page).getByText(/Go to (?:fork|original)/u).count(), 0);
  await open(page, "/#/s/src");
  await forkMark(page).waitFor();
  change(() => replaceSession("a"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await forkMark(page).waitFor({ state: "detached" });
  await open(page, "/#/s/a");
  await bubble(page, "Prompt of a").waitFor();
  await openCardOf(page, "Fork a");
  await page.locator(".card-where").waitFor();
  assert.equal(await fromLink(page).count(), 0);
});

check("Fork links: a fork of a prompt on an earlier page is reached from the palette, and marked once loaded", async (page) => {
  editable();
  const early = say("src", "user", "Early prompt");
  fill("src", 24);
  change(() => { world.sessions = [...world.sessions, session("a", { title: "Fork a", forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: early.id, piSessionId: "pi-a", submissionId: "s" } })]; });
  say("a", "user", "Prompt of a");
  await open(page, "/#/s/src");
  await turns(page).first().waitFor();
  assert.equal(await forkMark(page).count(), 0);
  await page.getByRole("button", { name: "Earlier messages" }).click();
  await forkMark(page).waitFor();
  await page.reload();
  await turns(page).first().waitFor();
  await goTo(page, /^Go to fork/u);
  await page.waitForURL(/#\/s\/a$/u);
});

check("Fork links: a replacement before or during opening is refused, never shown or stamped", async (page) => {
  linked({ id: "a" }, { id: "b" });
  await open(page, "/#/s/src");
  // Before: the page still shows the link, the server already has another conversation.
  await goTo(page, /^Go to fork…/u);
  await palItem(page, /Fork a/u).waitFor();
  replaceSession("a");
  await palItem(page, /Fork a/u).click();
  await page.getByText("Fork changed or is no longer available").waitFor();
  assert.match(page.url(), /#\/s\/src$/u);
  // During: the answer of the read names another conversation than the link.
  await open(page, "/#/s/src");
  await forkMark(page).waitFor();
  await page.route(/\/api\/sessions\/b\?expectedPi/u, async (route) => { const response = await route.fetch(); const body = await response.json(); body.session.piSessionId = "pi-other"; await route.fulfill({ response, json: body }); });
  await forkMark(page).click();
  await page.getByText("Fork changed or is no longer available").waitFor();
  assert.match(page.url(), /#\/s\/src$/u);
  // A deleted one the same way.
  world.sessions = world.sessions.filter((row) => row.id !== "b");
  await page.unroute(/\/api\/sessions\/b\?expectedPi/u);
  assert.deepEqual(world.opens, []);
});

check("Fork links: Restart as new on a session opened by a link shows its new conversation, also after Back from a view", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  p.setDefaultTimeout(8_000);
  const restartAs = async (choice) => { await goTo(p, /^Restart…/u); await palItem(p, choice).click(); };
  linked({ id: "a" });
  await open(p, "/#/s/a");
  await goTo(p, /^Go to original/u);
  await p.waitForURL(/#\/s\/src$/u);
  await bubble(p, "Use SQLite").waitFor();
  // Resume keeps the conversation, and the view stays tied to it.
  const resumed = p.waitForResponse(/\/api\/sessions\/src\?expectedPi=pi-src/u);
  await restartAs("Resume conversation");
  assert.equal((await resumed).status(), 200);
  await bubble(p, "Use SQLite").waitFor();
  const read = p.waitForResponse(/\/api\/sessions\/src(?:\?|$)/u);
  await restartAs("New conversation");
  assert.equal((await read).status(), 200);
  await p.locator(".dock").getByText(/^Accepted · New conversation/u).waitFor();
  world.branches.delete("src");
  say("src", "user", "First words after the restart");
  await bubble(p, "First words after the restart").waitFor();
  assert.equal(await bubble(p, "Use SQLite").count(), 0);
  assert.equal(await p.getByText("This session is no longer in the inbox.").count(), 0);
  await goTo(p, /^Rename…/u);
  await palette(p).waitFor();
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  // The view kept behind the board is let go of too: its session is restarted from its board card.
  linked({ id: "a", workflow: { ...FLOW(2), updatedAt: 2 } });
  await open(p, "/#/s/src");
  await forkMark(p).click();
  await p.waitForURL(/#\/s\/a$/u);
  await bubble(p, "Prompt of a").waitFor();
  await p.keyboard.press("S");
  await p.locator(".board .row-main", { hasText: "Fork a" }).click();
  await p.waitForURL(/#\/s\/a$/u);
  await bubble(p, "Prompt of a").waitFor();
  await restartAs("New conversation");
  await p.locator(".dock").getByText(/^Accepted · New conversation/u).waitFor();
  world.branches.delete("a");
  say("a", "user", "First words of the new a");
  await p.goBack();
  await p.waitForURL(/#\/board$/u);
  await p.goBack();
  await p.waitForURL(/#\/s\/a$/u);
  await bubble(p, "First words of the new a").waitFor();
  assert.equal(await p.getByText("This session is no longer in the inbox.").count(), 0);
  await context.close();
});

check("Fork links: a conversation replaced elsewhere is refused by the page itself and opens on a deliberate click", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  p.setDefaultTimeout(8_000);
  for (const by of ["row", "more", "before the poll"]) {
    linked({ id: "a" });
    change(() => { world.sessions = [...world.sessions, ...Array.from({ length: 12 }, (_, index) => ({ ...session(`kid${index}`, { title: `Kid ${index}`, status: "running" }), kind: "subagent", parentId: "a" }))]; });
    await open(p, "/#/s/src");
    await forkMark(p).click();
    await bubble(p, "Prompt of a").waitFor();
    world.opens = [];
    if (by === "before the poll") {
      // The list already names the new conversation, while the open view's own read is still out.
      await p.getByRole("button", { name: "Fork a: helpers" }).click();
      const gate = Promise.withResolvers();
      await p.route(/\/api\/sessions\/a\?.*expectedPi/u, async (route) => { await gate.promise; await route.continue(); });
      change(() => { replaceSession("a"); world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, title: "Fork a again" } : row); });
      say("a", "user", "Said after the restart");
      await p.locator(".row-main", { hasText: "Fork a again" }).waitFor();
      await p.locator(".micro.more").click();
      gate.resolve();
      await bubble(p, "Said after the restart").waitFor();
      await assertSoon(async () => assert.deepEqual(world.opens, ["a:pi-a-new"], by));
      await p.unroute(/\/api\/sessions\/a\?.*expectedPi/u);
      continue;
    }
    change(() => replaceSession("a"));
    say("a", "user", "Said after the restart");
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await p.getByText("This session is no longer in the inbox.").waitFor();
    const again = p.waitForResponse(/\/api\/sessions\/a\?/u);
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal((await again).status(), 409);
    assert.deepEqual([await bubble(p, "Said after").count(), world.opens], [0, []]);
    if (by === "row") {
      await p.locator(".row-main", { hasText: "Fork a" }).click();
      await p.locator(".conversation-key").click();
    } else {
      await p.getByRole("button", { name: "Fork a: helpers" }).click();
      await p.locator(".micro.more").click();
    }
    await bubble(p, "Said after the restart").waitFor();
    assert.match(p.url(), /#\/s\/a$/u);
    await assertSoon(async () => assert.deepEqual(world.opens, ["a:pi-a-new"], by));
  }
  await context.close();
});

check("Fork links: a picked fork that goes away leaves nothing picked, so Enter never takes the next one", async (page) => {
  linked({ id: "a" }, { id: "b" });
  await open(page, "/#/s/src");
  await forkMark(page).click();
  await palItem(page, /Fork a/u).waitFor();
  change(() => replaceSession("a"));
  await palette(page).getByText("Fork changed or is no longer available").waitFor();
  assert.equal(await palette(page).locator('[aria-selected="true"]').count(), 0);
  await palField(page).press("Enter");
  await page.waitForTimeout(200);
  assert.match(page.url(), /#\/s\/src$/u);
  await palField(page).press("ArrowDown");
  await palField(page).press("Enter");
  await page.waitForURL(/#\/s\/b$/u);
});

check("Fork links: a list closed by a change of its session does not narrow the palette's own list", async (page) => {
  linked({ id: "a" }, { id: "b" });
  change(() => { world.sessions = [...world.sessions, session("d", { title: "Fork d", forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: world.branches.get("src")[0].id, piSessionId: "pi-d", submissionId: "s-d" } })]; });
  await open(page, "/#/s/src");
  await forkMark(page).nth(1).click();
  await palItem(page, /Fork a/u).waitFor();
  assert.equal(await palette(page).getByRole("option").count(), 2);
  change(() => { world.sessions = world.sessions.map((row) => row.id === "src" ? { ...row, bucket: "backlog", bucketChangedAt: 1 } : row); });
  await palItem(page, /^Go to fork….*3 forks/u).click();
  await palItem(page, /Fork d/u).waitFor();
  assert.equal(await palette(page).getByRole("option").count(), 3);
});

check("Fork links: a link is refused once the session it leaves from was replaced or deleted, in both directions", async (page) => {
  for (const from of ["src", "a"]) {
    for (const how of ["replaced", "deleted"]) {
      linked({ id: "a" });
      await open(page, `/#/s/${from}`);
      if (from === "src") await forkMark(page).waitFor();
      else { await bubble(page, "Prompt of a").waitFor(); await openCardOf(page, "Fork a"); await fromLink(page).waitFor(); }
      // The page has not heard of it yet.
      if (how === "replaced") replaceSession(from);
      else world.sessions = world.sessions.filter((row) => row.id !== from);
      await (from === "src" ? forkMark(page) : fromLink(page)).click();
      await page.getByText("Fork changed or is no longer available").waitFor();
      assert.ok(page.url().endsWith(`#/s/${from}`), `${from} ${how}`);
      assert.deepEqual(world.opens, []);
    }
  }
});

check("Fork links: the newest choice wins over an older one still being read", async (page) => {
  linked({ id: "a" });
  const first = world.branches.get("src")[0];
  change(() => { world.sessions = [...world.sessions, session("d", { title: "Fork d", forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: first.id, piSessionId: "pi-d", submissionId: "s-d" } })]; });
  await open(page, "/#/s/src");
  await forkMark(page).nth(1).waitFor();
  const gates = {};
  await page.route(/\/api\/sessions\/[ad]\?expectedPi/u, async (route) => { await new Promise((resolve) => { gates[new URL(route.request().url()).pathname.at(-1)] = resolve; }); await route.continue(); });
  await forkMark(page).nth(0).click();
  await forkMark(page).nth(1).click();
  await assertSoon(async () => assert.ok(gates.a && gates.d));
  gates.d();
  await page.waitForTimeout(300);
  assert.match(page.url(), /#\/s\/src$/u);
  gates.a();
  await page.waitForURL(/#\/s\/a$/u);
  assert.equal(world.opens.some((call) => call.startsWith("d:")), false);
});

check("Fork links: another fork of the same name replaces the palette's entry, not only its Enter", async (page) => {
  linked({ id: "a", title: "Same" }, { id: "b", title: "Same", piSessionId: "pi-later" });
  await open(page, "/#/s/src");
  await forkMark(page).waitFor();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Go to fork/u).waitFor();
  change(() => { world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, piSessionId: "pi-gone" } : row.id === "b" ? { ...row, piSessionId: "pi-b" } : row); });
  const read = page.waitForResponse(async (response) => /\/api\/sessions\/src(?:\?|$)/u.test(response.url()) && (await response.json()).card.forks[0].id === "b");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await read;
  await page.waitForTimeout(200);
  await palItem(page, /^Go to fork/u).click();
  await page.waitForURL(/#\/s\/b$/u);
});

check("Fork links: Enter in the palette never takes a fork that replaced the selected one", async (page) => {
  linked({ id: "a", title: "Same" }, { id: "b", title: "Same", piSessionId: "pi-later" });
  await open(page, "/#/s/src");
  await forkMark(page).waitFor();
  await page.locator(".chat-band").getByRole("button", { name: "Search" }).click();
  await palItem(page, /^Archive/u).waitFor();
  const picked = () => palette(page).locator('[aria-selected="true"]').allTextContents();
  for (let press = 0; press < 40 && !/^Go to fork/u.test((await picked())[0]); press += 1) await palField(page).press("ArrowDown");
  assert.match((await picked())[0], /^Go to fork/u);
  change(() => { world.sessions = world.sessions.map((row) => row.id === "a" ? { ...row, piSessionId: "pi-gone" } : row.id === "b" ? { ...row, piSessionId: "pi-b" } : row); });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await assertSoon(async () => assert.deepEqual(await picked(), []));
  await palette(page).getByText("Fork changed or is no longer available").waitFor();
  await palField(page).press("Enter");
  await page.waitForTimeout(200);
  assert.match(page.url(), /#\/s\/src$/u);
  await palField(page).fill("go to fork");
  await palField(page).press("Enter");
  await page.waitForURL(/#\/s\/b$/u);
});

check("Fork links: a mark that goes away at the band's edge does not pull the text up", async (page) => {
  editable();
  const pick = say("src", "user", "First choice");
  fill("src", 16);
  change(() => { world.sessions = [...world.sessions, session("a", { title: "Fork a", forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: pick.id, piSessionId: "pi-a", submissionId: "s" } })]; });
  await open(page, "/#/s/src");
  await forkMark(page).waitFor({ state: "attached" });
  // The prompt's words are behind the band; its mark still shows.
  await page.evaluate(() => { const band = document.querySelector(".chat-band").getBoundingClientRect().bottom; scrollBy(0, document.querySelector(".fork-mark").getBoundingClientRect().top + 10 - band); });
  await page.waitForTimeout(200);
  const read = page.locator(".turn", { hasText: "Message 1" }).first();
  const top = (await read.boundingBox()).y;
  change(() => replaceSession("a"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await forkMark(page).waitFor({ state: "detached" });
  assert.ok(Math.abs((await read.boundingBox()).y - top) <= 1, `${top} -> ${(await read.boundingBox()).y}`);
});

check("Fork links: a late answer never moves a reader who left or opened a sheet", async (page) => {
  for (const how of ["left", "returned", "sheet"]) {
    linked({ id: "a" });
    change(() => { world.sessions = [...world.sessions, session("other")]; });
    await open(page, "/#/s/src");
    await forkMark(page).waitFor();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let asked;
    const reading = new Promise((resolve) => { asked = resolve; });
    await page.route(/\/api\/sessions\/a\?expectedPi/u, async (route) => { asked(); await gate; await route.continue(); });
    await forkMark(page).click();
    await reading;
    if (how === "sheet") { await page.getByRole("button", { name: "Search" }).first().click(); await palField(page).waitFor(); }
    else { await page.evaluate(() => { location.hash = "#/s/other"; }); await page.locator(".band-name", { hasText: "Session other" }).waitFor(); }
    if (how === "returned") { await page.evaluate(() => { location.hash = "#/s/src"; }); await forkMark(page).waitFor(); }
    const url = page.url();
    const answered = page.waitForResponse(/\/api\/sessions\/a\?expectedPi/u);
    release();
    await answered;
    await page.waitForTimeout(250);
    assert.equal(page.url(), url, how);
    assert.equal(world.opens.some((call) => call.startsWith("a:")), false);
    assert.equal(await page.getByText("Fork changed").count(), 0, how);
    await page.unroute(/\/api\/sessions\/a\?expectedPi/u);
  }
});

check("Fork links: leaving an open edit pauses it, and Back leads to the list", async (page) => {
  linked({ id: "a" });
  await open(page, "/");
  await page.evaluate(() => { location.hash = "#/s/src"; });
  await editPrompt(page, "Add tests");
  await editBox(page).fill("Add more tests");
  await forkMark(page).click();
  await page.waitForURL(/#\/s\/a$/u);
  await bubble(page, "Prompt of a").waitFor();
  assert.equal(await editBox(page).count(), 0);
  await goTo(page, /^Go to original/u);
  await page.waitForURL(/#\/s\/src$/u);
  await editRow(page).getByRole("button", { name: "Resume edit" }).click();
  assert.equal(await editBox(page).inputValue(), "Add more tests");
  await page.goBack();
  await page.waitForURL(/\/(?:#\/)?$/u);
});

check("Fork links: following a link or sending an edit is a pick: it leaves the request queue, and Back leads to the list", async (page) => {
  linked({ id: "a" });
  await open(page, "/");
  await page.evaluate(() => { location.hash = "#/s/src"; });
  await forkMark(page).waitFor();
  await markQueued(page);
  await forkMark(page).click();
  await page.waitForURL(/#\/s\/a$/u);
  await bubble(page, "Prompt of a").waitFor();
  assert.equal(await queuedNow(page), false, "a fork link");
  await markQueued(page);
  await goTo(page, /^Go to original/u);
  await page.waitForURL(/#\/s\/src$/u);
  await forkMark(page).waitFor();
  assert.equal(await queuedNow(page), false, "a link back");
  await markQueued(page);
  await editPrompt(page, "Add tests");
  await assertSoon(async () => assert.equal(await sendEdit(page).isEnabled(), true));
  await sendEdit(page).click();
  await page.waitForURL(/#\/s\/edit/u);
  assert.equal(await queuedNow(page), false, "a new fork");
  await page.goBack();
  await page.waitForURL(/\/(?:#\/)?$/u);
});

check("Fork links: a mark that appears moves neither the words being read, the pencil nor the chosen prompt", async (page) => {
  editable();
  const pick = say("src", "user", "First choice");
  fill("src", 16);
  await open(page, "/#/s/src");
  await bubble(page, "First choice").click();
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(100);
  const read = page.locator(".turn", { hasText: "Message 5" });
  const top = (await read.boundingBox()).y;
  assert.ok(top > 0);
  const owner = () => pencil(page).evaluate((el) => el.closest(".turn").querySelector(".turn-body").textContent);
  const before = await owner();
  change(() => { world.sessions = [...world.sessions, session("a", { title: "Fork a", forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: pick.id, piSessionId: "pi-a", submissionId: "s" } })]; });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await forkMark(page).waitFor({ state: "attached" });
  assert.ok(Math.abs((await read.boundingBox()).y - top) <= 1);
  assert.equal(await owner(), before);
  // Beside the bubble's tail as before, clear of the mark.
  const [pen, mark] = [await pencil(page).boundingBox(), await forkMark(page).boundingBox()];
  assert.ok(pen.y + pen.height <= mark.y + 0.5 || pen.x + pen.width <= mark.x, JSON.stringify([pen, mark]));
});

check("Fork links: FROM, the list and the mark fit phone to desktop in light and dark", async () => {
  for (const width of [340, 390, 760, 1440]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, hasTouch: width < 1000, colorScheme });
      const p = await context.newPage();
      p.setDefaultTimeout(8_000);
      linked({ id: "a" }, { id: "b", status: "running", title: "Fork · Compare every storage option we could reasonably choose from" }, { id: "c", status: "stopped" });
      const shot = async (part) => { if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await p.waitForTimeout(350); await p.screenshot({ path: join(process.env.SHOTS, `links-${part}-${width}-${colorScheme}.png`) }); } };
      const fits = async (part) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${part} ${width}`);
      await open(p, "/#/s/src");
      await forkMark(p).waitFor();
      await fits("mark");
      await shot("mark");
      await forkMark(p).click();
      await palItem(p, /Fork a/u).waitFor();
      assert.ok(await palette(p).getByRole("option").evaluateAll((items) => items.length === 3 && items.every((el) => { const box = el.getBoundingClientRect(); const detail = el.querySelector(".pal-detail"); return box.left >= 0 && box.right <= innerWidth && detail.scrollWidth <= detail.clientWidth && el.offsetHeight < 60; })), `list ${width}`);
      await shot("list");
      await open(p, "/#/s/a");
      await bubble(p, "Prompt of a").waitFor();
      if (!await fromLink(p).isVisible().catch(() => false)) await openCardOf(p, "Fork a");
      const box = await fromLink(p).boundingBox();
      assert.ok(box.height >= 44 && box.x + box.width <= width, `from ${width}`);
      await fits("from");
      await shot("from");
      await context.close();
    }
  }
});

// ---- clear actions (web-next-001) ----

const CMD_ENTER = `${MOD_KEY}+Enter`;
const conversationKey = (page) => page.locator("#app .conversation-key");
/** Visible controls among `selector` without a drawn edge or a fill. */
const shapeless = (page, selector) => page.locator(selector).evaluateAll((all) => all.filter((el) => el.getClientRects().length).filter((el) => {
  const style = getComputedStyle(el);
  return !/0px 0px 0px 1px inset/u.test(style.boxShadow);
}).map((el) => el.innerText.trim()));

check("clear actions: a double-click in the list opens the conversation, one click previews at once, and a double tap only previews", async (page) => {
  const fleet = () => [session("a", { status: "running" }), session("b", { status: "waiting", ...attention("ready", "rb", "Done") }), session("c", { status: "waiting", ...attention("ready", "rc", "Also done") })];
  const run = async (wide) => {
    reset(fleet());
    say("a", "assistant", "Hello from a");
    await open(wide);
    await rowOf(wide, "Session a").locator(".row-main").click();
    // The preview starts with the click itself, not after a wait for a second one.
    assert.equal(await hashOf(wide), "#/preview/a");
    assert.deepEqual(world.opens, []);
    await open(wide);
    // On the title text, where a double-click would also select a word.
    await rowOf(wide, "Session a").locator(".title").dblclick();
    await wide.waitForURL(/#\/s\/a$/u);
    await wide.getByText("Hello from a").waitFor();
    await assertSoon(() => assert.deepEqual(world.opens, ["a:pi-a"]));
    assert.equal(await wide.evaluate(() => getSelection().isCollapsed), true, "no word stays selected");
    // From the queue's preview, a double-click is a pick: it leaves the queue.
    await open(wide);
    await rowOf(wide, "Session b").waitFor();
    await wide.keyboard.press("]");
    await wide.waitForFunction(() => history.state?.queue === true);
    await rowOf(wide, "Session c").locator(".row-main").dblclick();
    await wide.waitForURL(/#\/s\/c$/u);
    assert.equal(await wide.evaluate(() => Boolean(history.state?.queue)), false);
  };
  await desktop(page, run);
  // Safari counts a double-click by its own rules, also when the first click rebuilt the link.
  const { webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_PATH, "index.mjs")).href);
  if (existsSync(webkit.executablePath())) {
    const safari = await webkit.launch();
    try { const context = await safari.newContext({ viewport: WIDE }); const wide = await context.newPage(); wide.setDefaultTimeout(8_000); await run(wide); }
    finally { await safari.close(); }
  } else console.error("WARNING: the double-click was not checked in WebKit: not installed");
  await withPage(page, { viewport: WIDE, hasTouch: true }, async (tablet) => {
    reset(fleet());
    await open(tablet);
    const row = rowOf(tablet, "Session a").locator(".row-main");
    await row.waitFor();
    assert.equal(await row.evaluate((el) => getComputedStyle(el).touchAction), "manipulation", "a double tap never zooms");
    await row.tap();
    await row.tap();
    await tablet.waitForTimeout(200);
    assert.equal(await hashOf(tablet), "#/preview/a");
    assert.deepEqual(world.opens, []);
  });
});

check("clear actions: Enter on a list row previews it, Enter again opens its conversation, and a held Enter stops at each", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running" }), session("b", { status: "running" })]);
    await open(wide);
    await rowOf(wide, "Session a").locator(".row-main").focus();
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.up("Enter");
    await wide.waitForTimeout(150);
    assert.equal(await hashOf(wide), "#/preview/a");
    await wide.keyboard.down("Enter");
    await wide.keyboard.down("Enter");
    await wide.keyboard.up("Enter");
    await wide.waitForTimeout(150);
    assert.equal(await hashOf(wide), "#/s/a");
    // Another row's first Enter previews.
    await rowOf(wide, "Session b").locator(".row-main").focus();
    await wide.keyboard.press("Enter");
    await wide.waitForURL(/#\/preview\/b$/u);
  });
});

check("clear actions: Command+Enter sends the reply once from the box, a button or the page, and nothing when there is nothing to send", async (page) => {
  await desktop(page, async (wide) => {
    reset([STEPPED(), session("b", { status: "running" })]);
    world.skills = STEP_SKILLS;
    for (const path of ["/#/preview/a", "/#/s/a"]) {
      world.calls = [];
      await open(wide, path);
      await reply(wide).waitFor();
      // Nothing prepared: from the page, the empty box with its step picked, and a focused button.
      await wide.keyboard.press(CMD_ENTER);
      await reply(wide).focus();
      await wide.getByRole("group", { name: "Workflow steps" }).getByRole("button", { name: "/execute" }).waitFor();
      await wide.keyboard.press(CMD_ENTER);
      await wide.locator("#app").getByRole("button", { name: "/commit", exact: true }).focus();
      await wide.keyboard.press(CMD_ENTER);
      await wide.waitForTimeout(150);
      assert.deepEqual(world.calls, [], `nothing to send at ${path}`);
      const sent = [];
      for (const from of ["box", "page", "button"]) {
        await reply(wide).fill(`from ${from}`);
        if (from === "page") await blurReply(wide);
        if (from === "button") await wide.locator("#app").getByRole("button", { name: "/commit", exact: true }).focus();
        // Held down, it sends once.
        await wide.keyboard.down(MOD_KEY);
        await wide.keyboard.down("Enter");
        await wide.keyboard.down("Enter");
        await wide.keyboard.up("Enter");
        await wide.keyboard.up(MOD_KEY);
        sent.push(`send:a:send:from ${from}`);
        await assertSoon(async () => { assert.deepEqual(world.calls, sent); assert.equal(await reply(wide).inputValue(), ""); });
      }
      // A list row, the palette and a sheet keep the key.
      await reply(wide).fill("kept");
      await rowOf(wide, "Session b").locator(".row-main").focus();
      await wide.locator("#side .row-main").first().dispatchEvent("keydown", { key: "Enter", metaKey: MOD_KEY === "Meta", ctrlKey: MOD_KEY !== "Meta", bubbles: true, cancelable: true });
      await blurReply(wide);
      await wide.keyboard.press(`${MOD_KEY}+k`);
      await palField(wide).fill("zzz");
      await wide.keyboard.press(CMD_ENTER);
      await wide.keyboard.press("Escape");
      await palette(wide).waitFor({ state: "detached" });
      await wide.evaluate(() => document.activeElement?.blur());
      await wide.keyboard.press("?");
      await wide.locator("dialog[open]").getByRole("heading", { name: "Help" }).waitFor();
      await wide.keyboard.press(CMD_ENTER);
      await wide.waitForTimeout(150);
      assert.deepEqual(world.calls.filter((call) => call.startsWith("send:")), sent);
      await wide.keyboard.press("Escape");
      await sheetGone(wide);
      await reply(wide).fill("");
    }
    // The right pane with nothing chosen is a preview too; sending there still opens nothing.
    reset([session("r", { status: "waiting", ...attention("ready", "rr", "Done") })]);
    await open(wide);
    await reply(wide).fill("thanks");
    await blurReply(wide);
    await wide.keyboard.press(CMD_ENTER);
    await assertSoon(() => assert.deepEqual(world.calls, ["send:r:send:thanks"]));
    assert.deepEqual(world.opens, []);
    reset([session("a")]);
    await openSession(wide, "a");
    // While the agent works it steers, as Enter does, and an empty box never stops the agent.
    change(() => { world.busy.add("a"); world.sessions = [session("a", { status: "running" }), session("b")]; world.calls = []; });
    await wide.getByRole("button", { name: "Stop" }).waitFor();
    await blurReply(wide);
    await wide.keyboard.press(CMD_ENTER);
    await reply(wide).fill("left");
    await blurReply(wide);
    await wide.keyboard.press(CMD_ENTER);
    await assertSoon(() => assert.deepEqual(world.calls, ["send:a:steer:left"]));
  });
});

check("clear actions: Command+Enter sends a complete answer once from a choice, the typed answer, a note or a button, else goes to the first open question", async (page) => {
  await desktop(page, async (wide) => {
    const setup = async (path) => {
      reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") }), session("b", { status: "running" })]);
      world.pending.set("ask", [{ toolCallId: `call-${path.length}-${world.next += 1}`, params: { questions: THREE } }]);
      await wide.evaluate(() => sessionStorage.clear()).catch(() => {});
      await open(wide, path);
      await wide.locator("#app .qform").waitFor();
    };
    const form = wide.locator("#app .qform");
    const at = (n) => form.getByText(`Question ${n} of 3`).waitFor();
    for (const path of ["/#/preview/ask", "/#/s/ask"]) for (const from of ["choice", "typed", "note", "button"]) {
      await setup(path);
      // Nothing focused and nothing answered: nothing happens.
      await wide.keyboard.press(CMD_ENTER);
      await at(1);
      // The last question answered first: the key goes back to the first open one.
      await form.getByRole("button", { name: "Next question" }).click();
      await at(2);
      await form.getByRole("button", { name: "Next question" }).click();
      await at(3);
      await form.getByRole("radio", { name: "Yes" }).click();
      await wide.keyboard.press(CMD_ENTER);
      await at(1);
      await form.getByRole("radio", { name: /Bubbles/u }).click();
      await wide.keyboard.press(CMD_ENTER);
      await at(2);
      assert.deepEqual(answers(), [], "an incomplete form is never sent");
      if (from === "typed") await form.getByLabel("Type an answer").fill("Both");
      else await form.getByRole("checkbox").first().click();
      if (from === "note") { await form.getByRole("button", { name: "Add a note" }).click(); await form.getByLabel("Note").fill("soon"); }
      if (from === "button") await form.getByRole("button", { name: "Next question" }).focus();
      // A reply draft in its box never goes with the answer.
      await reply(wide).evaluate((box) => { box.value = "a draft"; box.dispatchEvent(new Event("input")); });
      await wide.keyboard.down(MOD_KEY);
      await wide.keyboard.down("Enter");
      await wide.keyboard.down("Enter");
      await wide.keyboard.up("Enter");
      await wide.keyboard.up(MOD_KEY);
      await wide.locator("#app").getByText(/^Accepted/u).waitFor();
      await wide.waitForTimeout(100);
      assert.equal(answers().length, 1, `${from} at ${path}`);
      const second = from === "typed" ? '{"questionIndex":1,"kind":"custom","text":"Both"}' : `{"questionIndex":1,"kind":"multi","optionIndices":[0]${from === "note" ? ',"notes":"soon"' : ""}}`;
      assert.ok(answers()[0].endsWith(`[{"questionIndex":0,"kind":"option","optionIndex":1},${second},{"questionIndex":2,"kind":"option","optionIndex":1}]`), answers()[0]);
      assert.deepEqual(sends(), []);
      assert.equal(await reply(wide).inputValue(), "a draft");
      await reply(wide).fill("");
    }
    // From the reply box the same key sends the reply, and leaves a complete form alone.
    await setup("/#/s/ask");
    for (const n of [1, 2]) { await at(n); await form.locator(".option input").first().click(); await form.getByRole("button", { name: "Next question" }).click(); }
    await form.getByRole("radio").first().click();
    await reply(wide).fill("one moment");
    await wide.keyboard.press(CMD_ENTER);
    await assertSoon(() => assert.deepEqual(sends(), ["send:ask:send:one moment"]));
    assert.deepEqual(answers(), []);
  });
});

check("clear actions: Command+Enter never sends a reply draft that is not on screen", async (page) => {
  // A phone's docked form hides the reply box and keeps its draft.
  reset([session("ask", { status: "waiting", ...attention("question", "r1", "Which layout?") })]);
  world.pending.set("ask", [QUESTION]);
  await open(page, "/#/s/ask");
  await page.getByRole("button", { name: "Reply instead" }).click();
  await reply(page).fill("hidden draft");
  await blurReply(page);
  await page.getByRole("button", { name: "Answer instead" }).click();
  await page.locator(".compose").waitFor({ state: "hidden" });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press(CMD_ENTER);
  await page.waitForTimeout(150);
  assert.deepEqual(world.calls, []);
  // While an earlier message is edited, the reply draft is set aside.
  await desktop(page, async (wide) => {
    editable();
    storage();
    await openChat(wide, "src");
    await reply(wide).fill("kept reply");
    await blurReply(wide);
    await wide.getByRole("button", { name: "Edit in new session" }).click();
    await editBox(wide).waitFor();
    await editBox(wide).evaluate((box) => box.blur());
    const before = world.calls.length;
    await wide.keyboard.press(CMD_ENTER);
    await wide.waitForTimeout(150);
    assert.deepEqual(world.calls.slice(before).filter((call) => /^(send|fork-from)/u.test(call)), []);
  });
});

check("clear actions: a click or Space on an option leaves focus on it, so Enter moves on as after a digit", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") })]);
    world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
    await open(wide, "/#/s/ask");
    const form = wide.locator("#app .qform");
    await form.locator(".option-label", { hasText: "Bubbles" }).click();
    assert.equal(await form.getByRole("radio", { name: /Bubbles/u }).evaluate((el) => el === document.activeElement), true);
    await wide.keyboard.press("Enter");
    await form.getByText("Question 2 of 3").waitFor();
    // Safari gives a clicked choice no focus of its own: the page does.
    await wide.evaluate(() => document.activeElement?.blur());
    await form.getByRole("checkbox").nth(1).evaluate((el) => el.click());
    assert.equal(await form.getByRole("checkbox").nth(1).evaluate((el) => el === document.activeElement), true);
    await wide.keyboard.press("Space");
    assert.equal(await form.getByRole("checkbox").nth(1).isChecked(), false);
    assert.equal(await form.getByRole("checkbox").nth(1).evaluate((el) => el === document.activeElement), true);
  });
});

const PREVIEW_STATES = () => {
  const long = "The final review found no remaining issues, and every check passed on both devices. ".repeat(8);
  return [
    session("idle", { context: { version: 1, updatedAt: 1, progress: { goal: "Restyle the page", updatedAt: 1 } } }),
    session("busy", { status: "running", activity: { current: { tool: "bash", detail: "npm test", at: 1 } } }),
    session("ask", { status: "waiting", ...attention("question", "r-ask", "Three questions") }),
    session("ready", { status: "waiting", context: { version: 1, updatedAt: 10, attention: { requestId: "r-ready", kind: "ready", title: "Review complete: all four findings are fixed", text: long, recommendation: "Run /commit to finish.", artifact: "https://example.org/review" } } }),
    session("plain", { status: "waiting", ...attention("ready", "r-plain", "Done") }),
    session("block", { status: "waiting", ...attention("blocked", "r-block", long) }),
    session("fault", { status: "error", error: "Pi exited with code 1" }),
    session("stop", { status: "stopped" }),
  ];
};

check("clear actions: Conversation shows without scrolling in every preview, in one place, and is filled only when nothing else needs the reader", async (page) => {
  for (const viewport of [{ width: 360, height: 740 }, VIEWPORT, { width: 820, height: 1000 }, { width: 1440, height: 900 }]) {
    await withPage(page, { viewport, hasTouch: viewport.width < 900 }, async (view) => {
      reset(PREVIEW_STATES());
      world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
      const places = new Set();
      for (const [id, fill] of [["idle", ["Conversation"]], ["busy", ["Conversation"]], ["ask", undefined], ["ready", ["Open site"]], ["plain", ["Send"]], ["block", ["Send"]], ["fault", ["Resume"]], ["stop", ["Resume"]]]) {
        await open(view, `/#/preview/${id}`);
        await conversationKey(view).waitFor();
        await view.locator(id === "ask" ? "#app .form-key" : ["fault", "stop"].includes(id) ? "#app .closed .send" : "#app .compose").waitFor();
        await hubFonts(view);
        const box = await conversationKey(view).boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height && box.height >= 44, `${id} at ${viewport.width}: ${JSON.stringify(box)}`);
        assert.equal(await conversationKey(view).evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), true, `${id} is not covered at ${viewport.width}`);
        places.add(JSON.stringify(box));
        await assertSoon(async () => { const now = await filled(view); assert.ok(now.length <= 1, `${id}: ${now}`); if (fill) assert.deepEqual(now, fill, `${id} at ${viewport.width}`); else assert.ok(!now.includes("Conversation"), `${id}: ${now}`); });
        assert.deepEqual(await shapeless(view, "#app .conversation-key"), []);
      }
      assert.equal(places.size, 1, `one place at ${viewport.width}: ${[...places]}`);
      // A request that arrives and leaves changes the fill, not the place.
      await open(view, "/#/preview/idle");
      await view.locator("#app .compose").waitFor();
      const [place] = places;
      change(() => { world.sessions = world.sessions.map((row) => row.id === "idle" ? { ...row, status: "waiting", ...attention("ready", "r-new", "Ready now") } : row); });
      await view.locator(".preview-headline", { hasText: "Ready now" }).waitFor();
      assert.equal(JSON.stringify(await conversationKey(view).boundingBox()), place);
      await assertSoon(async () => assert.deepEqual(await filled(view), ["Send"]));
      change(() => { world.sessions = world.sessions.map((row) => row.id === "idle" ? session("idle") : row); });
      await view.locator(".preview-headline").waitFor({ state: "detached" });
      assert.equal(JSON.stringify(await conversationKey(view).boundingBox()), place);
      await assertSoon(async () => assert.deepEqual(await filled(view), ["Conversation"]));
    });
  }
});

check("clear actions: secondary actions have one outline in previews, conversations and the summary, with no sideways scroll at 360 or enlarged", async (page) => {
  const steps = [{ id: "execute", short: "EX" }, { id: "review", short: "RV" }];
  const states = () => {
    const [idle, busy, ask, ready, ...rest] = PREVIEW_STATES();
    return [{ ...idle, workflow: { steps, activeIndex: 0, currentStepComplete: true, updatedAt: 1 } }, busy, ask, ready, ...rest];
  };
  const keys = "#app .preview-body .btn, #app .transcript .btn, #app .dock :is(.btn, .chip, .send), #app .closed .send, .card-actions .btn";
  for (const [width, size] of [[360, 100], [390, 100], [390, 200], [820, 100], [1440, 100]]) {
    await withPage(page, { viewport: { width, height: 900 }, hasTouch: width < 900 }, async (view) => {
      reset(states());
      world.skills = [{ name: "review", description: "" }];
      world.imageInput = true;
      world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
      world.busy.add("busy");
      for (const path of ["preview", "s"]) for (const id of ["idle", "busy", "ask", "ready", "stop"]) {
        await open(view, `/#/${path}/${id}`);
        await view.evaluate((percent) => { document.documentElement.style.fontSize = `${percent}%`; }, size);
        await view.locator(id === "ask" ? "#app .form-key" : id === "stop" ? "#app .closed .send" : "#app .compose").waitFor();
        await hubFonts(view);
        assert.deepEqual(await shapeless(view, keys), [], `${path} ${id} at ${width}`);
        assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} ${id} scrolls sideways at ${width}, ${size}%`);
        if (id === "ready") for (const name of ["Use as reply", "Mark read", "Later…"]) assert.ok((await view.locator("#app").getByRole("button", { name }).boundingBox()).height >= 44, name);
      }
      await open(view, "/#/s/idle");
      await view.evaluate((percent) => { document.documentElement.style.fontSize = `${percent}%`; }, size);
      await view.locator(".ro-summary").click();
      const actions = view.locator(".card-actions:visible");
      await actions.waitFor();
      assert.deepEqual((await actions.locator("button:not(:text-is('Close'))").allInnerTexts()).map((text) => text.replace(/\s*(⌘|Ctrl\+)K/u, "")), ["Rename…", "Compact", "Archive…", "All actions"]);
      assert.deepEqual(await shapeless(view, ".card-actions .btn"), [], `summary at ${width}`);
      assert.ok(await actions.evaluate((el) => el.scrollWidth <= el.clientWidth && [...el.querySelectorAll(".btn")].every((key) => key.scrollWidth <= key.clientWidth + 1)), `the summary's keys fit at ${width}, ${size}%`);
      if (size === 100) assert.ok(new Set(await actions.locator(".card-buttons .btn").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)))).size === 1, `one row at ${width}`);
    });
  }
});

check("clear actions: two quick Command+Enters never send a second thing, here or on the next request, and focus stays usable", async (page) => {
  await desktop(page, async (wide) => {
    reset([ASK("q", "Asker", { lastActivityAt: 40 }), session("r", { status: "waiting", lastActivityAt: 10, ...attention("ready", "rr", "Done") })]);
    world.pending.set("q", [QUESTION]);
    // The next request holds a draft of its own.
    await open(wide, "/#/preview/r");
    await reply(wide).fill("not yet");
    await open(wide);
    await rowOf(wide, "Asker").waitFor();
    await wide.keyboard.press("]");
    await wide.waitForFunction(() => history.state?.queue === true);
    if (await hashOf(wide) !== "#/preview/q") { await wide.keyboard.press("]"); await wide.waitForURL(/preview\/q$/u); }
    await reply(wide).fill("later");
    await wide.locator("#app .qform .option-label").first().click();
    await wide.keyboard.press(CMD_ENTER);
    await wide.keyboard.press(CMD_ENTER);
    await wide.waitForURL(/preview\/r$/u);
    await reply(wide).waitFor();
    await wide.keyboard.press(CMD_ENTER);
    await wide.waitForTimeout(300);
    assert.equal(answers().length, 1);
    assert.deepEqual(sends(), []);
    assert.equal(await reply(wide).inputValue(), "not yet");
    // A moment later the key sends it; from the box, focus stays in it.
    await wide.waitForTimeout(1_100);
    await reply(wide).click();
    await wide.keyboard.press(CMD_ENTER);
    await assertSoon(() => assert.deepEqual(sends(), ["send:r:send:not yet"]));
    assert.equal(await reply(wide).evaluate((el) => el === document.activeElement), true);
    // A slow answer: presses while it is out, and just after it lands, never send the draft.
    reset([ASK("q", "Asker"), session("b", { status: "running" })]);
    world.pending.set("q", [QUESTION]);
    let release;
    const landed = new Promise((resolve) => { release = resolve; });
    await wide.route("**/api/sessions/q/answer", async (route) => { await landed; await route.continue(); });
    await open(wide, "/#/preview/q");
    await reply(wide).fill("kept draft");
    await wide.locator("#app .qform .option-label").first().click();
    await wide.keyboard.press(CMD_ENTER);
    await wide.waitForTimeout(1_200);
    await wide.keyboard.press(CMD_ENTER);
    release();
    await wide.locator("#app").getByText(/^Accepted/u).waitFor();
    await wide.keyboard.press(CMD_ENTER);
    await wide.waitForTimeout(200);
    assert.equal(answers().length, 1);
    assert.deepEqual(sends(), []);
    await wide.waitForTimeout(1_100);
    await wide.keyboard.press(CMD_ENTER);
    await assertSoon(() => assert.deepEqual(sends(), ["send:q:send:kept draft"]));
    await wide.unroute("**/api/sessions/q/answer");
    // On a session the reader picked, focus rests outside every field after an answer, so page keys act.
    reset([ASK("q", "Asker"), session("b", { status: "running" })]);
    world.pending.set("q", [QUESTION]);
    await open(wide, "/#/preview/q");
    await wide.locator("#app .qform .option-label").first().click();
    await wide.keyboard.press(CMD_ENTER);
    await wide.locator("#app").getByText(/^Accepted/u).waitFor();
    await assertSoon(async () => assert.equal(await wide.evaluate(() => document.activeElement.matches("input, textarea, button")), false));
    await wide.keyboard.press("?");
    await wide.locator("dialog[open]").getByRole("heading", { name: "Help" }).waitFor();
  });
});

check("clear actions: a double-click opens the row it started on when the list re-orders between the clicks; Enter works in a filtered list", async (page) => {
  await desktop(page, async (wide) => {
    reset([session("a", { status: "running", lastActivityAt: 20 }), session("b", { status: "running", lastActivityAt: 10 })]);
    await open(wide);
    const box = await rowOf(wide, "Session a").locator(".title").boundingBox();
    await wide.mouse.move(box.x + 5, box.y + 5);
    await wide.mouse.down({ clickCount: 1 });
    await wide.mouse.up({ clickCount: 1 });
    change(() => { world.sessions = [session("a", { status: "running", lastActivityAt: 20 }), session("b", { status: "running", lastActivityAt: 90 })]; });
    await wide.waitForFunction(() => document.querySelector("#side .row .title")?.textContent === "Session b");
    await wide.mouse.down({ clickCount: 2 });
    await wide.mouse.up({ clickCount: 2 });
    // A third click changes nothing.
    await wide.mouse.down({ clickCount: 3 });
    await wide.mouse.up({ clickCount: 3 });
    await wide.waitForURL(/#\/s\/a$/u);
    await wide.waitForTimeout(150);
    assert.equal(await hashOf(wide), "#/s/a");
    assert.deepEqual(world.opens, ["a:pi-a"]);
    // A live update that swallows the first click never opens the row picked before.
    await open(wide);
    await rowOf(wide, "Session a").locator(".row-main").click();
    await wide.waitForURL(/#\/preview\/a$/u);
    const other = await rowOf(wide, "Session b").locator(".title").boundingBox();
    await wide.mouse.move(other.x + 5, other.y + 5);
    await wide.mouse.down({ clickCount: 1 });
    change(() => { world.sessions = world.sessions.map((row) => row.id === "b" ? { ...row, title: "Session b renamed" } : row); });
    await wide.locator("#side .title", { hasText: "b renamed" }).waitFor();
    await wide.mouse.up({ clickCount: 1 });
    await wide.mouse.down({ clickCount: 2 });
    await wide.mouse.up({ clickCount: 2 });
    await wide.waitForURL(/#\/preview\/b$/u);
    assert.deepEqual(world.opens, ["a:pi-a"]);
    await open(wide);
    await searchFor(wide, "Session b");
    await rowOf(wide, "Session a").waitFor({ state: "detached" });
    await rowOf(wide, "Session b").locator(".row-main").focus();
    await wide.keyboard.press("Enter");
    await wide.waitForURL(/#\/preview\/b$/u);
    assert.equal(await rowOf(wide, "Session b").locator(".row-main").evaluate((el) => el === document.activeElement), true);
    await wide.keyboard.press("Enter");
    await wide.waitForURL(/#\/s\/b$/u);
    assert.equal(await wide.locator(".fleet-row .chip-face").count(), 1, "the filter stays");
  });
});

check("clear actions: a button's face is 36px, 32 in the reply box, inside a 44px touch box; the header's keys have no shape but Conversation", async (page) => {
  for (const width of [390, 1440]) await withPage(page, { viewport: { width, height: 900 }, hasTouch: width < 900 }, async (view) => {
    reset(PREVIEW_STATES());
    await open(view, "/#/preview/plain");
    await view.locator("#app .read-key").waitFor();
    // The padding box is what the fill and the line are drawn on.
    const face = (selector) => view.locator(selector).first().evaluate((el) => [el.clientHeight, el.offsetHeight]);
    assert.deepEqual(await face("#app .read-key"), [36, 44]);
    assert.deepEqual(await face("#app .composer .chip:not([hidden])"), [32, 44]);
    assert.deepEqual(await face("#app .composer .send"), [32, 44]);
    const way = await conversationKey(view).evaluate((el) => ({ band: Boolean(el.closest(".band")), width: el.offsetWidth, column: el.closest(".band, .preview-body").clientWidth, icon: Boolean(el.querySelector(".icon")) }));
    if (width === 390) assert.deepEqual(way, { band: false, width: way.column - 32, column: way.column, icon: true });
    else {
      assert.deepEqual([way.band, way.icon], [true, false]);
      const [open_, next] = [await conversationKey(view).boundingBox(), await view.locator("#app .next-request").boundingBox()];
      assert.ok(open_.x + open_.width <= next.x, "left of Next request");
    }
    // The outline is quieter than a field's edge.
    const line = await resolved(view, "--line"), edge = await resolved(view, "--edge"), paper = await resolved(view, "--paper");
    assert.ok(contrast(line, paper) < contrast(edge, paper));
    await open(view, "/#/s/plain");
    await view.locator(".chat-band .all-actions").waitFor();
    assert.equal((await shapeless(view, ".chat-band button")).length, await view.locator(".chat-band button:visible").count(), "no outline in the header");
  });
});

check("clear actions: a form's keys keep one row beside the list and on a narrow phone", async (page) => {
  for (const [width, touch] of [[900, false], [1180, false], [1440, false], [360, true]]) {
    await withPage(page, { viewport: { width, height: 800 }, hasTouch: touch }, async (view) => {
      reset([session("ask", { status: "waiting", ...attention("question", "r1", "Three questions") })]);
      world.pending.set("ask", [{ toolCallId: "call-3", params: { questions: THREE } }]);
      await open(view, "/#/s/ask");
      const next = view.locator("#app .form-key");
      await next.click();
      await view.getByText("Question 2 of 3").waitFor();
      await hubFonts(view);
      const [back, forward] = [await view.locator(".q-back").boundingBox(), await next.boundingBox()];
      assert.ok(back.y === forward.y && back.x < forward.x && forward.height === 44, `Back and Next at ${width}: ${JSON.stringify([back, forward])}`);
    });
  }
});

check("clear actions: Next request is spelled out beside a title it does not cut, else Next; a shortcut names the command it sends", async (page) => {
  await desktop(page, async (wide) => {
    const others = [1, 2, 3, 4].map((n) => session(`q${n}`, { status: "waiting", ...attention("ready", `r${n}`, "Done") }));
    reset([session("a", { title: "Docs refresh" }), ...others]);
    const key = wide.locator("#app .next-request");
    for (const path of ["/#/s/a", "/#/preview/a"]) {
      reset([session("a", { title: "Docs refresh" }), ...others]);
      await open(wide, path);
      await key.waitFor();
      await hubFonts(wide);
      await assertSoon(async () => assert.equal(await key.innerText(), "Next request · 4 ›"));
      change(() => { world.sessions = [session("a", { title: "A session title that needs all of the room this header can give it" }), ...others]; });
      await assertSoon(async () => assert.equal(await key.innerText(), "Next · 4 ›"));
      assert.equal(await key.getAttribute("aria-label"), "Next request, 4 waiting");
      await wide.setViewportSize({ width: 1600, height: 820 });
      await wide.setViewportSize(WIDE);
      await assertSoon(async () => assert.equal(await key.innerText(), "Next · 4 ›"));
    }
    // Commit sends /skill:commit: the key shows it as you would type it.
    const chip = wide.locator(".dock").getByRole("button", { name: "/commit", exact: true });
    assert.equal(await chip.getAttribute("title"), "/skill:commit");
  });
  // A label that names its command, and one for a sentence, stay.
  await page.route(/\/api\/sessions\/a(\?|$)/u, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.interaction) data.interaction.shortcuts = [{ index: 0, label: "Run /commit", send: "/skill:commit" }, { index: 1, label: "Tidy up", send: "Remove the temporary files" }, { index: 2, label: "/compact", send: "/compact" }];
    await route.fulfill({ response, json: data });
  });
  await open(page, "/#/s/a");
  await page.locator(".compose-keys .chip").first().waitFor();
  assert.deepEqual(await page.locator(".compose-keys .chip").allTextContents(), ["Run /commit", "Tidy up", "/compact"]);
});

check("clear actions: Rename… in the summary opens its field, and says why before any typing when the name cannot change", async (page) => {
  const TICKET = { version: 1, updatedAt: 1, ticket: { id: "web-012", title: "Board" } };
  for (const width of [390, 1180]) {
    await page.setViewportSize({ width, height: 820 });
    reset([session("a"), session("t", { context: TICKET }), session("s", { status: "stopped" })]);
    const summary = async (id) => { await open(page, `/#/s/${id}`); await page.locator(".ro-summary").click(); return page.locator(".card-actions:visible"); };
    await (await summary("a")).getByRole("button", { name: "Rename…" }).click();
    const field = stepField(page, "New name");
    await field.waitFor();
    assert.equal(await field.inputValue(), "Session a");
    await field.fill("Better name");
    await field.press("Enter");
    await assertSoon(() => assert.deepEqual(world.calls, ["rename:a:Better name:pi-a"]));
    await (await summary("t")).getByRole("button", { name: "Rename…" }).click();
    await palette(page).locator(".pal-foot", { hasText: "linked ticket owns the session name" }).waitFor();
    assert.match(await palette(page).locator('[aria-selected="true"]').innerText(), /^Rename…/u);
    assert.equal(await field.count(), 0);
    // A stopped session cannot be renamed: its first key restarts it.
    const stopped = await summary("s");
    await stopped.getByRole("button", { name: "Restart…" }).waitFor();
    assert.equal(await stopped.getByRole("button", { name: "Rename…" }).count(), 0);
  }
});

// ---- run ----

/** Run one check in its own context; the lines to print, and whether it passed. */
async function runCheck({ name, fn }) {
  const context = await browser.newContext({ viewport: VIEWPORT, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let result = { ok: true, text: `ok - ${name}` };
  try {
    await fn(page);
    assert.deepEqual(errors, [], "page errors");
  } catch (error) {
    // A script error in the page explains a timeout better than the timeout does.
    const cause = errors.length ? `page error: ${errors.join("; ")}` : String(error.message).split("\n").slice(0, 30).join("\n  ");
    result = { ok: false, text: `FAIL - ${name}\n  ${cause}` };
  }
  await context.close();
  return result;
}

async function finish(code) {
  await browser.close();
  await web.close();
  proxy.close();
  for (const pair of pairs) pair.client.destroy();
  process.exit(code);
}

// Checks share this module's fleet, server and proxy, so one process runs one check at a time. A helper has its own
// of each, and its own browser: it asks for a check, answers with the result, and ends when the run lets go of it.
if (HELPER) {
  process.on("message", async (index) => process.send(await runCheck(checks[index])));
  process.on("disconnect", () => finish(0));
  // The run can end while this helper is still starting.
  if (process.connected) process.send("ready");
  else await finish(0);
} else {
  const filter = process.argv[2];
  const queue = [...checks.keys()].filter((index) => !filter || checks[index].name.includes(filter));
  const workers = Math.min(Number(process.env.WEB_CHECK_WORKERS) || WORKERS, queue.length);
  let failed = 0;
  const report = ({ ok, text }) => { if (!ok) failed += 1; console.log(text); };
  /** Resolves when the helper has ended; one that ends early or badly fails the run, with the check it held. */
  const help = () => new Promise((resolve) => {
    const helper = fork(fileURLToPath(import.meta.url), ["--helper"]);
    let held;
    let chrome;
    helper.on("message", (message) => {
      if (message.chrome) { chrome = message.chrome; return; }
      if (message !== "ready") report(message);
      held = queue.shift();
      if (held === undefined) helper.disconnect();
      // A send to a helper that just died fails here; its exit reports the check.
      else helper.send(held, () => {});
    });
    helper.on("exit", (code, signal) => {
      // Playwright starts Chrome as the leader of its own process group; it is usually gone already.
      if (signal && chrome) try { process.kill(-chrome, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      if (held !== undefined || code !== 0) report({ ok: false, text: `FAIL - ${held === undefined ? "a helper process" : checks[held].name}\n  the helper process ended early: ${signal ?? `exit code ${code}`}` });
      resolve();
    });
  });
  const helpers = Array.from({ length: Math.max(0, workers - 1) }, help);
  while (queue.length) report(await runCheck(checks[queue.shift()]));
  await Promise.all(helpers);
  console.log(failed ? `${failed} failed` : "all web checks passed");
  await finish(failed ? 1 : 0);
}
