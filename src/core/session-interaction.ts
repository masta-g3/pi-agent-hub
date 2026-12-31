import { DRAWING_BYTES, drawingLink } from "./drawing.js";
import { validNotice } from "./turn.js";
import { createConnection } from "node:net";
import { isAbsolute, join } from "node:path";
import { isObject, nonnegativeFinite } from "./atomic-json.js";
import { sessionsStateDir } from "./paths.js";
import { CONVERSATION_ROLES, ITEM_BYTES, LAST_DRAWINGS_MAX, conversationToken, validForkText, validToolCall, PICTURE_BYTES_MAX, TOOL_LINES_MAX, TOOL_PATH_CHARS, TOOL_SECTIONS_MAX, TOOL_TEXT_BYTES, type ConversationRead, type LastWords, type Picture, type ToolDetail } from "./conversation.js";
import { ACTION_DETAIL_MAX, ACTION_TOOL_MAX, CALL_TEXT_CHARS } from "./tool-action.js";
import { HELPER_TASK_CHARS, PROMPT_LABEL_CHARS, QUEUED_MAX, type QueuedMessages } from "./prompt.js";
import { CAPTION_BYTES_MAX, IMAGE_BYTES_MAX, IMAGE_COUNT_MAX, IMAGE_MIME_TYPES, IMAGE_PIXELS_MAX, IMAGE_TOTAL_BYTES_MAX, IMAGE_REPLY_TYPE, imageDimensions, type ImageMimeType } from "./image-header.js";
import { LAST_MESSAGE_CHARS } from "./earlier.js";

export { LAST_MESSAGE_CHARS, CAPTION_BYTES_MAX, IMAGE_BYTES_MAX, IMAGE_COUNT_MAX, IMAGE_MIME_TYPES, IMAGE_PIXELS_MAX, IMAGE_TOTAL_BYTES_MAX, IMAGE_REPLY_TYPE, imageDimensions, type ImageMimeType };

export const INTERACTION_BYTE_CAP = 256 * 1024;
export const OPTION_PREVIEW_BYTE_CAP = 8 * 1024;
export const INTERACTION_TIMEOUT_MS = 5_000;
export const DELIVERY_UNCONFIRMED = "Delivery not confirmed; check Pi before retrying";
export interface InteractionTarget { managedId: string; piSessionId: string; instanceId: string }
export interface PendingQuestion {
  toolCallId: string;
  params: { questions: { question: string; header: string; options: { label: string; description: string; preview?: string; hasPreview?: boolean }[]; multiSelect?: boolean }[] };
}
export const ANSWER_NOTES_LIMIT = 8192;
export type AnswerInput = ({ questionIndex: number; kind: "option"; optionIndex: number }
  | { questionIndex: number; kind: "custom"; text: string }
  | { questionIndex: number; kind: "multi"; optionIndices: number[] }) & { notes?: string };
/** Pi's own command a reply runs, which the bridge performs while Pi is idle. */
export const piCommand = (text: string) => /^\/(compact|reload)(?:\s|$)/u.exec(text.trim())?.[1] as "compact" | "reload" | undefined;
export type MessageDelivery = "send" | "steer" | "followUp";
const DELIVERIES: readonly unknown[] = ["send", "steer", "followUp"];
export interface ReplyImage { mimeType: ImageMimeType; data: string }
/** The serialised image reply, base64 and envelope included: the web body and the bridge frame. */
export const IMAGE_FRAME_CAP = 6 * 1024 * 1024;
/** How an image frame starts, so the bridge admits a larger buffer only for one. */
export const IMAGE_FRAME_PREFIX = '{"kind":"send-images",';
export const IMAGES_UNAVAILABLE = "Images unavailable: reload Pi or switch to a model that accepts images";
const IMAGE_BASE64_MAX = Math.ceil(IMAGE_BYTES_MAX / 3) * 4;


/** Why a text cannot go with images, or undefined. */
export function captionError(text: unknown): string | undefined {
  if (typeof text !== "string" || !text.trim()) return "Add a caption to send images";
  if (Buffer.byteLength(text) > CAPTION_BYTES_MAX) return "Caption longer than 64 KiB";
  if (/^\s*\//u.test(text)) return "Images cannot go with a slash command";
  return undefined;
}

/**
 * Why a caption and images cannot be sent, or undefined when they can. Both the web and the bridge check: neither trusts
 * the page's own decoding. Only the header is read; Pi still decodes the image.
 */
export function imageReplyError(text: unknown, images: unknown): string | undefined {
  const caption = captionError(text);
  if (caption) return caption;
  if (!Array.isArray(images) || images.length < 1 || images.length > IMAGE_COUNT_MAX) return "Attach one to four images";
  let total = 0;
  for (const image of images) {
    if (!isObject(image) || Object.keys(image).length !== 2 || typeof image.data !== "string" || typeof image.mimeType !== "string") return "Invalid image";
    if (!(IMAGE_MIME_TYPES as readonly string[]).includes(image.mimeType)) return "Only PNG, JPEG and WebP images";
    if (image.data.length > IMAGE_BASE64_MAX) return "Image larger than 1 MiB";
    const bytes = Buffer.from(image.data, "base64");
    if (!image.data || bytes.toString("base64") !== image.data) return "Image data is not valid base64";
    if (bytes.length > IMAGE_BYTES_MAX) return "Image larger than 1 MiB";
    total += bytes.length;
    if (total > IMAGE_TOTAL_BYTES_MAX) return "Images larger than 4 MiB together";
    const dimensions = imageDimensions(bytes, image.mimeType as ImageMimeType);
    if (!dimensions) return "Image is incomplete or not the type it claims";
    if (dimensions.width * dimensions.height > IMAGE_PIXELS_MAX) return "Image larger than 16 megapixels";
  }
}
export const SKILL_LIST_MAX = 48;
export const SKILL_DESCRIPTION_CHARS = 160;
export interface SessionSkill { name: string; description?: string }
export interface SessionInteractionState extends LastWords { answerChannel?: "rpiv-events"; questionProtocol: boolean; pending: PendingQuestion[]; questionUnavailableReason?: string; shortcutDisabledReason?: string; messageDelivery?: "idle" | "busy";
  /** The bridge takes `send-images` and the current model accepts image input. An older bridge never sets it. */
  imageInput?: true;
  /**
   * Messages waiting in Pi's queue, typed in Pi or sent from Hub, bounded to one line each (`queuedLabel()`); empty when
   * none wait. Live only: never in a heartbeat or file. An older bridge never sends it.
   */
  queued?: QueuedMessages;
  /**
   * The running tool call's arguments as text (`callText()`), for the reader who opens it; `at` is its start, which ties
   * it to the heartbeat's call. Live only, never output. A subagent's bridge and an older one never send it.
   */
  call?: { at: number; text: string };
  /**
   * The model is in a thinking block now: only the fact, never the thought. Only for a read that asked for live facts;
   * an older bridge never sends it, and an older Hub ignores it.
   */
  thinking?: true;
  /** When something last happened in the session (`SessionActivity.eventAt`), fresher than its heartbeat. An older bridge never sends it. */
  eventAt?: number;
  /** Only a helper's bridge sends it: its whole task (`helperTask()`). Older bridges never do. */
  task?: string;
  /** Only a helper's bridge sends it: its page can write to it. An older one is read only and never does. */
  takesWrites?: true;
  /** This bridge can edit a prompt in place and switch its versions; `unavailable` says why not now. An older bridge never sends it. */
  editHere?: { unavailable?: string };
  /** What the last Stop left in Pi's editor, so a reloaded or second page offers it too. */
  returned?: ReturnedOffer;
  /** Skills loaded in this Pi session that `/skill:<name>` runs; reply completion and workflow chips use them. */
  skills?: SessionSkill[] }
/** Models the session can switch to; the list `models` returns, read when the page opens its panel. */
export const MODEL_LIST_MAX = 500;
/** Room the reply keeps beside its models, for the envelope and the current model. */
const MODEL_REPLY_ROOM = 4096;
/** Provider and model ids are sent whole; a longer one is left out of the list rather than cut. */
export const MODEL_ID_CHARS = 128;
const MODEL_NAME_CHARS = 80;
/** Pi's thinking levels, lowest first. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevelName = (typeof THINKING_LEVELS)[number];
/** The fields of Pi's `Model` that decide what it offers. */
export interface PiModelInfo { provider: string; id: string; name?: string; reasoning?: boolean; thinkingLevelMap?: Partial<Record<string, string | null>>; input?: readonly string[] }
export interface SessionModelEntry { provider: string; id: string; name?: string; levels: ThinkingLevelName[] }
export interface SessionModels { current?: { provider: string; id: string }; thinking?: string; models: SessionModelEntry[];
  /** How many models the bounds left out; absent when the list is whole. */
  more?: number }
/**
 * The levels a model supports, used both to show and to validate a choice. Mirrors Pi's `getSupportedThinkingLevels`:
 * a model without reasoning has only `off`, a `null` mapping removes a level, and `xhigh` and `max` need a mapping.
 */
export function thinkingLevels(model: PiModelInfo): ThinkingLevelName[] {
  if (!model.reasoning) return ["off"];
  return THINKING_LEVELS.filter((level) => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    return level === "xhigh" || level === "max" ? mapped !== undefined : true;
  });
}
const modelId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MODEL_ID_CHARS;
/** The bounded `models` reply: at most `MODEL_LIST_MAX` entries that fit one frame, the current model always among them, and how many were left out. */
export function sessionModels(current: PiModelInfo | undefined, thinking: string | undefined, available: readonly PiModelInfo[]): SessionModels {
  const fits = (model: PiModelInfo) => modelId(model.provider) && modelId(model.id);
  const same = (a: PiModelInfo, b: PiModelInfo) => a.provider === b.provider && a.id === b.id;
  const listed = available.filter(fits).filter((model, index, all) => all.findIndex((other) => same(other, model)) === index);
  const entry = (model: PiModelInfo): SessionModelEntry => {
    const name = model.name?.replace(/\s+/g, " ").trim();
    return { provider: model.provider, id: model.id, ...(name && name !== model.id ? { name: [...name].slice(0, MODEL_NAME_CHARS).join("") } : {}), levels: thinkingLevels(model) };
  };
  const size = (model: SessionModelEntry) => Buffer.byteLength(JSON.stringify(model)) + 1;
  if (current && fits(current) && !listed.some((model) => same(model, current))) listed.push(current);
  // The current model's place is kept first, so the bounds never drop it.
  const own = listed.find((model) => current && same(model, current));
  let slots = MODEL_LIST_MAX - (own ? 1 : 0);
  let budget = INTERACTION_BYTE_CAP - MODEL_REPLY_ROOM - (own ? size(entry(own)) : 0);
  const models: SessionModelEntry[] = [];
  for (const model of listed) {
    const next = entry(model);
    if (model !== own) {
      // Once one is left out, so are all after it: the list is a prefix of Pi's order.
      if (slots <= 0 || size(next) > budget) { slots = 0; continue; }
      slots -= 1;
      budget -= size(next);
    }
    models.push(next);
  }
  return {
    ...(current && fits(current) ? { current: { provider: current.provider, id: current.id } } : {}),
    ...(thinking && (THINKING_LEVELS as readonly string[]).includes(thinking) ? { thinking } : {}),
    models,
    ...(models.length < listed.length ? { more: listed.length - models.length } : {}),
  };
}
export function answerUnavailableReason(state?: SessionInteractionState): string | undefined {
  if (!state) return "Question availability not confirmed";
  if (!state.answerChannel) return "Reload Pi in this session to answer from Hub";
  return state.questionUnavailableReason ?? (!state.questionProtocol || !state.pending.length ? "Direct answering unavailable" : undefined);
}
export interface ForkSelection { branchId: string; entryId: string; forkToken: string }
export const FORK_PREPARATION_MS = 15_000;
export const FORK_VERSION_ERROR = "Editing earlier prompts requires Pi 1.11.0 or newer";
/** The bridge's and the engine's words for a prompt that is no longer the one shown: this selection can never be sent. */
export const forkPromptChanged = (reason: string) => /^(?:Conversation branch changed|The selected prompt changed|Fork (?:source|history) changed)$/u.test(reason);
/** What became of a move. `refused` is certain: nothing was sent. After `unconfirmed` the edit may have been. */
export type MoveResult = { delivery: "accepted" | "unconfirmed" } | { delivery: "refused"; reason: string };
export type ForkDelivery = "accepted" | "saved-not-sent" | "unconfirmed" | "unsupported";
export interface ForkPreparation { handle: string; file: string; piSessionId: string; device: string; inode: string; boundary: string }
export const isForkUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export type InteractionRequest = InteractionTarget & { version: 1; id: string } & (
  /**
   * `since` is the token of the newest page the reader holds; it is never sent with an older-page cursor. `tools` asks
   * for tool lines (name, one short argument and small facts); an extension that predates it ignores it and answers notes only.
   * `live` asks for the text so far of the message being written, and for `thinking` in a `state`: a Hub from before it refuses an answer that carries it.
   */
  { kind: "state"; live?: true } | { kind: "read"; before?: string; branchId?: string; limit?: number; since?: string; tools?: true; live?: true }
  /** One picture of a user message on the live branch; only its answer may use the image frame. */
  | { kind: "picture"; entryId: string; index: number }
  /** One tool call of the branch the reader shows, with its output, by the place its tool line names. */
  | { kind: "tool"; branchId: string; call: string }
  /** The exact HTML or SVG of one drawing on that branch: what its call was given, never a tool's output. */
  | { kind: "widget"; branchId: string; call: string }
  | ({ kind: "check-fork" } & ForkSelection)
  | ({ kind: "prepare-fork"; submissionId: string; childId: string } & ForkSelection)
  | { kind: "publish-fork"; handle: string }
  /** Continue this conversation from before a prompt with its edited text; what followed stays as another version. */
  | ({ kind: "edit-here"; text: string } & ForkSelection)
  /** Show a version `PromptVersions` names; the next message continues it. */
  | { kind: "show-version"; branchId: string; entryId: string }
  | { kind: "deliver-fork"; token: string; text: string }
  | { kind: "submit-answer"; toolCallId: string; answers: AnswerInput[] }
  | { kind: "run-shortcut"; key: string; expectedSend: string }
  /** `branchId`: the branch the reader wrote it under; absent, the message goes to whichever is live. */
  | { kind: "send-message"; text: string; delivery: MessageDelivery; branchId?: string }
  /** A literal caption and its images, dispatched to Pi together; never expanded as a command or template. */
  | { kind: "send-images"; text: string; images: ReplyImage[]; delivery: MessageDelivery; branchId?: string }
  | { kind: "stop" }
  /**
   * Move the messages a Stop put into Pi's editor to the caller, by that Stop's token. `claim` is the caller's own id:
   * the first claim gets the text, and only that claim can ask again after a lost answer.
   */
  | { kind: "take-back"; token: string; claim: string }
  /** The whole text of a message Hub still holds (`src/extension/held-messages.ts`). */
  | { kind: "read-queued"; message: string }
  /** Change one held message; a change that comes after Pi took it fails and changes nothing. */
  | { kind: "change-queued"; message: string } & QueuedChange
  | { kind: "models" }
  /** Switch model, then thinking level. `model` is the model id: the envelope's `id` is the request id. */
  | { kind: "set-model"; provider: string; model: string; thinking?: ThinkingLevelName })
  /**
   * The bridge's own identity, for a caller that knows only the managed id: a subagent's heartbeat names no bridge.
   * It returns the identity and nothing else, and performs no action.
   */
  | { version: 1; id: string; managedId: string; kind: "identify" };
/**
 * What a Stop left behind: Pi moved its queued messages into its own editor. `text` is those messages as Pi joined
 * them, absent when they cannot be told apart from the draft there or are too long; `images` counts pictures sent
 * through this bridge that Pi dropped.
 */
export interface ReturnedMessages { token: string; text?: string; images?: number }
/** The receipt for a Stop that left messages behind, on the dashboard and the web. */
export const returnedText = ({ images }: { images?: number }): string => `Stopped · Queued messages were not sent; Pi put them back in its own editor${images ? ` · ${images} ${images === 1 ? "picture was" : "pictures were"} dropped` : ""}`;
/** The same as the bridge reports it to every reader, without the text, while Pi's editor still holds exactly that. */
export interface ReturnedOffer { token: string; movable?: true; images?: number }
export const RETURNED_UNKNOWN = "These messages are no longer known; check Pi's editor";
export const RETURNED_CHANGED = "Pi's editor changed; the messages stay there";
export const RETURNED_MOVED = "Already moved to another reply box";
/** The bridge's own refusals of a `take-back`: this claim holds nothing. Any other failure leaves that open. */
export const claimRefused = (reason: string): boolean => [RETURNED_UNKNOWN, RETURNED_CHANGED, RETURNED_MOVED].includes(reason);
/** Why a waiting message can no longer be changed; `heldRefused()` tells these from any other failure. */
export const HELD_GONE = "Already sent to the agent";
export const HELD_DELETED = "This message was deleted";
export const HELD_RETURNED = "Not sent \u00b7 Pi put it in its own editor";
export const HELD_UNKNOWN = "This message no longer waits in Hub";
export const HELD_IDLE = "The agent already finished";
export const heldRefused = (reason: string): boolean => [HELD_GONE, HELD_DELETED, HELD_RETURNED, HELD_UNKNOWN, HELD_IDLE].includes(reason);
/** `restore` undoes a deletion. */
export type QueuedChange = { change: "edit"; text: string } | { change: "move"; delivery: "steer" | "followUp" } | { change: "delete" } | { change: "restore" };
/** `text`: the whole text of a message just deleted, for the reader who takes it back too late. */
export interface QueuedChanged { accepted: true; text?: string }
/** `message`: the id of a message Hub holds, so its sender can change it. */
export interface MessageSent { accepted: true; message?: string }
export interface TakenBack { accepted: true; text: string }
export interface StopResult { accepted: true; returned?: ReturnedMessages }
export const RETURNED_BYTES_MAX = 64 * 1024;
export interface InteractionIdentity { piSessionId: string; instanceId: string }
export type InteractionResult = { delivery: ForkDelivery } | MoveResult | ForkPreparation | SessionInteractionState | ConversationRead | Picture | ToolDetail | { markup: string } | SessionModels | InteractionIdentity | StopResult | TakenBack | QueuedChanged | MessageSent | { text: string } | { accepted: true };
export type InteractionResponse = Partial<InteractionTarget> & { managedId: string; version: 1; id: string } & ({ ok: true; result: InteractionResult } | { ok: false; error: string });
const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
/**
 * Connects once and closes: `refused` is a socket nobody listens on, the only kind safe to remove.
 * A successful connect is `answered`, no answer within `timeoutMs` is `timeout`; other errors reject.
 */
export function probeSocket(path: string, timeoutMs = 250): Promise<"refused" | "answered" | "timeout"> {
  return new Promise((resolve, reject) => {
    const probe = createConnection(path);
    const timer = setTimeout(() => { probe.destroy(); resolve("timeout"); }, timeoutMs);
    probe.on("connect", () => { clearTimeout(timer); probe.destroy(); resolve("answered"); });
    probe.on("error", (error: NodeJS.ErrnoException) => { clearTimeout(timer); probe.destroy(); if (error.code === "ECONNREFUSED") resolve("refused"); else reject(error); });
  });
}
export function interactionSocketPath(managedId: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!identifier(managedId)) throw new Error("Invalid managed session identity");
  const path = join(sessionsStateDir(env), "interactions", `${managedId}.sock`);
  if (Buffer.byteLength(path) > 103 || process.platform === "win32") throw new Error("Interaction Unix socket path is unsupported or too long");
  return path;
}
/** Requests that change the session: sent once, and a lost response is reported as unconfirmed. */
export const isWriteRequest = (request: InteractionRequest): boolean => !READ_KINDS.has(request.kind);
const READ_KINDS = new Set<InteractionRequest["kind"]>(["read-queued", "state", "read", "picture", "tool", "widget", "models", "identify", "check-fork"]);
/** JSON can double a text of quotes or line breaks: an opened call's two texts and their envelope still fit. */
const TOOL_FRAME_CAP = 2 * TOOL_SECTIONS_MAX * TOOL_TEXT_BYTES + 16 * 1024;
/** JSON writes a control character in six bytes. */
const WIDGET_FRAME_CAP = 6 * DRAWING_BYTES + 16 * 1024;
/** The largest answer to a request: only a picture's, an opened tool call's and a drawing's may pass the ordinary cap. */
export const responseCap = (request: InteractionRequest): number => request.kind === "picture" ? IMAGE_FRAME_CAP : request.kind === "tool" ? TOOL_FRAME_CAP : request.kind === "widget" ? WIDGET_FRAME_CAP
  // Such a text came in a frame of its own.
  : request.kind === "read-queued" || request.kind === "change-queued" ? INTERACTION_BYTE_CAP + 1024 : INTERACTION_BYTE_CAP;
export const validPictureRef = (entryId: unknown, index: unknown): boolean => identifier(entryId) && Number.isInteger(index) && Number(index) >= 0;
const digest = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const validVersion = (value: { branchId?: unknown; entryId?: unknown }): value is { branchId: string; entryId: string } => identifier(value.branchId) && identifier(value.entryId);
export const validForkSelection = (value: Partial<ForkSelection>) => digest(value.forkToken) && validVersion(value);
export function sameInteractionTarget(a?: Partial<InteractionTarget>, b?: Partial<InteractionTarget>): boolean {
  return a?.managedId === b?.managedId && a?.piSessionId === b?.piSessionId && a?.instanceId === b?.instanceId;
}
export function parseInteractionRequest(value: unknown): InteractionRequest | undefined {
  if (!isObject(value) || value.version !== 1 || !identifier(value.id) || !identifier(value.managedId)) return;
  if (value.kind === "identify") return value.piSessionId === undefined && value.instanceId === undefined ? { version: 1, id: value.id, managedId: value.managedId, kind: "identify" } : undefined;
  if (!identifier(value.piSessionId) || !identifier(value.instanceId)) return;
  const text = (v: unknown) => typeof v === "string";
  if (value.kind === "state" && optionalTrue(value.live) || value.kind === "stop" || value.kind === "models"
    || value.kind === "picture" && validPictureRef(value.entryId, value.index)
    || (value.kind === "tool" || value.kind === "widget") && identifier(value.branchId) && validToolCall(value.call)
    || value.kind === "check-fork" && validForkSelection(value)
    || value.kind === "prepare-fork" && validForkSelection(value) && isForkUuid(value.submissionId) && isForkUuid(value.childId)
    || value.kind === "read-queued" && isForkUuid(value.message)
    || value.kind === "change-queued" && isForkUuid(value.message) && (value.change === "delete" || value.change === "restore"
      || value.change === "edit" && typeof value.text === "string" && Boolean(value.text.trim()) || value.change === "move" && (value.delivery === "steer" || value.delivery === "followUp"))
    || value.kind === "take-back" && isForkUuid(value.token) && isForkUuid(value.claim)
    || value.kind === "publish-fork" && isForkUuid(value.handle)
    || value.kind === "edit-here" && validForkSelection(value) && typeof value.text === "string"
    || value.kind === "show-version" && validVersion(value)
    || value.kind === "deliver-fork" && isForkUuid(value.token) && validForkText(value.text) && value.images === undefined
    || value.kind === "set-model" && modelId(value.provider) && modelId(value.model) && (value.thinking === undefined || (THINKING_LEVELS as readonly unknown[]).includes(value.thinking))
    || value.kind === "read" && (value.before === undefined || text(value.before)) && (value.branchId === undefined || text(value.branchId)) && (value.limit === undefined || Number.isInteger(value.limit) && Number(value.limit) > 0 && Number(value.limit) <= 20)
      && (value.since === undefined || text(value.since) && value.before === undefined) && (value.tools === undefined || value.tools === true) && optionalTrue(value.live)
    || value.kind === "send-message" && typeof value.text === "string" && Boolean(value.text.trim()) && DELIVERIES.includes(value.delivery) && value.images === undefined && (value.branchId === undefined || identifier(value.branchId))
    || value.kind === "send-images" && DELIVERIES.includes(value.delivery) && imageReplyError(value.text, value.images) === undefined && (value.branchId === undefined || identifier(value.branchId))
    || value.kind === "run-shortcut" && text(value.key) && text(value.expectedSend)
    || value.kind === "submit-answer" && text(value.toolCallId) && Array.isArray(value.answers) && value.answers.length <= 4 && value.answers.every(isAnswerInput)) return value as unknown as InteractionRequest;
}
function isAnswerInput(value: unknown): boolean {
  if (!isObject(value) || (value.notes !== undefined && (typeof value.notes !== "string" || value.notes.length > ANSWER_NOTES_LIMIT)) || !Number.isInteger(value.questionIndex) || Number(value.questionIndex) < 0 || Number(value.questionIndex) > 3) return false;
  return value.kind === "custom" && typeof value.text === "string" && Boolean(value.text.trim())
    || value.kind === "option" && Number.isInteger(value.optionIndex) && Number(value.optionIndex) >= 0
    || value.kind === "multi" && Array.isArray(value.optionIndices) && value.optionIndices.every((i) => Number.isInteger(i) && i >= 0);
}
export function parsePendingQuestions(value: unknown): PendingQuestion[] | undefined {
  if (!Array.isArray(value) || !value.every((p) => isObject(p) && typeof p.toolCallId === "string" && p.toolCallId.length > 0 && isObject(p.params)
    && Array.isArray(p.params.questions) && p.params.questions.length >= 1 && p.params.questions.length <= 4
    && p.params.questions.every((q: unknown) => isObject(q) && typeof q.question === "string" && typeof q.header === "string"
      && (q.multiSelect === undefined || typeof q.multiSelect === "boolean") && Array.isArray(q.options)
      && q.options.length >= 2 && q.options.length <= 4 && q.options.every((o: unknown) => isObject(o) && typeof o.label === "string" && typeof o.description === "string" && (o.hasPreview === undefined || typeof o.hasPreview === "boolean") && (o.preview === undefined || typeof o.preview === "string" && Buffer.byteLength(JSON.stringify(o.preview)) <= OPTION_PREVIEW_BYTE_CAP))))) return;
  return (value as PendingQuestion[]).map(p => ({ toolCallId: p.toolCallId, params: { questions: p.params.questions.map(q => ({
    question: q.question, header: q.header, ...(q.multiSelect === undefined ? {} : { multiSelect: q.multiSelect }),
    options: q.options.map(o => ({ label: o.label, description: o.description, ...(o.hasPreview === undefined ? {} : { hasPreview: o.hasPreview }), ...(o.preview === undefined ? {} : { preview: o.preview }) })),
  })) } }));
}
export function requestSessionInteraction(request: InteractionRequest, env: NodeJS.ProcessEnv = process.env, timeoutMs = INTERACTION_TIMEOUT_MS): Promise<InteractionResult> {
  const path = interactionSocketPath(request.managedId, env);
  const images = request.kind === "send-images";
  // An image frame leads with its kind, so the bridge can admit it before the whole frame arrives.
  const { kind, ...rest } = request;
  const frame = JSON.stringify(images ? { kind, ...rest } : request) + "\n";
  if (Buffer.byteLength(frame) > (images ? IMAGE_FRAME_CAP : INTERACTION_BYTE_CAP)) return Promise.reject(new Error("Interaction request too large"));
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const write = isWriteRequest(request);
    let dispatched = false;
    const finish = (error?: Error, result?: InteractionResult) => {
      if (settled) return;
      settled = true; clearTimeout(timer); socket.destroy();
      if (kind === "deliver-fork" && !dispatched) return resolve({ delivery: "saved-not-sent" });
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction timed out")), timeoutMs);
    socket.on("connect", () => { dispatched = true; socket.write(frame); });
    socket.on("error", () => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction unavailable")));
    socket.on("close", () => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction closed")));
    socket.on("data", (chunk: Buffer) => {
      const newline = chunk.indexOf(10);
      size += chunk.length;
      if (size > responseCap(request)) return finish(new Error("Interaction response too large"));
      chunks.push(newline < 0 ? chunk : chunk.subarray(0, newline));
      if (newline < 0) return;
      try {
        const response: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!isObject(response) || response.version !== 1 || response.id !== request.id || (request.kind === "identify" ? response.managedId !== request.managedId : !sameInteractionTarget(response as Partial<InteractionTarget>, request))) throw new Error("Session interaction identity mismatch");
        if (response.ok === false && typeof response.error === "string") return finish(new Error(response.error.slice(0, 500)));
        if (response.ok !== true || !validResult(request, response.result)) throw new Error("Invalid interaction response");
        finish(undefined, response.result as unknown as InteractionResult);
      } catch (error) { finish(error instanceof Error ? error : new Error("Invalid interaction response")); }
    });
  });
}

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
function isSessionSkill(value: unknown): value is SessionSkill {
  return isObject(value) && typeof value.name === "string" && SKILL_NAME.test(value.name)
    && (value.description === undefined || typeof value.description === "string" && [...value.description].length <= SKILL_DESCRIPTION_CHARS);
}

function isToolLine(value: unknown): boolean {
  return isObject(value) && typeof value.tool === "string" && Boolean(value.tool) && [...value.tool].length <= ACTION_TOOL_MAX
    && (value.detail === undefined || typeof value.detail === "string" && [...value.detail].length <= ACTION_DETAIL_MAX)
    && (value.call === undefined || validToolCall(value.call)) && optionalTrue(value.pending) && optionalTrue(value.failed) && optionalTrue(value.widget)
    && [value.at, value.ms, value.added, value.removed].every((count) => count === undefined || nonnegativeFinite(count));
}
const toolText = (value: unknown) => typeof value === "string" && Buffer.byteLength(value) <= TOOL_TEXT_BYTES;
const isToolSection = (value: unknown): boolean => isObject(value) && typeof value.label === "string" && value.label.length <= 80 && Number.isInteger(value.lines)
  && toolText(value.text) && (value.tail === undefined || toolText(value.tail)) && (value.diff === undefined || value.diff === "numbered" || value.diff === "plain")
  && (value.skipped === undefined || isObject(value.skipped) && Number.isInteger(value.skipped.lines) && Number.isInteger(value.skipped.bytes));
const isToolDetail = (value: Record<string, unknown>): boolean => optionalTrue(value.pending)
  && (value.link === undefined || drawingLink(value) !== undefined)
  && (value.path === undefined || typeof value.path === "string" && value.path.length <= TOOL_PATH_CHARS)
  && Array.isArray(value.sections) && value.sections.length <= TOOL_SECTIONS_MAX && value.sections.every(isToolSection)
  && (value.pictures === undefined || Array.isArray(value.pictures) && value.pictures.length <= TOOL_LINES_MAX && value.pictures.every((picture) => isObject(picture) && Number.isFinite(picture.bytes)));

const optionalText = (value: unknown) => value === undefined || typeof value === "string";
const optionalTrue = (value: unknown) => value === undefined || value === true;
const isExchange = (value: unknown): boolean => isObject(value) && optionalText(value.note) && optionalTrue(value.cancelled)
  && Array.isArray(value.questions) && value.questions.length >= 1 && value.questions.length <= 4
  && value.questions.every((q: unknown) => isObject(q) && typeof q.question === "string" && optionalText(q.typed) && optionalText(q.note) && optionalTrue(q.unanswered)
    && Array.isArray(q.options) && q.options.length <= 4 && q.options.every((o: unknown) => isObject(o) && typeof o.label === "string" && optionalText(o.description) && optionalTrue(o.chosen) && optionalTrue(o.recommended)));
const isPictureRef = (value: unknown): boolean => isObject(value) && validPictureRef("entry", value.index) && Number.isFinite(value.bytes)
  && (value.type === undefined || (IMAGE_MIME_TYPES as readonly unknown[]).includes(value.type) && Number(value.width) > 0 && Number(value.height) > 0);

const isVersions = (value: unknown): boolean => isObject(value) && Number.isInteger(value.index) && Number(value.index) > 0 && Number.isInteger(value.count) && Number(value.count) > 1
  && Number(value.index) <= Number(value.count) && [value.previous, value.next].every((id) => id === undefined || identifier(id));
const optionalTime = (value: unknown) => value === undefined || nonnegativeFinite(value);
const messageText = (value: unknown) => typeof value === "string" && [...value].length <= LAST_MESSAGE_CHARS + 1;
/** An age, a count or an anchor only comes with the text it describes. */
const validLastWords = (value: Record<string, unknown>, live: boolean): boolean =>
  (value.lastMessage === undefined ? value.lastMessageAt === undefined && value.turn === undefined : messageText(value.lastMessage) && optionalTime(value.lastMessageAt))
  && (value.writing === undefined || live && value.writing === true && value.lastMessage !== undefined)
  && (value.lastPrompt === undefined ? value.lastPromptAt === undefined : typeof value.lastPrompt === "string" && [...value.lastPrompt].length <= PROMPT_LABEL_CHARS + 1 && optionalTime(value.lastPromptAt))
  && (value.turn === undefined || isObject(value.turn) && identifier(value.turn.branchId) && typeof value.turn.user === "string" && optionalCount(value.turn.messages) && value.turn.messages !== undefined && optionalText(value.turn.latest) && optionalCount(value.turn.drawings) && optionalCount(value.turn.questions))
  && (value.previousMessage === undefined || value.lastMessage === undefined && isObject(value.previousMessage) && messageText(value.previousMessage.text) && optionalTime(value.previousMessage.at))
  && (value.drawings === undefined || isObject(value.drawings) && identifier(value.drawings.branchId) && Array.isArray(value.drawings.calls) && value.drawings.calls.length > 0 && value.drawings.calls.length <= LAST_DRAWINGS_MAX
    && value.drawings.calls.every((drawing) => isObject(drawing) && validToolCall(drawing.call) && optionalText(drawing.title)));

const optionalCount = (value: unknown) => value === undefined || Number.isInteger(value) && Number(value) > 0;
const isQueuedMessages = (value: unknown): boolean => isObject(value) && optionalCount(value.more) && Array.isArray(value.messages) && value.messages.length <= QUEUED_MAX
  && value.messages.every((message) => isObject(message) && typeof message.text === "string" && message.text !== "" && [...message.text].length <= PROMPT_LABEL_CHARS + 1
    && (message.delivery === "steer" || message.delivery === "followUp") && optionalCount(message.images) && (message.id === undefined || isForkUuid(message.id)));

/** Absent, or the answer to a newest-page read that asked for it. */
const isLiveText = (request: Extract<InteractionRequest, { kind: "read" }>, value: unknown): boolean => value === undefined
  || request.live === true && request.before === undefined && isObject(value) && Number.isFinite(value.at) && typeof value.text === "string"
    && Buffer.byteLength(value.text) <= ITEM_BYTES && optionalTrue(value.truncated);

function validResult(request: InteractionRequest, value: unknown): value is InteractionResult {
  if (!isObject(value)) return false;
  const kind = request.kind;
  // Unchanged is accepted only as the answer to the token this read sent, and carries nothing else.
  if (kind === "read" && value.unchanged !== undefined) return value.unchanged === true && typeof value.branchId === "string" && typeof value.revision === "string"
    && Object.keys(value).length === (value.live === undefined ? 3 : 4) && isLiveText(request, value.live) && request.since !== undefined && request.since === conversationToken(value as { branchId: string; revision: string });
  if (kind === "state") return (value.answerChannel === undefined || value.answerChannel === "rpiv-events") && typeof value.questionProtocol === "boolean" && parsePendingQuestions(value.pending) !== undefined
    && (value.questionUnavailableReason === undefined || typeof value.questionUnavailableReason === "string")
    && (value.shortcutDisabledReason === undefined || typeof value.shortcutDisabledReason === "string")
    && (value.messageDelivery === undefined || value.messageDelivery === "idle" || value.messageDelivery === "busy")
    && optionalTrue(value.imageInput) && optionalTrue(value.takesWrites)
    && (value.editHere === undefined || isObject(value.editHere) && optionalText(value.editHere.unavailable))
    && validLastWords(value, request.live === true)
    && (value.thinking === undefined || request.live === true && value.thinking === true)
    && (value.queued === undefined || isQueuedMessages(value.queued))
    && (value.eventAt === undefined || nonnegativeFinite(value.eventAt))
    && (value.call === undefined || isObject(value.call) && nonnegativeFinite(value.call.at) && typeof value.call.text === "string" && [...value.call.text].length <= CALL_TEXT_CHARS + 1)
    && (value.task === undefined || typeof value.task === "string" && [...value.task].length <= HELPER_TASK_CHARS + 1)
    && (value.returned === undefined || isObject(value.returned) && isForkUuid(value.returned.token) && (value.returned.movable === undefined || value.returned.movable === true)
      && (value.returned.images === undefined || Number.isInteger(value.returned.images) && Number(value.returned.images) > 0))
    && (value.skills === undefined || Array.isArray(value.skills) && value.skills.length <= SKILL_LIST_MAX && value.skills.every(isSessionSkill));
  if (kind === "read") return isLiveText(request, value.live) && typeof value.branchId === "string" && typeof value.revision === "string"
    && (value.before === undefined || typeof value.before === "string") && (value.notice === undefined || request.before === undefined && validNotice(value.notice)) && Array.isArray(value.items) && value.items.length <= 20
    && value.items.every((item) => isObject(item) && typeof item.id === "string" && typeof item.text === "string"
      && (CONVERSATION_ROLES as readonly unknown[]).includes(item.role) && (item.truncated === undefined || typeof item.truncated === "boolean")
      && (item.toolCallId === undefined || typeof item.toolCallId === "string") && (item.interim === undefined || item.interim === true)
      && (item.at === undefined || Number.isFinite(item.at)) && (item.started === undefined || Number.isFinite(item.started)) && (item.until === undefined || Number.isFinite(item.until))
      && (item.forkToken === undefined || item.role === "user" && !item.truncated && identifier(item.id) && validForkText(item.text) && digest(item.forkToken))
      && (item.versions === undefined || item.role === "user" && isVersions(item.versions))
      // Tool lines only answer a read that asked for them.
      && (request.tools === true || item.tools === undefined && item.moreTools === undefined)
      && (item.tools === undefined || Array.isArray(item.tools) && item.tools.length <= TOOL_LINES_MAX && item.tools.every(isToolLine))
      && (item.moreTools === undefined || Number.isInteger(item.moreTools) && Number(item.moreTools) > 0)
      && (item.exchange === undefined || item.role === "answer" && typeof item.toolCallId === "string" && isExchange(item.exchange))
      && (item.pictures === undefined || item.role === "user" && Array.isArray(item.pictures) && item.pictures.length <= IMAGE_COUNT_MAX && item.pictures.every(isPictureRef))
      && (item.morePictures === undefined || Number.isInteger(item.morePictures) && Number(item.morePictures) > 0));
  if (kind === "picture") return (IMAGE_MIME_TYPES as readonly unknown[]).includes(value.type) && typeof value.data === "string" && Buffer.byteLength(value.data, "base64") <= PICTURE_BYTES_MAX;
  if (kind === "tool") return isToolDetail(value);
  if (kind === "widget") return typeof value.markup === "string" && Buffer.byteLength(value.markup) <= DRAWING_BYTES;
  if (kind === "models") return (value.current === undefined || isObject(value.current) && modelId(value.current.provider) && modelId(value.current.id))
    && (value.thinking === undefined || typeof value.thinking === "string") && Array.isArray(value.models) && value.models.length <= MODEL_LIST_MAX
    && (value.more === undefined || Number.isInteger(value.more) && Number(value.more) > 0)
    && value.models.every((entry) => isObject(entry) && modelId(entry.provider) && modelId(entry.id) && (entry.name === undefined || typeof entry.name === "string" && [...entry.name].length <= MODEL_NAME_CHARS)
      && Array.isArray(entry.levels) && entry.levels.every((level) => (THINKING_LEVELS as readonly unknown[]).includes(level)));
  if (kind === "deliver-fork") return value.delivery === "accepted" || value.delivery === "unconfirmed" || value.delivery === "saved-not-sent" || value.delivery === "unsupported";
  if (kind === "edit-here" || kind === "show-version") return value.delivery === "accepted" || value.delivery === "unconfirmed" || value.delivery === "refused" && typeof value.reason === "string";
  if (kind === "prepare-fork") return isForkUuid(value.handle) && identifier(value.piSessionId) && value.piSessionId !== request.piSessionId
    && typeof value.file === "string" && value.file.length < 4096 && !value.file.includes("\0") && isAbsolute(value.file) && value.file.endsWith(`_${value.piSessionId}.jsonl`)
    && typeof value.device === "string" && /^\d{1,20}$/.test(value.device) && typeof value.inode === "string" && /^\d{1,20}$/.test(value.inode)
    && typeof value.boundary === "string" && /^\d{1,10}:[a-f0-9]{64}$/.test(value.boundary);
  if (kind === "read-queued") return typeof value.text === "string";
  if (kind === "change-queued") return value.accepted === true && optionalText(value.text);
  if (kind === "send-message" || kind === "send-images") return value.accepted === true && (value.message === undefined || isForkUuid(value.message));
  if (kind === "take-back") return value.accepted === true && typeof value.text === "string";
  if (kind === "stop" && value.returned !== undefined) return value.accepted === true && isObject(value.returned) && isForkUuid(value.returned.token)
    && (value.returned.text === undefined || typeof value.returned.text === "string" && Buffer.byteLength(value.returned.text) <= RETURNED_BYTES_MAX)
    && (value.returned.images === undefined || Number.isInteger(value.returned.images) && Number(value.returned.images) > 0);
  if (kind === "identify") return identifier(value.piSessionId) && identifier(value.instanceId);
  return value.accepted === true;
}
