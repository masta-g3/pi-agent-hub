import type { ConversationNotice } from "../core/turn.js";
import { nothingSaid, startFolders } from "../core/new-session.js";
import type { StallMinutes } from "../core/run-view.js";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants as zlib, createBrotliCompress, createGzip, gzip, type BrotliCompress, type Gzip } from "node:zlib";
import { listChangedFiles, readChangedFile } from "../app/changed-files.js";
import { readHandoffDiff, type HandoffFile } from "../app/handoff-diff.js";
import { helperResultTime, isFinalAnswer, readHelperResult } from "../app/helper-result.js";
import { isErrno } from "../core/atomic-json.js";
import { interactionTarget } from "../app/session-interaction.js";
import { SESSION_CHANGED, type HistoricalForkInput, type HistoricalForkResult, type SessionInput } from "../app/session-lifecycle.js";
import { isObject } from "../core/atomic-json.js";
import { DRAWING_HEADERS, drawingDocument, drawingFailure } from "../core/drawing.js";
import { FolderError, type FolderListing } from "../core/folders.js";
import { BRANCH_GONE, validForkText, validToolCall, type ConversationRead, type Exchange, type LastWords, type Picture, type ToolDetail } from "../core/conversation.js";
import { claimRefused, heldRefused, DELIVERY_UNCONFIRMED, FORK_VERSION_ERROR, forkPromptChanged, INTERACTION_BYTE_CAP, isForkUuid, validForkSelection, validVersion, type ForkSelection, IMAGE_FRAME_CAP, IMAGE_REPLY_TYPE, IMAGES_UNAVAILABLE, imageDimensions, imageReplyError, validPictureRef, parseInteractionRequest, returnedText, sameInteractionTarget, type AnswerInput, type InteractionIdentity, type InteractionTarget, type MessageDelivery, type MessageSent, type MoveResult, type QueuedChange, type QueuedChanged, type ReplyImage, type SessionInteractionState, type SessionModels, type StopResult, type TakenBack, type ThinkingLevelName } from "../core/session-interaction.js";
import type { SessionFavorite } from "../core/session-favorites.js";
import { nextSkill, workflowSkillSteps } from "../core/skill-reply.js";
import type { SessionSection } from "../core/session-bucket.js";
import type { HelperEnding, RuntimeSession, SessionBucket, SessionClosure } from "../core/types.js";
import { accountStale, aggregateUsage, mergeUsageBuckets, rankByUse, USAGE_PERIODS, usagePace, windowExpired, type UsageData, type UsagePeriod } from "../core/usage.js";
import { coLocateCatchAll, displayOption, formatQuestionText } from "../core/question-text.js";
import { handoffEvidence, type HandoffEvidence } from "../core/row-lead.js";
import { helperTask } from "../core/prompt.js";
import { effectiveSnooze, outstandingAttention, visibleAttention } from "../core/unread.js";
import { isSnoozePreset, snoozeUntil } from "../core/snooze.js";
import { createSessionTreeIndex } from "../core/session-tree.js";
import { sessionUndo, type RegistryChange, type RemovedHelpers, type SessionUndo, type UndoKind } from "../core/session-undo.js";
import { archiveRefusal, messageForkRefusal, nextSkillRefusal, registryActionRefusal, webActions } from "./commands.js";
import { boundedText, buildInboxSnapshot, childName, displayTitle, forkLinks, inboxChild, inboxDetail, type InboxSnapshot } from "./inbox.js";
import { ALERT_MODES, type AlertMode } from "./push.js";
import { inlineColors, type WebMarks, type WebThemeChange, type WebThemeChoices } from "./theme.js";

const WEB_BODY_CAP = 64 * 1024;
/** Image replies read at once; another is refused rather than queued, so memory stays bounded. */
const IMAGE_UPLOADS = 2;
/** An image body that has not arrived by then is dropped, and its slot freed. */
const IMAGE_BODY_TIMEOUT_MS = 30_000;
const WEB_PING_MS = 4_000;
/** The most an event stream with a backlog may hold unsent, counting the frame about to be sent. */
const WEB_STREAM_QUEUE_BYTES = 1024 * 1024;
const CURSOR_CHARS = 256;
const GROUP_CHARS = 120;
const BRANCH_CHARS = 200;
const PATH_CHARS = 4096;
/** Starts remembered after they succeed, so a page whose answer was lost can ask again. */
const STARTS_KEPT = 32;
const TITLE_CHARS = 120;
/** A confirmed title is the page's displayed form, at most 120 characters; anything longer cannot match. */
const SHOWN_TITLE_CHARS = 240;
const TOKEN_CHARS = 64;
const UNDO_ENTRIES = 16;
export const UNDO_TTL_MS = 10 * 60_000;
const CLOSURE_WORDS: Record<SessionClosure, string> = { done: "Done", abandoned: "Abandoned" };
const SKILL_NAME_CHARS = 64;
const SKILL_DESCRIPTION_CHARS = 160;

export interface PushSubscriptionInput { endpoint: string; p256dh: string; auth: string }
export interface WebShortcut { key: string; send: string; label?: string }
/** What the New session form lists. The reader can also choose any other folder with `folders()`. */
export interface NewSessionOptions {
  repos: string[];
  favorites: SessionFavorite[];
  /** Why the favorites could not be read; repositories still start. */
  favoritesError?: string;
  groups: string[];
  /** Whether New worktree starts on. */
  worktree: boolean;
  /** Listed directories that are not there now. */
  missing: string[];
}
/** The parent the page displayed; lifecycle writes refuse when the latest row differs, including an absent Pi id. */
export interface LifecycleTarget { piSessionId: string | undefined; section?: SessionSection; bucket?: SessionBucket; closure?: SessionClosure }

/** One deliberate send of an edited message, named by the id the page made for it. */
export interface ForkAttempt { piSessionId: string; entryId: string; submissionId: string }
export type ForkLookup = { status: "found"; forkId: string; forkPiSessionId: string } | { status: "pending" | "not-confirmed" };

export interface WebServerDeps {
  staticDir: string;
  /** The Pi theme as the page's stylesheet, and the key a snapshot carries so an open page loads a changed one. Absent: the page keeps its own palette. */
  theme?: () => { css: string; key: string };
  /** The switches for the lists' colors and icons, which every open page follows. */
  marks?: () => WebMarks;
  /** A project's tile color, by slot (`project-colors.ts`). */
  projectSlot?: (name: string) => number | undefined;
  /** The theme picker. `preview` only reads, and has nothing for a theme it does not list; a rejected `save` changed nothing. */
  themes?: {
    choices(): Promise<WebThemeChoices>;
    preview(setting: string): Promise<{ css: string } | undefined>;
    /** `theme()` is the saved one afterwards; a string is a note on a theme that was saved. */
    save(change: WebThemeChange): Promise<string | undefined>;
  };
  sessions(): RuntimeSession[];
  now?: () => number;
  /** `dashboard.stallMinutes` over the defaults, for a run's tickets. */
  stallMinutes?: StallMinutes;
  loadState(target: InteractionTarget): Promise<SessionInteractionState>;
  /**
   * The newest page of the live branch, or the page before a cursor on the branch the page displays. With `since`, the
   * newest read answers unchanged, without items, when that token still names the newest page.
   */
  loadConversation(target: InteractionTarget, options?: { before: string; branchId: string } | { since: string }): Promise<ConversationRead>;
  /** One picture of a user message on the live branch, read when the page draws it. */
  loadPicture?(target: InteractionTarget, entryId: string, index: number): Promise<Picture>;
  /** One tool call of the branch the page shows, with its output, read only when the reader opens it. */
  loadTool?(target: InteractionTarget, branchId: string, call: string): Promise<ToolDetail>;
  /** The markup of one drawing of the branch the page shows. */
  loadDrawing?(target: InteractionTarget, branchId: string, call: string): Promise<string>;
  /** The Git branch checked out in a folder, read only for the preview of a session nothing was said in yet. */
  checkedOutBranch?(cwd: string): Promise<string | undefined>;
  submitAnswer(target: InteractionTarget, toolCallId: string, answers: AnswerInput[]): Promise<void>;
  /** With images, Pi gets the caption and every image as one message, or nothing. */
  sendMessage(target: InteractionTarget, text: string, delivery: MessageDelivery, images?: ReplyImage[], branchId?: string): Promise<MessageSent | void>;
  /** The whole text of a waiting message Hub still holds, and a change of one; a late one fails with why. */
  readQueued?(target: InteractionTarget, message: string): Promise<string>;
  changeQueued?(target: InteractionTarget, message: string, change: QueuedChange): Promise<QueuedChanged>;
  /** Abort the running agent turn. */
  stop?(target: InteractionTarget): Promise<StopResult>;
  /** Clear the messages a Stop put in Pi's editor, so the page's reply box holds them instead. */
  takeBack?(target: InteractionTarget, token: string, claim: string): Promise<TakenBack>;
  /** A bridge's identity from its managed id alone: a subagent's heartbeat names no bridge. Read only. */
  identify?(managedId: string): Promise<InteractionIdentity>;
  /** Keep a helper's whole task, read once from its live bridge, for the visits after it ends. */
  keepHelperTask?(managedId: string, task: string): void;
  /** The models the session may switch to, read when the page opens its panel. */
  loadModels?(target: InteractionTarget): Promise<SessionModels>;
  setModel?(target: InteractionTarget, choice: { provider: string; model: string; thinking?: ThinkingLevelName }): Promise<void>;
  /** Resolves with the registry change when the row changed, so the web can offer Undo. */
  acknowledge(sessionId: string, requestId: string | undefined, dismiss: boolean, expected: { piSessionId?: string }): Promise<RegistryChange | void>;
  touch(sessionId: string): Promise<void>;
  /** Later… and Wake on the exact request and snooze revision the page showed; the host computes the deadline. */
  snooze?: {
    later(sessionId: string, until: number, expected: { piSessionId: string; requestId: string; revision?: string }): Promise<unknown>;
    wake(sessionId: string, expected: { piSessionId: string; requestId: string; revision: string }): Promise<unknown>;
  };
  /** The user's own open of a parent: stamps it inside the registry lock only while it is the conversation the page displayed. */
  open(sessionId: string, expected: { piSessionId?: string }): Promise<void>;
  /** Configured dashboard shortcuts, offered as buttons and run through the guarded shortcut request. */
  shortcuts?: readonly WebShortcut[];
  runShortcut?(target: InteractionTarget, key: string, send: string): Promise<void>;
  /** Restart a stopped or failed session; must refuse unless the latest row still matches `expected`. */
  resume?(sessionId: string, expected: { piSessionId?: string }): Promise<void>;
  /** Restart with the conversation or a new one; shares Resume's settle guard and must check `expected` before stopping anything. */
  restart?(sessionId: string, mode: "resume" | "new", expected: { piSessionId?: string }): Promise<void>;
  /** The new session's id once its tmux session exists; `note` names a later step that failed. */
  fork?(sessionId: string, input: { group?: string; compact?: boolean }, expected: { piSessionId?: string }): Promise<{ id: string; note?: string }>;
  /** Edit an earlier message in a new session. `create` sends once; `check` and `find` only read. */
  messageFork?: {
    /** Rejects unless the live branch still holds this exact prompt. */
    check(target: InteractionTarget, selection: ForkSelection): Promise<void>;
    /** Resolves with the engine's outcome. A rejection says nothing about what happened. */
    create(input: HistoricalForkInput): Promise<HistoricalForkResult>;
    /** What the registry records of an attempt whose answer was lost. */
    find(sessionId: string, attempt: ForkAttempt): Promise<ForkLookup>;
  };
  /** Edit a message in the open conversation, or show another version of one. A result other than `refused` may have changed it. */
  messageEdit?: {
    send(target: InteractionTarget, selection: ForkSelection, text: string): Promise<MoveResult>;
    show(target: InteractionTarget, branchId: string, entryId: string): Promise<MoveResult>;
  };
  rename?(sessionId: string, title: string, expected: { piSessionId?: string }): Promise<void>;
  moveGroup?(sessionId: string, group: string, expected: { piSessionId?: string }): Promise<RegistryChange | void>;
  /** Stops the session and its subagents and forgets them; must refuse unless the latest row still shows `title`. */
  deleteSession?(sessionId: string, title: string, expected: { piSessionId?: string }): Promise<void>;
  /** Takes these exact endings off this server's own list, in memory only, and answers with those it took; rejects when none is left. */
  removeHelpers?(endings: readonly HelperEnding[]): Promise<HelperEnding[]>;
  /** Runs `take()` inside the serialized mutator, then applies the entry it returns; `take` throws when there is none. A note says what stayed undone. */
  undo?(take: () => SessionUndo | RemovedHelpers): Promise<string | void>;
  newSession?: {
    options(): Promise<NewSessionOptions>;
    /** The sub-folders of one folder, the home folder without a path; a `FolderError` says why there are none. */
    folders(path?: string): Promise<FolderListing>;
    /** Both refuse a directory that is not there. A rejected start started nothing. */
    create(input: SessionInput): Promise<string>;
    saveFavorite(name: string, cwds: string[], instructions?: string): Promise<SessionFavorite>;
  };
  /** Archive (with an optional outcome), Backlog and Restore; labels only, except that Archive ends failed and stopped subagents. */
  lifecycle?: {
    archive(sessionId: string, closure: SessionClosure | undefined, expected: LifecycleTarget): Promise<RegistryChange | undefined | void>;
    backlog(sessionId: string, expected: LifecycleTarget): Promise<RegistryChange | undefined | void>;
    restore(sessionId: string, expected: LifecycleTarget): Promise<RegistryChange | undefined | void>;
  };
  usage?(): UsageData | undefined;
  /** This process's random id; `GET /api/instance` returns it so the dashboard can tell which process holds the port. */
  instanceId?: string;
  push?: {
    publicKey(): Promise<string>;
    subscribe(subscription: PushSubscriptionInput, mode?: AlertMode): Promise<void>;
    unsubscribe(endpoint: string): Promise<void>;
    status(endpoint: string): Promise<AlertMode | "off">;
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

/** Only the fields the page renders; an item an older extension sent has no time. `own`: a parent's page, whose prompts can be edited and pictures shown; a helper's has only their count. */
function conversationPage(page: ConversationRead, own = false) {
  const live = page.live && { live: { at: page.live.at, text: page.live.text, ...(page.live.truncated ? { truncated: true as const } : {}) } };
  if ("unchanged" in page) return { branchId: page.branchId, revision: page.revision, unchanged: true as const, ...live };
  return {
    branchId: page.branchId,
    revision: page.revision,
    ...live,
    ...(page.before === undefined ? {} : { before: page.before }),
    ...(page.notice ? { notice: noticeFields(page.notice) } : {}),
    items: page.items.map(({ id, role, text, truncated, toolCallId, at, interim, tools, moreTools, forkToken, versions, exchange, pictures, morePictures = 0, started, until }) => ({
      id, role, text, ...(truncated ? { truncated } : {}), ...(interim ? { interim } : {}), ...(toolCallId === undefined ? {} : { toolCallId }), ...(at === undefined ? {} : { at }), ...(started === undefined ? {} : { started }), ...(until === undefined ? {} : { until }), ...(own && forkToken ? { forkToken } : {}),
      ...(own && versions ? { versions: { index: versions.index, count: versions.count, ...(versions.previous ? { previous: versions.previous } : {}), ...(versions.next ? { next: versions.next } : {}) } } : {}),
      ...(exchange ? { exchange: exchangeFields(exchange) } : {}),
      ...(own && pictures ? { pictures: pictures.map(({ index, bytes, type, width, height }) => ({ index, bytes, ...(type ? { type, width, height } : {}) })) } : {}),
      ...(own ? morePictures && { morePictures } : pictures && { morePictures: pictures.length + morePictures }),
      // A tool line's name, short argument and small facts only, copied field by field.
      ...(tools ? { tools: tools.map(({ tool, detail, call, widget, pending, failed, at, ms, added, removed }) => ({ tool, ...(detail === undefined ? {} : { detail }), ...(call ? { call } : {}), ...(own && widget ? { widget } : {}),
        ...(pending ? { pending } : {}), ...(failed ? { failed } : {}), ...(at === undefined ? {} : { at }), ...(ms === undefined ? {} : { ms }), ...(added === undefined ? {} : { added }), ...(removed === undefined ? {} : { removed }) })) } : {}), ...(moreTools ? { moreTools } : {}),
    })),
  };
}

const noticeFields = ({ kind, title, text, toolCallId }: ConversationNotice): ConversationNotice => ({ kind, title, ...(text ? { text } : {}), ...(toolCallId ? { toolCallId } : {}) });

function exchangeFields({ questions, note, cancelled }: Exchange): Exchange {
  return {
    questions: questions.map(({ question, options, typed, note, unanswered }) => ({
      question, options: options.map(({ label, description, chosen, recommended }) => ({ label, ...(description ? { description } : {}), ...(chosen ? { chosen } : {}), ...(recommended ? { recommended } : {}) })),
      ...(typed ? { typed } : {}), ...(note ? { note } : {}), ...(unanswered ? { unanswered } : {}),
    })),
    ...(note ? { note } : {}), ...(cancelled ? { cancelled } : {}),
  };
}

/** A message Hub still holds is named to its sender, who can change it. */
const sentMessage = (sent: MessageSent | void) => sent?.message ? { message: sent.message } : {};

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** The newest-page token the page holds; the bridge answers unchanged while it still names the newest page. */
function sinceParam(url: URL): string | undefined {
  const since = url.searchParams.get("since");
  if (since === null) return undefined;
  if (!since || since.length > CURSOR_CHARS) throw new HttpError(400, "Invalid conversation token");
  return since;
}

/** The page's cursor for an older page of the branch it displays. */
function cursorParams(url: URL): { before: string; branchId: string } {
  const before = url.searchParams.get("before");
  const branchId = url.searchParams.get("branch");
  if (!before || !branchId || before.length > CURSOR_CHARS || branchId.length > CURSOR_CHARS) throw new HttpError(400, "Invalid conversation cursor");
  return { before, branchId };
}

/** The tool call the reader opened, on the branch the page displays. */
function toolParams(url: URL): { branchId: string; call: string } {
  const branchId = url.searchParams.get("branch");
  const call = url.searchParams.get("call");
  if (!branchId || branchId.length > CURSOR_CHARS || !validToolCall(call)) throw new HttpError(400, "Invalid tool call");
  return { branchId, call };
}

/** The Pi conversation the page displayed: a malformed id is a 400, one the latest row no longer shows a 409. */
function expectedPi(session: RuntimeSession, body: Record<string, unknown>): string | undefined {
  if (body.piSessionId !== undefined && typeof body.piSessionId !== "string") throw new HttpError(400, "Invalid target");
  if (session.piSessionId !== body.piSessionId) throw new HttpError(409, "Session changed; reload the page");
  return body.piSessionId;
}

/** A favorite for the page: whether it has instructions, never their text. */
const pageFavorite = ({ id, name, cwds, workspaceInstructions }: SessionFavorite) => ({ id, name, cwds, ...(workspaceInstructions ? { instructions: true } : {}) });

/** The one check of the folders a page sends, for a start and for a saved favorite; the host then checks that each is there. */
function chosenCwds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) throw new HttpError(400, "Choose a repository");
  if (!value.every((cwd) => typeof cwd === "string" && isAbsolute(cwd) && !cwd.includes("\0"))) throw new HttpError(400, "Not a full folder path");
  const cwds = value.map((cwd: string) => resolve(cwd));
  if (new Set(cwds).size !== cwds.length) throw new HttpError(400, "A repository is listed twice");
  return cwds;
}

/** The instructions of the favorite the page names, read here: the page sends only its id. */
function favoriteInstructions(options: NewSessionOptions, id: unknown): string | undefined {
  const favorite = options.favorites.find((item) => item.id === id);
  if (!favorite) throw new HttpError(409, "This favorite no longer exists; choose again");
  return favorite.workspaceInstructions;
}

/** The endings the page showed. */
function shownEndings(body: Record<string, unknown>): HelperEnding[] {
  const { endings } = body;
  if (!onlyKeys(body, ["endings"]) || !Array.isArray(endings) || !endings.length
    || !endings.every((ending) => isObject(ending) && typeof ending.id === "string" && Number.isFinite(ending.at))) throw new HttpError(400, "Invalid subagents");
  return (endings as HelperEnding[]).map(({ id, at }) => ({ id, at }));
}
const onlyKeys = (body: Record<string, unknown>, keys: readonly string[]) => Object.keys(body).length === keys.length && keys.every((key) => key in body);

/** The engine's reason in fixed words: its own can name files. `stale`: this selection can never be sent. */
function forkRefusal(reason: string): { error: string; stale?: true } {
  if (reason === SESSION_CHANGED || forkPromptChanged(reason)) return { error: "Conversation changed; choose the message again", stale: true };
  // Both tell the reader what to update; the second is the workflow package's reset (src/extension/fork-compact.ts).
  if (reason === FORK_VERSION_ERROR || reason.startsWith("Cannot confirm an unlinked copy.")) return { error: boundedText(reason, 240)! };
  if (/history is not saved yet$/u.test(reason)) return { error: "Pi has not saved this conversation yet" };
  if (reason === "Another fork is being prepared") return { error: "Another edit is being prepared; try again" };
  if (reason === DELIVERY_UNCONFIRMED || /^Session interaction /u.test(reason)) return { error: "Pi did not answer; reload Pi in this session and try again" };
  return { error: "Could not create the session" };
}

/** What a subagent's page may write: the rest of a session's routes are its producer's or its parent's. */
const CHILD_WRITES = new Set(["reply", "stop", "take-back", "queued", "model", "answer"]);

/** The bundled font subsets. A rebuilt subset gets a new version in its name, so a browser may keep each file for good. */
const FONT_FILES = ["hub-mono-400.v2.woff2", "hub-mono-500.v2.woff2", "hub-mono-700.v2.woff2", "hub-mono-400i.v2.woff2"];

const STATIC_FILES: Record<string, { file: string; type: string; cache?: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/chat.js": { file: "chat.js", type: "text/javascript; charset=utf-8" },
  "/markdown.js": { file: "markdown.js", type: "text/javascript; charset=utf-8" },
  // Skill completion is shared with the dashboard the same way.
  "/skill-reply.js": { file: fileURLToPath(new URL("../core/skill-reply.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  // The dashboard's glyph tables, so the page draws the terminal's icons.
  "/glyph-sets.js": { file: fileURLToPath(new URL("../core/glyph-sets.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  // Shared with the dashboard: the compiled module next to this compiled server, not a file in `web/`.
  "/transcript.js": { file: fileURLToPath(new URL("../core/transcript.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  "/earlier.js": { file: fileURLToPath(new URL("../core/earlier.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  // The prompt parser, shared with the bridge that sends the overview's prompt line.
  "/prompt.js": { file: fileURLToPath(new URL("../core/prompt.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  // The image reply's limits and header reader, shared with the server and the bridge.
  "/image-header.js": { file: fileURLToPath(new URL("../core/image-header.js", import.meta.url)), type: "text/javascript; charset=utf-8" },
  "/screenshots.js": { file: "screenshots.js", type: "text/javascript; charset=utf-8" },
  "/sw.js": { file: "sw.js", type: "text/javascript; charset=utf-8" },
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json" },
  "/icon-192.png": { file: "icon-192.png", type: "image/png" },
  "/icon-512.png": { file: "icon-512.png", type: "image/png" },
  ...Object.fromEntries(FONT_FILES.map((name) => [`/fonts/${name}`, { file: `fonts/${name}`, type: "font/woff2", cache: "public, max-age=31536000, immutable" }])),
};

/** Text that compresses; images and fonts are compressed already. */
const COMPRESSIBLE = /^(?:text\/|application\/(?:manifest\+)?json)/u;
const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);
// Quality 5: within a few percent of the default 11 for these files, at a hundredth of its time.
const BROTLI = { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } };

// Both flush every write, so each event leaves now, not when the window fills.
const STREAM_GZIP = { flush: zlib.Z_SYNC_FLUSH };
// Each frame repeats most of the one before it. gzip looks back only 32 KB, so once a frame is larger than that it is sent
// almost whole; a 1 MB window still reaches the previous one, for about 3.4 MB more memory per open page.
const STREAM_BROTLI = { flush: zlib.BROTLI_OPERATION_FLUSH, params: { [zlib.BROTLI_PARAM_QUALITY]: 4, [zlib.BROTLI_PARAM_LGWIN]: 20 } };

interface EventStream { res: ServerResponse; zip?: Gzip | BrotliCompress }

/** Whether the request's Accept-Encoding lists `coding` without `q=0`. */
function accepts(req: IncomingMessage, coding: string): boolean {
  return String(req.headers["accept-encoding"] ?? "").split(",").some((part) => {
    const [name, ...params] = part.split(";").map((item) => item.trim().toLowerCase());
    return name === coding && !params.some((param) => /^q=0(?:\.0*)?$/u.test(param));
  });
}

/**
 * Read from disk on every request, so a reload picks up an edited page. The tag hashes the bytes read, so tag and body
 * always agree; `no-cache` still revalidates on every load and an unchanged file answers 304 without a body.
 */
async function serveStatic(req: IncomingMessage, res: ServerResponse, asset: { type: string; cache?: string }, file: string): Promise<void> {
  let body: Buffer;
  try { body = await readFile(file); }
  catch (error) {
    // Never an empty 200: a font would keep it for good.
    if (!isErrno(error, "ENOENT")) throw error;
    res.writeHead(404, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return;
  }
  const compressible = COMPRESSIBLE.test(asset.type);
  const etag = `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  const headers = { ...baseHeaders, "Content-Type": asset.type, "Cache-Control": asset.cache ?? "no-cache", ETag: etag, ...(compressible ? { Vary: "Accept-Encoding" } : {}) };
  if (String(req.headers["if-none-match"] ?? "").split(",").some((tag) => tag.trim() === etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const coding = !compressible ? undefined : accepts(req, "br") ? "br" : accepts(req, "gzip") ? "gzip" : undefined;
  const sent = coding === "br" ? await brotliAsync(body, BROTLI) : coding === "gzip" ? await gzipAsync(body) : body;
  res.writeHead(200, { ...headers, ...(coding ? { "Content-Encoding": coding } : {}) });
  res.end(sent);
}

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
  const streams = new Set<EventStream>();
  let published: string | undefined;
  let imageUploads = 0;

  const drop = (stream: EventStream) => {
    streams.delete(stream);
    stream.zip?.destroy();
    stream.res.destroy();
  };
  /**
   * Every frame and ping: a reader that stopped reading is dropped before its queue passes the bound, and reconnects. A
   * stream with nothing queued always takes the frame, so a fleet whose frame alone passes the bound still updates.
   */
  const send = (stream: EventStream, text: string) => {
    const queued = stream.res.writableLength + (stream.zip ? stream.zip.writableLength + stream.zip.readableLength : 0);
    if (queued && queued + Buffer.byteLength(text) > WEB_STREAM_QUEUE_BYTES) { drop(stream); return; }
    (stream.zip ?? stream.res).write(text);
  };

  /** The projects' tiles, while the list holds more than one project: with one they would tell nothing apart. */
  const projectTiles = ({ tiers, backlog, archived }: InboxSnapshot): { projects?: [name: string, slot: number][] } => {
    const names = [...new Set([...tiers.flatMap((tier) => tier.sessions), ...backlog, ...archived].map((row) => row.group))];
    if (names.length < 2) return {};
    return { projects: names.flatMap((name) => { const slot = name ? deps.projectSlot?.(name) : undefined; return slot === undefined ? [] : [[name, slot] as [string, number]]; }) };
  };
  const snapshotFrame = () => {
    const at = now();
    const inbox = buildInboxSnapshot(deps.sessions(), at);
    const marks = deps.marks?.();
    const snapshot = { ...inbox, ...limitsOf(deps.usage?.(), at), ...(deps.theme ? { look: deps.theme().key } : {}), ...(marks ? { marks } : {}), ...(marks?.projectColors ? projectTiles(inbox) : {}) };
    // Compare without the clock so an unchanged fleet sends nothing.
    return { key: JSON.stringify({ ...snapshot, now: 0 }), frame: `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n` };
  };
  const ping = setInterval(() => { for (const stream of streams) send(stream, "event: ping\ndata: {}\n\n"); }, WEB_PING_MS);
  ping.unref();

  const findSession = (id: string): RuntimeSession => {
    const session = deps.sessions().find((row) => row.id === id && row.kind !== "subagent");
    if (!session) throw new HttpError(404, "Session not found");
    return session;
  };

  /** Evidence needs an exact visible request, not a writable bridge. The client supplies only its opaque binding. */
  const boundEvidence = (session: RuntimeSession, kind: HandoffEvidence["kind"], token: unknown) => {
    const evidence = handoffEvidence(session);
    if (!evidence || evidence.kind !== kind || evidence.token !== token) throw new HttpError(409, "Handoff changed or no longer available; select it again");
    refuse(session, "evidence");
    return evidence;
  };

  /** The live target, only when it is the one the page displayed. */
  const boundTarget = (session: RuntimeSession, body: Record<string, unknown>): InteractionTarget => {
    const target = interactionTarget(session);
    const shown = { managedId: session.id, piSessionId: String(body.piSessionId ?? ""), instanceId: String(body.instanceId ?? "") };
    if (!target || !sameInteractionTarget(target, shown)) throw new HttpError(409, SESSION_CHANGED);
    return target;
  };

  /**
   * `definite`: a refusal is certain whatever text (such as a title) it carries; only rename and the bridge writes,
   * which wait on Pi, can answer Delivery unknown.
   */
  const write = async (res: ServerResponse, send: () => Promise<unknown>, { after, accepted, rejected, definite = false }: { rejected?: (reason: string) => Record<string, unknown>; after?: () => Promise<void>; accepted?: (result: any) => Record<string, unknown>; definite?: boolean } = {}) => {
    let result: unknown;
    try {
      result = await send();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // As the dashboard reads them: a write Pi did not confirm may still have happened.
      const unknown = !definite && (message === DELIVERY_UNCONFIRMED || /not confirmed|timeout|timed out/iu.test(message));
      return json(res, unknown ? 504 : 409, { status: unknown ? "unknown" : "rejected", error: boundedText(message, 240) ?? "", ...(unknown ? {} : rejected?.(message)) });
    }
    // Bookkeeping cannot turn confirmed delivery into a rejection.
    try { await after?.(); } catch { /* the next refresh shows the true state */ }
    json(res, 200, { status: "accepted", ...accepted?.(result) });
  };

  /** Undo entries live in this process only, the newest few, each for a short time. */
  const undos = new Map<string, { undo: SessionUndo | RemovedHelpers; expiresAt: number }>();
  /**
   * The accepted answer's undo token for an explicit action, when it changed a recorded field. `label` names the change;
   * `undone` is the plain receipt once it is reversed, such as `Archive undone`, so no old state word stands alone.
   */
  const undoable = (kind: UndoKind, session: RuntimeSession, label: string, undone: string) => (change: RegistryChange | undefined | void) => {
    const undo = sessionUndo(kind, change || undefined, session.id, displayTitle(session), label);
    return undo ? offerUndo(undo, undone) : {};
  };
  const offerUndo = (undo: SessionUndo | RemovedHelpers, undone: string) => {
    const token = randomUUID();
    undos.set(token, { undo, expiresAt: now() + UNDO_TTL_MS });
    while (undos.size > UNDO_ENTRIES) undos.delete(undos.keys().next().value!);
    return { undo: { token, label: undo.label, undone } };
  };
  const takeUndo = (token: string) => () => {
    const entry = undos.get(token);
    undos.delete(token);
    if (!entry || entry.expiresAt <= now()) throw new Error("Nothing to undo");
    return entry.undo;
  };

  /** Starts by the id each form made: a repeat joins the running or finished start instead of making a second session. */
  const starts = new Map<string, { key: string; result: Promise<string> }>();
  const startOnce = (id: string, key: string, start: () => Promise<string>): Promise<string> => {
    const known = starts.get(id);
    if (known) return known.result;
    const result = start();
    starts.set(id, { key, result });
    result.then(
      () => { while (starts.size > STARTS_KEPT) starts.delete(starts.keys().next().value!); },
      // Nothing started, so the corrected form may use its id again.
      () => { starts.delete(id); },
    );
    return result;
  };

  const routes = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const origin = expectedOrigin(req.headers.host);
    if (!origin) throw new HttpError(403, "Host not allowed");
    const url = new URL(req.url ?? "/", origin);
    const path = url.pathname;
    const sessionRoute = /^\/api\/sessions\/([a-zA-Z0-9_-]{1,128})(?:\/(answer|reply|read|open|conversation|site|diff|changes|next|shortcut|stop|take-back|resume|restart|fork|fork-from-message|fork-selection|edit-here|show-version|fork-check|rename|group|delete|archive|backlog|restore|later|wake|model|models|picture|tool|widget|queued|remove-agents))?$/u.exec(path);
    const [, sessionId, action] = sessionRoute ?? [];
    // A drawing can point its own frame at any address here. Its answer would not show, but the request would still run.
    const framed = req.headers["sec-fetch-dest"] === "iframe";
    if (framed && action !== "widget") throw new HttpError(403, "Not available in a frame");

    // A subagent's own page, under its parent: its view, and the few reads and writes that name its exact bridge.
    const childRoute = /^\/api\/sessions\/([a-zA-Z0-9_-]{1,128})\/agents\/([a-zA-Z0-9_-]{1,128})(?:\/(conversation|tool|models|queued|reply|stop|take-back|model|answer))?$/u.exec(path);
    if (childRoute) {
      const [, parentId, childId, paging] = childRoute;
      if (!deps.identify) throw new HttpError(404, "Not found");
      if (req.method === "POST") {
        if (!CHILD_WRITES.has(paging!)) throw new HttpError(404, "Not found");
        const body = await writeBody(req, origin, paging);
        const target = await childTarget(parentId!, childId!, body);
        // Its row belongs to its producer: nothing here touches or acknowledges it, nor its parent's.
        return targetWrite(res, paging!, target, body);
      }
      if (req.method !== "GET") throw new HttpError(404, "Not found");
      if (!paging) return sendRead(req, res, await childView(parentId!, childId!, sinceParam(url), Number(url.searchParams.get("saved")) || undefined));
      // Before the bridge is asked: a malformed one is refused at once.
      const opened = paging === "tool" ? toolParams(url) : undefined;
      const cursor = paging === "conversation" ? cursorParams(url) : undefined;
      if (!opened && !cursor && paging !== "models" && paging !== "queued") throw new HttpError(404, "Not found");
      const target = await childTarget(parentId!, childId!, Object.fromEntries(url.searchParams));
      if (paging === "models") return listModels(res, target);
      if (paging === "queued") return waitingText(res, target, url);
      return json(res, 200, opened ? await openedTool(target, opened) : await olderPage(target, cursor!));
    }

    if (req.method === "GET") {
      if (path === "/theme.css") {
        // Never cached: the page asks again, by key, when the theme changes. A key that is no longer current is
        // refused, so a late request cannot land another theme's sheet under its key.
        const sheet = deps.theme?.();
        const asked = url.searchParams.get("v");
        if (asked !== null && asked !== (sheet?.key ?? "none")) {
          res.writeHead(404, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
          res.end("Theme changed");
          return;
        }
        res.writeHead(200, { ...baseHeaders, "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-cache" });
        res.end(sheet?.css ?? "");
        return;
      }
      if (path === "/theme-preview.css" && deps.themes) {
        const sheet = await deps.themes.preview(url.searchParams.get("theme") ?? "");
        if (!sheet) throw new HttpError(404, "Theme is not installed");
        res.writeHead(200, { ...baseHeaders, "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
        res.end(sheet.css);
        return;
      }
      if (path === "/api/themes" && deps.themes) return json(res, 200, await deps.themes.choices());
      const asset = STATIC_FILES[path];
      if (asset) return serveStatic(req, res, asset, isAbsolute(asset.file) ? asset.file : join(deps.staticDir, asset.file));
      if (path === "/api/events") {
        const coding = accepts(req, "br") ? "br" : accepts(req, "gzip") ? "gzip" : undefined;
        res.writeHead(200, { ...baseHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no", ...(coding ? { "Content-Encoding": coding } : {}) });
        const zip = coding === "br" ? createBrotliCompress(STREAM_BROTLI) : coding === "gzip" ? createGzip(STREAM_GZIP) : undefined;
        const stream: EventStream = { res, ...(zip ? { zip } : {}) };
        if (zip) {
          zip.pipe(res);
          zip.on("error", () => drop(stream));
        }
        const { key, frame } = snapshotFrame();
        // Other pages may still be waiting for this state; only the first page owns the change marker.
        if (!streams.size) published = key;
        streams.add(stream);
        req.on("close", () => drop(stream));
        send(stream, frame);
        return;
      }
      if (path === "/api/instance" && deps.instanceId) return json(res, 200, { instanceId: deps.instanceId });
      if (path === "/api/new" && deps.newSession) {
        const options = await deps.newSession.options();
        return json(res, 200, { ...options, favorites: options.favorites.map(pageFavorite), ...(deps.instanceId ? { instanceId: deps.instanceId } : {}) });
      }
      if (path === "/api/push/key" && deps.push) return json(res, 200, { key: await deps.push.publicKey() });
      if (path === "/api/usage") {
        const period = url.searchParams.get("period") as UsagePeriod;
        if (!USAGE_PERIODS.includes(period)) throw new HttpError(400, "Unknown period");
        return json(res, 200, usageView(deps.usage?.(), period, now()));
      }
      if (path === "/api/commands") {
        const session = findSession(url.searchParams.get("session") ?? "");
        return json(res, 200, { actions: await commandsFor(session) });
      }
      if (sessionRoute && (!action || action === "conversation")) {
        const session = findSession(sessionId!);
        const piSessionId = url.searchParams.get("expectedPi");
        if (piSessionId !== null) expectedPi(session, { piSessionId });
        if (!action) {
          const read = await detail(session, url.searchParams.get("conversation") !== "0", sinceParam(url));
          if (piSessionId === null) return sendRead(req, res, read);
          // The bridge can take a while: the page may open this conversation only while it and its fork links still stand.
          // Only those are read again, so the row stays the one its conversation was read for.
          expectedPi(findSession(session.id), { piSessionId });
          const { forkOf: _, forks: __, ...card } = read.card;
          return sendRead(req, res, { ...read, card: { ...card, ...forkLinks(deps.sessions(), session.id) } });
        }
        const cursor = cursorParams(url);
        const target = interactionTarget(session);
        if (!target) throw new HttpError(503, unavailableReason(session));
        return json(res, 200, await olderPage(target, cursor, true));
      }
      if (action === "site") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("token")) throw new HttpError(400, "Expected a handoff token only");
        const session = findSession(sessionId!);
        boundEvidence(session, "site", url.searchParams.get("token"));
        const destination = new URL(visibleAttention(session)!.artifact!);
        res.writeHead(302, { ...baseHeaders, "Cache-Control": "no-store", Location: destination.href });
        res.end();
        return;
      }
      if (action === "models") return listModels(res, boundTarget(findSession(sessionId!), Object.fromEntries(url.searchParams)));
      if (action === "picture" && deps.loadPicture) {
        const target = boundTarget(findSession(sessionId!), Object.fromEntries(url.searchParams));
        const entryId = url.searchParams.get("entry");
        const index = Number(url.searchParams.get("index") || NaN);
        if (!validPictureRef(entryId, index)) throw new HttpError(400, "Invalid picture");
        let picture: Picture;
        try { picture = await deps.loadPicture(target, entryId!, index); }
        catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
        const bytes = Buffer.from(picture.data, "base64");
        // The type is served only when the bytes are that type.
        if (!imageDimensions(bytes, picture.type)) throw new HttpError(503, "Picture unavailable");
        res.writeHead(200, { ...baseHeaders, "Content-Type": picture.type, "Content-Length": bytes.length, "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" });
        res.end(bytes);
        return;
      }
      if (action === "queued") return waitingText(res, boundTarget(findSession(sessionId!), Object.fromEntries(url.searchParams)), url);
      if (action === "tool") {
        const target = boundTarget(findSession(sessionId!), Object.fromEntries(url.searchParams));
        return json(res, 200, await openedTool(target, toolParams(url)));
      }
      if (action === "widget" && deps.loadDrawing) {
        // Opened as a page of its own, a drawing could leave for another site: only the conversation's frame confines that.
        if (!framed) {
          res.writeHead(403, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
          res.end("A drawing shows only inside its conversation");
          return;
        }
        const { branchId, call } = toolParams(url);
        const answer = await drawing(findSession(sessionId!), Object.fromEntries(url.searchParams), branchId, call);
        res.writeHead(200, DRAWING_HEADERS);
        res.end(answer);
        return;
      }
      throw new HttpError(404, "Not found");
    }

    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    let body: Record<string, unknown>;
    try {
      // Image replies have their own type, on the reply route only: a server from before images refuses it whole.
      if (action === "reply" && req.headers.origin === origin && contentType(req) === IMAGE_REPLY_TYPE) return imageReply(req, res, sessionId!);
      body = await writeBody(req, origin, action);
      if (action === "fork-from-message" || action === "fork-selection" || action === "fork-check") {
        if (!deps.messageFork) throw new HttpError(404, "Not found");
        return await messageFork(res, deps.messageFork, findSession(sessionId!), action, body);
      }
      if (action === "edit-here" || action === "show-version") {
        if (!deps.messageEdit) throw new HttpError(404, "Not found");
        return await messageEdit(res, deps.messageEdit, findSession(sessionId!), action, body);
      }
    } catch (error) {
      // Only definite refusals before the engine or bridge permit another send. The handlers answer failures after handoff.
      if (!["fork-from-message", "edit-here", "show-version"].includes(action ?? "") || !(error instanceof HttpError) || error.status >= 500) throw error;
      const reason = error.message === SESSION_CHANGED ? forkRefusal(SESSION_CHANGED)
        : { error: error.message, ...(error.message === "Session not found" ? { stale: true } : {}) };
      return json(res, error.status, { status: "refused", ...reason });
    }

    if (path === "/api/push/subscribe" && deps.push) {
      const keys = isObject(body.keys) ? body.keys : {};
      if (typeof body.endpoint !== "string" || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") throw new HttpError(400, "Invalid subscription");
      if (body.mode !== undefined && !ALERT_MODES.includes(body.mode as AlertMode)) throw new HttpError(400, "Unknown alert choice");
      try { await deps.push.subscribe({ endpoint: body.endpoint, p256dh: keys.p256dh, auth: keys.auth }, body.mode as AlertMode | undefined); }
      catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid subscription"); }
      return json(res, 200, { ok: true });
    }
    // A POST, so the device's endpoint never rides a URL or a log line.
    if (path === "/api/push/status" && deps.push) {
      if (typeof body.endpoint !== "string") throw new HttpError(400, "Invalid subscription");
      return json(res, 200, { mode: await deps.push.status(body.endpoint) });
    }
    if (path === "/api/push/unsubscribe" && deps.push) {
      if (typeof body.endpoint !== "string") throw new HttpError(400, "Invalid subscription");
      await deps.push.unsubscribe(body.endpoint);
      return json(res, 200, { ok: true });
    }
    if (path === "/api/sessions" && deps.newSession) {
      const { options, create } = deps.newSession;
      const { submissionId, cwds, favorite } = body;
      if (!isForkUuid(submissionId)) throw new HttpError(400, "Invalid start");
      // A retry names the process its lost start went to. After a restart nobody remembers that start, so it is not repeated.
      if (body.retryOf !== undefined && body.retryOf !== deps.instanceId) throw new HttpError(409, "Hub restarted since the first try; check the list, then open New session again");
      const group = oneLine(body.group, GROUP_CHARS, "Group must be one nonblank line of at most 120 characters");
      const branch = body.branch === undefined ? undefined : oneLine(body.branch, BRANCH_CHARS, "Enter a branch name for the worktree");
      const key = JSON.stringify([cwds, group, branch, favorite]);
      // Before the start, so the page can tell it from a start that was refused.
      if ((starts.get(submissionId as string)?.key ?? key) !== key) throw new HttpError(409, "This form was already sent with other choices; check the list, then open New session again");
      return write(res, () => startOnce(submissionId as string, key, async () => {
        const [cwd, ...additionalCwds] = chosenCwds(cwds);
        const workspaceInstructions = favorite === undefined ? undefined : favoriteInstructions(await options(), favorite);
        return create({
          cwd: cwd!, group,
          // As in the terminal, a favorite's instructions belong to a workspace of several repositories.
          ...(additionalCwds.length ? { additionalCwds, ...(workspaceInstructions ? { workspaceInstructions } : {}) } : {}),
          ...(branch ? { worktree: { branch } } : {}),
        });
      }), { accepted: (id: string) => ({ id }), definite: true });
    }
    // A POST, so no folder path rides a URL or a log line.
    if (path === "/api/folders" && deps.newSession) {
      if (body.path !== undefined && (typeof body.path !== "string" || body.path.length > PATH_CHARS)) throw new HttpError(400, "Invalid path");
      try { return json(res, 200, await deps.newSession.folders(body.path)); }
      catch (error) { if (error instanceof FolderError) throw new HttpError(409, error.message); throw error; }
    }
    if (path === "/api/favorites" && deps.newSession) {
      const { options, saveFavorite } = deps.newSession;
      const name = oneLine(body.name, GROUP_CHARS, "Name must be one nonblank line of at most 120 characters");
      const cwds = chosenCwds(body.cwds);
      const instructions = body.favorite === undefined ? undefined : favoriteInstructions(await options(), body.favorite);
      return write(res, () => saveFavorite(name, cwds, instructions), { accepted: (favorite: SessionFavorite) => ({ favorite: pageFavorite(favorite) }), definite: true });
    }
    if (path === "/api/theme" && deps.themes) {
      const { save } = deps.themes;
      const { theme, syncPi, ...marks } = body;
      const themed = theme !== undefined || syncPi !== undefined;
      if (themed && (typeof theme !== "string" || !theme || typeof syncPi !== "boolean")) throw new HttpError(400, "Invalid theme");
      const switches = Object.entries(marks);
      if (!themed && !switches.length || switches.some(([key, value]) => key !== "projectColors" && key !== "modelIcons" || typeof value !== "boolean")) throw new HttpError(400, "Invalid theme");
      return write(res, () => save({ ...marks, ...(themed ? { setting: theme as string, syncPi: syncPi as boolean } : {}) } as WebThemeChange), {
        accepted: (note?: string) => ({ look: deps.theme?.().key ?? "none", ...(note ? { note: boundedText(note, 240) } : {}) }), definite: true,
      });
    }
    if (path === "/api/undo" && deps.undo) {
      const undo = deps.undo;
      if (typeof body.token !== "string" || !body.token || body.token.length > TOKEN_CHARS) throw new HttpError(400, "Invalid token");
      const take = takeUndo(body.token);
      let applied: SessionUndo | RemovedHelpers | undefined;
      return write(res, () => undo(() => (applied = take())), { accepted: (note?: string) => ({ sessionId: applied!.sessionId, label: applied!.label, ...(note ? { note } : {}) }), definite: true });
    }
    if (!action || action === "conversation" || action === "models" || action === "site" || action === "picture" || action === "tool" || action === "widget") throw new HttpError(404, "Not found");
    const session = findSession(sessionId!);
    const touch = () => deps.touch(session.id);

    if (action === "diff") {
      if (url.search || Object.keys(body).length !== 1 || typeof body.token !== "string") throw new HttpError(400, "Expected a handoff token only");
      const { token } = boundEvidence(session, "file", body.token);
      let file: HandoffFile;
      try { file = await readHandoffDiff(session, token); }
      catch (error) { throw new HttpError(409, error instanceof Error ? error.message : "Diff unavailable"); }
      boundEvidence(findSession(session.id), "file", token);
      return json(res, 200, typeof file === "string" ? { patch: file } : file);
    }

    // Read only. Without a token, the list; with one from that list, a file's patch. The page never names a path.
    if (action === "changes") {
      if (url.search || Object.keys(body).some((key) => key !== "token") || (body.token !== undefined && (typeof body.token !== "string" || body.token.length > TOKEN_CHARS))) throw new HttpError(400, "Expected a file token only");
      refuse(session, "changes");
      let read: object;
      try { read = body.token === undefined ? { repos: await listChangedFiles(session) } : await readChangedFile(session, body.token as string); }
      catch (error) { throw new HttpError(409, error instanceof Error ? error.message : "Changes could not be read"); }
      findSession(session.id);
      return json(res, 200, read);
    }

    // Off this server's own list only: no bridge, registry row or file is touched, and Undo puts them back.
    if (action === "remove-agents") {
      const remove = deps.removeHelpers;
      if (!remove) throw new HttpError(404, "Not found");
      const asked = shownEndings(body);
      const rows = deps.sessions();
      const tree = createSessionTreeIndex(rows);
      const own = new Map(rows.filter((row) => row.ended && tree.trace(row).owner?.id === session.id).map((row) => [row.id, row]));
      const endings = asked.filter(({ id, at }) => own.get(id)?.ended!.at === at);
      if (!endings.length) throw new HttpError(409, "No longer in the list");
      return write(res, () => remove(endings), { definite: true, accepted: (removed: HelperEnding[]) => {
        const one = removed.length === 1;
        return offerUndo({ sessionId: session.id, label: `Removed ${one ? childName(own.get(removed[0]!.id)!) : `${removed.length} subagents`}`, removed }, one ? "Subagent restored" : "Subagents restored");
      } });
    }

    if (action === "resume" && deps.resume) {
      const resume = deps.resume;
      const shownPi = typeof body.piSessionId === "string" ? body.piSessionId : undefined;
      if ((session.status !== "stopped" && session.status !== "error") || session.piSessionId !== shownPi) throw new HttpError(409, "Session changed; reload the page");
      // The lifecycle re-checks the latest row before it stops anything, so a second tap cannot kill the restarted session.
      return write(res, () => resume(session.id, { piSessionId: shownPi }), { after: touch });
    }

    if (action === "archive" || action === "backlog" || action === "restore") {
      if (!deps.lifecycle) throw new HttpError(404, "Not found");
      const lifecycle = deps.lifecycle;
      const expected: LifecycleTarget = {
        piSessionId: expectedPi(session, body),
        ...(body.bucket === "backlog" || body.bucket === "archived" ? { bucket: body.bucket } : {}),
        ...(body.closure === "done" || body.closure === "abandoned" ? { closure: body.closure } : {}),
      };
      // Archive and Backlog act from the lifecycle the page displayed; a change made elsewhere since then rejects.
      const section = body.section === "active" || body.section === "backlog" ? body.section : undefined;
      if (action === "archive") {
        const refusal = archiveRefusal(session);
        if (refusal) throw new HttpError(409, refusal);
        if (body.closure !== undefined && body.closure !== "done" && body.closure !== "abandoned") throw new HttpError(400, "Invalid outcome");
        if (!section) throw new HttpError(400, "Invalid target");
        const closure = body.closure as SessionClosure | undefined;
        const label = closure ? `Archived · ${CLOSURE_WORDS[closure]}` : "Archived";
        return write(res, () => lifecycle.archive(session.id, closure, { piSessionId: expected.piSessionId, section }), { accepted: undoable("lifecycle", session, label, "Archive undone") });
      }
      if (action === "backlog") {
        if (section !== "active") throw new HttpError(400, "Invalid target");
        return write(res, () => lifecycle.backlog(session.id, { piSessionId: expected.piSessionId, section }), { accepted: undoable("lifecycle", session, "Backlog", "Backlog undone") });
      }
      // Restore needs the bucket it undoes, so it cannot erase a newer decision.
      if (!expected.bucket) throw new HttpError(400, "Invalid target");
      return write(res, () => lifecycle.restore(session.id, expected), { accepted: undoable("lifecycle", session, expected.closure ? "Reopened" : "Active", "Restore undone") });
    }

    if (action === "restart" || action === "fork" || action === "rename" || action === "group" || action === "delete") {
      const expected = { piSessionId: expectedPi(session, body) };
      if (action === "restart" && deps.restart) {
        const restart = deps.restart;
        if (body.mode !== "resume" && body.mode !== "new") throw new HttpError(400, "Invalid mode");
        refuse(session, "restart");
        const mode = body.mode;
        return write(res, () => restart(session.id, mode, expected), { after: touch, definite: true });
      }
      if (action === "fork" && deps.fork) {
        const fork = deps.fork;
        const group = body.group === undefined ? undefined : oneLine(body.group, GROUP_CHARS, "Invalid group");
        if (body.compact !== undefined && typeof body.compact !== "boolean") throw new HttpError(400, "Invalid fork");
        const compact = body.compact === true;
        refuse(session, compact ? "fork-compact" : "fork");
        return write(res, () => fork(session.id, { ...(group ? { group } : {}), ...(compact ? { compact } : {}) }, expected), {
          accepted: (created: { id: string; note?: string }) => ({ id: created.id, ...(created.note ? { note: boundedText(created.note, 240) } : {}) }), definite: true,
        });
      }
      if (action === "rename" && deps.rename) {
        const rename = deps.rename;
        const title = oneLine(body.title, TITLE_CHARS, "Name must be one nonblank line of at most 120 characters");
        refuse(session, "rename");
        return write(res, () => rename(session.id, title, expected), { after: touch });
      }
      if (action === "group" && deps.moveGroup) {
        const moveGroup = deps.moveGroup;
        const group = oneLine(body.group, GROUP_CHARS, "Group must be one nonblank line of at most 120 characters");
        refuse(session, "move-group");
        return write(res, () => moveGroup(session.id, group, expected), { accepted: undoable("group", session, `Group ${group}`, "Move undone"), definite: true });
      }
      if (action === "delete" && deps.deleteSession) {
        const remove = deps.deleteSession;
        if (typeof body.title !== "string" || [...body.title].length > SHOWN_TITLE_CHARS) throw new HttpError(400, "Invalid title");
        const title = body.title;
        refuse(session, "delete");
        // The title the user confirmed, in the page's own display form; a renamed session needs a new confirmation.
        if (displayTitle(session) !== title) throw new HttpError(409, "Session changed; reload the page");
        return write(res, () => remove(session.id, title, expected), { definite: true });
      }
      throw new HttpError(404, "Not found");
    }

    if (action === "open") {
      const expected = { piSessionId: expectedPi(session, body) };
      return write(res, () => deps.open(session.id, expected), { definite: true });
    }

    if (action === "read") {
      const shownRequest = typeof body.requestId === "string" ? body.requestId : undefined;
      const shownPi = typeof body.piSessionId === "string" ? body.piSessionId : undefined;
      // An old card must not dismiss a newer request or another conversation.
      // A snoozed request is still unread, so its card may mark it read.
      if (session.piSessionId !== shownPi || outstandingAttention(session)?.requestId !== shownRequest) throw new HttpError(409, "Request changed; reload the page");
      refuse(session, "mark-read");
      // An explicit Mark read: it records the request shown, or none, never one inferred later.
      return write(res, () => deps.acknowledge(session.id, shownRequest, true, { piSessionId: shownPi }), { accepted: undoable("read", session, "Marked read", "Mark read undone") });
    }

    if ((action === "later" || action === "wake") && deps.snooze) {
      const snooze = deps.snooze;
      const shownPi = typeof body.piSessionId === "string" ? body.piSessionId : undefined;
      const shownRequest = typeof body.requestId === "string" ? body.requestId : undefined;
      const shownRevision = typeof body.revision === "string" && body.revision ? body.revision : undefined;
      if (action === "later" && !isSnoozePreset(body.preset)) throw new HttpError(400, "Unknown Later choice");
      // The exact request and snooze the page listed; a change since then rejects before anything is written.
      if (!shownPi || !shownRequest || session.piSessionId !== shownPi || outstandingAttention(session)?.requestId !== shownRequest
        || effectiveSnooze(session)?.revision !== shownRevision) throw new HttpError(409, "Request changed; reload the page");
      refuse(session, action);
      const expected = { piSessionId: shownPi, requestId: shownRequest };
      if (action === "wake") return write(res, () => snooze.wake(session.id, { ...expected, revision: shownRevision! }), { definite: true });
      const until = snoozeUntil(body.preset as Parameters<typeof snoozeUntil>[0], now());
      return write(res, () => snooze.later(session.id, until, { ...expected, ...(shownRevision ? { revision: shownRevision } : {}) }), { accepted: () => ({ until }), definite: true });
    }

    const target = boundTarget(session, body);
    if (action === "next") {
      const skill = typeof body.skill === "string" ? body.skill : "";
      const state = await deps.loadState(target);
      const refusal = nextSkillRefusal(state);
      if (refusal) throw new HttpError(409, refusal);
      // Recomputed from fresh state: the page may show a step that has since moved on.
      if (advanceSkill(session, state) !== skill || !skill) throw new HttpError(409, "Next step changed; reload the page");
      return write(res, () => deps.sendMessage(target, `/skill:${skill}`, "send"), { after: touch });
    }
    if (action === "shortcut") {
      if (!deps.runShortcut) throw new HttpError(404, "Not found");
      if (typeof body.index !== "number" || typeof body.send !== "string") throw new HttpError(400, "Invalid shortcut");
      const shortcut = deps.shortcuts?.[body.index];
      if (!shortcut || shortcut.send !== body.send) throw new HttpError(409, "Shortcut changed; reload the page");
      const run = deps.runShortcut;
      return write(res, () => run(target, shortcut.key, shortcut.send), { after: touch });
    }
    return targetWrite(res, action, target, body, touch, (requestId) => deps.acknowledge(session.id, requestId, true, { piSessionId: target.piSessionId }));
  };

  /** A JSON write from the page itself. */
  const writeBody = async (req: IncomingMessage, origin: string, action: string | undefined) => {
    if (req.headers.origin !== origin) throw new HttpError(403, "Origin not allowed");
    if (!/^application\/json\b/iu.test(req.headers["content-type"] ?? "")) throw new HttpError(403, "JSON body required");
    // JSON escaping can double an edit's text; its own limit is checked later.
    const body = await readBody(req, action === "fork-from-message" || action === "edit-here" || action === "queued" ? INTERACTION_BYTE_CAP : WEB_BODY_CAP);
    // Images travel only as an image reply; anywhere else they are refused, never dropped.
    if (body.images !== undefined) throw new HttpError(400, `Images need ${IMAGE_REPLY_TYPE} on the reply route`);
    return body;
  };

  /**
   * The live bridge of a subagent, only when it is the one the page displayed: never a replacement, a sibling or one that
   * ended. Its row can be behind its bridge, so both are asked, the row again once the bridge has answered.
   */
  const childTarget = async (parentId: string, childId: string, body: Record<string, unknown>): Promise<InteractionTarget> => {
    const listed = () => {
      const child = inboxChild(deps.sessions(), parentId, childId, now());
      if (!child) throw new HttpError(404, "Session not found");
      if (child.row.status === "stopped") throw new HttpError(409, "This subagent has ended");
    };
    listed();
    let identity: InteractionIdentity;
    // A failed read is not a replacement: the page keeps the history it loaded.
    try { identity = await deps.identify!(childId); }
    catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
    listed();
    const target = { managedId: childId, ...identity };
    if (!sameInteractionTarget(target, { managedId: childId, piSessionId: String(body.piSessionId ?? ""), instanceId: String(body.instanceId ?? "") })) throw new HttpError(409, SESSION_CHANGED);
    return target;
  };

  const listModels = async (res: ServerResponse, target: InteractionTarget) => {
    if (!deps.loadModels) throw new HttpError(404, "Not found");
    let list: SessionModels;
    try { list = await deps.loadModels(target); }
    catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
    return json(res, 200, { ...list, models: rankByUse(list.models, deps.usage?.(), now()) });
  };

  /** The whole text of a waiting message. */
  const waitingText = async (res: ServerResponse, target: InteractionTarget, url: URL) => {
    if (!deps.readQueued) throw new HttpError(404, "Not found");
    const message = url.searchParams.get("message");
    if (!isForkUuid(message)) throw new HttpError(400, "Invalid message");
    try { return json(res, 200, { text: await deps.readQueued(target, message) }); }
    catch (error) {
      const reason = error instanceof Error ? error.message : "Session interaction unavailable";
      return json(res, heldRefused(reason) ? 409 : 503, { error: boundedText(reason, 240) ?? "", ...(heldRefused(reason) ? { gone: true } : {}) });
    }
  };

  /**
   * The writes a session's page and a subagent's page share. Each goes to the exact `target` and nowhere else; a session
   * also gets `touch` after it, and `acknowledge` for the request it answered.
   */
  const targetWrite = async (res: ServerResponse, action: string, target: InteractionTarget, body: Record<string, unknown>, touch?: () => Promise<void>, acknowledge?: (requestId: string) => Promise<unknown>) => {
    const envelope = { ...target, version: 1, id: randomUUID() };
    if (action === "stop" && deps.stop) {
      const stop = deps.stop;
      // The words are the dashboard's; the messages stay in this answer and the page.
      return write(res, () => stop(target), { after: touch, accepted: (result: StopResult) => result.returned ? { returned: { ...result.returned, note: returnedText(result.returned) } } : {} });
    }
    if (action === "queued" && deps.changeQueued) {
      const changeQueued = deps.changeQueued;
      const { message, change, text, delivery } = body;
      const request = parseInteractionRequest({ ...envelope, kind: "change-queued", message, change, text, delivery });
      if (request?.kind !== "change-queued") throw new HttpError(400, "Invalid change");
      const wanted: QueuedChange = request.change === "edit" ? { change: "edit", text: request.text } : request.change === "move" ? { change: "move", delivery: request.delivery } : { change: request.change };
      return write(res, () => changeQueued(target, request.message, wanted), { after: touch, accepted: ({ text }: QueuedChanged) => text === undefined ? {} : { text },
        rejected: (reason) => heldRefused(reason) ? { gone: true } : {} });
    }
    if (action === "take-back" && deps.takeBack) {
      const takeBack = deps.takeBack;
      const request = parseInteractionRequest({ ...envelope, kind: "take-back", token: body.token, claim: body.claim });
      if (request?.kind !== "take-back") throw new HttpError(400, "Invalid request");
      return write(res, () => takeBack(target, request.token, request.claim), { after: touch, accepted: ({ text }: TakenBack) => ({ text }), rejected: (reason) => claimRefused(reason) ? { claimRefused: true } : {} });
    }
    if (action === "model" && deps.setModel) {
      const setModel = deps.setModel;
      const request = parseInteractionRequest({ ...envelope, kind: "set-model", provider: body.provider, model: body.model, ...(body.thinking === undefined ? {} : { thinking: body.thinking }) });
      if (request?.kind !== "set-model") throw new HttpError(400, "Invalid model");
      const choice = { provider: request.provider, model: request.model, ...(request.thinking ? { thinking: request.thinking } : {}) };
      return write(res, () => setModel(target, choice), { after: touch });
    }
    if (action === "answer") {
      const request = parseInteractionRequest({ ...envelope, kind: "submit-answer", toolCallId: body.toolCallId, answers: body.answers });
      if (request?.kind !== "submit-answer") throw new HttpError(400, "Invalid answer");
      const requestId = typeof body.requestId === "string" ? body.requestId : undefined;
      return write(res, () => deps.submitAnswer(target, request.toolCallId, request.answers), { after: async () => {
        if (requestId) await acknowledge?.(requestId);
        await touch?.();
      } });
    }
    if (action !== "reply") throw new HttpError(404, "Not found");
    const request = parseInteractionRequest({ ...envelope, kind: "send-message", text: body.text, delivery: body.delivery, branchId: body.branchId });
    if (request?.kind !== "send-message") throw new HttpError(400, "Invalid reply");
    return write(res, () => deps.sendMessage(target, request.text, request.delivery, undefined, request.branchId), { after: touch, accepted: sentMessage });
  };

  /**
   * Edit an earlier message in a new session. The original is only read: nothing here touches it, marks it read or
   * spends its request. The outcome is answered as the engine gave it, never as a plain acceptance.
   */
  const messageFork = async (res: ServerResponse, forks: NonNullable<WebServerDeps["messageFork"]>, session: RuntimeSession, action: "fork-from-message" | "fork-selection" | "fork-check", body: Record<string, unknown>) => {
    const { piSessionId, instanceId, branchId, entryId, forkToken, submissionId, text } = body;
    if (action === "fork-check") {
      if (!onlyKeys(body, ["piSessionId", "entryId", "submissionId"]) || typeof piSessionId !== "string" || typeof entryId !== "string"
        || !entryId || entryId.length > CURSOR_CHARS || !isForkUuid(submissionId)) throw new HttpError(400, "Invalid attempt");
      expectedPi(session, body);
      return json(res, 200, await forks.find(session.id, { piSessionId, entryId, submissionId }));
    }
    const selection = { branchId, entryId, forkToken } as ForkSelection;
    const keys = ["piSessionId", "instanceId", "branchId", "entryId", "forkToken", ...(action === "fork-from-message" ? ["submissionId", "text"] : [])];
    if (!onlyKeys(body, keys) || typeof piSessionId !== "string" || typeof instanceId !== "string" || !validForkSelection(selection)) throw new HttpError(400, "Invalid selection");
    if (action === "fork-from-message" && (!isForkUuid(submissionId) || !validForkText(text))) throw new HttpError(400, "Invalid edit");
    // Checking the prompt also serves an edit in place, which a session that cannot be forked allows.
    const refusal = action === "fork-from-message" && messageForkRefusal(deps.sessions(), session);
    if (refusal) throw new HttpError(409, refusal);
    const source = boundTarget(session, body);
    if (action === "fork-selection") {
      try { await forks.check(source, selection); }
      catch (error) {
        const message = error instanceof Error ? error.message : "Session interaction unavailable";
        // A read that failed is not a changed prompt: the page keeps the edit bound and may ask again.
        if (forkPromptChanged(message)) return json(res, 200, { status: "changed" });
        throw new HttpError(503, forkRefusal(message).error);
      }
      return json(res, 200, { status: "current" });
    }
    let result: HistoricalForkResult;
    try { result = await forks.create({ source, selection, submissionId: submissionId as string, text: text as string }); }
    catch { return json(res, 504, { status: "unknown" }); }
    if (result.status === "refused") return json(res, 409, { status: "refused", ...forkRefusal(result.reason) });
    // The page opens a fork only by its exact Pi conversation, so an unverified one is named without it.
    const found = await forks.find(session.id, { piSessionId, entryId: selection.entryId, submissionId: submissionId as string }).catch(() => undefined);
    json(res, 200, { status: result.status, forkId: result.forkId, ...(found?.status === "found" && found.forkId === result.forkId ? { forkPiSessionId: found.forkPiSessionId } : {}) });
  };

  /** Edit a message in place, or show another version. The bridge's own refusal is certain; anything else may have happened. */
  const messageEdit = async (res: ServerResponse, edits: NonNullable<WebServerDeps["messageEdit"]>, session: RuntimeSession, action: "edit-here" | "show-version", body: Record<string, unknown>) => {
    const { branchId, entryId, forkToken, text } = body;
    const version = { branchId, entryId };
    const editing = action === "edit-here";
    if (!onlyKeys(body, ["piSessionId", "instanceId", "branchId", "entryId", ...(editing ? ["forkToken", "text"] : [])])
      || !validVersion(version) || editing && !validForkSelection({ ...version, forkToken: forkToken as string })) throw new HttpError(400, "Invalid selection");
    if (editing && !validForkText(text)) throw new HttpError(400, "Invalid edit");
    const target = boundTarget(session, body);
    const result = await (editing ? edits.send(target, { ...version, forkToken: forkToken as string }, text as string) : edits.show(target, version.branchId, version.entryId))
      .catch((): MoveResult => ({ delivery: "unconfirmed" }));
    if (result.delivery === "refused") {
      const { reason } = result;
      return json(res, 409, { status: "refused", ...(reason === SESSION_CHANGED || forkPromptChanged(reason) || /^Session interaction /u.test(reason) ? forkRefusal(reason) : { error: boundedText(reason, 240)! }) });
    }
    if (editing) try { await deps.touch(session.id); } catch { /* the next refresh shows the true state */ }
    json(res, 200, { status: result.delivery });
  };

  /** A caption and its images to the displayed parent, under the reply route's guards, in one bridge request. */
  const imageReply = async (req: IncomingMessage, res: ServerResponse, sessionId: string) => {
    if (imageUploads >= IMAGE_UPLOADS) throw new HttpError(429, "Another image reply is uploading; try again");
    // Held until the reply settles, so no more than two payloads are in memory at once.
    imageUploads++;
    try {
      const body = await readBody(req, IMAGE_FRAME_CAP, IMAGE_BODY_TIMEOUT_MS);
      const session = findSession(sessionId);
      const target = boundTarget(session, body);
      const request = parseInteractionRequest({ ...target, version: 1, id: randomUUID(), kind: "send-images", text: body.text, images: body.images, delivery: body.delivery, branchId: body.branchId });
      // The page shows why: each reason is fixed text and never echoes the caption or image data.
      if (request?.kind !== "send-images") throw new HttpError(400, imageReplyError(body.text, body.images) ?? "Invalid image reply");
      let state: SessionInteractionState;
      try { state = await deps.loadState(target); }
      catch (error) { throw new HttpError(503, error instanceof Error ? error.message : "Session interaction unavailable"); }
      // A bridge from before images never offers them; one that does still checks the model at dispatch.
      if (!state.imageInput) throw new HttpError(409, IMAGES_UNAVAILABLE);
      return await write(res, () => deps.sendMessage(target, request.text, request.delivery, request.images, request.branchId), { after: () => deps.touch(session.id), accepted: sentMessage });
    } finally { imageUploads--; }
  };

  /** One opened tool call; a branch that moved on is a 409, as for an older page. */
  const openedTool = async (target: InteractionTarget, { branchId, call }: { branchId: string; call: string }) => {
    if (!deps.loadTool) throw new HttpError(404, "Not found");
    try { return await deps.loadTool(target, branchId, call); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Session interaction unavailable";
      throw new HttpError(BRANCH_GONE.test(message) ? 409 : 503, message);
    }
  };

  /** A drawing's document, or the one that tells the page why there is none. */
  const drawing = async (session: RuntimeSession, shown: Record<string, unknown>, branchId: string, call: string): Promise<string> => {
    if (!interactionTarget(session)) return drawingFailure("stopped");
    let target: InteractionTarget;
    try { target = boundTarget(session, shown); } catch { return drawingFailure("changed"); }
    try { return drawingDocument(await deps.loadDrawing!(target, branchId, call), inlineColors(deps.theme?.())); }
    catch (error) {
      const message = error instanceof Error ? error.message : "";
      return drawingFailure(BRANCH_GONE.test(message) ? "changed" : message === "Drawing unavailable" ? "gone" : "failed");
    }
  };

  /** An older page of the displayed branch. */
  const olderPage = async (target: InteractionTarget, cursor: { before: string; branchId: string }, forks = false) => {
    let page: ConversationRead;
    try { page = await deps.loadConversation(target, cursor); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Session interaction unavailable";
      // 409 only when the cursor left the session's branch: the page then drops its history and reloads.
      // A read that merely failed must leave the history the reader loaded.
      throw new HttpError(BRANCH_GONE.test(message) ? 409 : 503, message);
    }
    return conversationPage(page, forks);
  };

  /** The palette entry's reason, as the route's refusal: one list decides both. */
  const refuse = (session: RuntimeSession, name: string) => {
    const reason = registryActionRefusal(deps.sessions(), session, name);
    if (reason) throw new HttpError(409, reason);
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

  /**
   * Row, card, newest page and what the page can do: never shortcuts or workflow steps, nor any parent's action. A helper
   * whose bridge predates writing is `readOnly`. One that ended, or whose live read fails, shows the last answer it saved.
   * `saved` is the time of the answer the page holds.
   */
  const childView = async (parentId: string, childId: string, since?: string, saved?: number) => {
    const shown = inboxChild(deps.sessions(), parentId, childId, now());
    if (!shown) throw new HttpError(404, "Session not found");
    const { row, parent, session, card, details } = shown;
    const base = { parent, session: { ...session, parentId }, card, ...(details ? { details } : {}) };
    const over = row.status === "stopped";
    if (!over) try {
      const { piSessionId, instanceId } = await deps.identify!(childId);
      const identity = { piSessionId, instanceId };
      const target = { managedId: childId, ...identity };
      const [state, conversation] = await Promise.all([deps.loadState(target), deps.loadConversation(target, since === undefined ? undefined : { since })]);
      const task = row.task ?? wholeTask(conversation) ?? state.task;
      if (task && !row.task) {
        deps.keepHelperTask?.(childId, task);
        card.helper!.task = { text: task, whole: true };
      }
      const canInteract = state.takesWrites === true;
      return { ...base, session: { ...base.session, ...identity, canInteract }, identity, conversation: conversationPage(conversation),
        ...(canInteract ? { interaction: { ...wordsOf(state), ...interactionFacts(state) } } : { readOnly: true }) };
    } catch { /* its saved answer, when it has one */ }
    if (saved !== undefined && await helperResultTime(row) === saved) return { ...base, result: { at: saved, unchanged: true, ...(isFinalAnswer(row, saved) ? { final: true } : {}) } };
    const result = await readHelperResult(row);
    return { ...base, ...(result ? { result: { ...result, ...(isFinalAnswer(row, result.at) ? { final: true } : {}) } } : {}),
      ...(over ? (result ? {} : { unavailable: "No answer was saved" }) : { unavailable: "Conversation not available" }) };
  };

  /** A helper's task is its first prompt, when this page starts the conversation with it. */
  const wholeTask = (page: ConversationRead): string | undefined => {
    const first = "items" in page && page.before === undefined ? page.items.find((item) => item.role === "user") : undefined;
    return first && !first.truncated ? helperTask(first.text) : undefined;
  };

  /** What every page that can write needs: how a message goes, what waits, whether the model thinks, loaded skills and open questions. */
  const interactionFacts = (state: SessionInteractionState) => {
    const skills = (state.skills ?? []).map((skill) => ({
      name: skill.name.slice(0, SKILL_NAME_CHARS),
      ...(boundedText(skill.description, SKILL_DESCRIPTION_CHARS) ? { description: boundedText(skill.description, SKILL_DESCRIPTION_CHARS) } : {}),
    }));
    return {
      ...(state.queued ? { queued: state.queued } : {}),
      ...(state.thinking ? { thinking: true } : {}),
      canAnswer: state.answerChannel === "rpiv-events" && state.questionProtocol && !state.questionUnavailableReason,
      ...(state.answerChannel ? {} : { answerUnavailable: "Reload Pi in this session to answer from Hub" }),
      ...(state.questionUnavailableReason ? { answerUnavailable: state.questionUnavailableReason } : {}),
      messageDelivery: state.messageDelivery ?? "idle",
      ...(state.returned ? { returned: { ...state.returned, note: returnedText(state.returned) } } : {}),
      ...(skills.length ? { skills } : {}),
      pending: state.pending.map((request) => ({
        toolCallId: request.toolCallId,
        questions: request.params.questions.map((question) => {
          const { ask, conditions, context } = formatQuestionText(question.question);
          // The dashboard's option text: explicit Recommended markers become a flag, and a lone trailing catch-all shares the typed row.
          const options = question.options.map((option) => {
            const { label, description, recommended } = displayOption(option);
            return { ...option, label, description, ...(recommended ? { recommended: true } : {}) };
          });
          return { ...question, options, ask, conditions, context, ...(coLocateCatchAll(question) ? { catchAll: true } : {}) };
        }),
      })),
    };
  };

  /** Where a session with an empty conversation will work: its folders, a worktree's as its repository, and the first one's branch. */
  const startPlace = async (session: RuntimeSession) => {
    const branch = boundedText(await deps.checkedOutBranch?.(session.cwd), BRANCH_CHARS);
    return { folders: startFolders(session), ...(branch ? { branch } : {}) };
  };

  const detail = async (session: RuntimeSession, withConversation: boolean, since?: string) => {
    // The row and card come from the registry, so a stopped session or a failed bridge still shows them.
    const shown = inboxDetail(deps.sessions(), session.id, now(), deps.stallMinutes);
    if (!shown) throw new HttpError(404, "Session not found");
    const { session: row, card } = shown;
    // The dashboard's `i` facts; the heartbeat's age moves with the clock, so they live here and never in the snapshot.
    const details = shown.details ? { details: shown.details } : {};
    const target = interactionTarget(session);
    if (!target) return { session: row, card, ...details, unavailable: unavailableReason(session) };
    try {
      const [state, conversation] = await Promise.all([deps.loadState(target), withConversation ? deps.loadConversation(target, since === undefined ? undefined : { since }) : undefined]);
      const steps = workflowSkillSteps(session.workflow, state.skills ?? []);
      // Read apart from the conversation, which can come back unchanged when only this did.
      const canCheckFork = withConversation && deps.messageFork;
      const editHere = withConversation && deps.messageEdit && state.editHere;
      const forkRefused = canCheckFork && messageForkRefusal(deps.sessions(), session);
      return {
        session: row,
        card,
        ...details,
        ...(!withConversation && nothingSaid(state) ? { start: await startPlace(session) } : {}),
        interaction: {
          ...(withConversation ? {} : lastWordsOf(state)),
          ...(!withConversation && state.call ? { call: state.call } : {}),
          ...(!withConversation && state.eventAt !== undefined ? { eventAt: state.eventAt } : {}),
          ...interactionFacts(state),
          ...(state.imageInput ? { canSendImages: true } : {}),
          ...(canCheckFork ? (forkRefused ? { messageForkUnavailable: forkRefused } : { messageFork: true }) : {}),
          ...(editHere ? { editHere } : {}),
          ...(steps ? { steps } : {}),
          ...(advanceSkill(session, state) ? { nextSkill: advanceSkill(session, state) } : {}),
          ...(deps.runShortcut && deps.shortcuts?.length ? { shortcuts: deps.shortcuts.map((shortcut, index) => {
            const disabled = state.pending.length ? "Answer the pending question first" : state.shortcutDisabledReason;
            return { index, label: shortcut.label ?? shortcut.send, send: shortcut.send, ...(disabled ? { disabled } : {}) };
          }) } : {}),
        },
        ...(conversation ? { conversation: conversationPage(conversation, true) } : {}),
      };
    } catch (error) {
      return { session: row, card, ...details, unavailable: error instanceof Error ? error.message : "Session interaction unavailable" };
    }
  };

  const server = createServer((req, res) => {
    routes(req, res).catch((error: unknown) => {
      if (res.headersSent) { res.end(); return; }
      // A body that stopped arriving is not waited for: the connection closes after the answer.
      if (error instanceof HttpError && error.status === 408) res.setHeader("Connection", "close");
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
      for (const stream of streams) send(stream, frame);
    },
    async close() {
      clearInterval(ping);
      for (const stream of streams) (stream.zip ?? stream.res).end();
      streams.clear();
      await new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); });
    },
  };
}

/** What the preview shows of the last exchange; an older bridge sends no times, count or earlier message. */
function lastWordsOf({ lastPrompt, lastPromptAt, lastMessage, lastMessageAt, writing, turn, previousMessage, drawings }: SessionInteractionState): LastWords {
  return { lastPrompt, lastPromptAt, lastMessage, lastMessageAt, writing, turn, previousMessage, drawings };
}

/** A subagent's: its latest message, its time and how many it wrote, without its prompt, which is its parent's task. */
function wordsOf({ lastMessage, lastMessageAt, writing, turn }: SessionInteractionState): LastWords {
  return { lastMessage, lastMessageAt, writing, turn };
}

/** The dashboard's `>`: the next step's skill, only while Pi is idle with no question pending. */
function advanceSkill(session: RuntimeSession, state: SessionInteractionState): string | undefined {
  if (state.messageDelivery !== "idle" || state.pending.length) return undefined;
  return nextSkill(session.workflow, state.skills ?? []);
}

/**
 * Account quota for the band: each window's percent left. Nothing when no producer publishes usage. `withPace` adds the
 * dashboard's pace, which moves with the clock, so only the usage route asks for it, never the snapshot.
 */
function limitsOf(usage: UsageData | undefined, at: number, withPace = false) {
  if (!usage?.accounts.length) return {};
  return { limits: usage.accounts.map((account) => {
    const stale = accountStale(account, at);
    return {
      label: boundedText(account.label, 60) ?? account.id,
      stale,
      windows: account.windows.map((window) => {
        // As the dashboard's Limits: no pace for a stale reading or a window past its reset.
        const pace = withPace && !stale && !windowExpired(window, at) ? usagePace(window, at) : undefined;
        return {
          label: boundedText(window.label, 16) ?? window.id,
          left: Math.max(0, Math.min(100, Math.round(window.remainingPercent))),
          ...(window.resetAt === undefined ? {} : { resetAt: window.resetAt }),
          ...(pace ? { pace: pace.kind, ...(pace.runOutAt === undefined ? {} : { runOutAt: pace.runOutAt }) } : {}),
        };
      }),
    };
  }) };
}

const USAGE_BUCKETS = 30;
const USAGE_ROWS = 12;

/**
 * The dashboard's `u` numbers for one period, from `aggregateUsage` over the snapshots the controller holds: totals,
 * buckets, models, projects and limits, bounded. No usage data, no fields.
 */
function usageView(usage: UsageData | undefined, period: UsagePeriod, at: number) {
  if (!usage || (!usage.accounts.length && !usage.histories.length)) return {};
  const base = { period, producers: usage.producers.slice(0, 4).map((name) => boundedText(name, 60) ?? ""), ...(usage.updatedAt === undefined ? {} : { updatedAt: usage.updatedAt }), ...limitsOf(usage, at, true) };
  if (!usage.histories.length) return base;
  const models = aggregateUsage(usage, period, "cost", "models", at);
  const name = (value: string) => boundedText(value, 60) ?? "";
  return {
    ...base,
    total: { cost: models.total.estimated, tokens: models.total.tokens, ...(models.total.savings === undefined ? {} : { savings: models.total.savings }) },
    // The aggregation's own hourly, daily or weekly buckets, merged down to a strip the page can draw.
    buckets: mergeUsageBuckets(models.buckets, USAGE_BUCKETS).map((bucket) => ({ key: bucket.key, ...(bucket.endKey ? { endKey: bucket.endKey } : {}), cost: bucket.total })),
    models: models.breakdown.slice(0, USAGE_ROWS).map((row) => ({
      name: name(row.name), messages: row.messages, input: row.input, output: row.output, cache: row.cacheRead + row.cacheWrite, cost: row.unpriced ? null : row.estimated,
    })),
    // The snapshots carry projects by day only, so 24 hours has none.
    ...(period === "24h" ? { projectsUnavailable: true } : { projects: aggregateUsage(usage, period, "cost", "projects", at).breakdown.slice(0, USAGE_ROWS).map((row) => ({
      // The last folder only, for either separator: a project path never leaves the server.
      name: name(row.name.split(/[\\/]/u).filter(Boolean).at(-1) ?? "—"), sessions: row.sessions, tokens: row.tokens, cost: row.unpriced ? null : row.estimated,
    })) }),
  };
}

const baseHeaders = {
  // frame-ancestors: another page must not frame the inbox and steer taps onto its buttons.
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** One nonblank line of at most `limit` characters, trimmed; otherwise a 400 with `message`. */
function oneLine(value: unknown, limit: number, message: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || /[\r\n]/u.test(text) || [...text].length > limit) throw new HttpError(400, message);
  return text;
}

/** A session read, compressed when long: the page asks every 1.5 seconds, and a message being written comes whole each time. */
async function sendRead(req: IncomingMessage, res: ServerResponse, value: unknown): Promise<void> {
  const body = JSON.stringify(value);
  if (body.length < 2_048 || !accepts(req, "gzip")) { json(res, 200, value); return; }
  const sent = await gzipAsync(body);
  res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
  res.end(sent);
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

/** The media type alone, lowercase. */
const contentType = (req: IncomingMessage) => (req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();

async function readBody(req: IncomingMessage, cap = WEB_BODY_CAP, timeoutMs?: number): Promise<Record<string, unknown>> {
  if (Number(req.headers["content-length"]) > cap) throw new HttpError(413, "Request too large");
  const chunks: Buffer[] = [];
  let size = 0;
  const read = (async () => {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > cap) throw new HttpError(413, "Request too large");
      chunks.push(chunk);
    }
  })();
  let timer: NodeJS.Timeout | undefined;
  if (timeoutMs !== undefined) {
    // The 408 answers while the body still hangs; the server's error path then closes the connection.
    read.catch(() => {});
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new HttpError(408, "Request timed out")), timeoutMs); });
    try { await Promise.race([read, timeout]); } finally { clearTimeout(timer); }
  } else await read;
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks, size).toString("utf8")); } catch { throw new HttpError(400, "Invalid JSON"); }
  if (!isObject(value)) throw new HttpError(400, "Invalid JSON");
  return value;
}
