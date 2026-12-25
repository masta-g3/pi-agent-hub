import { createHash } from "node:crypto";
import { isObject } from "./atomic-json.js";
import { actionDetail, actionTool, CONVERSATION_TOOLS } from "./tool-action.js";
import { promptHeadline } from "./prompt.js";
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
   * in order, each a name and one short argument, never output. Absent from extensions that predate them.
   */
  tools?: ToolLine[];
  /** Tool calls in that run whose lines were not sent, past `TOOL_LINES_MAX`. */
  moreTools?: number;
  /** Only on an answer: its whole questionnaire, so one block shows both. Absent from extensions that predate it. */
  exchange?: Exchange;
  /** Only on your message: the pictures sent with it, never their bytes. Absent from extensions that predate them. */
  pictures?: PictureRef[];
  /** Pictures of that message past `IMAGE_COUNT_MAX`, only counted. */
  morePictures?: number;
}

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

export interface ToolLine { tool: string; detail?: string }

/** Tool lines one item carries; the rest are only counted. */
export const TOOL_LINES_MAX = 30;

export interface ConversationPage {
  branchId: string;
  revision: string;
  items: ConversationItem[];
  before?: string;
}

/**
 * A newest-page read whose `since` named this branch and revision: the transcript the reader holds is current, so no
 * items are sent. An extension that predates `since` always answers with the page.
 */
export interface ConversationUnchanged {
  branchId: string;
  revision: string;
  unchanged: true;
}

export type ConversationRead = ConversationPage | ConversationUnchanged;

/** The token a reader sends as `since` for the newest page it accepted. */
export const conversationToken = (page: { branchId: string; revision: string }) => `${page.branchId}:${page.revision}`;

const ITEM_BYTES = 64 * 1024;
const PAGE_BYTES = 240 * 1024;
const SHORTENED = "\n\nContent shortened — Open in Pi";

type RecordValue = Record<string, unknown>;
type Question = { question: string; options: { label: string; description: string }[]; multiSelect?: boolean };

/** Keep Markdown whitespace, but never transport terminal commands from message text. */
export function conversationText(value: string): string {
  return value
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/gu, "")
    .replace(/\x1bP[^\x1b]*(?:\x1b\\)/gu, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, "")
    .replace(/\x1b[@-_]/gu, "")
    .replace(/\r\n?/gu, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, "");
}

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
 * The newest assistant text since your last message on the supplied branch, read from its end; no search and
 * no file access. An agent still working on a new message has said nothing yet, so its old answer is not shown.
 */
export function lastAssistantText(branch: readonly unknown[], maxChars: number): string | undefined {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (isObject(entry) && entry.type === "message" && isObject(entry.message) && entry.message.role === "user") return undefined;
    if (!isObject(entry) || entry.type !== "message" || !isObject(entry.message) || entry.message.role !== "assistant" || entry.message.stopReason === "pending") continue;
    const content = entry.message.content;
    const body = conversationText(typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : "").trim();
    if (!body) continue;
    const chars = [...body];
    return chars.length <= maxChars ? body : `${chars.slice(0, maxChars).join("")}…`;
  }
}

/**
 * Your latest message on the supplied branch as the overview's one prompt line (`promptHeadline()`), read from its end
 * like `lastAssistantText()`. Only a user message counts: shell output, tool results and extension messages are not
 * prompts. A message whose expansion markup cannot be read safely gives no line, never an older prompt.
 */
export function lastPrompt(branch: readonly unknown[]): string | undefined {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!isObject(entry) || entry.type !== "message" || !isObject(entry.message) || entry.message.role !== "user" || entry.message.stopReason === "pending") continue;
    const content = entry.message.content;
    return promptHeadline(conversationText(typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : ""));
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

function textOf(blocks: readonly unknown[]): string {
  return blocks.filter((block) => isObject(block) && block.type === "text" && typeof block.text === "string").map((block) => (block as { text: string }).text).join("\n");
}

/** A message's blocks cut where text follows a tool call: each part is its text and the tool calls after it, in block order. */
function messageParts(content: readonly unknown[]): { text: string; calls: RecordValue[] }[] {
  const parts: { blocks: unknown[]; calls: RecordValue[] }[] = [{ blocks: [], calls: [] }];
  for (const block of content) {
    if (!isObject(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      if (parts.at(-1)!.calls.length) parts.push({ blocks: [], calls: [] });
      parts.at(-1)!.blocks.push(block);
    } else if (block.type === "toolCall" && typeof block.name === "string" && !CONVERSATION_TOOLS.has(block.name)) parts.at(-1)!.calls.push(block);
  }
  return parts.map((part) => ({ text: textOf(part.blocks), calls: part.calls }));
}

function addTools(target: ConversationItem, calls: readonly RecordValue[], cwd: string | undefined): void {
  for (const call of calls) {
    if ((target.tools?.length ?? 0) >= TOOL_LINES_MAX) { target.moreTools = (target.moreTools ?? 0) + 1; continue; }
    const tool = actionTool(call.name as string);
    if (!tool) { target.moreTools = (target.moreTools ?? 0) + 1; continue; }
    const detail = actionDetail(call.name as string, call.arguments, cwd);
    (target.tools ??= []).push({ tool, ...(detail ? { detail } : {}) });
  }
}

/**
 * Projects only the supplied active branch. It never reads or mutates Pi session files. With `tools`, items also carry
 * the agent's tool lines (name and one short argument, never output); without it the page is the notes-only projection
 * the terminal's Conversation view reads.
 */
export function readConversation(
  branch: readonly unknown[],
  options: { branchId: string; before?: string; limit?: number; tools?: boolean; forks?: boolean; cwd?: string },
): ConversationPage {
  const items: ConversationItem[] = [];
  const pending = new Map<string, Question[]>();
  const push = (value: ConversationItem | undefined) => { if (value) items.push(value); };
  /** Tool calls attach to the agent's note they follow; a run with no note before it gets one empty note of its own. */
  const pushTools = (id: string, calls: readonly RecordValue[], at: number | undefined) => {
    if (!calls.length) return;
    let target = items.at(-1);
    if (target?.role !== "assistant" || !target.interim) {
      target = { id, role: "assistant", text: "", interim: true, ...(at === undefined ? {} : { at }) };
      items.push(target);
    }
    addTools(target, calls, options.cwd);
  };
  for (const entry of branch) {
    if (isObject(entry) && entry.type === "compaction" && typeof entry.id === "string") {
      const stamp = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
      const before = typeof entry.tokensBefore === "number" && entry.tokensBefore >= 1000 && entry.tokensBefore < 1e9 ? ` from ${Math.round(entry.tokensBefore / 1000)}k tokens` : "";
      push(item(entry.id, "compaction", `Context compacted${before}`, Number.isFinite(stamp) ? stamp : undefined));
      continue;
    }
    if (!isObject(entry) || entry.type !== "message" || typeof entry.id !== "string" || !isObject(entry.message)) continue;
    const message = entry.message;
    const recorded = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
    const at = Number.isFinite(recorded) ? recorded : undefined;
    if (message.role === "user" || message.role === "assistant") {
      if (message.stopReason === "pending") continue;
      const content = message.content;
      const working = message.role === "assistant" && Array.isArray(content)
        && content.some((block) => isObject(block) && block.type === "toolCall" && block.name !== "ask_user_question");
      if (options.tools && message.role === "assistant" && Array.isArray(content)) {
        // Text and tool calls in the order the blocks have, so a fold never shows a tool before the note it followed.
        // The first text keeps `<entryId>`, as the notes-only page names it; later texts are `<entryId>:t<n>`.
        const id = entry.id;
        // A reply that only hands off or asks is the turn's answer, not a note on the way to work.
        const working = content.some((block) => isObject(block) && block.type === "toolCall" && typeof block.name === "string" && !CONVERSATION_TOOLS.has(block.name));
        let texts = 0;
        messageParts(content).forEach((part, index) => {
          const said = part.text.trim() ? item(texts ? `${id}:t${texts}` : id, "assistant", part.text, at) : undefined;
          if (said) texts += 1;
          push(said && working ? { ...said, interim: true } : said);
          pushTools(`${id}:w${index}`, part.calls, at);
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
    } else if (message.role === "toolResult" && message.toolName === "ask_user_question" && typeof message.toolCallId === "string" && message.isError !== true) {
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

  let end = items.length;
  if (options.before !== undefined) {
    end = items.findIndex((item) => item.id === options.before);
    if (end === -1) throw new Error("Conversation cursor is no longer on the current branch");
  }
  const limit = Math.min(20, Math.max(1, Math.floor(options.limit ?? 20)));
  let start = end;
  let bytes = 0;
  while (start > 0 && end - start < limit) {
    const size = Buffer.byteLength(JSON.stringify(items[start - 1])) + 1;
    if (bytes + size > PAGE_BYTES) break;
    bytes += size;
    start -= 1;
  }
  const page: ConversationPage = {
    branchId: options.branchId,
    revision: createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 24),
    items: items.slice(start, end),
  };
  if (start > 0 && start < end) page.before = items[start]!.id;
  return page;
}
