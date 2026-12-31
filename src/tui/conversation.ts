import { glyphs, unicode } from "./glyphs.js";
import { conversationDashboardFooter } from "./dashboard-commands.js";
import { hyperlink, Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi, type MarkdownTheme } from "@earendil-works/pi-tui";
import { conversationText as cleanMarkdown, type ConversationItem, type ConversationPage, type Exchange, type LiveText, type ToolDetail, type ToolLine } from "../core/conversation.js";
import { acceptPage, callParts, callResult, clearTranscript, groupSummary, partsSummary, runParts, RUNNING_CELLS, runSummary, shownItems, soleCall, type RunPart, type SummaryPart, type Transcript } from "../core/transcript.js";
import type { ConversationNotice } from "../core/turn.js";
import { sameInteractionTarget, type InteractionTarget, type SessionInteractionState } from "../core/session-interaction.js";
import { styleToken, type SessionsTheme, type ThemeToken } from "./theme.js";

export { conversationText as cleanMarkdown } from "../core/conversation.js";

export function renderMarkdown(text: string, width: number, theme?: SessionsTheme, emphasis = false): string[] {
  const token = (name: ThemeToken) => (value: string) => theme ? styleToken(theme, name, value) : value;
  const normal = token("text");
  const bold = (value: string) => `\u001b[1m${normal(value)}\u001b[22m`;
  // With emphasis, commands and paths take the accent, so what you can run or open stands out from prose.
  const code = emphasis ? token("accent") : normal;
  const markdownTheme: MarkdownTheme = {
    heading: emphasis ? (value) => bold(token("accent")(value)) : token("accent"), link: normal, linkUrl: token("muted"), code, codeBlock: normal,
    codeBlockBorder: token("border"), quote: normal, quoteBorder: token("border"), hr: token("border"),
    listBullet: token("accent"), bold: emphasis ? bold : normal, italic: normal, strikethrough: normal, underline: normal,
  };
  return new Markdown(cleanMarkdown(text), 0, 0, markdownTheme, { color: normal }).render(Math.max(1, width))
    .map(line => truncateToWidth(line, Math.max(1, width)));
}

/**
 * One selected identity, one request in flight per target. A new target polls at once, even while an
 * earlier target's request hangs; that late reply is dropped. No timer or transcript persistence.
 */
export class SelectedInteractionObserver {
  target?: InteractionTarget;
  state?: SessionInteractionState;
  error?: string;
  private inFlight?: number;
  private generation = 0;
  private observedAt = -Infinity;
  /** How many states were read; a throttled `poll()` reads none. */
  reads = 0;
  setTarget(target?: InteractionTarget): void {
    if (sameInteractionTarget(this.target, target)) return;
    this.target = target;
    this.state = undefined;
    this.error = undefined;
    this.observedAt = -Infinity;
    this.generation++;
  }
  invalidate(): void { this.observedAt = -Infinity; }
  /**
   * Reads the target's state, then `read` for anything else. `current()` tells `read` whether its reply
   * still belongs to the selection. Resolves false when the target changed while this call waited.
   */
  async poll(now: number, readState: (target: InteractionTarget) => Promise<SessionInteractionState>, read?: (target: InteractionTarget, current: () => boolean) => Promise<void>): Promise<boolean> {
    if (!this.target || this.inFlight === this.generation || now - this.observedAt < 1000) return true;
    const target = this.target;
    const generation = this.generation;
    const current = () => generation === this.generation;
    this.inFlight = generation;
    this.observedAt = now;
    try {
      const state = await readState(target);
      if (!current()) return false;
      this.state = state;
      this.reads++;
      this.error = undefined;
      if (read) await read(target, current);
    } catch (error) {
      if (current()) {
        this.state = undefined;
        this.error = error instanceof Error ? error.message : String(error);
      }
    } finally { if (this.inFlight === generation) this.inFlight = undefined; }
    return current();
  }
}

/** An answered questionnaire as one block: each question, what you chose or typed, your note, and the options you left. */
function renderExchange(exchange: Exchange, width: number, theme?: SessionsTheme): string[] {
  const line = (token: ThemeToken, lead: string, text: string) => wrapTextWithAnsi(cleanMarkdown(text), Math.max(1, width - visibleWidth(lead)))
    .map((part, index) => { const value = (index ? " ".repeat(visibleWidth(lead)) : lead) + part; return theme ? styleToken(theme, token, value) : value; });
  const chose = `${glyphs.ready} `;
  const blocks = exchange.questions.map(({ question, options, typed, note, unanswered }) => {
    const chosen = options.filter((option) => option.chosen);
    const others = options.filter((option) => !option.chosen);
    return [
      ...renderMarkdown(question, width, theme),
      ...chosen.flatMap(({ label, description }) => line("accent", chose, description ? `${label} ${glyphs.dash} ${description}` : label)),
      ...(typed ? line("accent", chose, typed) : []),
      ...(unanswered ? line("muted", "", "Not answered") : !exchange.cancelled && !chosen.length && !typed ? line("muted", "", "No options selected") : []),
      ...(note ? line("text", "Note: ", note) : []),
      ...(others.length ? line("muted", chosen.length || typed ? "Other options: " : "Options: ", others.map(({ label }) => label).join(", ")) : []),
    ];
  });
  return [...blocks.flatMap((block, index) => index ? ["", ...block] : block),
    ...(exchange.cancelled ? line("muted", "", "Cancelled without an answer") : []),
    ...(exchange.note ? line("text", "Note: ", exchange.note) : [])];
}

/** The shared run facts in the active glyph set. */
export const inGlyphs = (text: string) => text.replaceAll(unicode.ellipsis, glyphs.ellipsis).replaceAll(unicode.pendingStep, glyphs.pendingStep).replaceAll(unicode.range, glyphs.range).replaceAll("\u2212", "-");

/**
 * `run`: what the line this row is stands for: a turn's items, or the calls of one group. `target`: what Enter opens or closes here. `plain`: a note's text,
 * whose first line is no heading to keep in view. `item`: the item it belongs to, when `id` names a turn or call.
 */
interface TranscriptLine { id: string; offset: number; text: string; item?: string; run?: string[]; target?: string; plain?: true }
/** An opened call: its answer, or why there is none, and its rows as last wrapped. */
interface OpenCall { line: ToolLine; detail?: ToolDetail; error?: string; loading?: boolean; drawn?: { key: string; theme?: SessionsTheme; rows: string[] } }
const pictureCount = (count: number) => `${count} ${count === 1 ? "picture" : "pictures"}`;
/** What the agent does now; a call in flight has its age, which stays whole on a narrow pane. */
export interface LiveNow { text: string; running?: true; age?: string }
/** Notes shown of a working turn that is already long when it first shows; one row above stands for the earlier ones. */
const LATEST_NOTES = 5;
export class ConversationReader implements Transcript {
  /** `clock` times the running calls at each redraw. */
  constructor(private readonly clock: () => number = Date.now) {}
  items: ConversationItem[] = [];
  branchId?: string;
  revision?: string;
  before?: string;
  notice?: ConversationNotice;
  /** The row the view starts at, or with `above` the one under it; `item` is the loaded item it belongs to. */
  anchor?: { id: string; offset: number; item: string; run?: string; above?: true };
  following = true;
  newMessages = false;
  private lines: TranscriptLine[] = [];
  private top = 0;
  private height = 1;
  private revealId?: string;
  /** What the agent does now, while it works: the transcript's last row. Set before each render. */
  now?: LiveNow;
  /** The text so far of the message being written: the turn's newest note, outside the pages until Pi records it. Memory only. */
  live?: ConversationItem;
  /** The live text whose end the reader chose to follow. */
  private followed?: string;
  /** Answers that were read as live text: they take no heading over the rows on screen. */
  private adopted = new Set<string>();
  /** Items drawn while the agent worked: their turn stays as it is until the conversation is closed. */
  private kept = new Set<string>();
  /** Where a turn that was already long when it first showed starts; one row above stands for the earlier notes. */
  private starts = new Set<string>();
  /** Items of opened turns and calls of opened groups; any of them holds its line open, so an earlier page that extends it keeps it. */
  private openRuns = new Set<string>();
  /** The calls drawn as their own line. */
  private readonly soles = new Set<string>();
  private openCalls = new Map<string, OpenCall>();
  /** The row Enter acts on, while it is on screen. */
  private mark?: string;
  private shown: TranscriptLine[] = [];
  /** Each message's or note's rows as last wrapped. Never change an item in place: `acceptPage()` replaces a changed one, which drops its rows. */
  private drawn = new WeakMap<ConversationItem, { width: number; theme?: SessionsTheme; cutOff?: string; rows: TranscriptLine[] }>();
  clear(): void {
    clearTranscript(this);
    this.anchor = undefined; this.lines = []; this.top = 0; this.revealId = undefined;
    this.live = undefined; this.followed = undefined; this.adopted.clear();
    this.kept.clear(); this.starts.clear(); this.openRuns.clear(); this.soles.clear(); this.openCalls.clear(); this.mark = undefined; this.shown = [];
  }
  accept(page: ConversationPage, older = false): void {
    // Branches share message IDs, so the anchor and reveal must not carry over to another one.
    if (!older && this.branchId && this.branchId !== page.branchId) this.clear();
    // Older work joins an opened turn right under its line: the reader keeps the first row below it, not the line.
    const below = older && this.anchor?.run && this.lines[this.top]?.run?.some((id) => this.openRuns.has(id)) ? this.lines[this.top + 1] : undefined;
    if (below) this.anchor = { id: below.id, offset: below.offset, item: below.item ?? below.id, above: true };
    const hadItems = this.items.length > 0;
    const { newMessages } = this;
    const appended = acceptPage(this, page, older);
    // The message that was on screen as it was written is not new: its record takes the place of the live text.
    const endChosen = this.live !== undefined && this.followed === this.live.id;
    const written = older ? undefined : this.adoptLive();
    const arrived = appended.slice(written ? appended.indexOf(written) + 1 : 0);
    if (written && !arrived.length && this.revision) this.newMessages = newMessages;
    // A new message is revealed from its start; a first page opens at the end.
    // A question that arrived with its answer is not drawn: the answer's block is.
    // A record can be longer than the text that was on screen: its start stays in view, unless the reader chose the end.
    if (written && this.following && !endChosen) this.revealId = written.id;
    else if (hadItems && this.following && arrived.length) this.revealId = (arrived.find((item) => !item.interim && item.role !== "question") ?? shownItems(arrived)[0]!).id;
    const size = (item: ConversationItem) => Buffer.byteLength(item.text) + (item.exchange ? Buffer.byteLength(JSON.stringify(item.exchange)) : 0) + (item.tools ? Buffer.byteLength(JSON.stringify(item.tools)) : 0);
    let bytes = this.items.reduce((total, item) => total + size(item), 0);
    // Evict away from the visible anchor. The first retained stable item is a reloadable cursor.
    while (bytes > 1024 * 1024 && this.items.length > 1) {
      const evictNewest = this.anchor?.item === this.items[0]?.id || older && this.items.at(-1)?.id !== this.anchor?.item;
      const removed = evictNewest ? this.items.pop()! : this.items.shift()!;
      bytes -= size(removed);
      // The reader no longer holds the newest page its token names, so the next poll must read one.
      if (evictNewest) this.revision = this.notice = undefined;
      else this.before = this.items[0]?.id;
    }
  }
  /** The live text of a newest-page read, or none; `accept()` comes first when the read is a page. */
  takeLive(live: LiveText | undefined): void {
    const was = this.live;
    const id = live && `live:${live.at}`;
    if (was?.id === id && was?.text === live?.text) return;
    this.live = live && { id: id!, role: "assistant", interim: true, text: live.text, ...(live.truncated ? { truncated: true } : {}) };
    if (!live) return;
    if (!this.following) this.newMessages = true;
    // Followed until its first line reaches the top.
    else if (this.followed !== id) this.revealId ??= id;
  }
  /** Hands the live text's place to its record, the last text Pi recorded of that message. */
  private adoptLive(): ConversationItem | undefined {
    const live = this.live;
    const written = live && this.items.filter((item) => item.role === "assistant" && item.text.trim() && `live:${item.started}` === live.id).at(-1);
    if (!written) return undefined;
    // A final answer has its heading above the text.
    if (this.anchor?.id === live.id) this.anchor = { ...this.anchor, id: written.id, item: written.id, offset: this.anchor.offset + (written.interim ? 0 : 1) };
    if (this.anchor?.item === live.id) this.anchor = { ...this.anchor, item: written.id };
    if (this.kept.has(live.id)) for (const item of this.items) if (item.started === written.started) this.kept.add(item.id);
    if (!written.interim) this.adopted.add(written.id);
    this.live = undefined;
    return written;
  }
  scroll(delta: number): void {
    this.following = false;
    this.top = Math.max(0, Math.min(Math.max(0, this.lines.length - this.height), this.top + delta));
    const line = this.lines[this.top];
    // Back at the end by hand: it follows again.
    if (delta > 0 && this.top + this.height >= this.lines.length) this.end();
    else if (line) this.anchorAt(line);
  }
  private anchorAt(line: TranscriptLine): void {
    this.anchor = { id: line.id, offset: line.offset, item: line.item ?? line.id, ...(line.run ? { run: line.run.at(-1)! } : {}) };
  }
  private targets(): string[] { return this.shown.flatMap((line) => line.target ? [line.target] : []); }
  /** Whether a turn or call is on screen to choose, and the chosen one. */
  get choice(): "none" | "some" | "chosen" { const targets = this.targets(); return !targets.length ? "none" : this.mark && targets.includes(this.mark) ? "chosen" : "some"; }
  /** Marks a turn or call: the first or last on screen, then the next one that way, scrolled to when it is off screen. */
  step(delta: 1 | -1): void {
    const targets = this.targets();
    const all = this.lines.flatMap((line) => line.target ? [line.target] : []);
    const next = this.mark && targets.includes(this.mark) ? all[all.indexOf(this.mark) + delta] : targets.at(delta > 0 ? 0 : -1)
      ?? (delta > 0 ? this.lines.slice(this.top) : this.lines.slice(0, this.top).reverse()).find((line) => line.target)?.target;
    if (!next) return;
    this.mark = next;
    const row = this.lines.findIndex((line) => line.target === next);
    const bottom = this.top + this.height - 1;
    // The chosen row stays where it is while the agent works on. A heading can take the first row, so one is spared.
    this.scroll(row < this.top ? row - this.top : row >= bottom ? row - bottom + 1 : 0);
    this.following = false;
    this.anchorAt(this.lines[this.top]!);
  }
  /**
   * Goes to your previous or next prompt from the first row on screen, or from the newest one at the live end. False
   * when no loaded one is that way.
   */
  jumpPrompt(delta: 1 | -1): boolean {
    if (this.following && delta > 0) return false;
    const prompts = new Set(this.items.filter((item) => item.role === "user").map((item) => item.id));
    const rows = this.lines.flatMap((line, row) => line.offset === 0 && prompts.has(line.id) ? [{ row, id: line.id }] : []);
    const next = delta > 0 ? rows.find(({ row }) => row > this.top) : this.following ? rows.at(-1) : rows.filter(({ row }) => row < this.top).at(-1);
    if (!next) return false;
    this.showPrompt(next.id);
    this.top = next.row;
    return true;
  }
  /** Puts a prompt's first row at the top, also near the end, where scrolling stops at the last full screen. */
  private showPrompt(id: string): void {
    this.following = false;
    this.revealId = undefined;
    this.anchor = { id, offset: 0, item: id };
  }
  /** Takes an older page a jump back asked for, and goes to its newest prompt; false when it holds none. */
  acceptPrompts(page: ConversationPage): boolean {
    const first = this.items[0];
    // The page is read for its prompt: what goes to make room for it is newer than the first item, never the page.
    if (first && this.branchId === page.branchId) {
      this.following = false;
      this.anchor = { id: first.id, offset: 0, item: first.id, ...(first.interim ? { run: first.id } : {}) };
    }
    this.accept(page, true);
    const older = this.items.slice(0, first ? this.items.findIndex((item) => item.id === first.id) : undefined);
    const prompt = older.filter((item) => item.role === "user").at(-1);
    if (prompt) this.showPrompt(prompt.id);
    return Boolean(prompt);
  }
  /** Opens or closes the marked turn or call, or the one drawn at `row`. */
  toggle(row?: number): boolean {
    const target = row === undefined ? this.targets().find((each) => each === this.mark) : this.shown[row]?.target;
    if (!target) return false;
    this.mark = target;
    const line = this.lines.findIndex((each) => each.target === target);
    // A call closed from inside its output leaves the reader at its line.
    if (line < this.top) this.top = line;
    this.scroll(0);
    const run = this.lines[line]?.run;
    if (run) {
      if (run.some((id) => this.openRuns.has(id))) for (const id of run) this.openRuns.delete(id);
      else this.openRuns.add(run.at(-1)!);
    } else if (target.startsWith("m:")) this.starts.delete(target.slice(2));
    else if (!this.openCalls.delete(target)) {
      const tool = this.items.flatMap((item) => item.tools ?? []).find((each) => each.call === target);
      if (tool) this.openCalls.set(target, { line: tool });
    }
    return true;
  }
  /** Opened calls to read: new ones, and those read before they ended. Each is given out once. */
  unread(): string[] {
    for (const tool of this.openCalls.size ? this.items.flatMap((item) => item.tools ?? []) : []) {
      const open = tool.call ? this.openCalls.get(tool.call) : undefined;
      if (open) open.line = tool;
    }
    const wanted = [...this.openCalls].filter(([, open]) => !open.loading && (!open.detail && !open.error || open.detail?.pending && !open.line.pending));
    for (const [, open] of wanted) open.loading = true;
    return wanted.map(([call]) => call);
  }
  showCall(call: string, read: { detail?: ToolDetail; error?: string }): void {
    const open = this.openCalls.get(call);
    if (open) Object.assign(open, { detail: undefined, error: undefined, ...read, loading: false, drawn: undefined });
  }
  /** An opened call's text, wrapped once for each width. */
  private callRows(open: OpenCall, live: boolean, width: number, theme?: SessionsTheme): string[] {
    const key = `${width}:${live}`;
    if (open.drawn?.key === key && open.drawn.theme === theme) return open.drawn.rows;
    const paint = (token: ThemeToken, text: string) => theme ? styleToken(theme, token, text) : text;
    const wrap = (token: ThemeToken, text: string, lead = "") => wrapTextWithAnsi(text.replaceAll("\t", "  "), Math.max(1, width - lead.length))
      .map((part, index) => paint(token, (index ? " ".repeat(lead.length) : lead) + part));
    const body = (text: string, diff: boolean) => text.replace(/\n$/u, "").split("\n").flatMap((line) => {
      const lead = diff ? /^[-+ ](?: *\d+ )?/u.exec(line)?.[0] ?? "" : "";
      return wrap(!diff ? "text" : line.startsWith("+") ? "toolDiffAdded" : line.startsWith("-") ? "toolDiffRemoved" : "muted", line.slice(lead.length), lead);
    });
    const rows = open.error ? wrap("muted", `Could not load this call ${glyphs.pendingStep} ${open.error}`) : !open.detail ? [paint("muted", `Loading${glyphs.ellipsis}`)] : (() => {
      const { path, sections, notes } = callParts(open.line, open.detail, live);
      const { link } = open.detail;
      // Each row of a long address opens the whole one.
      return [...(link ? wrapTextWithAnsi(link, Math.max(1, width)).map((part) => paint("accent", hyperlink(part, link))) : []), ...(path ? wrap("muted", path) : []), ...sections.flatMap(({ label, lines, text, tail, leftOut, diff }) => [
        paint("muted", inGlyphs(`${label}${lines > 1 && !label.startsWith("Line") ? ` ${unicode.pendingStep} ${lines} lines` : ""}`)),
        ...body(text, Boolean(diff)), ...(leftOut ? [paint("muted", `${glyphs.ellipsis} ${leftOut} ${glyphs.ellipsis}`)] : []), ...(tail === undefined ? [] : body(tail, Boolean(diff)))]),
      ...notes.flatMap((note) => wrap("muted", inGlyphs(note)))];
    })();
    open.drawn = { key, theme, rows };
    return rows;
  }
  /** An item's rows, wrapped again only for another width or theme: a frame draws every held item. */
  private itemRows(item: ConversationItem, width: number, theme: SessionsTheme | undefined, cutOff: string | undefined, draw: () => TranscriptLine[]): TranscriptLine[] {
    const drawn = this.drawn.get(item);
    if (drawn?.width === width && drawn.theme === theme && drawn.cutOff === cutOff) return drawn.rows;
    const rows = draw();
    this.drawn.set(item, { width, theme, cutOff, rows });
    return rows;
  }
  /**
   * One turn's work in the order it happened: its notes, and between them each run of calls as one line that opens to
   * them. While the agent works, and for the rest of this visit, all of it shows; later the whole turn is one line that
   * opens to the same order. The last row of a working turn says what happens now.
   */
  private runRows(run: ConversationItem[], before: ConversationItem | undefined, after: ConversationItem | undefined, width: number, theme?: SessionsTheme): TranscriptLine[] {
    const paint = (token: ThemeToken, text: string) => theme ? styleToken(theme, token, text) : text;
    const face = (summary: SummaryPart[], separator: string) => summary.map(({ text, fault }) => paint(fault ? "error" : "muted", inGlyphs(text))).join(paint("muted", separator));
    const chevron = (open: boolean) => paint("muted", `${open ? glyphs.expanded : glyphs.collapsed} `);
    const now = after ? undefined : this.now;
    const ids = run.map((item) => item.id);
    const seen = now !== undefined || ids.some((id) => this.kept.has(id));
    const parts = runParts(run);
    const partial = !before && Boolean(this.before);
    if (now !== undefined && !ids.some((id) => this.kept.has(id))) {
      const notes = parts.filter((part) => "note" in part);
      if (notes.length > LATEST_NOTES) this.starts.add(notes.at(-LATEST_NOTES)!.key);
    }
    if (now !== undefined) for (const id of ids) this.kept.add(id);
    const rows: TranscriptLine[] = [];
    let shown: RunPart[] = parts;
    let lead = "";
    if (!seen) {
      const id = `f:${ids[0]}`;
      const open = ids.some((each) => this.openRuns.has(each));
      rows.push({ id, offset: 0, item: ids[0]!, run: ids, target: id, text: chevron(open) + face(runSummary(run, before, after, partial), ` ${glyphs.pendingStep} `) });
      if (!open) shown = [];
      lead = "  ";
    } else {
      const start = parts.findIndex((part) => this.starts.has(part.key));
      if (start > 0) {
        const id = `m:${parts[start]!.key}`;
        rows.push({ id, offset: 0, item: ids[0]!, target: id, text: chevron(false) + paint("accent", partsSummary(parts.slice(0, start), partial)) }, { id, offset: 1, plain: true, text: "" });
        shown = parts.slice(start);
      }
    }
    const room = Math.max(1, width - lead.length);
    let minute = "";
    let live = false;
    shown.forEach((part, index) => {
      if ("note" in part) {
        const { note } = part;
        const at = seen || note.at === undefined ? "" : new Date(note.at).toTimeString().slice(0, 5);
        const time = at === minute ? "" : at;
        minute = at;
        const noteWidth = Math.max(1, seen ? room : room - 8);
        this.itemRows(note, noteWidth, theme, undefined, () => [...renderMarkdown(note.text, noteWidth, theme), ...(note === this.live && note.truncated ? wrapTextWithAnsi(`Still writing ${glyphs.pendingStep} The rest shows when the message is finished`, noteWidth).map((line) => paint("muted", line)) : [])].map((text, offset) => ({ id: note.id, offset, text }))).forEach(({ text, offset }) => rows.push({ id: note.id, offset, plain: true,
          text: `${lead}${text}${!offset && time ? " ".repeat(Math.max(1, room - 5 - visibleWidth(text))) + paint("muted", time) : ""}` }));
      } else {
        const keys = part.lines.map((line) => line.key);
        const id = `g:${keys[0]}`;
        const item = ids.find((each) => keys[0]!.startsWith(`${each}:`)) ?? ids[0]!;
        live = now !== undefined && part === parts.at(-1);
        // One call is its own line, unless the reader opened its group while the agent worked in it.
        const sole = live || keys.some((key) => this.openRuns.has(key)) ? undefined : soleCall(part);
        if (sole) { this.soles.add(sole.key); this.rename(id, sole.key); }
        else for (const key of keys) if (this.soles.delete(key)) {
          this.rename(key, id);
          // More calls joined it: what was open stays in view.
          if (this.openCalls.has(key)) this.openRuns.add(key);
        }
        const open = keys.some((key) => this.openRuns.has(key));
        // The group the agent works in: what it does now, then the calls it made before that.
        const behind = live && (part.lines.length > 1 || groupSummary(part).length > 1) ? paint("muted", ` ${glyphs.pendingStep} `) + face(groupSummary({ key: part.key, lines: part.lines }), ", ") : "";
        if (sole) rows.push(...this.lineRows(sole, item, now !== undefined, lead, room, theme, sole.tool.call ? chevron(this.openCalls.has(sole.tool.call)) : "  "));
        else rows.push({ id, offset: 0, item, run: keys, target: id, text: `${lead}${chevron(open)}${live ? this.nowRow(now!, room - 2, theme, behind) : face(groupSummary(part), ", ")}` });
        if (open) for (const line of part.lines) rows.push(...this.lineRows(line, item, now !== undefined, `${lead}  `, room - 2, theme));
      }
      // A note's calls stand right under it; a blank row leads each further note.
      const next = shown[index + 1];
      if (next && "note" in next) rows.push({ id: `b:${next.key}`, offset: 0, item: next.note.id, plain: true, text: "" });
    });
    if (now !== undefined) return live ? rows : [...rows, { id: "live", offset: 0, item: ids.at(-1)!, plain: true, text: this.nowRow(now, width, theme) }];
    // Named by the last item: an earlier page changes the first one, and a reader can be at this row.
    return [...rows, { id: `f:${ids.at(-1)}`, offset: -1, item: ids.at(-1)!, plain: true, text: "" }];
  }
  /** The live row: on a narrow pane the calls behind it go first, then the words are cut, never the age. */
  private nowRow({ text, running, age }: LiveNow, room: number, theme?: SessionsTheme, behind = ""): string {
    const paint = (token: ThemeToken, value: string) => theme ? styleToken(theme, token, value) : value;
    const [lead, tail] = [running ? "Running " : "", age ? `, ${age}` : ""];
    const left = room - lead.length - tail.length;
    const shown = left - visibleWidth(behind) >= Math.min(visibleWidth(text), 20) ? behind : "";
    return paint("success", lead) + paint("text", truncateToWidth(text, Math.max(1, left - visibleWidth(shown)))) + paint("muted", tail) + shown;
  }
  /** A line drawn in another form keeps the mark and the reader's place. */
  private rename(from: string, to: string): void {
    if (this.mark === from) this.mark = to;
    if (this.anchor?.id === from) this.anchor = { ...this.anchor, id: to };
  }
  /** One call, with its text when it is open: of an opened group, or alone under its `chevron`. */
  private lineRows(line: Exclude<RunPart, { note: ConversationItem }>["lines"][number], item: string, live: boolean, lead: string, room: number, theme?: SessionsTheme, chevron?: string): TranscriptLine[] {
    const paint = (token: ThemeToken, text: string) => theme ? styleToken(theme, token, text) : text;
    const rail = `${lead}${paint("border", glyphs.vertical)} `;
    if ("more" in line) return [{ id: line.key, offset: 0, item, plain: true, text: rail + paint("muted", `and ${line.more} more tool ${line.more === 1 ? "call" : "calls"}`) }];
    const { state, text } = callResult(line.tool, live, this.clock());
    const result = inGlyphs(`${state === "failed" ? `${glyphs.error} ` : state === "done" ? `${glyphs.ready} ` : ""}${text}`).trim();
    const open = line.tool.call ? this.openCalls.get(line.tool.call) : undefined;
    const width = Math.max(1, room - 2);
    const tail = result ? Math.max(visibleWidth(result), state === "running" && line.tool.at !== undefined ? RUNNING_CELLS : 0) + 2 : 0;
    // On a narrow pane a long name gives way before the result does.
    const name = truncateToWidth(line.tool.tool, Math.max(6, Math.min(12, width - tail - 2))).padEnd(6);
    const said = truncateToWidth(line.tool.detail ?? "", Math.max(1, width - visibleWidth(name) - 1 - tail));
    const rows: TranscriptLine[] = [{ id: line.key, offset: 0, item, ...(line.tool.call ? { target: line.key } : {}),
      text: `${chevron === undefined ? rail : lead + chevron}${paint("muted", name)} ${paint(open ? "accent" : "text", said)}${result ? " ".repeat(Math.max(2, width - visibleWidth(name) - 1 - visibleWidth(said) - visibleWidth(result))) + paint(state === "failed" ? "error" : state === "running" ? "success" : "muted", result) : ""}` }];
    if (open) { open.line = line.tool; this.callRows(open, live, Math.max(1, width - 2), theme).forEach((text, at) => rows.push({ id: line.key, offset: at + 1, item, text: `${rail}  ${text}` })); }
    return rows;
  }
  /** The last line of a conversation whose turn did not finish. */
  private noticeRows({ kind, title, text = "" }: ConversationNotice, width: number, item: string, theme?: SessionsTheme): TranscriptLine[] {
    const paint = (token: ThemeToken, value: string) => theme ? styleToken(theme, token, value) : value;
    const failed = kind === "failed";
    const body = wrapTextWithAnsi(cleanMarkdown(failed ? text : `${title}. ${text}`), Math.max(1, width - (failed ? 2 : 0))).filter(Boolean);
    return [...(failed ? [paint("error", `${glyphs.error} ${title}`)] : []), ...body.map((line) => failed ? `  ${paint("text", line)}` : paint("text", line))]
      .map((line, offset) => ({ id: "notice", offset, item, plain: true, text: `  ${line}` }));
  }
  home(): void { this.scroll(-Infinity); }
  end(): void { this.followed = this.live?.id; this.following = true; this.anchor = undefined; this.revealId = undefined; this.newMessages = false; }
  get atTop(): boolean { return this.top === 0; }
  get pageSize(): number { return Math.max(1, this.height - 1); }
  render(width: number, height: number, theme?: SessionsTheme, inlineToolCallId?: string): string[] {
    this.height = Math.max(1, height);
    const labels = { user: "YOU", assistant: "PI", question: `PI ${glyphs.pendingStep} QUESTION`, answer: `YOU ${glyphs.pendingStep} ANSWER`, compaction: "PI" };
    const bodyWidth = Math.max(1, width - 2);
    const items = shownItems(this.items).filter(item => !inlineToolCallId || item.role !== "question" || item.toolCallId !== inlineToolCallId);
    // Only under the newest page: after a skipped gap it would join old history.
    if (this.live && this.revision) { items.push(this.live); if (this.now === undefined) this.kept.add(this.live.id); }
    // It goes away the moment the agent works again, also before the next read.
    const notice = this.now === undefined ? this.notice : undefined;
    const cutOff = notice?.toolCallId;
    this.lines = items.flatMap((item, at): TranscriptLine[] => {
      if (item.interim) {
        if (items[at - 1]?.interim) return [];
        const after = items.findIndex((each, index) => index > at && !each.interim);
        return this.runRows(items.slice(at, after < 0 ? undefined : after), items[at - 1], after < 0 ? undefined : items[after], bodyWidth, theme)
          .map((line) => ({ ...line, text: line.text && `  ${line.text}` }));
      }
      return this.itemRows(item, width, theme, cutOff, () => [item.exchange ? labels.question : labels[item.role],
      ...(item.exchange ? renderExchange(item.exchange, bodyWidth, theme) : item.text || !item.pictures ? renderMarkdown(item.text, bodyWidth, theme) : []),
      ...(item.pictures ? [pictureCount(item.pictures.length + (item.morePictures ?? 0))] : []),
      ...(item.truncated && (item.exchange || !item.text.includes(`Content shortened ${unicode.dash} Open in Pi`)) ? [`Content shortened ${glyphs.dash} Open in Pi`] : []), ""]
      .map((text, offset) => {
        let line = text ? truncateToWidth(`  ${text}`, width) : "";
        if (offset === 0 && theme) line = styleToken(theme, item.role === "question" && item.toolCallId === cutOff ? "muted" : item.role === "user" || item.role === "answer" && !item.exchange ? "accent" : "success", line);
        return { id: item.id, offset, text: line, ...(offset && this.adopted.has(item.id) ? { plain: true as const } : {}) };
      }));
    });
    if (this.now !== undefined && !items.at(-1)?.interim) this.lines.push({ id: "live", offset: 0, item: items.at(-1)?.id ?? "live", plain: true, text: `  ${this.nowRow(this.now, bodyWidth, theme)}` });
    if (notice) this.lines.push(...this.noticeRows(notice, bodyWidth, items.at(-1)?.id ?? "notice", theme));
    if (this.following) {
      const start = this.revealId ? this.lines.findIndex(line => line.id === this.revealId) : -1;
      this.top = Math.max(0, this.lines.length - this.height);
      // Taller than the screen: it is read from its first line, and stays there until the reader moves on.
      if (start >= 0 && start < this.top) { this.top = start; this.following = false; this.newMessages = true; this.anchorAt(this.lines[start]!); }
    } else if (this.anchor) {
      const start = this.lines.findIndex(line => line.id === this.anchor!.id && line.offset === this.anchor!.offset || Boolean(this.anchor!.run && line.run?.includes(this.anchor!.run)));
      if (start >= 0) this.top = Math.max(0, start - (this.anchor.above ? 1 : 0));
      else this.top = Math.min(this.top, Math.max(0, this.lines.length - this.height));
    }
    this.revealId = undefined;
    const visible = this.lines.slice(this.top, this.top + this.height);
    const first = visible.find(line => line.text.trim());
    const heading = first && first.offset > 0 && !first.plain ? this.lines.find(line => line.id === first.id && line.offset === 0) : undefined;
    // At the end the last row stays: it says what happens now.
    this.shown = (heading ? [heading, ...visible.slice(this.following ? 1 : 0)] : visible).slice(0, this.height);
    return this.shown.map(line => truncateToWidth(line.target && line.target === this.mark ? `${theme ? styleToken(theme, "accent", glyphs.focus) : glyphs.focus}${line.text.slice(1)}` : line.text, width));
  }
}

function renderConversationHeading(title: string, width: number, theme?: SessionsTheme): string {
  const label = `${glyphs.horizontal}${glyphs.horizontal} ${truncateToWidth(cleanMarkdown(title), Math.max(0, width - 6))} `;
  const line = truncateToWidth(label + glyphs.horizontal.repeat(Math.max(0, width - visibleWidth(label))), width);
  return theme ? styleToken(theme, "muted", line) : line;
}

/** Render the full-width transcript and its catalog actions. */
export function renderConversationPane(input: {
  width: number; height: number;
  title: string; transcript: readonly string[]; transcriptHeight: number; status: string;
  actions: readonly { id: string; label: string }[]; focusedAction: string;
}, theme?: SessionsTheme): { lines: string[]; actionRows: (string | undefined)[] } {
  const styled = (token: ThemeToken, value: string) => theme ? styleToken(theme, token, value) : value;
  const content = [renderConversationHeading(input.title, input.width, theme),
    ...Array.from({ length: input.transcriptHeight }, (_, index) => input.transcript[index] ?? ""),
    styled(input.status.startsWith("?") ? "warning" : "muted", cleanMarkdown(input.status)),
    ...input.actions.map((command, index) => styled(command.id === input.focusedAction ? "accent" : "text", `${command.id === input.focusedAction ? glyphs.focus : index === 0 ? glyphs.primary : " "} ${cleanMarkdown(command.label)}`)),
    styled("muted", conversationDashboardFooter()),
  ].slice(0, input.height);
  const actionRows: (string | undefined)[] = content.map(() => undefined);
  for (let index = 0; index < input.actions.length; index++) {
    const row = input.transcriptHeight + 2 + index;
    if (row < content.length) actionRows[row] = input.actions[index]!.id;
  }
  return { actionRows, lines: content.map(line => truncateToWidth(line, input.width)) };
}
