// The agent's earlier messages of one turn, as rows: shared by the dashboard card and the web page, which loads the
// compiled file. So it uses no Node API and imports only the transcript beside it.
import type { ConversationItem, ConversationPage, ConversationRead, Exchange, LiveText, TurnMessages } from "./conversation.js";
import { acceptPage, newTranscript, type Transcript } from "./transcript.js";

/** Rows shown at first, the newest ones, and how many more **Show older** adds of those already read. */
export const EARLIER_SHOWN = 6;
export const EARLIER_MORE = 10;

/** What is read of one turn. `first` is the oldest row shown: set by a read, so a message that joins never drops one. */
export interface Earlier { chat: Transcript; turn: Pick<TurnMessages, "branchId" | "user">; first?: string }
/** The turn's messages as the bridge last gave them. */
export interface TurnWords { writing?: boolean; lastMessageAt?: number; turn: TurnMessages }

export const newEarlier = ({ branchId, user }: TurnMessages): Earlier => ({ chat: newTranscript(), turn: { branchId, user } });
/** Whether what was read still belongs to the turn on screen. */
export const sameTurn = ({ turn }: Earlier, now: TurnMessages | undefined): boolean => now?.branchId === turn.branchId && now.user === turn.user;
/** How many messages come before the latest one; unknown from an older bridge. */
export const earlierCount = (turn: TurnMessages | undefined): number | undefined => turn && Math.max(0, turn.messages - 1);

/**
 * The messages before the latest one, as far as they are read: the conversation's own items after your message, by id. A
 * message still being written has none yet; once recorded it is known by its own time.
 */
export function earlierMessages({ chat, turn }: Earlier, { writing, lastMessageAt, turn: { latest } }: TurnWords): ConversationItem[] {
  const from = chat.items.slice(chat.items.findIndex((item) => item.id === turn.user) + 1);
  // A page can already hold your next message: what follows it is another turn's.
  const next = from.findIndex((item) => item.role === "user");
  const said = (next < 0 ? from : from.slice(0, next)).filter((item) => item.role === "assistant" && item.text.trim());
  const end = said.findIndex((item) => writing ? item.started === lastMessageAt : item.id === latest);
  return end < 0 ? said : said.slice(0, end);
}
/**
 * What is read is this turn's: it holds your message, the latest one (by id, or by its start once a message that was being
 * written is recorded), or a row proven before, as pages only join without a gap. A page alone can be a newer turn's.
 */
const proven = ({ chat, turn, first }: Earlier, { writing, lastMessageAt, turn: { latest } }: TurnWords) => chat.items.some((item) =>
  item.id === turn.user || item.id === first || (writing ? item.started !== undefined && item.started === lastMessageAt : item.id === latest));
/** Older pages can still hold messages of this turn. */
const unread = ({ chat, turn }: Earlier) => chat.before !== undefined && !chat.items.some((item) => item.id === turn.user);

/** The rows to draw, oldest first (none until a read reached this turn, so another turn's never show), and whether **Show older** has any to add. */
export function earlierRows(earlier: Earlier, words: TurnWords): { rows: ConversationItem[]; older: boolean } {
  const said = earlierMessages(earlier, words);
  const from = said.findIndex((item) => item.id === earlier.first);
  return from < 0 ? { rows: [], older: false } : { rows: said.slice(from), older: from > 0 || unread(earlier) };
}
/** A drawing among the rows, by its call; `at` is that of the note it follows. */
export interface EarlierDrawing { call: string; title?: string; at?: number }
/** The rows with the turn's answered questions and its drawings where they came, without the drawings in `shown`; ones older than the first row wait for it. */
export function withAsides({ chat, turn }: Earlier, { rows, older }: { rows: ConversationItem[]; older: boolean }, shown: ReadonlySet<string>): (ConversationItem | EarlierDrawing)[] {
  const user = chat.items.findIndex((item) => item.id === turn.user);
  if (!rows.length && user < 0) return rows;
  const from = chat.items.slice(older ? chat.items.indexOf(rows[0]!) : user + 1);
  const next = from.findIndex((item) => item.role === "user");
  return (next < 0 ? from : from.slice(0, next)).flatMap((item) => [
    ...(item.exchange || rows.includes(item) ? [item] : []),
    ...(item.tools ?? []).flatMap(({ widget, call, detail }) => widget && call && !shown.has(call) ? [{ call, ...(detail ? { title: detail } : {}), ...(item.at === undefined ? {} : { at: item.at }) }] : []),
  ]);
}
/** An answered questionnaire on one line: what you chose or typed, then what was asked. */
export function exchangeTitle({ questions, cancelled }: Exchange): { answer: string; question: string } {
  const answers = questions.flatMap((q) => [...q.options.filter((option) => option.chosen).map((option) => option.label), ...(q.typed ? [messageTitle(q.typed)] : [])]);
  return { answer: cancelled ? "Cancelled" : answers.join(", ") || "Not answered", question: questions.map((q) => messageTitle(q.question)).join(" ") };
}
/** Back to the newest rows; none while what is read is not proven to be this turn's. */
export function showNewest(earlier: Earlier, words: TurnWords): void {
  if (!proven(earlier, words)) { earlier.first = undefined; return; }
  earlier.first = earlierMessages(earlier, words).at(-EARLIER_SHOWN)?.id ?? earlierMessages(earlier, words)[0]?.id;
}

/**
 * Reads until what is there is proven to be this turn's with `EARLIER_SHOWN` rows, or your own message is reached: a page
 * can hold tool calls alone, or only a newer turn. With `older` it first shows more of what is read, and reads one more message or
 * further only when all of it shows. `newest` gives nothing when nothing changed. Each read may throw; `current()` false
 * stops the walk without a change.
 */
export async function readEarlier(earlier: Earlier, words: TurnWords, older: boolean, current: () => boolean, read: {
  newest: () => Promise<ConversationPage | undefined>; before: (cursor: string) => Promise<ConversationPage>;
}): Promise<void> {
  const { chat } = earlier;
  const count = () => earlierMessages(earlier, words).length;
  const at = () => earlierMessages(earlier, words).findIndex((item) => item.id === earlier.first);
  let want = EARLIER_SHOWN;
  if (older) {
    if (at() > 0) { showMore(earlier, words); return; }
    want = count() + 1;
  } else {
    const page = await read.newest();
    if (!current()) return;
    if (page) acceptPage(chat, page);
  }
  while (unread(earlier) && (count() < want || !proven(earlier, words))) {
    const page = await read.before(chat.before!);
    if (!current()) return;
    acceptPage(chat, page, true);
  }
  if (older) showMore(earlier, words);
  // The first read, or one that could not join what was there.
  else if (at() < 0) showNewest(earlier, words);
}
function showMore(earlier: Earlier, words: TurnWords): void {
  const said = earlierMessages(earlier, words);
  earlier.first = said[Math.max(0, said.findIndex((item) => item.id === earlier.first) - EARLIER_MORE)]?.id;
}

// ---- the whole of a message the state cut ----

/** A session's state carries its latest message up to here, so a poll stays small; the conversation has the rest. */
export const LAST_MESSAGE_CHARS = 2_000;
/** A message still being written is read again this long after the last read. */
const WRITING_READ_MS = 1_500;

/** A message as the state gives it. */
export interface StateMessage { text: string; at?: number; writing?: boolean }
export interface WholeMessage {
  of: StateMessage;
  /** What was read of it; `partial` while the conversation holds only the start of one still being written. */
  text?: string; partial?: boolean;
  token?: string; readAt?: number; loading?: boolean; error?: string;
}

export const isCut = (text: string): boolean => text.endsWith("\u2026") && [...text].length > LAST_MESSAGE_CHARS;

/** What is known of this message's whole text, or undefined when the state has all of it. One read before it was recorded keeps its text. */
export function wholeOf(was: WholeMessage | undefined, of: StateMessage): WholeMessage | undefined {
  if (!isCut(of.text)) return undefined;
  if (was?.of.text !== of.text) return { of };
  return was.of.at === of.at && Boolean(was.of.writing) === Boolean(of.writing) ? was : { of, text: was.text, partial: was.partial, token: was.token };
}
/** Whether it has to be read now. A failed read waits for the reader. */
export const wantsWhole = ({ of, readAt, loading, error }: WholeMessage, now: number): boolean =>
  !loading && error === undefined && (readAt === undefined || Boolean(of.writing) && now - readAt >= WRITING_READ_MS);

/** The message in a page, known by its time and its start. */
export function findWhole(of: StateMessage, items: readonly ConversationItem[], live?: LiveText): { text: string; partial?: boolean } | undefined {
  const start = of.text.slice(0, -1);
  const is = (text: string, at: number | undefined) => (of.at === undefined || at === of.at) && text.trimStart().startsWith(start);
  if (of.writing && live && is(live.text, live.at)) return { text: live.text, ...(live.truncated ? { partial: true } : {}) };
  const item = [...items].reverse().find((each) => each.role === "assistant" && is(each.text, of.writing ? each.started : each.at));
  return item && { text: item.text };
}

/** Reads back from the newest page until the message is there: many tool calls can follow it. Its outcome is kept in `whole`. */
export async function readWhole(whole: WholeMessage, now: () => number, current: () => boolean, read: {
  newest: (since?: string) => Promise<ConversationRead>; before: (cursor: string, branchId: string) => Promise<ConversationPage>;
}): Promise<void> {
  whole.loading = true;
  whole.error = undefined;
  try {
    let page = await read.newest(whole.token);
    if ("unchanged" in page && !findWhole(whole.of, [], page.live)) page = await read.newest();
    const token = `${page.branchId}:${page.revision}`;
    let found = findWhole(whole.of, "unchanged" in page ? [] : page.items, page.live);
    while (!found && "items" in page && page.before !== undefined && current()) {
      page = await read.before(page.before, page.branchId);
      found = findWhole(whole.of, page.items);
    }
    if (!current()) return;
    if (!found) throw new Error("The conversation changed");
    Object.assign(whole, { text: found.text, partial: found.partial, token });
  } catch (error) { whole.error = error instanceof Error ? error.message : String(error); }
  finally { whole.loading = false; whole.readAt = now(); }
}

// ---- a message's title ----

const TITLE_CHARS = 200;
/** Enough of a line for a title once its marks are gone, so a line of any length costs the same. */
const LINE_CHARS = 1_000;
const FENCE = /^(`{3,}|~{3,})/u;
/** A rule, a heading's underline, a table's separator row, a link definition or a comment: no words of their own. */
const WORDLESS = /^(?:[-*_=]([ \t]*[-*_=])*|\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-*:?[ \t]*)*|\[[^\]]+\]:[ \t].*|<!--.*-->)$/u;
const BLOCK_MARK = /^(?:#{1,6}(?:[ \t]+|$)|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+)/u;

/** One line without its Markdown marks. Code keeps its characters, and so do names such as `snake_case`. */
function plainLine(source: string): string {
  let line = source.slice(0, LINE_CHARS).trim();
  for (let mark = BLOCK_MARK.exec(line); mark; mark = BLOCK_MARK.exec(line)) line = line.slice(mark[0].length).trimStart();
  if (line.startsWith("|")) line = line.replace(/^\||\|$/gu, "").split("|").map((cell) => cell.trim()).filter(Boolean).join(", ");
  else line = line.replace(/[ \t]+#+$/u, "");
  const kept: string[] = [];
  const keep = (text: string) => `\u0000${kept.push(text) - 1}\u0000`;
  return line
    .replaceAll("\u0000", "")
    .replace(/\\([!-/:-@[-`{-~])|(`+)(.+?)(?<!`)\2(?!`)/gu, (_all, sign: string | undefined, _ticks, code: string) => keep(sign ?? code.trim()))
    // Twice: a picture can be a link's text.
    .replace(LINK, "$1").replace(LINK, "$1")
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/giu, "$1")
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/gu, "$1").replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/gu, "$1")
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, "$1")
    // Bold that goes on in the next line.
    .replace(/^\*\*(?=\S)|(?<=\S)\*\*$/gu, "")
    .replace(/\u0000(\d+)\u0000/gu, (_all, index: string) => kept[Number(index)]!)
    .replace(/\s+/gu, " ").trim();
}
const LINK = /!?\[([^[\]]*)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:[ \t]+"[^"]*")?\)/gu;

/**
 * A message's own first line as plain text, never a summary: a heading's words, a list's first item, a table's first row.
 * Code that leads gives way to the first words after it. Each screen cuts it to its width.
 */
export function messageTitle(text: string): string {
  let fence: string | undefined;
  let code: string | undefined;
  for (const [raw] of text.matchAll(/[^\n]+/gu)) {
    const line = raw.trim();
    const mark = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (mark?.startsWith(fence) && line === mark) fence = undefined;
      else code ??= line || undefined;
      continue;
    }
    if (mark) { fence = mark; continue; }
    const title = !line || WORDLESS.test(line.slice(0, LINE_CHARS)) ? "" : plainLine(line);
    if (title) return cut(title);
  }
  return cut(code ?? text.trim().replace(/\s+/gu, " "));
}
const cut = (title: string) => { const chars = [...title]; return chars.length > TITLE_CHARS ? `${chars.slice(0, TITLE_CHARS).join("").trimEnd()}…` : title; };
