// What a person typed, apart from what Pi expanded into the message. Shared by the bridge, which sends the overview's
// prompt line, and the phone, which loads the compiled file at /prompt.js: so this module imports nothing and uses no Node API.

export interface PromptPart { kind: "skill" | "file"; name: string; body: string }

const SKILL_HEAD = /^<skill name="([^"]+)" location="[^"]+">\n/u;
const FILE_HEAD = /^<file name="([^"]+)">/u;
/**
 * A line that starts as Pi's expansion markup; left over after parsing, it is a block Pi's shapes did not match, also
 * after other text: Alt+Up in Pi joins waiting messages, expanded ones included, into one.
 */
const EXPANSION_HEAD = /^\s*<(?:skill|file) name="/mu;
/** Characters of the overview's prompt line, before its ellipsis. */
export const PROMPT_LABEL_CHARS = 160;
const baseName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;
/** Two texts say the same thing: equal apart from spacing, letter case and closing punctuation. */
const wordsOf = (text: string) => text.toLowerCase().replace(/\s+/gu, " ").trim().replace(/[\s.!?…:;,]+$/u, "");
/** Whether your prompt only repeats a text shown beside it; the dashboard card and the web preview then leave it out. */
export const repeatsText = (prompt: string, shown: readonly (string | undefined)[]): boolean => shown.some((text) => Boolean(text) && wordsOf(text!) === wordsOf(prompt));
const oneLine = (text: string) => text.trim().replace(/\s+/gu, " ");

/** Pi's skill block, matched as Pi's own parser does: the first `\n</skill>` followed by the end or a blank line. */
function skillPart(text: string): { part: PromptPart; rest: string } | undefined {
  const head = SKILL_HEAD.exec(text);
  if (!head) return undefined;
  for (let end = text.indexOf("\n</skill>", head[0].length - 1); end !== -1; end = text.indexOf("\n</skill>", end + 1)) {
    const rest = text.slice(end + 9);
    if (rest === "" || (rest.startsWith("\n\n") && rest.length > 2)) {
      return { part: { kind: "skill", name: head[1]!, body: text.slice(head[0].length, end) }, rest: rest.slice(2) };
    }
  }
  return undefined;
}

/**
 * One leading `@file` block. Pi closes each with `</file>` on its own line, then a newline. A body or typed text can
 * mention that tag too, so a close must be followed by another block or by text with no further close; otherwise
 * the message is ambiguous and stays as typed.
 */
function filePart(text: string): { part: PromptPart; rest: string } | undefined {
  const head = FILE_HEAD.exec(text);
  if (!head) return undefined;
  const ends: number[] = [];
  for (let end = text.indexOf("</file>\n", head[0].length); end !== -1; end = text.indexOf("</file>\n", end + 1)) ends.push(end);
  // A close followed by the next block is certain; otherwise the only close must be the last mention of the tag.
  const end = ends.find((at) => text.startsWith("<file name=\"", at + 8))
    ?? (ends.length === 1 && !text.slice(ends[0]! + 8).includes("</file>") ? ends[0] : undefined);
  if (end === undefined) return undefined;
  return { part: { kind: "file", name: baseName(head[1]!), body: text.slice(head[0].length, end).replace(/^\n|\n$/gu, "") }, rest: text.slice(end + 8) };
}

/**
 * What a person typed, apart from what Pi expanded into the message: a `/skill` invocation and `@file` attachments.
 * Text that does not match Pi's exact block shapes stays as typed, so the transcript never hides what was sent.
 */
export function splitPrompt(text: string): { attachments: PromptPart[]; text: string } {
  const attachments: PromptPart[] = [];
  let rest = text;
  for (let found = filePart(rest); found; found = filePart(rest)) { attachments.push(found.part); rest = found.rest; }
  const skill = skillPart(rest);
  if (skill) { attachments.push(skill.part); rest = skill.rest; }
  return { attachments, text: attachments.length ? rest.trim() : text };
}

/** A prompt's one-line label for Jump to turn: the words typed, else the names of what Pi expanded, such as `/review`. */
export function promptLabel(text: string): string {
  const { attachments, text: typed } = splitPrompt(text);
  return oneLine(typed) || attachments.map((part) => `${part.kind === "skill" ? "/" : "@"}${part.name}`).join(" ");
}

/** A helper's whole task at most, before its ellipsis. */
export const HELPER_TASK_CHARS = 8_000;
/**
 * What a helper was asked, from its first prompt: `pi-tmux-subagents` sends the task as a file and adds its own contract
 * from `Context:` on. A prompt in another shape stays as it is.
 */
export function helperTask(prompt: string): string | undefined {
  const { attachments, text } = splitPrompt(prompt);
  const file = attachments.length === 1 && attachments[0]!.kind === "file" && !text ? attachments[0]!.body : prompt;
  const contract = file.lastIndexOf("\n\nContext:\n- Parent session id: ");
  const task = (contract > 0 ? file.slice(0, contract).replace(/^Task: /u, "") : file).trim();
  const chars = [...task];
  return chars.length > HELPER_TASK_CHARS ? `${chars.slice(0, HELPER_TASK_CHARS).join("")}…` : task || undefined;
}

/** A prompt that can be edited in a new session: whole, recorded and typed, with nothing Pi expanded folded away. */
export const editablePrompt = (item: { role: string; text: string; forkToken?: string; truncated?: boolean }): boolean =>
  item.role === "user" && Boolean(item.forkToken) && !item.truncated && !splitPrompt(item.text).attachments.length;

/**
 * The overview's line for your latest prompt: a skill as you typed it (`/review focus on tests`), else the words typed,
 * else the files' names, cut to `PROMPT_LABEL_CHARS`. Unlike the transcript, expansion markup that Pi's shapes do not
 * match gives no line at all, so no part of a skill or file body can show.
 */
export function promptHeadline(text: string): string | undefined {
  const { attachments, text: typed } = splitPrompt(text);
  if (EXPANSION_HEAD.test(typed)) return undefined;
  const skill = attachments.find((part) => part.kind === "skill");
  // A skill body that itself holds `</skill>` and a blank line could end the block early; the line is then unsafe.
  if (skill && typed.includes("</skill>")) return undefined;
  const label = skill ? oneLine(`/${skill.name} ${typed}`) : promptLabel(text);
  const chars = [...label];
  if (!label) return undefined;
  return chars.length > PROMPT_LABEL_CHARS ? `${chars.slice(0, PROMPT_LABEL_CHARS).join("")}…` : label;
}

/** A note Pi adds after the words of a message with pictures: it converted, resized or left out one of them. */
const IMAGE_NOTE = String.raw`\[Image(?:: original \d+x\d+, displayed at [^\]\n]*| converted from [^\]\n]*| omitted: [^\]\n]*)\]`;
const IMAGE_NOTES_END = new RegExp(`(?:^|\\n\\n)${IMAGE_NOTE}(?:\\n${IMAGE_NOTE})*$`, "u");
const IMAGE_NOTE_LINE = new RegExp(`^${IMAGE_NOTE}$`, "mu");

/** What the readers below need of a `ConversationItem`. */
interface PromptItem { role: string; text: string; truncated?: boolean; pictures?: readonly unknown[]; morePictures?: number }

/**
 * A recorded message as you typed it, for the reply box: a skill as its command (`/review focus on tests`), a message
 * with files or pictures as its words. Nothing for one that is shortened, has no words, or where what Pi added cannot
 * be told from them.
 */
export function recallText(item: PromptItem): string | undefined {
  if (item.role !== "user" || item.truncated) return undefined;
  const { attachments, text } = splitPrompt(item.text);
  // A body that itself holds a closing tag could end its block early and show here.
  if (EXPANSION_HEAD.test(text) || (attachments.length && /<\/(?:skill|file)>/u.test(text))) return undefined;
  const typed = item.pictures?.length || item.morePictures ? text.replace(IMAGE_NOTES_END, "") : text;
  if (IMAGE_NOTE_LINE.test(typed)) return undefined;
  const skill = attachments.find((part) => part.kind === "skill");
  return (skill ? `/${skill.name} ${typed}`.trim() : typed.trim() && typed) || undefined;
}

/** Pi's own editor keeps as many. */
export const RECALL_MAX = 100;
/** The messages Up can bring back, newest first, as far as they are read; `before` and `branchId` name the next older page. */
export interface PromptHistory { branchId: string; before?: string; texts: string[] }
type HistoryPage = { branchId: string; before?: string; items: readonly PromptItem[] };

function addPrompts(texts: string[], items: readonly PromptItem[]): void {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const text = recallText(items[index]!);
    // The same message sent several times in a row counts once.
    if (text !== undefined && text !== texts.at(-1) && texts.length < RECALL_MAX) texts.push(text);
  }
}

export function promptHistory({ branchId, before, items }: HistoryPage): PromptHistory {
  const texts: string[] = [];
  addPrompts(texts, items);
  return { branchId, ...(before === undefined ? {} : { before }), texts };
}

/** Read older pages with `older` until `history` has as many messages as `wanted()` asks for, or there are no more. */
export async function readBack(history: PromptHistory, wanted: () => number, older: (cursor: { before: string; branchId: string }) => Promise<HistoryPage>): Promise<void> {
  while (history.before !== undefined && history.texts.length < Math.min(wanted(), RECALL_MAX)) {
    const { before } = history;
    const page = await older({ before, branchId: history.branchId });
    // Another read of this history, one the reader let go of, already added this page.
    if (history.before !== before) continue;
    history.before = page.before;
    addPrompts(history.texts, page.items);
  }
}

/** `id`: Hub still holds it, so it can be changed; without one Pi has it, or it was typed there. */
export interface QueuedMessage { text: string; delivery: "steer" | "followUp"; images?: number; id?: string }
/** Messages waiting for the agent, in the order Pi takes them, as the bridge sends them: one line each, and how many more. */
export interface QueuedMessages { messages: QueuedMessage[]; more?: number }
export const QUEUED_MAX = 8;
/** What both overviews show of them, before their count. */
const QUEUED_SHOWN = 2;
/** When Pi takes a waiting message, as the dashboard's card and the web preview say it. */
export const QUEUED_WHEN = { steer: "after this step", followUp: "when the agent finishes" } as const;
/** The same on the web, in full: under its message in the conversation, the preview and a subagent's page. */
export const QUEUED_SENT = { steer: `Waiting · goes in ${QUEUED_WHEN.steer}`, followUp: `Waiting · goes in ${QUEUED_WHEN.followUp}` } as const;

/** A waiting message's one line. Pi records a `/skill:<name>` expanded; both forms give the same line. */
export const queuedLabel = (text: string): string | undefined => promptHeadline(text.replace(/^\/skill:(?=\S)/u, "/"));

/**
 * The overview's lines for the messages waiting in Pi's queue, no text twice and none that `shown` already has. `rest`
 * counts the others, so what waits is never understated.
 */
export function queuedLines(queued: QueuedMessages | undefined, shown: readonly (string | undefined)[]): { lines: QueuedMessage[]; rest: number } {
  const lines: QueuedMessage[] = [];
  for (const message of queued?.messages ?? []) {
    if (lines.length < QUEUED_SHOWN && !repeatsText(message.text, [...shown, ...lines.map((line) => line.text)])) lines.push(message);
  }
  return { lines, rest: (queued?.messages.length ?? 0) + (queued?.more ?? 0) - lines.length };
}
/** The count under them; on its own when each text already shows. */
export const queuedRest = (lines: number, rest: number): string | undefined => rest ? `${rest} ${lines ? "more" : "waiting"}` : undefined;
