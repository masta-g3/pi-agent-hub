import { drawingError, drawingLink, drawingMarkup } from "./drawing.js";
import { createHash } from "node:crypto";
import { isObject } from "./atomic-json.js";
import { actionDetail, actionTool, CONVERSATION_TOOLS, isDrawing } from "./tool-action.js";
import { conversationText, cutText } from "./terminal-text.js";
import type { ConversationNotice } from "./turn.js";
import { helperTask, promptHeadline } from "./prompt.js";
import { displayOption } from "./question-text.js";
import { IMAGE_COUNT_MAX, IMAGE_MIME_TYPES, IMAGE_PIXELS_MAX, IMAGE_TOTAL_BYTES_MAX, imageDimensions, type ImageMimeType } from "./image-header.js";

/**
 * Every role the reader produces. The bridge's response check accepts exactly these, so a new role is added here once.
 * `compaction` marks where Pi summarized the earlier conversation; its text is a short note, never the summary.
 */
export const CONVERSATION_ROLES = ["user", "assistant", "question", "answer", "compaction"] as const;

export interface ConversationItem {
  id: string;
  role: typeof CONVERSATION_ROLES[number];
  text: string;
  truncated?: boolean;
  /** Digest of the exact native user entry, only for a complete, editable prompt. */
  forkToken?: string;
  toolCallId?: string;
  /** An agent message written on the way to a tool call, not the turn's final reply. */
  interim?: true;
  /** When Pi recorded the message, in epoch milliseconds. Absent from extensions that predate it. */
  at?: number;
  /**
   * Only for a reader that asked for tool lines: the work tool calls the agent made from this item up to its next text,
   * in order, each a name, one short argument and small facts, never output. A longer run continues in an item without
   * text. Absent from extensions that predate them.
   */
  tools?: ToolLine[];
  /** When the last of these calls ended, once none still runs. Absent from extensions that predate it. */
  until?: number;
  /** Tool calls only counted: those without a name, and from an older extension those past `TOOL_LINES_MAX`. */
  moreTools?: number;
  /** Only on an answer: its whole questionnaire, so one block shows both. Absent from extensions that predate it. */
  exchange?: Exchange;
  /** Only on your message: the pictures sent with it, never their bytes. Absent from extensions that predate them. */
  pictures?: PictureRef[];
  /** Pictures of that message past `IMAGE_COUNT_MAX`, only counted. */
  morePictures?: number;
  /** Only on a prompt sent in more than one version. Absent from extensions that predate it. */
  versions?: PromptVersions;
  /** Only for a reader that asked for live text: the agent message's own time, which names the same message in `LiveText`. */
  started?: number;
}

/**
 * The text so far of the message the agent is writing, until the branch holds it. `at` is that message's own time: Pi
 * names an entry only when it records it. Never the agent's thoughts or a tool call.
 */
export interface LiveText { at: number; text: string; truncated?: true }

/**
 * A prompt's place among its versions, oldest first. `previous` and `next` name the version beside it; one that exists
 * by `index` and `count` but is not named cannot be shown, because Pi can only move to before it (`versionEnd()`).
 */
export interface PromptVersions { index: number; count: number; previous?: string; next?: string }

/** An answered or cancelled questionnaire, with what was chosen, typed and noted per question. */
export interface Exchange { questions: ExchangeQuestion[]; note?: string; cancelled?: true }
export interface ExchangeQuestion {
  question: string;
  /** Labels without their Recommended marker, as the answer form shows them. */
  options: { label: string; description?: string; chosen?: true; recommended?: true }[];
  typed?: string;
  note?: string;
  /** Pi recorded no answer to this question, though it did to others. */
  unanswered?: true;
}

/** `index` is the picture's place in the message. `type` and its size in pixels are set only when it can be shown. */
export interface PictureRef { index: number; bytes: number; type?: ImageMimeType; width?: number; height?: number }
export interface Picture { type: ImageMimeType; data: string }
/** A larger picture is only named: with this, base64 and envelope still fit the bridge's image frame. */
export const PICTURE_BYTES_MAX = IMAGE_TOTAL_BYTES_MAX;

export interface ToolLine {
  tool: string;
  detail?: string;
  /**
   * The call's place, `<entryId>:<block>`, which `toolDetail()` opens. Pi's own call id is not used: a provider's can be
   * hundreds of characters, and some repeat. Absent from extensions that cannot open a call.
   */
  call?: string;
  /** No result is recorded: the call still runs, ended before the calls beside it (then it has `ms`), or its turn was stopped. */
  pending?: true;
  failed?: true;
  /** When it started, only while it runs and only when the extension saw it start. */
  at?: number;
  /** How long it ran, in milliseconds, only when known for this very call. */
  ms?: number;
  /** Lines an edit added and removed, from the diff Pi stored with its result. */
  added?: number;
  removed?: number;
  /** The call drew something the web conversation shows, read on its own by `call`; the line's detail is its title. */
  widget?: true;
}

/** What is known of a call without a recorded result. */
export type ToolSoFar = { at: number } | { ms: number };

/** Tool lines one item carries; the calls after them go on in an item of their own. */
export const TOOL_LINES_MAX = 30;

/**
 * One call as a reader opened it: what it was given and what came back. Both surfaces draw the sections as they are.
 * A result's pictures are only named by their size. `link` is where the web app shows a drawing, as its call recorded it.
 */
export interface ToolDetail { path?: string; sections: ToolSection[]; pictures?: { bytes: number }[]; pending?: true; link?: string }
export interface ToolSection {
  label: string;
  /** Lines of the whole text, before a cut. */
  lines: number;
  text: string;
  /** The end of a text past `TOOL_TEXT_BYTES`, with what was left out between `text` and it. */
  tail?: string;
  skipped?: { lines: number; bytes: number };
  /** `numbered`: Pi's own diff, a sign, a line number, a space and the text; `plain`: a sign and the text. */
  diff?: "numbered" | "plain";
}
export const TOOL_TEXT_BYTES = 64 * 1024;
export const TOOL_PATH_CHARS = 1_000;
export const TOOL_SECTIONS_MAX = 2;
export const validToolCall = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}:\d{1,5}$/u.test(value);

export interface ConversationPage {
  branchId: string;
  revision: string;
  items: ConversationItem[];
  before?: string;
  /** Newest page only: how the last turn ended when it did not finish. It comes and goes with that state and is no item. */
  notice?: ConversationNotice;
  /** Only on a newest-page read that asked for it. */
  live?: LiveText;
}

/**
 * A newest-page read whose `since` named this branch and revision: the transcript the reader holds is current, so no
 * items are sent. An extension that predates `since` always answers with the page.
 */
export interface ConversationUnchanged {
  branchId: string;
  revision: string;
  unchanged: true;
  live?: LiveText;
}

export type ConversationRead = ConversationPage | ConversationUnchanged;

/** The token a reader sends as `since` for the newest page it accepted. */
export const conversationToken = (page: { branchId: string; revision: string }) => `${page.branchId}:${page.revision}`;

/** A bridge's refusal of a page or call on a branch the session has left. */
export const BRANCH_GONE = /^Conversation (?:branch changed|cursor is no longer on the current branch)$/u;

export const ITEM_BYTES = 64 * 1024;
const PAGE_BYTES = 240 * 1024;
const SHORTENED = "\n\nContent shortened — Open in Pi";

export { conversationText, cutText };

type RecordValue = Record<string, unknown>;
type Question = { question: string; options: { label: string; description: string }[]; multiSelect?: boolean };

/** Originals and edits must survive the conversation projection without any changes. */
export function validForkText(text: unknown): text is string {
  return typeof text === "string" && Buffer.byteLength(text) <= ITEM_BYTES && !!text.trim()
    && !/^\s*\//u.test(text) && !/<skill(?:\s|>)/iu.test(text)
    && !/\p{Cs}/u.test(text) && conversationText(text) === text;
}

export function forkPromptText(entry: unknown): string | undefined {
  if (!isObject(entry) || entry.type !== "message" || typeof entry.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.id)
    || !isObject(entry.message) || entry.message.role !== "user" || entry.message.stopReason === "pending") return;
  let content = entry.message.content;
  if (Array.isArray(content)) {
    if (content.length !== 1 || !isObject(content[0]) || content[0].type !== "text") return;
    content = content[0].text;
  }
  if (validForkText(content)) return content;
}

export function forkPromptToken(entry: unknown): string | undefined {
  if (forkPromptText(entry) !== undefined) return createHash("sha256").update(JSON.stringify(entry)).digest("hex");
}

type TreeEntry = { id: string; parentId: string | null; type: string; message?: { role?: unknown } };
const isUserEntry = (entry: TreeEntry) => entry.type === "message" && entry.message?.role === "user";

/** The entry to move to for the newest state of a version, or undefined when Pi would land before it instead. */
export function versionEnd(entries: readonly unknown[], version: string): string | undefined {
  return versionEnds(entries as TreeEntry[]).get(version);
}

/** Per entry, the last written entry under it, where Pi can move to that one. */
function versionEnds(entries: readonly TreeEntry[]): Map<string, string> {
  const last = new Map<string, number>();
  // A child is always written after its parent.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const { id, parentId } = entries[index]!;
    const newest = Math.max(index, last.get(id) ?? 0);
    last.set(id, newest);
    if (parentId !== null) last.set(parentId, Math.max(newest, last.get(parentId) ?? 0));
  }
  return new Map([...last].flatMap(([id, index]) => {
    const end = entries[index]!;
    return isUserEntry(end) || end.type === "custom_message" ? [] : [[id, end.id] as const];
  }));
}

/**
 * The versions of the branch's prompts, by prompt. Versions follow the same earlier message. Their parents can differ:
 * extensions write entries of their own after a move, and Pi writes a changed system prompt right before a prompt.
 */
export function promptVersions(entries: readonly unknown[], branch: readonly unknown[]): Map<string, PromptVersions> {
  const versions = new Map<string, PromptVersions>();
  // Without another branch, the usual case, there is nothing to walk.
  if (entries.length <= branch.length) return versions;
  const all = entries as TreeEntry[];
  const follows = new Map<string, string>();
  const places = new Map<string, string[]>();
  for (const entry of all) {
    const place = entry.parentId === null ? "" : follows.get(entry.parentId) ?? "";
    follows.set(entry.id, entry.type === "message" && entry.message?.role !== "system" || entry.type === "custom_message" ? entry.id : place);
    if (isUserEntry(entry)) places.set(place, [...places.get(place) ?? [], entry.id]);
  }
  const live = new Set((branch as TreeEntry[]).map(({ id }) => id));
  let ends: Map<string, string> | undefined;
  for (const ids of places.values()) {
    const index = ids.length > 1 ? ids.findIndex((id) => live.has(id)) : -1;
    if (index < 0) continue;
    ends ??= versionEnds(all);
    const beside = (id: string | undefined) => id !== undefined && ends!.has(id) ? id : undefined;
    const previous = beside(ids[index - 1]), next = beside(ids[index + 1]);
    versions.set(ids[index]!, { index: index + 1, count: ids.length, ...(previous ? { previous } : {}), ...(next ? { next } : {}) });
  }
  return versions;
}

function item(id: string, role: ConversationItem["role"], source: string, at?: number): ConversationItem | undefined {
  const text = conversationText(source);
  if (!text.trim()) return undefined;
  const time = at === undefined ? {} : { at };
  const bytes = Buffer.from(text);
  if (bytes.length <= ITEM_BYTES) return { id, role, text, ...time };
  let end = ITEM_BYTES - Buffer.byteLength(SHORTENED);
  // Do not split a multibyte UTF-8 character at the limit.
  while ((bytes[end]! & 0xc0) === 0x80) end -= 1;
  return { id, role, text: bytes.subarray(0, end).toString("utf8") + SHORTENED, truncated: true, ...time };
}

function questions(value: unknown): Question[] | undefined {
  if (!isObject(value) || !Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > 4) return;
  const result: Question[] = [];
  for (const q of value.questions) {
    if (!isObject(q) || typeof q.question !== "string" || !q.question.trim()
      || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4
      || (q.multiSelect !== undefined && typeof q.multiSelect !== "boolean")) return;
    const options: Question["options"] = [];
    for (const option of q.options) {
      if (!isObject(option) || typeof option.label !== "string" || !option.label.trim() || typeof option.description !== "string") return;
      options.push({ label: option.label, description: option.description });
    }
    if (new Set(options.map((o) => o.label)).size !== options.length) return;
    result.push({ question: q.question, options, ...(q.multiSelect === true ? { multiSelect: true } : {}) });
  }
  return result;
}

/** What Pi recorded for a questionnaire as text and as its exchange, or undefined when it is not a valid answer to it. */
function answerOf(details: unknown, params: Question[]): { text: string; exchange: Exchange } | undefined {
  if (!isObject(details) || typeof details.cancelled !== "boolean" || !Array.isArray(details.answers)
    || details.answers.length > params.length || details.error !== undefined
    || (details.globalNote !== undefined && typeof details.globalNote !== "string")) return;
  const globalNote = typeof details.globalNote === "string" && details.globalNote.trim() ? details.globalNote : undefined;
  const exchange = (answer: (index: number) => Omit<ExchangeQuestion, "question" | "options"> & { chosen?: readonly unknown[] }): Exchange => ({
    questions: params.map((q, index) => {
      const { chosen, ...rest } = answer(index);
      return { question: q.question, options: q.options.map((option) => {
        const { label, description, recommended } = displayOption(option);
        return { label, ...(description ? { description } : {}), ...(chosen?.includes(option.label) ? { chosen: true as const } : {}), ...(recommended ? { recommended: true as const } : {}) };
      }), ...rest };
    }),
    ...(globalNote ? { note: globalNote } : {}),
  });
  if (details.cancelled) return { text: "Questionnaire cancelled.", exchange: { ...exchange(() => ({})), cancelled: true } };
  const seen = new Set<number>();
  const answers: { index: number; text: string; chosen: readonly unknown[]; typed?: string; note?: string }[] = [];
  for (const answer of details.answers) {
    if (!isObject(answer) || !Number.isInteger(answer.questionIndex)) return;
    const index = answer.questionIndex as number;
    const q = params[index];
    if (!q || seen.has(index) || answer.question !== q.question || (answer.notes !== undefined && typeof answer.notes !== "string")) return;
    seen.add(index);
    let response: string;
    let chosen: readonly unknown[] = [];
    let typed: string | undefined;
    if (answer.kind === "option") {
      if (q.multiSelect || typeof answer.answer !== "string" || !q.options.some((o) => o.label === answer.answer)) return;
      response = answer.answer;
      chosen = [response];
    } else if (answer.kind === "custom") {
      if (typeof answer.answer !== "string" || !answer.answer.trim()) return;
      response = typed = answer.answer;
    } else if (answer.kind === "multi") {
      // A multi-select can carry typed words beside its choices.
      if (!q.multiSelect || (answer.answer !== null && typeof answer.answer !== "string") || !Array.isArray(answer.selected)
        || answer.selected.some((label) => typeof label !== "string" || !q.options.some((o) => o.label === label))
        || new Set(answer.selected).size !== answer.selected.length) return;
      chosen = answer.selected;
      typed = answer.answer?.trim() ? answer.answer : undefined;
      response = [...chosen, ...(typed ? [typed] : [])].join(", ") || "No options selected.";
    } else return;
    const note = answer.notes?.trim() ? answer.notes : undefined;
    answers.push({ index, text: `${q.question}\n${response}${note ? `\nNotes: ${note}` : ""}`, chosen, ...(typed ? { typed } : {}), ...(note ? { note } : {}) });
  }
  const sections = answers.sort((a, b) => a.index - b.index).map((a) => a.text);
  if (globalNote) sections.push(`Note: ${globalNote}`);
  if (!sections.length) return;
  return { text: sections.join("\n\n"), exchange: exchange((index) => {
    const { index: _, text: __, ...answer } = answers.find((a) => a.index === index) ?? { index, text: "", unanswered: true as const };
    return answer;
  }) };
}

/** The exchange as it is sent: no terminal commands, and every text cut to one length that lets it fit an item. */
function boundedExchange(source: Exchange): { exchange: Exchange; cut: boolean } {
  let cut = false;
  for (let max = ITEM_BYTES; ; max = Math.floor(max / 2)) {
    const json = JSON.stringify(source, (_key, value: unknown) => {
      if (typeof value !== "string") return value;
      const text = conversationText(value);
      if (text.length <= max) return text;
      cut = true;
      // Never half of a surrogate pair.
      return `${text.slice(0, max).replace(/[\uD800-\uDBFF]$/u, "")}…`;
    });
    if (Buffer.byteLength(json) <= ITEM_BYTES) return { exchange: JSON.parse(json) as Exchange, cut };
  }
}

const isPicture = (block: unknown): block is RecordValue & { data: string } => isObject(block) && block.type === "image" && typeof block.data === "string";
/** Pi keeps its entries, so each picture is decoded once to measure it, not on every read. */
const measured = new WeakMap<object, Omit<PictureRef, "index">>();
function measurePicture(block: RecordValue & { data: string }): Omit<PictureRef, "index"> {
  const known = measured.get(block);
  if (known) return known;
  const bytes = Buffer.byteLength(block.data, "base64");
  const type = IMAGE_MIME_TYPES.find((name) => name === block.mimeType);
  const size = type && bytes <= PICTURE_BYTES_MAX ? imageDimensions(Buffer.from(block.data, "base64"), type) : undefined;
  const picture = { bytes, ...(type && size && size.width * size.height <= IMAGE_PIXELS_MAX ? { type, ...size } : {}) };
  measured.set(block, picture);
  return picture;
}

function picturesOf(content: unknown): Pick<ConversationItem, "pictures" | "morePictures"> {
  if (!Array.isArray(content)) return {};
  const found = content.flatMap((block: unknown, index) => isPicture(block) ? [{ block, index }] : []);
  if (!found.length) return {};
  const more = found.length - IMAGE_COUNT_MAX;
  return { pictures: found.slice(0, IMAGE_COUNT_MAX).map(({ block, index }) => ({ index, ...measurePicture(block) })), ...(more > 0 ? { morePictures: more } : {}) };
}

/** One picture you sent, named by a page of this branch. Never a tool's or the agent's, and never one that cannot be shown. */
export function conversationPicture(branch: readonly unknown[], entryId: string, index: number): Picture | undefined {
  const entry = branch.find((value) => isObject(value) && value.type === "message" && value.id === entryId);
  if (!isObject(entry) || !isObject(entry.message) || entry.message.role !== "user" || !Array.isArray(entry.message.content)) return;
  const block: unknown = entry.message.content[index];
  const type = isPicture(block) ? measurePicture(block).type : undefined;
  return type && { type, data: (block as { data: string }).data };
}

/**
 * What the agent has written of a message the branch does not hold yet, or undefined once Pi recorded it and for one that
 * only thinks. A message with text on both sides of a tool call becomes several items: this is the newest one's text.
 */
export function liveText(branch: readonly unknown[], message: unknown): LiveText | undefined {
  if (!isObject(message) || message.role !== "assistant" || typeof message.timestamp !== "number" || !Array.isArray(message.content)) return;
  const at = message.timestamp;
  const text = messageParts(message.content).map((part) => conversationText(part.text)).filter((part) => part.trim()).at(-1);
  if (!text || branch.some((entry) => isObject(entry) && entry.type === "message" && isObject(entry.message)
    && entry.message.role === "assistant" && entry.message.timestamp === at)) return;
  return { at, text };
}

/** The agent's messages since your last one: `latest` is absent while the newest is still being written. `drawings` counts those `LastDrawings` leaves out, `questions` the questionnaires you answered or cancelled. */
export interface TurnMessages { branchId: string; user: string; messages: number; latest?: string; drawings?: number; questions?: number }
/** What you and the agent said last on the live branch, as the overviews show it. An older bridge sends only the texts. */
export interface LastWords {
  /**
   * Your latest prompt on the live branch as one bounded line (`promptHeadline()`): typed words, `/skill` or `@file`
   * names, never an expanded body. An older bridge never sets it.
   */
  lastPrompt?: string;
  lastPromptAt?: number;
  /** The agent's latest text to the user since that prompt, bounded; shown on the selected session only. */
  lastMessage?: string;
  /** When Pi recorded it; while it is written, when the agent began it. */
  lastMessageAt?: number;
  /** `lastMessage` is the text so far of a message the agent is still writing; only for a read that asked for live text. */
  writing?: true;
  turn?: TurnMessages;
  /** Only when you wrote last: the agent's message from before that. */
  previousMessage?: { text: string; at?: number };
  drawings?: LastDrawings;
}
/** The newest drawings since your latest prompt or answer, oldest first, by the calls the `widget` read takes. */
export interface LastDrawings { branchId: string; calls: { call: string; title?: string }[] }
export const LAST_DRAWINGS_MAX = 3;

/**
 * The agent message a card shows, and whether it is from before your latest one: the live one, else the bridge's earlier
 * one, else the handoff you read. A turn can end with a handoff and no words: one published after your message is its answer.
 */
export function shownMessage(words: LastWords, handoff?: { text: string; at: number }): { text: string; at?: number; earlier?: true } | undefined {
  if (words.lastMessage) return { text: words.lastMessage, ...(words.lastMessageAt === undefined ? {} : { at: words.lastMessageAt }) };
  const older = words.lastPromptAt !== undefined && !(handoff && handoff.at > words.lastPromptAt);
  if (words.previousMessage && (older || !handoff)) return { ...words.previousMessage, earlier: true };
  return handoff && { text: handoff.text, ...(older ? { earlier: true as const } : {}) };
}

/** An agent entry's parts, each with the item its text becomes: the first text keeps the entry's id, later ones are `<entryId>:t<n>`. */
function assistantParts(entryId: string, content: readonly unknown[], at: number | undefined) {
  let texts = 0;
  return messageParts(content).map(({ text, calls }) => {
    const said = item(texts ? `${entryId}:t${texts}` : entryId, "assistant", text, at);
    if (said) texts += 1;
    return { said, calls };
  });
}
const recordedAt = (entry: RecordValue): number | undefined => {
  const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
  return Number.isFinite(at) ? at : undefined;
};
/** The recorded message of a branch entry that `readConversation()` can show, or undefined. */
function saidBy(entry: unknown, role: "user" | "assistant"): { id: string; content: unknown[]; at?: number } | undefined {
  if (!isObject(entry) || entry.type !== "message" || typeof entry.id !== "string" || !isObject(entry.message) || entry.message.role !== role || entry.message.stopReason === "pending") return;
  const { content } = entry.message;
  const at = recordedAt(entry);
  return { id: entry.id, content: typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [], ...(at === undefined ? {} : { at }) };
}
const saidTexts = (entry: unknown): ConversationItem[] => {
  const message = saidBy(entry, "assistant");
  return message ? assistantParts(message.id, message.content, message.at).flatMap(({ said }) => said ? [said] : []) : [];
};

/** You answered a questionnaire; one you cancelled says nothing about what came before it. */
const isAnswer = (entry: unknown): boolean => isObject(entry) && entry.type === "message" && isObject(entry.message) && entry.message.role === "toolResult" && entry.message.toolName === "ask_user_question"
  && entry.message.isError !== true && isObject(entry.message.details) && entry.message.details.cancelled === false;

/** The drawings after `from` that the conversation shows: the newest ones since your latest answer, and how many more there are. */
function turnDrawings(branch: readonly unknown[], from: number): { newest: LastDrawings["calls"]; rest: number } {
  const newest: LastDrawings["calls"] = [];
  let rest = 0;
  let answered = false;
  for (let index = branch.length - 1; index > from; index -= 1) {
    answered ||= isAnswer(branch[index]);
    const message = saidBy(branch[index], "assistant");
    for (let part = (message?.content.length ?? 0) - 1; part >= 0; part -= 1) {
      const block = message!.content[part];
      const call = `${message!.id}:${part}`;
      if (!isWorkCall(block) || !isDrawing(block.name) || !validToolCall(call) || drawnMarkup(branch, call) === undefined) continue;
      if (answered || newest.length === LAST_DRAWINGS_MAX) { rest += 1; continue; }
      const title = actionDetail(block.name, block.arguments, undefined);
      newest.unshift({ call, ...(title ? { title } : {}) });
    }
  }
  return { newest, rest };
}

/** The questionnaires after `from` that the conversation shows with what became of them. */
function turnQuestions(branch: readonly unknown[], from: number): number {
  const asked = new Map<unknown, Question[]>();
  let count = 0;
  for (const entry of branch.slice(from + 1)) {
    for (const block of saidBy(entry, "assistant")?.content ?? []) {
      const params = isObject(block) && block.type === "toolCall" && block.name === "ask_user_question" ? questions(block.arguments) : undefined;
      if (params) asked.set((block as RecordValue).id, params);
    }
    const message = isObject(entry) && isObject(entry.message) ? entry.message : undefined;
    const params = message?.role === "toolResult" && message.isError !== true ? asked.get(message.toolCallId) : undefined;
    if (params && answerOf(message!.details, params)) count += 1;
  }
  return count;
}

/**
 * The last words of the supplied branch, read from its end; no search and no file access. An agent message is a text item
 * of `readConversation()`, so the count and ids match the conversation, and one still being written (`live`) is the
 * latest. Only a user message counts as yours: shell output, tool results and extension messages do not. One whose
 * expansion markup cannot be read safely gives no prompt line, never an older one.
 */
export function lastWords(branch: readonly unknown[], branchId: string, maxChars: number, live?: LiveText): LastWords {
  let from = branch.length - 1;
  let user: ReturnType<typeof saidBy>;
  for (; from >= 0; from -= 1) {
    user = saidBy(branch[from], "user");
    if (user && (conversationText(textOf(user.content)).trim() || user.content.some(isPicture))) break;
  }
  const mine = from < 0 ? undefined : user!;
  const lastPrompt = mine && promptHeadline(conversationText(textOf(mine.content)));
  const said = branch.slice(from + 1).flatMap(saidTexts);
  const recorded = said.at(-1);
  const latest = live ?? recorded;
  let previous: ConversationItem | undefined;
  if (!latest) for (let index = from - 1; index >= 0 && !previous; index -= 1) previous = saidTexts(branch[index]).at(-1);
  const shown = ({ text }: { text: string }) => cutText(text.trim(), maxChars);
  const drawings = turnDrawings(branch, from);
  const answered = turnQuestions(branch, from);
  return {
    ...(lastPrompt ? { lastPrompt, ...(mine.at === undefined ? {} : { lastPromptAt: mine.at }) } : {}),
    ...(latest ? { lastMessage: shown(latest), ...(latest.at === undefined ? {} : { lastMessageAt: latest.at }), ...(live ? { writing: true as const } : {}),
      ...(mine ? { turn: { branchId, user: mine.id, messages: said.length + (live ? 1 : 0), ...(live ? {} : { latest: recorded!.id }), ...(drawings.rest ? { drawings: drawings.rest } : {}), ...(answered ? { questions: answered } : {}) } } : {}) } : {}),
    ...(previous ? { previousMessage: { text: shown(previous), ...(previous.at === undefined ? {} : { at: previous.at }) } } : {}),
    ...(drawings.newest.length ? { drawings: { branchId, calls: drawings.newest } } : {}),
  };
}

/** The helper's whole task, from the first user message of its branch; see `helperTask()`. */
export function firstTask(branch: readonly unknown[]): string | undefined {
  for (const entry of branch) {
    if (!isObject(entry) || entry.type !== "message" || !isObject(entry.message) || entry.message.role !== "user") continue;
    const content = entry.message.content;
    return helperTask(conversationText(typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : ""));
  }
}

/** Exact typed tool-call arguments from the supplied live branch, not a conversation search. */
export function questionCallArguments(branch: readonly unknown[], toolCallId: string): RecordValue | undefined {
  for (const entry of branch) {
    if (!isObject(entry) || entry.type !== "message" || !isObject(entry.message) || entry.message.role !== "assistant" || !Array.isArray(entry.message.content)) continue;
    for (const block of entry.message.content) {
      if (isObject(block) && block.type === "toolCall" && block.name === "ask_user_question" && block.id === toolCallId && isObject(block.arguments)) return block.arguments;
    }
  }
}

export function textOf(blocks: readonly unknown[]): string {
  return blocks.filter((block) => isObject(block) && block.type === "text" && typeof block.text === "string").map((block) => (block as { text: string }).text).join("\n");
}

/** A tool call that is work to list; `index` is its block's place in the message. */
interface WorkCall { block: RecordValue & { name: string }; index: number }
const isWorkCall = (block: unknown): block is WorkCall["block"] => isObject(block) && block.type === "toolCall" && typeof block.name === "string" && !CONVERSATION_TOOLS.has(block.name);

/** A message's blocks cut where text follows a tool call: each part is its text and the tool calls after it, in block order. */
function messageParts(content: readonly unknown[]): { text: string; calls: WorkCall[] }[] {
  const parts: { blocks: unknown[]; calls: WorkCall[] }[] = [{ blocks: [], calls: [] }];
  for (const [index, block] of content.entries()) {
    if (!isObject(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      if (parts.at(-1)!.calls.length) parts.push({ blocks: [], calls: [] });
      parts.at(-1)!.blocks.push(block);
    } else if (isWorkCall(block)) parts.at(-1)!.calls.push({ block, index });
  }
  return parts.map((part) => ({ text: textOf(part.blocks), calls: part.calls }));
}

/** The diff Pi stored with an edit's result. */
const storedDiff = (details: unknown) => isObject(details) && typeof details.diff === "string" && details.diff ? details.diff : undefined;
const splitLines = (text: string) => text.replace(/\n$/u, "").split("\n");

/** A text within `TOOL_TEXT_BYTES`: past it the start and the end stay, whole lines where there are any, and the middle is counted. */
function toolSection(label: string, source: string, diff?: ToolSection["diff"]): ToolSection {
  const text = conversationText(source);
  const section = { label, lines: splitLines(text).length, text, ...(diff ? { diff } : {}) };
  const bytes = Buffer.from(text);
  if (bytes.length <= TOOL_TEXT_BYTES) return section;
  const half = TOOL_TEXT_BYTES / 2;
  // Never half a character; a line break in the outer half of each part is a better place to cut.
  let end = half;
  while ((bytes[end]! & 0xc0) === 0x80) end -= 1;
  let start = bytes.length - half;
  while ((bytes[start]! & 0xc0) === 0x80) start += 1;
  const before = bytes.lastIndexOf(10, end - 1);
  if (before > half / 2) end = before + 1;
  const after = bytes.indexOf(10, start);
  if (after >= 0 && after < bytes.length - half / 2) start = after + 1;
  const middle = bytes.subarray(end, start);
  let breaks = 0;
  for (const byte of middle) if (byte === 10) breaks += 1;
  return { ...section, text: bytes.subarray(0, end).toString("utf8"), tail: bytes.subarray(start).toString("utf8"), skipped: { lines: breaks, bytes: middle.length } };
}

/** A call's arguments as `name: value` lines; a text of several lines starts under its name. */
function argumentText(args: unknown): string {
  if (!isObject(args)) return "";
  return Object.entries(args).map(([name, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "";
    return `${name}:${typeof value === "string" && text.includes("\n") ? "\n" : " "}${text}`;
  }).join("\n");
}

/** What an edit asked for, when Pi stored no diff: it failed, or still runs. */
function askedDiff(args: RecordValue): string {
  const edits = Array.isArray(args.edits) ? args.edits : [args];
  return edits.flatMap((edit: unknown) => isObject(edit) && typeof edit.oldText === "string" && typeof edit.newText === "string"
    ? [[...splitLines(edit.oldText).map((line) => `-${line}`), ...splitLines(edit.newText).map((line) => `+${line}`)].join("\n")] : []).join("\n \n");
}

/** The text of a read and which lines of the file it holds. Pi's note about the rest becomes part of the label. */
function readSection(source: string, args: RecordValue): ToolSection {
  const note = /\n\n\[(?:Showing lines \d+-\d+ of (\d+)|(\d+) more lines in file)[^\]\n]*\]$/u.exec(source);
  const text = note ? source.slice(0, note.index) : source;
  const first = typeof args.offset === "number" && args.offset > 0 ? Math.floor(args.offset) : 1;
  const last = first + splitLines(text).length - 1;
  const total = note && (note[1] ? Number(note[1]) : last + Number(note[2]));
  return toolSection(`${last > first ? `Lines ${first}–${last}` : `Line ${first}`}${total ? ` of ${total}` : ""}`, text);
}

/** A call by its place on the branch, with its recorded result. */
function placedCall(branch: readonly unknown[], call: string): { block: WorkCall["block"]; result?: RecordValue } | undefined {
  const split = call.lastIndexOf(":");
  const at = branch.findIndex((value) => isObject(value) && value.type === "message" && value.id === call.slice(0, split));
  const message = at < 0 ? undefined : (branch[at] as RecordValue).message;
  if (!isObject(message) || message.role !== "assistant" || message.stopReason === "pending" || !Array.isArray(message.content)) return;
  const block: unknown = message.content[Number(call.slice(split + 1))];
  if (!isWorkCall(block)) return;
  // The first result after the call: an id that a provider repeats names a later call's result too.
  const entry = branch.slice(at + 1).find((value) => isObject(value) && isObject(value.message) && value.message.role === "toolResult" && value.message.toolCallId === block.id);
  const result = isObject(entry) && isObject(entry.message) ? entry.message : undefined;
  return { block, ...(result ? { result } : {}) };
}

/** The exact HTML or SVG of a drawing the conversation marks with `widget`. */
export function drawnMarkup(branch: readonly unknown[], call: string): string | undefined {
  const placed = placedCall(branch, call);
  return placed?.result && placed.result.isError !== true ? drawingMarkup(placed.block) : undefined;
}

/** One work call of the supplied branch in full, by the place its tool line names. Never the agent's thoughts. */
export function toolDetail(branch: readonly unknown[], call: string): ToolDetail | undefined {
  const placed = placedCall(branch, call);
  if (!placed) return;
  const { block, result } = placed;
  const failed = result?.isError === true;
  const args = isObject(block.arguments) ? block.arguments : {};
  const content = Array.isArray(result?.content) ? result.content : [];
  const said = textOf(content);
  const pictures = content.filter(isPicture).map((picture) => ({ bytes: Buffer.byteLength(picture.data, "base64") }));
  const path = [args.path, args.file_path].find((value): value is string => typeof value === "string" && Boolean(value.trim()));
  const sections: ToolSection[] = [];
  const add = (label: string, text: string, diff?: ToolSection["diff"]) => { if (text.trim()) sections.push(toolSection(label, text, diff)); };
  const file = block.name === "read" || block.name === "edit" || block.name === "write";
  if (block.name === "bash" && typeof args.command === "string") {
    add("Command", args.command);
    add("Output", said);
  } else if (block.name === "read" && path) {
    if (failed) add("Error", said);
    else if (pictures.length) add("Result", said);
    else if (said.trim()) sections.push(readSection(said, args));
  } else if (block.name === "edit" && path) {
    const diff = failed ? undefined : storedDiff(result?.details);
    if (diff) add("Change", diff, "numbered");
    else { add(failed ? "Change asked for" : "Change", askedDiff(args), "plain"); add(failed ? "Error" : "Result", said); }
  } else if (block.name === "write" && typeof args.content === "string") {
    // Pi does not record what the file held before, so this is the text written, not a diff.
    add(failed ? "Text to write" : "Written", args.content);
    if (failed) add("Error", said);
  } else {
    // A drawing's arguments are its markup: the web shows what it draws.
    const draws = isDrawing(block.name);
    if (!draws) add("Arguments", argumentText(args));
    add(failed ? "Error" : "Result", failed && draws ? drawingError(said) : said);
  }
  const link = isDrawing(block.name) && !failed ? drawingLink(result?.details) : undefined;
  return { ...(file && path ? { path: conversationText(path).slice(0, TOOL_PATH_CHARS) } : {}), sections, ...(link ? { link } : {}),
    ...(pictures.length ? { pictures: pictures.slice(0, TOOL_LINES_MAX) } : {}), ...(result ? {} : { pending: true as const }) };
}

/** An entry that always gives an item which no earlier entry can change: a compaction, or a message with text. */
function opensItem(entry: unknown): boolean {
  if (!isObject(entry) || typeof entry.id !== "string") return false;
  if (entry.type === "compaction") return true;
  if (entry.type !== "message" || !isObject(entry.message) || entry.message.stopReason === "pending") return false;
  const { role, content } = entry.message;
  if (role !== "user" && role !== "assistant") return false;
  const text = typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : "";
  return Boolean(conversationText(text).trim());
}

/**
 * Where to start projecting so that a page comes out as from the whole branch: at an entry that opens an item, with
 * more items before the page's end than the page can hold. `cursor` is the entry an older page ends at.
 * A questionnaire is matched by call id over the whole branch, so one whose id an earlier call has needs all of it.
 */
function pageStart(branch: readonly unknown[], limit: number, cursor: string | undefined): number {
  let end = branch.length;
  if (cursor !== undefined) do end -= 1; while (end >= 0 && (branch[end] as { id?: unknown } | undefined)?.id !== cursor);
  let from = end;
  for (let opened = 0; opened <= limit;) {
    // Also for a cursor that is not on the branch, which the whole of it refuses.
    if (from <= 0) return 0;
    from -= 1;
    if (opensItem(branch[from])) opened += 1;
  }
  const asked = new Set<unknown>();
  for (let index = from; index <= end; index += 1) {
    const message = messageOf(branch[index]);
    if (message?.role === "toolResult" && message.toolName === "ask_user_question") asked.add(message.toolCallId);
    for (const call of toolCalls(message)) if (call.name === "ask_user_question") asked.add(call.id);
  }
  if (asked.size) for (let index = 0; index < from; index += 1) {
    if (toolCalls(messageOf(branch[index])).some((call) => asked.has(call.id))) return 0;
  }
  return from;
}
const messageOf = (entry: unknown) => isObject(entry) && isObject(entry.message) ? entry.message : undefined;
const toolCalls = (message: RecordValue | undefined): RecordValue[] => message?.role === "assistant" && Array.isArray(message.content)
  ? message.content.filter((block) => isObject(block) && block.type === "toolCall") : [];

/**
 * Projects only the supplied active branch, only the part this page needs, and anew on every read: Pi lets
 * messages change in place. `revision` names this page (its items, cursor and notice), not the rest of the branch.
 * It never reads or mutates Pi session files. With `tools`, items also carry
 * the agent's tool lines (name, one short argument and small facts, never output); without it the page is the notes-only
 * projection. `toolMs` gives the time a call took by Pi's call id, when the extension saw it run,
 * and `toolSoFar` the start of a call that still runs, or the time of one that ended while Pi waits for the calls beside it.
 */
export function readConversation(
  branch: readonly unknown[],
  options: { branchId: string; before?: string; limit?: number; tools?: boolean; live?: boolean; forks?: boolean; versions?: ReadonlyMap<string, PromptVersions>; notice?: ConversationNotice; cwd?: string; toolMs?: (toolCallId: string) => number | undefined; toolSoFar?: (toolCallId: string) => ToolSoFar | undefined },
): ConversationPage {
  const limit = Math.min(20, Math.max(1, Math.floor(options.limit ?? 20)));
  // An item's id starts with its entry's.
  const cursor = options.before?.split(":", 1)[0];
  const from = pageStart(branch, limit, cursor);
  const items: ConversationItem[] = [];
  const pending = new Map<string, Question[]>();
  const push = (value: ConversationItem | undefined) => { if (value) items.push(value); };
  /** Calls without a result yet, by Pi's call id; `at` only for the one call of its message. */
  const waiting = new Map<unknown, { line: ToolLine; item: ConversationItem; draws: boolean; at?: number }>();
  /** Tool calls attach to the agent's note they follow; a run with no note before it gets one empty note of its own. */
  const pushTools = (entryId: string, id: string, calls: readonly WorkCall[], at: number | undefined, alone: boolean) => {
    for (const { block, index } of calls) {
      const last = items.at(-1);
      const joins = last?.role === "assistant" && last.interim;
      const full = joins && (last.tools?.length ?? 0) >= TOOL_LINES_MAX;
      const target: ConversationItem = joins && !full ? last : { id: full ? `${entryId}:c${index}` : id, role: "assistant", text: "", interim: true, ...(at === undefined ? {} : { at }) };
      if (target !== last) items.push(target);
      const tool = actionTool(block.name, block.arguments);
      if (!tool) { target.moreTools = (target.moreTools ?? 0) + 1; continue; }
      const detail = actionDetail(block.name, block.arguments, options.cwd);
      const call = `${entryId}:${index}`;
      const line: ToolLine = { tool, ...(detail ? { detail } : {}), ...(validToolCall(call) ? { call } : {}), pending: true };
      (target.tools ??= []).push(line);
      delete target.until;
      waiting.set(block.id, { line, item: target, draws: line.call !== undefined && drawingMarkup(block) !== undefined, ...(alone && at !== undefined ? { at } : {}) });
    }
  };
  /**
   * Pi records the results of calls that ran together at once, when the last one ends, so its stored times say how long
   * a call took only when the message made that one call. The extension's own measure covers the others.
   */
  const settleTool = (result: RecordValue, at: number | undefined) => {
    const known = waiting.get(result.toolCallId);
    if (!known) return;
    waiting.delete(result.toolCallId);
    const { line, item: owner } = known;
    delete line.pending;
    if (at !== undefined && !owner.tools!.some((tool) => tool.pending)) owner.until = at;
    if (result.isError === true) line.failed = true;
    else if (known.draws) line.widget = true;
    const ms = options.toolMs?.(result.toolCallId as string) ?? (at !== undefined && known.at !== undefined ? at - known.at : undefined);
    if (ms !== undefined && ms >= 0) line.ms = ms;
    const diff = result.toolName === "edit" && !line.failed ? storedDiff(result.details) : undefined;
    if (diff) { line.added = diff.match(/^\+/gmu)?.length ?? 0; line.removed = diff.match(/^-/gmu)?.length ?? 0; }
  };
  let passed = false;
  for (let index = from; index < branch.length; index += 1) {
    const entry = branch[index];
    // After an older page only the results of its own calls still change it.
    if (passed && !waiting.size) break;
    if (cursor !== undefined && isObject(entry) && entry.id === cursor) passed = true;
    if (isObject(entry) && entry.type === "compaction" && typeof entry.id === "string") {
      const stamp = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
      const before = typeof entry.tokensBefore === "number" && entry.tokensBefore >= 1000 && entry.tokensBefore < 1e9 ? ` from ${Math.round(entry.tokensBefore / 1000)}k tokens` : "";
      push(item(entry.id, "compaction", `Context compacted${before}`, Number.isFinite(stamp) ? stamp : undefined));
      continue;
    }
    if (!isObject(entry) || entry.type !== "message" || typeof entry.id !== "string" || !isObject(entry.message)) continue;
    const message = entry.message;
    const at = recordedAt(entry);
    if (message.role === "user" || message.role === "assistant") {
      if (message.stopReason === "pending") continue;
      const content = message.content;
      const working = message.role === "assistant" && Array.isArray(content)
        && content.some((block) => isObject(block) && block.type === "toolCall" && block.name !== "ask_user_question");
      if (options.tools && message.role === "assistant" && Array.isArray(content)) {
        // Text and tool calls in the order the blocks have, so a fold never shows a tool before the note it followed.
        const id = entry.id;
        // A reply that only hands off or asks is the turn's answer, not a note on the way to work.
        const working = content.some(isWorkCall);
        const started = options.live && typeof message.timestamp === "number" ? { started: message.timestamp } : {};
        const alone = content.filter((block) => isObject(block) && block.type === "toolCall").length === 1;
        assistantParts(id, content, at).forEach(({ said, calls }, index) => {
          push(said && { ...said, ...(working ? { interim: true as const } : {}), ...started });
          pushTools(id, `${id}:w${index}`, calls, at, alone);
        });
      } else {
        const body = typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : "";
        const sent = message.role === "user" ? picturesOf(content) : {};
        let said = item(entry.id, message.role, body, at);
        // A message of pictures alone is still a message.
        if (sent.pictures) said = { ...(said ?? { id: entry.id, role: "user", text: "", ...(at === undefined ? {} : { at }) }), ...sent };
        if (options.forks && said?.role === "user" && !said.truncated) {
          const token = forkPromptToken(entry);
          if (token) said.forkToken = token;
        }
        const versions = said?.role === "user" && options.versions?.get(entry.id);
        if (said && versions) said.versions = versions;
        push(said && working ? { ...said, interim: true } : said);
      }
      if (message.role !== "assistant" || !Array.isArray(content)) continue;
      for (const block of content) {
        if (!isObject(block) || block.type !== "toolCall" || block.name !== "ask_user_question" || typeof block.id !== "string") continue;
        const params = questions(block.arguments);
        if (!params || pending.has(block.id)) continue;
        pending.set(block.id, params);
        const exchange = item(`${entry.id}:question:${block.id}`, "question", params.map((q) => [q.question, ...q.options.map((o, i) => `${i + 1}. ${o.label} — ${o.description}`)].join("\n")).join("\n\n"), at);
        if (exchange) push({ ...exchange, toolCallId: block.id });
      }
    } else if (message.role === "toolResult" && waiting.has(message.toolCallId)) settleTool(message, at);
    else if (message.role === "toolResult" && message.toolName === "ask_user_question" && typeof message.toolCallId === "string" && message.isError !== true) {
      const params = pending.get(message.toolCallId);
      if (!params) continue;
      const answer = answerOf(message.details, params);
      const said = answer && item(entry.id, "answer", answer.text, at);
      if (said) {
        const { exchange, cut } = boundedExchange(answer.exchange);
        push({ ...said, ...(cut ? { truncated: true } : {}), toolCallId: message.toolCallId, exchange });
      }
      pending.delete(message.toolCallId);
    }
  }

  for (const [id, { line }] of waiting) Object.assign(line, options.toolSoFar?.(id as string));

  let end = items.length;
  if (options.before !== undefined) {
    end = items.findIndex((item) => item.id === options.before);
    if (end === -1) throw new Error("Conversation cursor is no longer on the current branch");
  }
  let start = end;
  let bytes = 0;
  while (start > 0 && end - start < limit) {
    const size = Buffer.byteLength(JSON.stringify(items[start - 1])) + 1;
    if (bytes + size > PAGE_BYTES) break;
    bytes += size;
    start -= 1;
  }
  const page = items.slice(start, end);
  const before = start > 0 && start < end ? items[start]!.id : undefined;
  const notice = options.before === undefined ? options.notice : undefined;
  return {
    branchId: options.branchId,
    revision: createHash("sha256").update(JSON.stringify([before, page, ...(notice ? [notice] : [])])).digest("hex").slice(0, 24),
    items: page,
    ...(before === undefined ? {} : { before }),
    ...(notice ? { notice } : {}),
  };
}
