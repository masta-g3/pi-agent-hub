import { glyphs, unicode } from "./glyphs.js";
import { conversationDashboardFooter } from "./dashboard-commands.js";
import { Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi, type MarkdownTheme } from "@earendil-works/pi-tui";
import { conversationText as cleanMarkdown, type ConversationItem, type ConversationPage, type Exchange, type ToolDetail, type ToolLine } from "../core/conversation.js";
import { acceptPage, callParts, callResult, clearTranscript, runLines, runSummary, shownItems, type Transcript } from "../core/transcript.js";
import { sameInteractionTarget, type InteractionTarget, type SessionInteractionState } from "../core/session-interaction.js";
import { styleToken, type SessionsTheme, type ThemeToken } from "./theme.js";
import { SPINNER_FRAMES, SPINNER_FRAME_MS } from "./render-model.js";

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
 * `run`: the items of the turn line this row is. `target`: what Enter opens or closes here. `plain`: a note's text,
 * whose first line is no heading to keep in view. `item`: the item it belongs to, when `id` names a turn or call.
 */
interface TranscriptLine { id: string; offset: number; text: string; item?: string; run?: string[]; target?: string; plain?: true }
/** An opened call: its answer, or why there is none, and its rows as last wrapped. */
interface OpenCall { line: ToolLine; detail?: ToolDetail; error?: string; loading?: boolean; drawn?: { key: string; theme?: SessionsTheme; rows: string[] } }
const pictureCount = (count: number) => `${count} ${count === 1 ? "picture" : "pictures"}`;
export class ConversationReader implements Transcript {
  items: ConversationItem[] = [];
  branchId?: string;
  revision?: string;
  before?: string;
  /** The row the view starts at, or with `above` the one under it; `item` is the loaded item it belongs to. */
  anchor?: { id: string; offset: number; item: string; run?: string; above?: true };
  following = true;
  newMessages = false;
  private lines: TranscriptLine[] = [];
  private top = 0;
  private height = 1;
  private revealId?: string;
  /** The agent works, so the run that ends the transcript is live. Set before each render. */
  working = false;
  /** Items of opened runs; any item of a run holds it open, so an earlier page that extends it keeps it. */
  private openRuns = new Set<string>();
  private openCalls = new Map<string, OpenCall>();
  /** The row Enter acts on, while it is on screen. */
  private mark?: string;
  private shown: TranscriptLine[] = [];
  /** Each message's or note's rows as last wrapped. Never change an item in place: `acceptPage()` replaces a changed one, which drops its rows. */
  private drawn = new WeakMap<ConversationItem, { width: number; theme?: SessionsTheme; rows: TranscriptLine[] }>();
  clear(): void {
    clearTranscript(this);
    this.anchor = undefined; this.lines = []; this.top = 0; this.revealId = undefined;
    this.openRuns.clear(); this.openCalls.clear(); this.mark = undefined; this.shown = [];
  }
  accept(page: ConversationPage, older = false): void {
    // Branches share message IDs, so the anchor and reveal must not carry over to another one.
    if (!older && this.branchId && this.branchId !== page.branchId) this.clear();
    // Older work joins an opened turn right under its line: the reader keeps the first row below it, not the line.
    const below = older && this.anchor?.run && this.lines[this.top]?.run?.some((id) => this.openRuns.has(id)) ? this.lines[this.top + 1] : undefined;
    if (below) this.anchor = { id: below.id, offset: below.offset, item: below.item ?? below.id, above: true };
    const hadItems = this.items.length > 0;
    const appended = acceptPage(this, page, older);
    // A new message is revealed from its start; a first page opens at the end.
    // A question that arrived with its answer is not drawn: the answer's block is.
    if (hadItems && this.following && appended.length) this.revealId = (appended.find((item) => !item.interim && item.role !== "question") ?? shownItems(appended)[0]!).id;
    const size = (item: ConversationItem) => Buffer.byteLength(item.text) + (item.exchange ? Buffer.byteLength(JSON.stringify(item.exchange)) : 0) + (item.tools ? Buffer.byteLength(JSON.stringify(item.tools)) : 0);
    let bytes = this.items.reduce((total, item) => total + size(item), 0);
    // Evict away from the visible anchor. The first retained stable item is a reloadable cursor.
    while (bytes > 1024 * 1024 && this.items.length > 1) {
      const evictNewest = this.anchor?.item === this.items[0]?.id || older && this.items.at(-1)?.id !== this.anchor?.item;
      const removed = evictNewest ? this.items.pop()! : this.items.shift()!;
      bytes -= size(removed);
      // The reader no longer holds the newest page its token names, so the next poll must read one.
      if (evictNewest) this.revision = undefined;
      else this.before = this.items[0]?.id;
    }
  }
  scroll(delta: number): void {
    this.following = false;
    this.top = Math.max(0, Math.min(Math.max(0, this.lines.length - this.height), this.top + delta));
    const line = this.lines[this.top];
    if (line) this.anchor = { id: line.id, offset: line.offset, item: line.item ?? line.id, ...(line.run ? { run: line.run.at(-1)! } : {}) };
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
    } else if (!this.openCalls.delete(target)) {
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
      return [...(path ? wrap("muted", path) : []), ...sections.flatMap(({ label, lines, text, tail, leftOut, diff }) => [
        paint("muted", inGlyphs(`${label}${lines > 1 && !label.startsWith("Line") ? ` ${unicode.pendingStep} ${lines} lines` : ""}`)),
        ...body(text, Boolean(diff)), ...(leftOut ? [paint("muted", `${glyphs.ellipsis} ${leftOut} ${glyphs.ellipsis}`)] : []), ...(tail === undefined ? [] : body(tail, Boolean(diff)))]),
      ...notes.flatMap((note) => wrap("muted", inGlyphs(note)))];
    })();
    open.drawn = { key, theme, rows };
    return rows;
  }
  /** An item's rows, wrapped again only for another width or theme: a frame draws every held item. */
  private itemRows(item: ConversationItem, width: number, theme: SessionsTheme | undefined, draw: () => TranscriptLine[]): TranscriptLine[] {
    const drawn = this.drawn.get(item);
    if (drawn?.width === width && drawn.theme === theme) return drawn.rows;
    const rows = draw();
    this.drawn.set(item, { width, theme, rows });
    return rows;
  }
  /** One turn's work: a line that opens to its notes and calls in order. A live run keeps its newest note below. */
  private runRows(run: ConversationItem[], before: ConversationItem | undefined, after: ConversationItem | undefined, width: number, theme?: SessionsTheme): TranscriptLine[] {
    const paint = (token: ThemeToken, text: string) => theme ? styleToken(theme, token, text) : text;
    const live = this.working && !after;
    const ids = run.map((item) => item.id);
    const opened = ids.some((id) => this.openRuns.has(id));
    const id = `f:${ids[0]}`;
    const summary = runSummary(run, before, after, !before && Boolean(this.before), live);
    const dot = ` ${glyphs.pendingStep} `;
    const rows: TranscriptLine[] = [{ id, offset: 0, item: ids[0]!, run: ids, target: id, text: summary.map(({ text, fault }, index) => paint(fault ? "error" : "muted", inGlyphs(index ? text : `${opened ? glyphs.expanded : glyphs.collapsed} ${live ? "Working" : text}`))).join(paint("muted", dot)) }];
    const lines = run.flatMap((item) => runLines([item]).map((line) => ({ ...line, item: item.id })));
    let minute = "";
    const noteRows = (note: ConversationItem) => {
      const at = note.at === undefined ? "" : new Date(note.at).toTimeString().slice(0, 5);
      const time = at === minute ? "" : at;
      minute = at;
      this.itemRows(note, width, theme, () => renderMarkdown(note.text, Math.max(1, width - 10), theme).map((text, offset) => ({ id: note.id, offset, text })))
        .forEach(({ id, offset, text }) => rows.push({ id, offset, plain: true,
        text: `  ${text}${!offset && time ? " ".repeat(Math.max(1, width - 7 - visibleWidth(text))) + paint("muted", time) : ""}` }));
    };
    if (!opened) {
      const newest = live ? [...run].reverse().find((item) => item.text.trim()) : undefined;
      if (newest) noteRows(newest);
    } else for (const line of lines) {
      if ("note" in line) { noteRows(line.note); continue; }
      const rail = `  ${paint("border", glyphs.vertical)} `;
      if ("more" in line) { rows.push({ id: line.key, offset: 0, item: line.item, plain: true, text: rail + paint("muted", `and ${line.more} more tool ${line.more === 1 ? "call" : "calls"}`) }); continue; }
      const { state, text } = callResult(line.tool, live);
      const result = inGlyphs(`${state === "failed" ? `${glyphs.error} ` : state === "done" ? `${glyphs.ready} ` : ""}${text}`).trim();
      const open = line.tool.call ? this.openCalls.get(line.tool.call) : undefined;
      const room = Math.max(1, width - 4);
      const name = truncateToWidth(line.tool.tool, 12).padEnd(6);
      const said = truncateToWidth(line.tool.detail ?? "", Math.max(1, room - visibleWidth(name) - 1 - (result ? visibleWidth(result) + 2 : 0)));
      rows.push({ id: line.key, offset: 0, item: line.item, ...(line.tool.call ? { target: line.key } : {}),
        text: `${rail}${paint("muted", name)} ${paint(open ? "accent" : "text", said)}${result ? " ".repeat(Math.max(2, room - visibleWidth(name) - 1 - visibleWidth(said) - visibleWidth(result))) + paint(state === "failed" ? "error" : state === "running" ? "success" : "muted", result) : ""}` });
      if (open) { open.line = line.tool; this.callRows(open, live, Math.max(1, room - 2), theme).forEach((text, at) => rows.push({ id: line.key, offset: at + 1, item: line.item, text: `${rail}  ${text}` })); }
    }
    // Named by the last item: an earlier page changes the first one, and a reader can be at this row.
    return [...rows, { id: `f:${ids.at(-1)}`, offset: -1, item: ids.at(-1)!, plain: true, text: "" }];
  }
  home(): void { this.scroll(-Infinity); }
  end(): void { this.following = true; this.anchor = undefined; this.revealId = undefined; this.newMessages = false; }
  get atTop(): boolean { return this.top === 0; }
  get pageSize(): number { return Math.max(1, this.height - 1); }
  render(width: number, height: number, theme?: SessionsTheme, inlineToolCallId?: string): string[] {
    this.height = Math.max(1, height);
    const labels = { user: "YOU", assistant: "PI", question: `PI ${glyphs.pendingStep} QUESTION`, answer: `YOU ${glyphs.pendingStep} ANSWER`, compaction: "PI" };
    const bodyWidth = Math.max(1, width - 2);
    const items = shownItems(this.items).filter(item => !inlineToolCallId || item.role !== "question" || item.toolCallId !== inlineToolCallId);
    this.lines = items.flatMap((item, at): TranscriptLine[] => {
      if (item.interim) {
        if (items[at - 1]?.interim) return [];
        const after = items.findIndex((each, index) => index > at && !each.interim);
        return this.runRows(items.slice(at, after < 0 ? undefined : after), items[at - 1], after < 0 ? undefined : items[after], bodyWidth, theme)
          .map((line) => ({ ...line, text: line.text && `  ${line.text}` }));
      }
      return this.itemRows(item, width, theme, () => [item.exchange ? labels.question : labels[item.role],
      ...(item.exchange ? renderExchange(item.exchange, bodyWidth, theme) : item.text || !item.pictures ? renderMarkdown(item.text, bodyWidth, theme) : []),
      ...(item.pictures ? [pictureCount(item.pictures.length + (item.morePictures ?? 0))] : []),
      ...(item.truncated && (item.exchange || !item.text.includes(`Content shortened ${unicode.dash} Open in Pi`)) ? [`Content shortened ${glyphs.dash} Open in Pi`] : []), ""]
      .map((text, offset) => {
        let line = text ? truncateToWidth(`  ${text}`, width) : "";
        if (offset === 0 && theme) line = styleToken(theme, item.role === "user" || item.role === "answer" && !item.exchange ? "accent" : "success", line);
        return { id: item.id, offset, text: line };
      }));
    });
    if (this.following) {
      const start = this.revealId ? this.lines.findIndex(line => line.id === this.revealId || line.run?.includes(this.revealId!)) : -1;
      // Work that joins a folded turn is seen at the end, under what came before it.
      this.top = start >= 0 && !this.lines[start]!.run && !this.lines[start]!.plain ? start : Math.max(0, this.lines.length - this.height);
    } else if (this.anchor) {
      const start = this.lines.findIndex(line => line.id === this.anchor!.id && line.offset === this.anchor!.offset || Boolean(this.anchor!.run && line.run?.includes(this.anchor!.run)));
      if (start >= 0) this.top = Math.max(0, start - (this.anchor.above ? 1 : 0));
      else this.top = Math.min(this.top, Math.max(0, this.lines.length - this.height));
    }
    const visible = this.lines.slice(this.top, this.top + this.height);
    const first = visible.find(line => line.text.trim());
    const heading = first && first.offset > 0 && !first.plain ? this.lines.find(line => line.id === first.id && line.offset === 0) : undefined;
    this.shown = (heading ? [heading, ...visible] : visible).slice(0, this.height);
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
  title: string; transcript: readonly string[]; transcriptHeight: number; status: string; workingAt?: number;
  actions: readonly { id: string; label: string }[]; focusedAction: string;
}, theme?: SessionsTheme): { lines: string[]; actionRows: (string | undefined)[] } {
  const styled = (token: ThemeToken, value: string) => theme ? styleToken(theme, token, value) : value;
  const transcript = [...input.transcript];
  if (input.workingAt !== undefined && input.transcriptHeight > 0) {
    const frame = SPINNER_FRAMES[Math.floor(input.workingAt / SPINNER_FRAME_MS) % SPINNER_FRAMES.length];
    transcript.length = Math.min(transcript.length, input.transcriptHeight - 1);
    transcript.push(styled("accent", `  ${frame} PI is working${glyphs.ellipsis}`));
  }
  const content = [renderConversationHeading(input.title, input.width, theme),
    ...Array.from({ length: input.transcriptHeight }, (_, index) => transcript[index] ?? ""),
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
