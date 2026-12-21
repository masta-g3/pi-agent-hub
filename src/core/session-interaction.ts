import { createConnection } from "node:net";
import { join } from "node:path";
import { isObject } from "./atomic-json.js";
import { sessionsStateDir } from "./paths.js";
import { CONVERSATION_ROLES, conversationToken, TOOL_LINES_MAX, type ConversationRead } from "./conversation.js";
import { ACTION_DETAIL_MAX, ACTION_TOOL_MAX } from "./tool-action.js";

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
export type MessageDelivery = "send" | "steer" | "followUp";
const DELIVERIES: readonly unknown[] = ["send", "steer", "followUp"];
/**
 * An image reply: a caption and 1–4 screenshots sent to Pi together. The web takes it only under its own content type,
 * which a server from before images refuses, and the bridge only as its own kind, which an older bridge refuses, so a
 * caption never goes without its images.
 */
export const IMAGE_REPLY_TYPE = "application/vnd.pi-hub.image-reply+json";
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];
export interface ReplyImage { mimeType: ImageMimeType; data: string }
export const IMAGE_COUNT_MAX = 4;
/** Decoded bytes, each and together. */
export const IMAGE_BYTES_MAX = 1024 * 1024;
export const IMAGE_TOTAL_BYTES_MAX = 4 * 1024 * 1024;
export const IMAGE_PIXELS_MAX = 16_000_000;
export const CAPTION_BYTES_MAX = 64 * 1024;
/** The serialised image reply, base64 and envelope included: the web body and the bridge frame. */
export const IMAGE_FRAME_CAP = 6 * 1024 * 1024;
/** How an image frame starts, so the bridge admits a larger buffer only for one. */
export const IMAGE_FRAME_PREFIX = '{"kind":"send-images",';
export const IMAGES_UNAVAILABLE = "Images unavailable: reload Pi or switch to a model that accepts images";
const IMAGE_BASE64_MAX = Math.ceil(IMAGE_BYTES_MAX / 3) * 4;

/** Width and height read from the header, or undefined when the bytes are not a complete image of that type. */
export function imageDimensions(bytes: Buffer, mimeType: ImageMimeType): { width: number; height: number } | undefined {
  const size = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : undefined;
  // Each format's chunks or segments are walked by their declared lengths, which must tile the file exactly.
  if (mimeType === "image/png") {
    if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return;
    let at = 8;
    let header: { width: number; height: number } | undefined;
    let data = false;
    while (at + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(at);
      const type = bytes.toString("latin1", at + 4, at + 8);
      const next = at + 12 + length;
      if (next > bytes.length) return;
      if (at === 8) { if (type !== "IHDR" || length !== 13) return; header = size(bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 12)); }
      if (type === "IDAT" && length > 0) data = true;
      if (type === "IEND") return length === 0 && next === bytes.length && data ? header : undefined;
      at = next;
    }
    return;
  }
  if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return;
    let at = 2;
    let header: { width: number; height: number } | undefined;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd9) return;
      const length = bytes.readUInt16BE(at + 2);
      if (length < 2 || at + 2 + length > bytes.length) return;
      // The frame header comes before the scan, and the scan's own header must fit.
      if (marker === 0xda) return header && length >= 8 && at + 2 + length < bytes.length - 2 ? header : undefined;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (header || length < 8) return;
        header = size(bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
        if (!header) return;
      }
      at += 2 + length;
    }
    return;
  }
  if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP" || bytes.readUInt32LE(4) + 8 !== bytes.length) return;
  let at = 12;
  let header: { width: number; height: number } | undefined;
  let data = false;
  while (at + 8 <= bytes.length) {
    const type = bytes.toString("latin1", at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const body = at + 8;
    const next = body + length + (length & 1);
    if (next > bytes.length) return;
    if (at === 12) {
      if (type === "VP8 " && length >= 10 && bytes[body + 3] === 0x9d && bytes[body + 4] === 0x01 && bytes[body + 5] === 0x2a) header = size(bytes.readUInt16LE(body + 6) & 0x3fff, bytes.readUInt16LE(body + 8) & 0x3fff);
      else if (type === "VP8L" && length >= 5 && bytes[body] === 0x2f) { const bits = bytes.readUInt32LE(body + 1); header = size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1); }
      else if (type === "VP8X" && length === 10) header = size(bytes.readUIntLE(body + 4, 3) + 1, bytes.readUIntLE(body + 7, 3) + 1);
      if (!header) return;
    }
    if ((type === "VP8 " || type === "VP8L" || type === "ANMF") && length > 0) data = true;
    at = next;
  }
  return at === bytes.length && data ? header : undefined;
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Why a caption and images cannot be sent, or undefined when they can. Both the web and the bridge check: neither trusts
 * the page's own decoding. Only the header is read; Pi still decodes the image.
 */
export function imageReplyError(text: unknown, images: unknown): string | undefined {
  if (typeof text !== "string" || !text.trim()) return "Add a caption to send images";
  if (Buffer.byteLength(text) > CAPTION_BYTES_MAX) return "Caption longer than 64 KiB";
  if (/^\s*\//u.test(text)) return "Images cannot go with a slash command";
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
export const LAST_MESSAGE_CHARS = 2_000;
export const SKILL_LIST_MAX = 48;
export const SKILL_DESCRIPTION_CHARS = 160;
export interface SessionSkill { name: string; description?: string }
export interface SessionInteractionState { answerChannel?: "rpiv-events"; questionProtocol: boolean; pending: PendingQuestion[]; questionUnavailableReason?: string; shortcutDisabledReason?: string; messageDelivery?: "idle" | "busy";
  /** The bridge takes `send-images` and the current model accepts image input. An older bridge never sets it. */
  imageInput?: true;
  /** The agent's latest text to the user on the live branch, bounded; shown on the selected session only. */
  lastMessage?: string;
  /** Skills loaded in this Pi session that `/skill:<name>` runs; reply completion and workflow chips use them. */
  skills?: SessionSkill[] }
/** Models the session can switch to; the list `models` returns, read when the page opens its panel. */
export const MODEL_LIST_MAX = 60;
/** Provider and model ids are sent whole; a longer one is left out of the list rather than cut. */
export const MODEL_ID_CHARS = 128;
const MODEL_NAME_CHARS = 80;
/** Pi's thinking levels, lowest first. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevelName = (typeof THINKING_LEVELS)[number];
/** The fields of Pi's `Model` that decide what it offers. */
export interface PiModelInfo { provider: string; id: string; name?: string; reasoning?: boolean; thinkingLevelMap?: Partial<Record<string, string | null>>; input?: readonly string[] }
export interface SessionModelEntry { provider: string; id: string; name?: string; levels: ThinkingLevelName[] }
export interface SessionModels { current?: { provider: string; id: string }; thinking?: string; models: SessionModelEntry[] }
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
/** The bounded `models` reply: at most `MODEL_LIST_MAX` entries, the current model always among them. */
export function sessionModels(current: PiModelInfo | undefined, thinking: string | undefined, available: readonly PiModelInfo[]): SessionModels {
  const fits = (model: PiModelInfo) => modelId(model.provider) && modelId(model.id);
  const same = (a: PiModelInfo, b: PiModelInfo) => a.provider === b.provider && a.id === b.id;
  const listed = available.filter(fits).filter((model, index, all) => all.findIndex((other) => same(other, model)) === index);
  let models = listed.slice(0, MODEL_LIST_MAX);
  if (current && fits(current) && !models.some((model) => same(model, current))) models = [...models.slice(0, MODEL_LIST_MAX - 1), listed.find((model) => same(model, current)) ?? current];
  return {
    ...(current && fits(current) ? { current: { provider: current.provider, id: current.id } } : {}),
    ...(thinking && (THINKING_LEVELS as readonly string[]).includes(thinking) ? { thinking } : {}),
    models: models.map((model) => {
      const name = model.name?.replace(/\s+/g, " ").trim();
      return { provider: model.provider, id: model.id, ...(name && name !== model.id ? { name: [...name].slice(0, MODEL_NAME_CHARS).join("") } : {}), levels: thinkingLevels(model) };
    }),
  };
}
export function answerUnavailableReason(state?: SessionInteractionState): string | undefined {
  if (!state) return "Question availability not confirmed";
  if (!state.answerChannel) return "Reload Pi in this session to answer from Hub";
  return state.questionUnavailableReason ?? (!state.questionProtocol || !state.pending.length ? "Direct answering unavailable" : undefined);
}
export type InteractionRequest = InteractionTarget & { version: 1; id: string } & (
  /**
   * `since` is the token of the newest page the reader holds; it is never sent with an older-page cursor. `tools` asks
   * for tool lines (name and one short argument); an extension that predates it ignores it and answers notes only.
   */
  { kind: "state" } | { kind: "read"; before?: string; branchId?: string; limit?: number; since?: string; tools?: true }
  | { kind: "submit-answer"; toolCallId: string; answers: AnswerInput[] }
  | { kind: "run-shortcut"; key: string; expectedSend: string }
  | { kind: "send-message"; text: string; delivery: MessageDelivery }
  /** A literal caption and its images, dispatched to Pi together; never expanded as a command or template. */
  | { kind: "send-images"; text: string; images: ReplyImage[]; delivery: MessageDelivery }
  | { kind: "stop" }
  | { kind: "models" }
  /** Switch model, then thinking level. `model` is the model id: the envelope's `id` is the request id. */
  | { kind: "set-model"; provider: string; model: string; thinking?: ThinkingLevelName })
  /**
   * The bridge's own identity, for a caller that knows only the managed id: a subagent's heartbeat names no bridge.
   * It returns the identity and nothing else, and performs no action.
   */
  | { version: 1; id: string; managedId: string; kind: "identify" };
export interface InteractionIdentity { piSessionId: string; instanceId: string }
export type InteractionResult = SessionInteractionState | ConversationRead | SessionModels | InteractionIdentity | { accepted: true };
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
const READ_KINDS = new Set<InteractionRequest["kind"]>(["state", "read", "models", "identify"]);
export function sameInteractionTarget(a?: Partial<InteractionTarget>, b?: Partial<InteractionTarget>): boolean {
  return a?.managedId === b?.managedId && a?.piSessionId === b?.piSessionId && a?.instanceId === b?.instanceId;
}
export function parseInteractionRequest(value: unknown): InteractionRequest | undefined {
  if (!isObject(value) || value.version !== 1 || !identifier(value.id) || !identifier(value.managedId)) return;
  if (value.kind === "identify") return value.piSessionId === undefined && value.instanceId === undefined ? { version: 1, id: value.id, managedId: value.managedId, kind: "identify" } : undefined;
  if (!identifier(value.piSessionId) || !identifier(value.instanceId)) return;
  const text = (v: unknown) => typeof v === "string";
  if (value.kind === "state" || value.kind === "stop" || value.kind === "models"
    || value.kind === "set-model" && modelId(value.provider) && modelId(value.model) && (value.thinking === undefined || (THINKING_LEVELS as readonly unknown[]).includes(value.thinking))
    || value.kind === "read" && (value.before === undefined || text(value.before)) && (value.branchId === undefined || text(value.branchId)) && (value.limit === undefined || Number.isInteger(value.limit) && Number(value.limit) > 0 && Number(value.limit) <= 20)
      && (value.since === undefined || text(value.since) && value.before === undefined) && (value.tools === undefined || value.tools === true)
    || value.kind === "send-message" && typeof value.text === "string" && Boolean(value.text.trim()) && DELIVERIES.includes(value.delivery) && value.images === undefined
    || value.kind === "send-images" && DELIVERIES.includes(value.delivery) && imageReplyError(value.text, value.images) === undefined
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
    let buffer = Buffer.alloc(0);
    let settled = false;
    const write = isWriteRequest(request);
    const finish = (error?: Error, result?: InteractionResult) => {
      if (settled) return;
      settled = true; clearTimeout(timer); socket.destroy();
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction timed out")), timeoutMs);
    socket.on("connect", () => socket.write(frame));
    socket.on("error", () => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction unavailable")));
    socket.on("close", () => finish(new Error(write ? DELIVERY_UNCONFIRMED : "Session interaction closed")));
    socket.on("data", (chunk: Buffer) => {
      if (buffer.length + chunk.length > INTERACTION_BYTE_CAP) return finish(new Error("Interaction response too large"));
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(10);
      if (newline < 0) return;
      try {
        const response: unknown = JSON.parse(buffer.subarray(0, newline).toString("utf8"));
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
    && (value.detail === undefined || typeof value.detail === "string" && [...value.detail].length <= ACTION_DETAIL_MAX);
}

function validResult(request: InteractionRequest, value: unknown): value is InteractionResult {
  if (!isObject(value)) return false;
  const kind = request.kind;
  // Unchanged is accepted only as the answer to the token this read sent, and carries nothing else.
  if (kind === "read" && value.unchanged !== undefined) return value.unchanged === true && typeof value.branchId === "string" && typeof value.revision === "string"
    && Object.keys(value).length === 3 && request.since !== undefined && request.since === conversationToken(value as { branchId: string; revision: string });
  if (kind === "state") return (value.answerChannel === undefined || value.answerChannel === "rpiv-events") && typeof value.questionProtocol === "boolean" && parsePendingQuestions(value.pending) !== undefined
    && (value.questionUnavailableReason === undefined || typeof value.questionUnavailableReason === "string")
    && (value.shortcutDisabledReason === undefined || typeof value.shortcutDisabledReason === "string")
    && (value.messageDelivery === undefined || value.messageDelivery === "idle" || value.messageDelivery === "busy")
    && (value.imageInput === undefined || value.imageInput === true)
    && (value.lastMessage === undefined || typeof value.lastMessage === "string" && [...value.lastMessage].length <= LAST_MESSAGE_CHARS + 1)
    && (value.skills === undefined || Array.isArray(value.skills) && value.skills.length <= SKILL_LIST_MAX && value.skills.every(isSessionSkill));
  if (kind === "read") return typeof value.branchId === "string" && typeof value.revision === "string"
    && (value.before === undefined || typeof value.before === "string") && Array.isArray(value.items) && value.items.length <= 20
    && value.items.every((item) => isObject(item) && typeof item.id === "string" && typeof item.text === "string"
      && (CONVERSATION_ROLES as readonly unknown[]).includes(item.role) && (item.truncated === undefined || typeof item.truncated === "boolean")
      && (item.toolCallId === undefined || typeof item.toolCallId === "string") && (item.interim === undefined || item.interim === true)
      && (item.at === undefined || Number.isFinite(item.at))
      // Tool lines only answer a read that asked for them.
      && (request.tools === true || item.tools === undefined && item.moreTools === undefined)
      && (item.tools === undefined || Array.isArray(item.tools) && item.tools.length <= TOOL_LINES_MAX && item.tools.every(isToolLine))
      && (item.moreTools === undefined || Number.isInteger(item.moreTools) && Number(item.moreTools) > 0));
  if (kind === "models") return (value.current === undefined || isObject(value.current) && modelId(value.current.provider) && modelId(value.current.id))
    && (value.thinking === undefined || typeof value.thinking === "string") && Array.isArray(value.models) && value.models.length <= MODEL_LIST_MAX
    && value.models.every((entry) => isObject(entry) && modelId(entry.provider) && modelId(entry.id) && (entry.name === undefined || typeof entry.name === "string" && [...entry.name].length <= MODEL_NAME_CHARS)
      && Array.isArray(entry.levels) && entry.levels.every((level) => (THINKING_LEVELS as readonly unknown[]).includes(level)));
  if (kind === "identify") return identifier(value.piSessionId) && identifier(value.instanceId);
  return value.accepted === true;
}
