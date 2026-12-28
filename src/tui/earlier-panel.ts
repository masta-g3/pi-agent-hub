import { Key, matchesKey } from "@earendil-works/pi-tui";
import { earlierRows, messageTitle, newEarlier, type Earlier, type TurnWords } from "../core/earlier.js";
import type { InteractionTarget } from "../core/session-interaction.js";
import { plainTerminalText } from "../core/terminal-text.js";
import { ageLabel } from "./age.js";
import { glyphs } from "./glyphs.js";
import { FIELD_INDENT, fieldLabel, NARROW_LAYOUT_MAX_WIDTH } from "./layout.js";
import type { RenderCardPanel } from "./render-model.js";
import { isEnterKey } from "./text-input.js";
import { styleToken, type SessionsTheme } from "./theme.js";

/** The agent's earlier messages of one turn in the card's reader, one line each; Enter reads one in place. Memory only. */
export interface EarlierPanel {
  target: InteractionTarget;
  earlier: Earlier;
  /** The turn as last seen, so the rows stay while a poll fails. */
  words: TurnWords;
  /** The chosen row: a message's id, or `OLDER`. */
  chosen?: string;
  open?: string;
  loading?: "newest" | "older";
  error?: { text: string; older: boolean };
  /** The count when it was last read; another one means a message joined. */
  seen?: number;
  /** The choice moved, so the next frame brings it into view. */
  reveal?: true;
}

const OLDER = ":older";
export const createEarlierPanel = (target: InteractionTarget, words: TurnWords): EarlierPanel => ({ target, words, earlier: newEarlier(words.turn) });

function choices({ earlier, words }: EarlierPanel): string[] {
  const { rows, older } = earlierRows(earlier, words);
  return [...(older ? [OLDER] : []), ...rows.map((item) => item.id)];
}

/** After a read: the first one chooses the newest message, **Show older** the newest of those it added. */
export function earlierLoaded(state: EarlierPanel, first: string | undefined): void {
  const ids = earlierRows(state.earlier, state.words).rows.map((item) => item.id);
  if (state.chosen !== undefined && ids.includes(state.chosen)) return;
  const at = first === undefined ? -1 : ids.indexOf(first);
  state.chosen = at > 0 ? ids[at - 1] : ids.at(at === 0 ? 0 : -1);
  state.reveal = true;
}

/** The panel for the state as it is now; `offset` is where the reader stands. */
export function renderEarlierPanel(state: EarlierPanel, offset: number, width: number, now: number, theme: SessionsTheme | undefined): RenderCardPanel {
  const muted = (text: string) => theme ? styleToken(theme, "muted", text) : text;
  const accent = (text: string) => theme ? styleToken(theme, "accent", text) : text;
  const narrow = width <= NARROW_LAYOUT_MAX_WIDTH;
  const { rows, older } = earlierRows(state.earlier, state.words);
  const body: RenderCardPanel["body"] = [`${fieldLabel("AGENT", muted)}${Math.max(0, state.words.turn.messages - 1)} earlier`];
  const clipRows: number[] = [];
  let focus = -1;
  // The marker stands in the label's column, so the ages line up with the card's text; a narrow card has no room for it.
  const lead = (id: string) => `${narrow ? "" : FIELD_INDENT.slice(2)}${state.chosen === id ? accent(glyphs.primary) : " "} `;
  const line = (id: string, text: string) => { if (state.chosen === id) focus = body.length; clipRows.push(body.length); body.push(lead(id) + text); };
  if (older) line(OLDER, accent(state.loading === "older" ? `Loading${glyphs.ellipsis}` : "Show older"));
  for (const item of rows) {
    const age = muted((item.at === undefined ? "" : ageLabel(Math.max(0, now - item.at))).padEnd(5));
    if (state.open !== item.id) { line(item.id, age + plainTerminalText(messageTitle(item.text))); continue; }
    if (state.chosen === item.id) focus = body.length;
    body.push({ lead: lead(item.id) + age, markdown: item.text });
  }
  if (state.error) body.push(muted(state.error.text));
  else if (!rows.length) body.push(muted(state.loading ? `Loading${glyphs.ellipsis}` : "None could be read"));
  const opened = state.open !== undefined && rows.some((item) => item.id === state.open);
  const first = focus === 1;
  return { kind: "earlier", offset, body, clipRows,
    // An opened message is told by its marker; a plate would cover its first line alone.
    ...(focus < 0 || typeof body[focus] !== "string" ? {} : { focusRows: [focus] }),
    ...(state.reveal && focus >= 0 ? { reveal: { from: first ? 0 : focus, to: focus } } : {}),
    keyLine: [rows.length > 0 && `${glyphs.up}${glyphs.down} Choose`, focus >= 0 && `Enter ${state.chosen === OLDER ? "Load" : state.chosen === state.open ? "Fold" : "Read"}`,
      opened && "PgUp/PgDn Scroll", state.error && "r Retry", "Esc Back"].filter(Boolean).join(` ${glyphs.pendingStep} `) };
}

/** What a key asks for; choosing and opening are done here. */
export function handleEarlierInput(state: EarlierPanel, data: string): "close" | "older" | "retry" | undefined {
  if (matchesKey(data, Key.escape)) return "close";
  if (data === "r") return state.error && "retry";
  const ids = choices(state);
  const at = ids.indexOf(state.chosen ?? "");
  if (at < 0) return undefined;
  if (isEnterKey(data)) {
    if (state.chosen === OLDER) return "older";
    state.open = state.open === state.chosen ? undefined : state.chosen;
    state.reveal = true;
    return undefined;
  }
  const delta = matchesKey(data, Key.up) || data === "k" ? -1 : matchesKey(data, Key.down) || data === "j" ? 1 : 0;
  if (!delta) return undefined;
  state.chosen = ids[Math.max(0, Math.min(ids.length - 1, at + delta))];
  state.reveal = true;
  return undefined;
}
/** The oldest message read, so what a read adds above it can be told. */
export const oldestShown = ({ earlier, words }: EarlierPanel): string | undefined => earlierRows(earlier, words).rows[0]?.id;
