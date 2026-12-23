import { createHash } from "node:crypto";
import { isObject } from "./atomic-json.js";
import { actionDetail, actionTool, CONVERSATION_TOOLS } from "./tool-action.js";
import { promptHeadline } from "./prompt.js";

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
}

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

function answerText(details: unknown, params: Question[]): string | undefined {
  if (!isObject(details) || typeof details.cancelled !== "boolean" || !Array.isArray(details.answers)
    || details.answers.length > params.length || details.error !== undefined
    || (details.globalNote !== undefined && typeof details.globalNote !== "string")) return;
  if (details.cancelled) return "Questionnaire cancelled.";
  const seen = new Set<number>();
  const answers: { index: number; text: string }[] = [];
  for (const answer of details.answers) {
    if (!isObject(answer) || !Number.isInteger(answer.questionIndex)) return;
    const index = answer.questionIndex as number;
    const q = params[index];
    if (!q || seen.has(index) || answer.question !== q.question || (answer.notes !== undefined && typeof answer.notes !== "string")) return;
    seen.add(index);
    let response: string;
    if (answer.kind === "option") {
      if (q.multiSelect || typeof answer.answer !== "string" || !q.options.some((o) => o.label === answer.answer)) return;
      response = answer.answer;
    } else if (answer.kind === "custom") {
      if (typeof answer.answer !== "string" || !answer.answer.trim()) return;
      response = answer.answer;
    } else if (answer.kind === "multi") {
      if (!q.multiSelect || answer.answer !== null || !Array.isArray(answer.selected)
        || answer.selected.some((label) => typeof label !== "string" || !q.options.some((o) => o.label === label))
        || new Set(answer.selected).size !== answer.selected.length) return;
      response = answer.selected.length ? answer.selected.join(", ") : "No options selected.";
    } else return;
    const note = typeof answer.notes === "string" && answer.notes.trim() ? `\nNotes: ${answer.notes}` : "";
    answers.push({ index, text: `${q.question}\n${response}${note}` });
  }
  const sections = answers.sort((a, b) => a.index - b.index).map((a) => a.text);
  if (typeof details.globalNote === "string" && details.globalNote.trim()) sections.push(`Note: ${details.globalNote}`);
  return sections.length ? sections.join("\n\n") : undefined;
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
        const said = item(entry.id, message.role, body, at);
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
      const text = answerText(message.details, params);
      if (text !== undefined) push(item(entry.id, "answer", text, at));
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
