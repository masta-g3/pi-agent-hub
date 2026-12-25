import { glyphs, unicode } from "./glyphs.js";
import { conversationDashboardFooter } from "./dashboard-commands.js";
import { Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi, type MarkdownTheme } from "@earendil-works/pi-tui";
import { conversationText as cleanMarkdown, type ConversationItem, type ConversationPage, type Exchange } from "../core/conversation.js";
import { acceptPage, clearTranscript, shownItems, type Transcript } from "../core/transcript.js";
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

interface TranscriptLine { id: string; offset: number; text: string }
const pictureCount = (count: number) => `${count} ${count === 1 ? "picture" : "pictures"}`;
export class ConversationReader implements Transcript {
  items: ConversationItem[] = [];
  branchId?: string;
  revision?: string;
  before?: string;
  anchor?: { id: string; offset: number };
  following = true;
  newMessages = false;
  private lines: TranscriptLine[] = [];
  private top = 0;
  private height = 1;
  private revealId?: string;
  clear(): void {
    clearTranscript(this);
    this.anchor = undefined; this.lines = []; this.top = 0; this.revealId = undefined;
  }
  accept(page: ConversationPage, older = false): void {
    // Branches share message IDs, so the anchor and reveal must not carry over to another one.
    if (!older && this.branchId && this.branchId !== page.branchId) this.clear();
    const hadItems = this.items.length > 0;
    const appended = acceptPage(this, page, older);
    // A new message is revealed from its start; a first page opens at the end.
    // A question that arrived with its answer is not drawn: the answer's block is.
    if (hadItems && this.following && appended.length) this.revealId = shownItems(appended)[0]!.id;
    const size = (item: ConversationItem) => Buffer.byteLength(item.text) + (item.exchange ? Buffer.byteLength(JSON.stringify(item.exchange)) : 0);
    let bytes = this.items.reduce((total, item) => total + size(item), 0);
    // Evict away from the visible anchor. The first retained stable item is a reloadable cursor.
    while (bytes > 1024 * 1024 && this.items.length > 1) {
      const evictNewest = this.anchor?.id === this.items[0]?.id || older && this.items.at(-1)?.id !== this.anchor?.id;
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
    if (line) this.anchor = { id: line.id, offset: line.offset };
  }
  home(): void { this.scroll(-Infinity); }
  end(): void { this.following = true; this.anchor = undefined; this.revealId = undefined; this.newMessages = false; }
  get atTop(): boolean { return this.top === 0; }
  get pageSize(): number { return Math.max(1, this.height - 1); }
  render(width: number, height: number, theme?: SessionsTheme, inlineToolCallId?: string): string[] {
    this.height = Math.max(1, height);
    const labels = { user: "YOU", assistant: "PI", question: `PI ${glyphs.pendingStep} QUESTION`, answer: `YOU ${glyphs.pendingStep} ANSWER`, compaction: "PI" };
    const bodyWidth = Math.max(1, width - 2);
    this.lines = shownItems(this.items).filter(item => !inlineToolCallId || item.role !== "question" || item.toolCallId !== inlineToolCallId).flatMap(item => [item.exchange ? labels.question : labels[item.role],
      ...(item.exchange ? renderExchange(item.exchange, bodyWidth, theme) : item.text || !item.pictures ? renderMarkdown(item.text, bodyWidth, theme) : []),
      ...(item.pictures ? [pictureCount(item.pictures.length + (item.morePictures ?? 0))] : []),
      ...(item.truncated && (item.exchange || !item.text.includes(`Content shortened ${unicode.dash} Open in Pi`)) ? [`Content shortened ${glyphs.dash} Open in Pi`] : []), ""]
      .map((text, offset) => {
        let line = text ? truncateToWidth(`  ${text}`, width) : "";
        if (offset === 0 && theme) line = styleToken(theme, item.role === "user" || item.role === "answer" && !item.exchange ? "accent" : "success", line);
        return { id: item.id, offset, text: line };
      }));
    if (this.following) {
      const start = this.revealId ? this.lines.findIndex(line => line.id === this.revealId) : -1;
      this.top = start >= 0 ? start : Math.max(0, this.lines.length - this.height);
    } else if (this.anchor) {
      const start = this.lines.findIndex(line => line.id === this.anchor!.id && line.offset === this.anchor!.offset);
      if (start >= 0) this.top = start;
      else this.top = Math.min(this.top, Math.max(0, this.lines.length - this.height));
    }
    const visible = this.lines.slice(this.top, this.top + this.height);
    const first = visible.find(line => line.text.trim());
    if (first && first.offset > 0) {
      const speaker = this.lines.find(line => line.id === first.id && line.offset === 0)!;
      return [speaker.text, ...visible.map(line => line.text)].slice(0, this.height);
    }
    return visible.map(line => line.text);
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
