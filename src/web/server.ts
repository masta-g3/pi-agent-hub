import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { interactionTarget } from "../app/session-interaction.js";
import type { ConversationPage } from "../core/conversation.js";
import { DELIVERY_UNCONFIRMED, isObject, parseInteractionRequest, sameInteractionTarget, type AnswerInput, type InteractionIdentity, type InteractionTarget, type MessageDelivery, type SessionInteractionState, type SessionModels, type ThinkingLevelName } from "../core/session-interaction.js";
import { nextSkill, workflowSkillSteps } from "../core/skill-reply.js";
import type { SessionSection } from "../core/session-bucket.js";
import type { RuntimeSession, SessionBucket, SessionClosure } from "../core/types.js";
import { accountStale, type UsageData } from "../core/usage.js";
import { formatQuestionText } from "../tui/question-dialog.js";
import { visibleAttention } from "../tui/render-model.js";
import { archiveRefusal, nextSkillRefusal, webActions } from "./commands.js";
import { boundedText, buildInboxSnapshot, inboxChild, inboxDetail } from "./inbox.js";

export const WEB_BODY_CAP = 64 * 1024;
export const WEB_PING_MS = 4_000;
const CURSOR_CHARS = 256;
const GROUP_CHARS = 120;
const SKILL_NAME_CHARS = 64;
const SKILL_DESCRIPTION_CHARS = 160;
/** The extension's two errors for a `read` whose branch or cursor is no longer current. */
const CURSOR_GONE = /^Conversation (?:branch changed|cursor is no longer on the current branch)$/u;

export interface PushSubscriptionInput { endpoint: string; p256dh: string; auth: string }
export interface WebShortcut { key: string; send: string; label?: string }
export interface NewSessionOptions { repos: string[]; groups: string[] }
/** The parent the page displayed; lifecycle writes refuse when the latest row differs, including an absent Pi id. */
export interface LifecycleTarget { piSessionId: string | undefined; section?: SessionSection; bucket?: SessionBucket; closure?: SessionClosure }

export interface WebServerDeps {
  staticDir: string;
  sessions(): RuntimeSession[];
  now?: () => number;
  loadState(target: InteractionTarget): Promise<SessionInteractionState>;
  /** The newest page of the live branch, or the page before a cursor on the branch the page displays. */
  loadConversation(target: InteractionTarget, options?: { before: string; branchId: string }): Promise<ConversationPage>;
  submitAnswer(target: InteractionTarget, toolCallId: string, answers: AnswerInput[]): Promise<void>;
  sendMessage(target: InteractionTarget, text: string, delivery: MessageDelivery): Promise<void>;
  /** Abort the running agent turn. */
  stop?(target: InteractionTarget): Promise<void>;
  /** A bridge's identity from its managed id alone: a subagent's heartbeat names no bridge. Read only. */
  identify?(managedId: string): Promise<InteractionIdentity>;
  /** The models the session may switch to, read when the page opens its panel. */
  loadModels?(target: InteractionTarget): Promise<SessionModels>;
  setModel?(target: InteractionTarget, choice: { provider: string; model: string; thinking?: ThinkingLevelName }): Promise<void>;
  acknowledge(sessionId: string, requestId: string | undefined, dismiss: boolean, expected: { piSessionId?: string }): Promise<void>;
  touch(sessionId: string): Promise<void>;
  /** Configured dashboard shortcuts, offered as buttons and run through the guarded shortcut request. */
  shortcuts?: readonly WebShortcut[];
  runShortcut?(target: InteractionTarget, key: string, send: string): Promise<void>;
  /** Restart a stopped or failed session; must refuse unless the latest row still matches `expected`. */
  resume?(sessionId: string, expected: { piSessionId?: string }): Promise<void>;
  newSession?: {
    options(): NewSessionOptions;
    create(input: { cwd: string; group: string }): Promise<string>;
  };
  /** Archive (with an optional outcome), Backlog and Restore; labels only, never stopping tmux or Pi. */
  lifecycle?: {
    archive(sessionId: string, closure: SessionClosure | undefined, expected: LifecycleTarget): Promise<void>;
    backlog(sessionId: string, expected: LifecycleTarget): Promise<void>;
    restore(sessionId: string, expected: LifecycleTarget): Promise<void>;
  };
  usage?(): UsageData | undefined;
  /** This process's random id; `GET /api/instance` returns it so the dashboard can tell which process holds the port. */
  instanceId?: string;
  push?: {
    publicKey(): Promise<string>;
    subscribe(subscription: PushSubscriptionInput): Promise<void>;
    unsubscribe(endpoint: string): Promise<void>;
  };
}

export interface WebServer {
  server: Server;
  /** Send the current inbox to connected pages when it changed. */
  publish(): void;
  close(): Promise<void>;
}

const unavailableReason = (session: RuntimeSession) => session.status === "stopped" || session.status === "error" ? "Session is not running"
  : session.status === "starting" ? "Session is starting" : "Restart this session to reply from Hub";

/** Only the fields the page renders; an item an older extension sent has no time. */
function conversationPage(page: ConversationPage) {
  return {
    branchId: page.branchId,
    revision: page.revision,
    ...(page.before === undefined ? {} : { before: page.before }),
    items: page.items.map(({ id, role, text, truncated, toolCallId, at, interim }) => ({
      id, role, text, ...(truncated ? { truncated } : {}), ...(interim ? { interim } : {}), ...(toolCallId === undefined ? {} : { toolCallId }), ...(at === undefined ? {} : { at }),
    })),
  };
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/chat.js": { file: "chat.js", type: "text/javascript; charset=utf-8" },
  "/markdown.js": { file: "markdown.js", type: "text/javascript; charset=utf-8" },
  // Skill completion is shared with the dashboard the same way.
  "/skill-reply.js": { file: fileURLToPath(new URL("../core/skill-reply.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  // Shared with the dashboard: the compiled module next to this compiled server, not a file in `web/`.
  "/transcript.js": { file: fileURLToPath(new URL("../core/transcript.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  "/sw.js": { file: "sw.js", type: "text/javascript; charset=utf-8" },
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json" },
  "/icon-192.png": { file: "icon-192.png", type: "image/png" },
  "/icon-512.png": { file: "icon-512.png", type: "image/png" },
};

export function webAssetsDir(importMetaUrl = import.meta.url): string {
  const here = dirname(fileURLToPath(importMetaUrl));
  // Compiled to dist/src/web; the page ships uncompiled at the package root.
  return resolve(here, "..", "..", "..", "web");
}

/** The origin a browser must report for this Host, or undefined when the Host is not ours (DNS rebinding). */
export function expectedOrigin(host: string | undefined): string | undefined {
  const match = /^(\[::1\]|[a-z0-9.-]+)(:\d{1,5})?$/iu.exec(host ?? "");
  if (!match) return undefined;
  const name = match[1]!.toLowerCase();
  if (name === "localhost" || name === "127.0.0.1" || name === "[::1]") return `http://${name}${match[2] ?? ""}`;
  // `tailscale serve` terminates HTTPS and forwards Host and Origin unchanged.
  return name.endsWith(".ts.net") ? `https://${name}${match[2] ?? ""}` : undefined;
}

export function createWebServer(deps: WebServerDeps): WebServer {
  const now = deps.now ?? Date.now;
  const streams = new Set<ServerResponse>();
  let published: string | undefined;

  const snapshotFrame = () => {
    const at = now();
    const snapshot = { ...buildInboxSnapshot(deps.sessions(), at), ...limitsOf(deps.usage?.(), at) };
    // Compare without the clock so an unchanged fleet sends nothing.
    return { key: JSON.stringify({ ...snapshot, now: 0 }), frame: `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n` };
  };
  const ping = setInterval(() => { for (const stream of streams) stream.write("event: ping\ndata: {}\n\n"); }, WEB_PING_MS);
  ping.unref();

  const findSession = (id: string): RuntimeSession => {
    const session = deps.sessions().find((row) => row.id === id && row.kind !== "subagent");
    if (!session) throw new HttpError(404, "Session not found");
    return session;
  };

  /** The live target, only when it is the one the page displayed. */
  const boundTarget = (session: RuntimeSession, body: Record<string, unknown>): InteractionTarget => {
    const target = interactionTarget(session);
    const shown = { managedId: session.id, piSessionId: String(body.piSessionId ?? ""), instanceId: String(body.instanceId ?? "") };
    if (!target || !sameInteractionTarget(target, shown)) throw new HttpError(409, "Session changed; reload the page");
    return target;
  };

  const write = async (res: ServerResponse, send: () => Promise<unknown>, after: () => Promise<void>, accepted: (result: any) => Record<string, unknown> = () => ({})) => {
    let result: unknown;
    try {
      result = await send();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const unknown = message === DELIVERY_UNCONFIRMED || /timeout|timed out/iu.test(message);
      return json(res, unknown ? 504 : 409, { status: unknown ? "unknown" : "rejected", error: message });
    }
    // Bookkeeping cannot turn confirmed delivery into a rejection.
    try { await after(); } catch { /* the next refresh shows the true state */ }
    json(res, 200, { status: "accepted", ...accepted(result) });
  };

  const routes = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const origin = expectedOrigin(req.headers.host);
    if (!origin) throw new HttpError(403, "Host not allowed");
    const url = new URL(req.url ?? "/", origin);
    const path = url.pathname;
    const sessionRoute = /^\/api\/sessions\/([a-zA-Z0-9_-]{1,128})(?:\/(answer|reply|read|conversation|next|shortcut|stop|resume|archive|backlog|restore|model|models))?$/u.exec(path);

    // A subagent's read-only view: a GET under its parent, and never a target of any write route.
    const childRoute = /^\/api\/sessions\/([a-zA-Z0-9_-]{1,128})\/agents\/([a-zA-Z0-9_-]{1,128})(\/conversation)?$/u.exec(path);
    if (childRoute) {
      if (req.method !== "GET" || !deps.identify) throw new HttpError(404, "Not found");
      const [, parentId, childId, paging] = childRoute;
      if (!paging) return json(res, 200, await childView(parentId!, childId!));
      const before = url.searchParams.get("before");
      const branchId = url.searchParams.get("branch");
      if (!before || !branchId || before.length > CURSOR_CHARS || branchId.length > CURSOR_CHARS) throw new HttpError(400, "Invalid conversation cursor");
      if (!inboxChild(deps.sessions(), parentId!, childId!, now())) throw new HttpError(404, "Session not found");
      const shown = { managedId: childId!, piSessionId: url.searchParams.get("piSessionId") ?? "", instanceId: url.searchParams.get("instanceId") ?? "" };
      let identity: InteractionIdentity;
      // A failed read is not a replacement: the page keeps the history it loaded.
      try { identity = await deps.identify(childId!); }
      catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
      // The bridge the page read from, or a refusal: never a replacement's conversation under the old one.
      if (!sameInteractionTarget({ managedId: childId!, ...identity }, shown)) throw new HttpError(409, "Session changed; reload the page");
      let page: ConversationPage;
      try { page = await deps.loadConversation(shown, { before, branchId }); }
      catch (error) {
        const message = error instanceof Error ? error.message : "Session interaction unavailable";
        throw new HttpError(CURSOR_GONE.test(message) ? 409 : 503, message);
      }
      return json(res, 200, conversationPage(page));
    }

    if (req.method === "GET") {
      const asset = STATIC_FILES[path];
      if (asset) {
        res.writeHead(200, { ...baseHeaders, "Content-Type": asset.type, "Cache-Control": "no-cache" });
        res.end(await readFile(isAbsolute(asset.file) ? asset.file : join(deps.staticDir, asset.file)));
        return;
      }
      if (path === "/api/events") {
        res.writeHead(200, { ...baseHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
        const { key, frame } = snapshotFrame();
        res.write(frame);
        // Other pages may still be waiting for this state; only the first page owns the change marker.
        if (!streams.size) published = key;
        streams.add(res);
        req.on("close", () => streams.delete(res));
        return;
      }
      if (path === "/api/instance" && deps.instanceId) return json(res, 200, { instanceId: deps.instanceId });
      if (path === "/api/new" && deps.newSession) return json(res, 200, deps.newSession.options());
      if (path === "/api/push/key" && deps.push) return json(res, 200, { key: await deps.push.publicKey() });
      if (path === "/api/commands") {
        const session = findSession(url.searchParams.get("session") ?? "");
        return json(res, 200, { actions: await commandsFor(session) });
      }
      if (sessionRoute && !sessionRoute[2]) {
        const session = findSession(sessionRoute[1]!);
        return json(res, 200, await detail(session, url.searchParams.get("conversation") !== "0"));
      }
      if (sessionRoute?.[2] === "models" && deps.loadModels) {
        const session = findSession(sessionRoute[1]!);
        const target = boundTarget(session, Object.fromEntries(url.searchParams));
        try { return json(res, 200, await deps.loadModels(target)); }
        catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
      }
      if (sessionRoute?.[2] === "conversation") {
        const before = url.searchParams.get("before");
        const branchId = url.searchParams.get("branch");
        if (!before || !branchId || before.length > CURSOR_CHARS || branchId.length > CURSOR_CHARS) throw new HttpError(400, "Invalid conversation cursor");
        const session = findSession(sessionRoute[1]!);
        const target = interactionTarget(session);
        if (!target) throw new HttpError(503, unavailableReason(session));
        let page: ConversationPage;
        try { page = await deps.loadConversation(target, { before, branchId }); }
        catch (error) {
          const message = error instanceof Error ? error.message : "Session interaction unavailable";
          // 409 only when the cursor left the session's branch: the page then drops its history and reloads.
          // A read that merely failed must leave the history the reader loaded.
          throw new HttpError(CURSOR_GONE.test(message) ? 409 : 503, message);
        }
        return json(res, 200, conversationPage(page));
      }
      throw new HttpError(404, "Not found");
    }

    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    if (req.headers.origin !== origin) throw new HttpError(403, "Origin not allowed");
    if (!/^application\/json\b/iu.test(req.headers["content-type"] ?? "")) throw new HttpError(403, "JSON body required");
    const body = await readBody(req);

    if (path === "/api/push/subscribe" && deps.push) {
      const keys = isObject(body.keys) ? body.keys : {};
      if (typeof body.endpoint !== "string" || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") throw new HttpError(400, "Invalid subscription");
      try { await deps.push.subscribe({ endpoint: body.endpoint, p256dh: keys.p256dh, auth: keys.auth }); }
      catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid subscription"); }
      return json(res, 200, { ok: true });
    }
    if (path === "/api/push/unsubscribe" && deps.push) {
      if (typeof body.endpoint !== "string") throw new HttpError(400, "Invalid subscription");
      await deps.push.unsubscribe(body.endpoint);
      return json(res, 200, { ok: true });
    }
    if (path === "/api/sessions" && deps.newSession) {
      const create = deps.newSession.create;
      const group = typeof body.group === "string" ? body.group.trim() : "";
      // Only a repository the page offered: the phone never names an arbitrary directory.
      if (typeof body.cwd !== "string" || !deps.newSession.options().repos.includes(body.cwd)) throw new HttpError(400, "Choose a listed repository");
      if (!group || [...group].length > GROUP_CHARS) throw new HttpError(400, "Group is required");
      const cwd = body.cwd;
      return write(res, () => create({ cwd, group }), async () => {}, (id: string) => ({ id }));
    }
    // Reading the conversation and the model list are GETs; the other session routes write.
    if (!sessionRoute?.[2] || sessionRoute[2] === "conversation" || sessionRoute[2] === "models") throw new HttpError(404, "Not found");
    const session = findSession(sessionRoute[1]!);

    if (sessionRoute[2] === "resume" && deps.resume) {
      const resume = deps.resume;
      const shownPi = typeof body.piSessionId === "string" ? body.piSessionId : undefined;
      if ((session.status !== "stopped" && session.status !== "error") || session.piSessionId !== shownPi) throw new HttpError(409, "Session changed; reload the page");
      // The lifecycle re-checks the latest row before it stops anything, so a second tap cannot kill the restarted session.
      return write(res, () => resume(session.id, { piSessionId: shownPi }), () => deps.touch(session.id));
    }

    if (sessionRoute[2] === "archive" || sessionRoute[2] === "backlog" || sessionRoute[2] === "restore") {
      if (!deps.lifecycle) throw new HttpError(404, "Not found");
      const lifecycle = deps.lifecycle;
      if (body.piSessionId !== undefined && typeof body.piSessionId !== "string") throw new HttpError(400, "Invalid target");
      const expected: LifecycleTarget = {
        piSessionId: body.piSessionId as string | undefined,
        ...(body.bucket === "backlog" || body.bucket === "archived" ? { bucket: body.bucket } : {}),
        ...(body.closure === "done" || body.closure === "abandoned" ? { closure: body.closure } : {}),
      };
      if (session.piSessionId !== expected.piSessionId) throw new HttpError(409, "Session changed; reload the page");
      const action = sessionRoute[2];
      // Archive and Backlog act from the lifecycle the page displayed; a change made elsewhere since then rejects.
      const section = body.section === "active" || body.section === "backlog" ? body.section : undefined;
      if (action === "archive") {
        const refusal = archiveRefusal(session);
        if (refusal) throw new HttpError(409, refusal);
        if (body.closure !== undefined && body.closure !== "done" && body.closure !== "abandoned") throw new HttpError(400, "Invalid outcome");
        if (!section) throw new HttpError(400, "Invalid target");
        const closure = body.closure as SessionClosure | undefined;
        return write(res, () => lifecycle.archive(session.id, closure, { piSessionId: expected.piSessionId, section }), async () => {});
      }
      if (action === "backlog") {
        if (section !== "active") throw new HttpError(400, "Invalid target");
        return write(res, () => lifecycle.backlog(session.id, { piSessionId: expected.piSessionId, section }), async () => {});
      }
      // Restore needs the bucket it undoes, so it cannot erase a newer decision.
      if (!expected.bucket) throw new HttpError(400, "Invalid target");
      return write(res, () => lifecycle.restore(session.id, expected), async () => {});
    }

    if (sessionRoute[2] === "read") {
      const shownRequest = typeof body.requestId === "string" ? body.requestId : undefined;
      const shownPi = typeof body.piSessionId === "string" ? body.piSessionId : undefined;
      // An old card must not dismiss a newer request or another conversation.
      if (session.piSessionId !== shownPi || visibleAttention(session)?.requestId !== shownRequest) throw new HttpError(409, "Request changed; reload the page");
      await deps.acknowledge(session.id, shownRequest, shownRequest !== undefined, { piSessionId: shownPi });
      return json(res, 200, { status: "accepted" });
    }

    const target = boundTarget(session, body);
    if (sessionRoute[2] === "next") {
      const skill = typeof body.skill === "string" ? body.skill : "";
      const state = await deps.loadState(target);
      const refusal = nextSkillRefusal(state);
      if (refusal) throw new HttpError(409, refusal);
      // Recomputed from fresh state: the page may show a step that has since moved on.
      if (advanceSkill(session, state) !== skill || !skill) throw new HttpError(409, "Next step changed; reload the page");
      return write(res, () => deps.sendMessage(target, `/skill:${skill}`, "send"), () => deps.touch(session.id));
    }
    if (sessionRoute[2] === "shortcut") {
      if (!deps.runShortcut) throw new HttpError(404, "Not found");
      if (typeof body.index !== "number" || typeof body.send !== "string") throw new HttpError(400, "Invalid shortcut");
      const shortcut = deps.shortcuts?.[body.index];
      if (!shortcut || shortcut.send !== body.send) throw new HttpError(409, "Shortcut changed; reload the page");
      const run = deps.runShortcut;
      return write(res, () => run(target, shortcut.key, shortcut.send), () => deps.touch(session.id));
    }
    if (sessionRoute[2] === "stop" && deps.stop) {
      const stop = deps.stop;
      return write(res, () => stop(target), () => deps.touch(session.id));
    }
    if (sessionRoute[2] === "model" && deps.setModel) {
      const setModel = deps.setModel;
      const request = parseInteractionRequest({ ...target, version: 1, id: randomUUID(), kind: "set-model", provider: body.provider, model: body.model, ...(body.thinking === undefined ? {} : { thinking: body.thinking }) });
      if (request?.kind !== "set-model") throw new HttpError(400, "Invalid model");
      const choice = { provider: request.provider, model: request.model, ...(request.thinking ? { thinking: request.thinking } : {}) };
      return write(res, () => setModel(target, choice), () => deps.touch(session.id));
    }
    if (sessionRoute[2] !== "answer" && sessionRoute[2] !== "reply") throw new HttpError(404, "Not found");
    const envelope = { ...target, version: 1, id: randomUUID() };
    if (sessionRoute[2] === "answer") {
      const request = parseInteractionRequest({ ...envelope, kind: "submit-answer", toolCallId: body.toolCallId, answers: body.answers });
      if (request?.kind !== "submit-answer") throw new HttpError(400, "Invalid answer");
      const requestId = typeof body.requestId === "string" ? body.requestId : undefined;
      return write(res, () => deps.submitAnswer(target, request.toolCallId, request.answers), async () => {
        if (requestId) await deps.acknowledge(session.id, requestId, true, { piSessionId: target.piSessionId });
        await deps.touch(session.id);
      });
    }
    const request = parseInteractionRequest({ ...envelope, kind: "send-message", text: body.text, delivery: body.delivery });
    if (request?.kind !== "send-message") throw new HttpError(400, "Invalid reply");
    return write(res, () => deps.sendMessage(target, request.text, request.delivery), () => deps.touch(session.id));
  };

  /** The palette's actions for a parent; a bridge that cannot be read makes only its own actions unavailable. */
  const commandsFor = async (session: RuntimeSession) => {
    const target = interactionTarget(session);
    let state: SessionInteractionState | undefined;
    let unavailable = target ? undefined : unavailableReason(session);
    if (target) {
      try { state = await deps.loadState(target); }
      catch (error) { unavailable = error instanceof Error ? error.message : "Session interaction unavailable"; }
    }
    const shortcuts = deps.runShortcut ? deps.shortcuts ?? [] : [];
    return webActions({ sessions: deps.sessions(), session, state, unavailable, shortcuts });
  };

  /** Row, card and newest page only: never the questionnaire, shortcuts, skills or steps. */
  const childView = async (parentId: string, childId: string) => {
    const shown = inboxChild(deps.sessions(), parentId, childId, now());
    if (!shown) throw new HttpError(404, "Session not found");
    const base = { parent: shown.parent, session: shown.session, card: shown.card };
    const notAvailable = { ...base, unavailable: "Conversation not available" };
    if (shown.session.status === "stopped" || shown.session.status === "error") return notAvailable;
    let identity: InteractionIdentity;
    try { identity = await deps.identify!(childId); } catch { return notAvailable; }
    try {
      const conversation = await deps.loadConversation({ managedId: childId, ...identity });
      return { ...base, identity, conversation: conversationPage(conversation) };
    } catch { return notAvailable; }
  };

  const detail = async (session: RuntimeSession, withConversation: boolean) => {
    // The row and card come from the registry, so a stopped session or a failed bridge still shows them.
    const shown = inboxDetail(deps.sessions(), session.id, now());
    if (!shown) throw new HttpError(404, "Session not found");
    const { session: row, card } = shown;
    const target = interactionTarget(session);
    if (!target) return { session: row, card, unavailable: unavailableReason(session) };
    try {
      const [state, conversation] = await Promise.all([deps.loadState(target), withConversation ? deps.loadConversation(target) : undefined]);
      const skills = (state.skills ?? []).map((skill) => ({
        name: skill.name.slice(0, SKILL_NAME_CHARS),
        ...(boundedText(skill.description, SKILL_DESCRIPTION_CHARS) ? { description: boundedText(skill.description, SKILL_DESCRIPTION_CHARS) } : {}),
      }));
      const steps = workflowSkillSteps(session.workflow, state.skills ?? []);
      return {
        session: row,
        card,
        interaction: {
          canAnswer: state.answerChannel === "rpiv-events" && state.questionProtocol && !state.questionUnavailableReason,
          ...(state.answerChannel ? {} : { answerUnavailable: "Reload Pi in this session to answer from Hub" }),
          ...(state.questionUnavailableReason ? { answerUnavailable: state.questionUnavailableReason } : {}),
          messageDelivery: state.messageDelivery ?? "idle",
          ...(skills.length ? { skills } : {}),
          ...(steps ? { steps } : {}),
          ...(advanceSkill(session, state) ? { nextSkill: advanceSkill(session, state) } : {}),
          ...(deps.runShortcut && deps.shortcuts?.length ? { shortcuts: deps.shortcuts.map((shortcut, index) => {
            const disabled = state.pending.length ? "Answer the pending question first" : state.shortcutDisabledReason;
            return { index, label: shortcut.label ?? shortcut.send, send: shortcut.send, ...(disabled ? { disabled } : {}) };
          }) } : {}),
          pending: state.pending.map((request) => ({
            toolCallId: request.toolCallId,
            questions: request.params.questions.map((question) => {
              const { ask, conditions, context } = formatQuestionText(question.question);
              return { ...question, ask, conditions, context };
            }),
          })),
        },
        ...(conversation ? { conversation: conversationPage(conversation) } : {}),
      };
    } catch (error) {
      return { session: row, card, unavailable: error instanceof Error ? error.message : "Session interaction unavailable" };
    }
  };

  const server = createServer((req, res) => {
    routes(req, res).catch((error: unknown) => {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError) json(res, error.status, { error: error.message });
      else json(res, 500, { error: error instanceof Error ? error.message : "Internal error" });
    });
  });

  return {
    server,
    publish() {
      if (!streams.size) return;
      const { key, frame } = snapshotFrame();
      if (key === published) return;
      published = key;
      for (const stream of streams) stream.write(frame);
    },
    async close() {
      clearInterval(ping);
      for (const stream of streams) stream.end();
      streams.clear();
      await new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); });
    },
  };
}

/** The dashboard's `>`: the next step's skill, only while Pi is idle with no question pending. */
function advanceSkill(session: RuntimeSession, state: SessionInteractionState): string | undefined {
  if (state.messageDelivery !== "idle" || state.pending.length) return undefined;
  return nextSkill(session.workflow, state.skills ?? []);
}

/** Account quota for the band: each window's percent left. Nothing when no producer publishes usage. */
function limitsOf(usage: UsageData | undefined, at: number) {
  if (!usage?.accounts.length) return {};
  return { limits: usage.accounts.map((account) => ({
    label: boundedText(account.label, 60) ?? account.id,
    stale: accountStale(account, at),
    windows: account.windows.map((window) => ({
      label: boundedText(window.label, 16) ?? window.id,
      left: Math.max(0, Math.min(100, Math.round(window.remainingPercent))),
      ...(window.resetAt === undefined ? {} : { resetAt: window.resetAt }),
    })),
  })) };
}

const baseHeaders = {
  // frame-ancestors: another page must not frame the inbox and steer taps onto its buttons.
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > WEB_BODY_CAP) throw new HttpError(413, "Request too large");
    chunks.push(chunk);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new HttpError(400, "Invalid JSON"); }
  if (!isObject(value)) throw new HttpError(400, "Invalid JSON");
  return value;
}
