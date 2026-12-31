import type { KeptText } from "./question-dialog.js";
import { modelBadge, modelCardText } from "./model-badge.js";
import { glyphs, icons, meterCell } from "./glyphs.js";
import { quotaSegment, usageCost, usageTokens } from "./usage-view.js";
import { hyperlink, sliceByColumn, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { plainTerminalText } from "../core/terminal-text.js";
import { turnEndLine, turnEndWords } from "../core/turn.js";
import { RUN_STEP_MAX } from "../core/heartbeat.js";
import { evidenceAction, isCompacting, lastEventAt, leadNamesRun, outcomeHeadline, remainingWords, rowDoing, rowLead, sameName, waitedFor, waitingWord, waitWords, type HelperWait } from "../core/row-lead.js";
import { QUEUED_WHEN, queuedLines, queuedRest, repeatsText } from "../core/prompt.js";
import { activityLabel, fitRun, fitStepper, runParts, workflowStepper, type StepperPart } from "../core/stepper.js";
import { gaugeOrder, inStepLabel, type RunTicketView, type RunView } from "../core/run-view.js";
import type { SessionAction, WorkflowLens, WorkflowLensRun, WorkflowLensState, WorkflowModeDisplay, WorkflowRuntimeSnapshot, SessionAttention } from "../core/types.js";
import { boardDockRows, boardShape, BOARD_GAP, columnWidth, pairedCards, splitBoardRows, windowCards } from "./board-geometry.js";
import { callWords } from "../core/tool-action.js";
import { alwaysExpanded, isReply, COCKPIT_ROW_LABELS, type CockpitTier, type RenderCardPanel, type RenderModel, type RenderSection, type RenderSession, type RenderWorkspace } from "./render-model.js";
import { ageLabel, agoLabel } from "./age.js";
import { inGlyphs, renderMarkdown } from "./conversation.js";
import { shownMessage } from "../core/conversation.js";
import { hunkLabel } from "../core/transcript.js";
import { formatKey } from "./dashboard-shortcuts.js";
import { createTextInput, cursorRow, renderTextInput, rowTextBefore, textRows, type TextInputState } from "./text-input.js";
import { hasUsefulStatusResult, statusEvidenceFields, type StatusEvidenceField } from "./status-evidence.js";
import { darkTheme, noColor, panelTheme, selectionMarker, stripAnsi, styleBg, styleBgToken, styleFg, styleToken, surfaceTokens, type SessionsTheme } from "./theme.js";
import { DIALOG_CONTENT_X, footerHits, type DialogHitSink } from "./dialog-mouse.js";

export const NARROW_LAYOUT_MAX_WIDTH = 60;
export const MIN_LAYOUT_WIDTH = 30;
/** Unselected fleet rows collapse below this height; the selected card keeps its content. */
const SHORT_FLEET_HEIGHT = 20;
/** From this width the selected session's card sits beside the list instead of below it. */
const WIDE_FLEET_MIN_WIDTH = 100;
/** The list beside the card keeps one width, like the pinned sidebar, so pinning never reshapes it. */
const LIST_WIDTH = 50;
/** A card that cannot use columns (an open panel, Details, a subagent) keeps this reading width. */
const CARD_MAX_WIDTH = 104;
/** Card widths that earn a second and a third column: the conversation and the work, then the request on its own. */
const TWO_COLUMN_MIN_WIDTH = 100;
const THREE_COLUMN_MIN_WIDTH = 150;
const CARD_COLUMN_MAX_WIDTH = 86;

export type SessionListTarget =
  | { kind: "session"; id: string }
  | { kind: "session-continuation"; id: string }
  | { kind: "archive-disclosure" }
  /** The line for a parent's ended subagents; `id` is the parent. */
  | { kind: "ended-fold"; id: string }
  | { kind: "release-cue" }
  | { kind: "repo-header"; repoKey: string }
  | { kind: "section-header"; section: "health" | "active" | "quiet" | "archived" };

/** A tier chip's 1-based terminal column range on the summary row. */
export interface TierChip {
  tier: CockpitTier;
  x: number;
  width: number;
}

/** A tappable footer control; `x` is the 1-based terminal column where its keycap starts. */
export interface FooterItem {
  key: string;
  x: number;
  width: number;
}

/** A board card's part of a screen row that several cards share; `x` is its 1-based start column. */
export interface CardCell { row: number; x: number; width: number; target: SessionListTarget }

/** A drawn board lane, for the wheel: its rows, its columns and all its sessions in order. */
export interface LaneArea { top: number; bottom: number; x: number; width: number; ids: string[] }

export interface CardCommandHit { row: number; x: number; width: number; commandId: string }

/** `offset` is where the body was drawn from, once `reveal` and the last row are taken into account. */
/** `inputWidth`: the columns the panel's text input wraps at, so its keys move by the rows on screen. */
export interface PanelViewport { pageSize: number; maxOffset: number; offset?: number; fallback?: boolean; inputWidth?: number }

export interface SessionsLayout {
  usageHit?: { row: number; x: number; width: number };
  /** The header's `web` signal, shown while the web app runs. */
  webHit?: { row: number; x: number; width: number };
  panelViewport?: PanelViewport;
  cardCommandHits: CardCommandHit[];
  lines: string[];
  /** The target of a row that belongs to one session or header over its whole width. */
  rowTargets: (SessionListTarget | undefined)[];
  /** Targets of board rows that hold several cards side by side; empty elsewhere. */
  cells: CardCell[];
  lanes: LaneArea[];
  tierChipRow?: number;
  tierChips: TierChip[];
  workspaceRowTargets: (string | undefined)[];
  announcementRowTargets: (string | undefined)[];
  listStartX: number;
  workspaceStartX?: number;
  listWidth: number;
  listScrollTop: number;
  /** The card beside the list: its 1-based start column and, per screen row, the session its card row belongs to. */
  pane?: { x: number; targets: (SessionListTarget | undefined)[] };
  footerRow?: number;
  footerItems: FooterItem[];
}

function wrapShell(width: number, body: string[], height: number | undefined): string[] {
  return fitBody(body, height).map((line) => pad(line, width));
}

function emptyLayout(lines: string[]): SessionsLayout {
  return {
    lines,
    rowTargets: lines.map(() => undefined),
    cells: [],
    lanes: [],
    tierChips: [],
    workspaceRowTargets: lines.map(() => undefined),
    announcementRowTargets: lines.map(() => undefined),
    listStartX: 1,
    listWidth: 0,
    listScrollTop: 0,
    footerItems: [],
    cardCommandHits: [],
  };
}

/** The header row's tap targets, present only once the window shows that row. */
function headerHits(summary: HeaderSummary, lines: string[]): Pick<SessionsLayout, "usageHit" | "webHit" | "tierChipRow" | "tierChips"> {
  if (!lines.length) return { tierChips: [] };
  return {
    ...(summary.quota ? { usageHit: { row: 0, x: 1 + summary.quota.x, width: summary.quota.width } } : {}),
    ...(summary.web ? { webHit: { row: 0, x: 1 + summary.web.x, width: summary.web.width } } : {}),
    ...(summary.chips.length ? { tierChipRow: 0 } : {}),
    tierChips: summary.chips.map((chip) => ({ ...chip, x: chip.x + 1 })),
  };
}

interface FooterLayout { line: string; items: FooterItem[] }

/**
 * Footer items render as keycaps on the band. Whole trailing items drop instead of cutting a label mid-word;
 * item `x` values are 1-based columns relative to `x`. A notice leads the band and the keycaps move to its
 * right end, so they stay tappable: items drop until the whole notice fits, but the first item stays while
 * the notice keeps half the band.
 */
function footerLayout(footer: string, width: number, styles: LayoutStyles, x = 1, notice?: string): FooterLayout {
  const gap = "   ";
  const parts = keyItems(footer).map(({ key, label }) => ({ key, text: keyItemText(key, label, styles) }));
  const lineOf = (items: typeof parts) => ` ${items.map((item) => item.text).join(gap)}`;
  const tappable = (key: string) => key === "Enter" || key === "Esc" || [...key].length === 1;
  if (notice) {
    // Beside a notice only tappable keys stay, so the room goes to keys that still work.
    for (let index = parts.length - 1; index >= 0; index -= 1) if (!tappable(parts[index]!.key)) parts.splice(index, 1);
    const text = ` ${plainTerminalText(stripAnsi(notice))}`;
    const room = (items: typeof parts) => items.length ? width - displayWidth(lineOf(items)) - gap.length + 1 : width;
    while (parts.length > 1 && room(parts) < displayWidth(text)) parts.pop();
    if (parts.length && room(parts) < Math.min(displayWidth(text), Math.ceil(width / 2))) parts.pop();
    const shown = truncate(text, room(parts));
    let offset = width - (parts.length ? displayWidth(lineOf(parts)) - 1 : 0);
    const items: FooterItem[] = [];
    for (const part of parts) {
      items.push({ key: part.key, x: x + offset, width: displayWidth(part.text) });
      offset += displayWidth(part.text) + gap.length;
    }
    const tail = parts.length ? lineOf(parts).slice(1) : "";
    const line = `${styles.text(shown)}${" ".repeat(Math.max(0, width - displayWidth(shown) - displayWidth(tail)))}${tail}`;
    return { line: styles.band(pad(line, width)), items };
  }
  while (parts.length > 1 && displayWidth(lineOf(parts)) > width) parts.pop();
  const items: FooterItem[] = [];
  let offset = 1;
  for (const part of parts) {
    if (tappable(part.key)) items.push({ key: part.key, x: x + offset, width: displayWidth(part.text) });
    offset += displayWidth(part.text) + gap.length;
  }
  return { line: styles.band(pad(lineOf(parts), width)), items: items.filter((item) => item.x - x + item.width <= width) };
}

function headerBand(line: string, width: number, styles: LayoutStyles): string {
  return styles.band(pad(line, width));
}

export function renderSessions(model: RenderModel, theme?: SessionsTheme): SessionsLayout {
  // The no-pin fleet and board are one instrument panel; pin views keep the full palette.
  const panel = !model.pinMode;
  const styles = theme ? { ...createStyles(panel ? panelTheme(theme) : theme, theme.success, panel), usageTheme: theme } : plainStyles(panel);
  const width = Math.max(MIN_LAYOUT_WIDTH, model.width);
  if (model.workspace?.panel && model.height && model.height <= (model.pinMode ? 2 : 1)) {
    const focused = renderFocusedPanel(model.workspace.session.title, model.workspace.panel, width, 1, styles);
    const layout = emptyLayout(wrapShell(width, focused.lines, model.height));
    layout.workspaceStartX = 1;
    layout.workspaceRowTargets[0] = `action:${model.workspace.session.id}:open`;
    layout.panelViewport = focused.panelViewport;
    return layout;
  }
  const filterBar = renderFilterBar(model, width, styles);
  const filterLines = filterBar ? [filterBar] : [];
  if (filterBar && model.height === 3) {
    return emptyLayout(wrapShell(width, [filterBar], model.height));
  }
  if (model.empty && !model.guidance.coach && !model.guidance.releaseCue) {
    const summary = renderTopSummary(model, width, styles);
    const showSummary = filterBar || model.usage?.accounts.length || summary.web;
    const body = showSummary ? [summary.line, ...filterLines, ...emptyLines(width, styles)] : emptyLines(width, styles);
    const layout = emptyLayout(wrapShell(width, body, model.height));
    return showSummary ? { ...layout, ...headerHits(summary, layout.lines) } : layout;
  }
  if (model.noBoardSessions) {
    const announcement = renderAttentionAnnouncement(model, width, styles, !model.height || model.height >= 10);
    const summary = renderTopSummary(model, width, styles);
    const footer = model.footer ? footerLayout(model.footer, width, styles, 1, model.footerNotice) : undefined;
    const body = [summary.line, ...filterLines, ...announcement.lines, ...noBoardLines(width, model, styles), ...(footer ? [footer.line] : [])];
    const layout = emptyLayout(wrapShell(width, body, model.height));
    if (footer && body.length <= layout.lines.length) Object.assign(layout, { footerRow: body.length - 1, footerItems: footer.items });
    for (let i = 0; i < announcement.targets.length; i += 1) layout.announcementRowTargets[1 + filterLines.length + i] = announcement.targets[i];
    return { ...layout, ...headerHits(summary, layout.lines) };
  }
  const syntheticSelection = model.sections.some((section) => section.selected || section.archiveDisclosure?.selected || section.groups.some((group) => group.sessions.some((session) => session.endedFold?.selected)));
  const board = model.grouping === "stage" && !model.noMatches;
  // Pins leave the dashboard a sidebar, where lanes stack.
  const shape = board ? boardShape(width, model.pinMode ? 0 : model.sections.filter((section) => section.step !== undefined).length) : undefined;
  // The no-pin fleet and board show the selected session's card beside the list when it is wide enough, below it otherwise;
  // either way rows keep their height whatever is selected. An open conversation takes the preview's place on the board.
  const dock = !model.pinMode && !model.noMatches && !model.empty && !(board && model.compactRows);
  // An open conversation owns the screen's lower part; the fleet's card returns below the short list.
  const side = dock && (shape ? shape.preview === "side" : width >= WIDE_FLEET_MIN_WIDTH && !model.compactRows);
  const paneWidth = !side ? 0 : shape ? shape.previewWidth : width - LIST_WIDTH - 1;
  const listWidth = side ? width - paneWidth - 1 : width;
  // A wide dock sets its card's fields side by side, so its few rows show more of them.
  const dockCard = (rows: number | undefined) => selectedCard(model, listWidth, styles, rows, board && width >= TWO_COLUMN_MIN_WIDTH, board);
  const listStartX = 1;
  const decisionRows = model.pinMode && model.workspace?.panel && model.height
    ? Math.max(1, model.height - 1 - filterLines.length - 1)
    // Details of a pinned session's kept text show it whole, on up to half the window.
    : model.workspace?.evidenceVisible && model.workspace.session.kept && model.height
      ? Math.max(pinnedDecisionRows(model.height), Math.min(Math.floor(model.height / 2), pinnedDecisionRows(model.height) + model.workspace.session.kept.reduce((sum, text) => sum + keptWords(text, width - FIELD_INDENT.length, Infinity).length, 0)))
      : pinnedDecisionRows(model.height);
  const decision: WorkspaceRendered = model.pinMode && model.workspace
    ? renderPinnedDecisionStrip(model.workspace, width, decisionRows, model.now, styles, width <= NARROW_LAYOUT_MAX_WIDTH)
    : model.pinMode && syntheticSelection
      ? { rows: Array.from({ length: decisionRows }, () => ({ line: "" })) }
      : { rows: [] };
  const minimumRows = 4 + filterLines.length + decision.rows.length;
  const footerVisible = Boolean(model.footer) && !model.workspace?.panel && (!filterBar || !model.height || model.height >= minimumRows + 2);
  const baseStripLines = filterLines.length + decision.rows.length;
  const announcement = renderAttentionAnnouncement(model, width, styles,
    !model.height || model.height - 5 - baseStripLines - (model.pinMode ? 1 : 2) >= 4);
  // A blank row sets the header band and its strips apart from the list when the window has rows to spare.
  const gapLines = model.height !== undefined && model.height >= HEADER_GAP_MIN_HEIGHT ? [""] : [];
  const stripLines = announcement.lines.length + gapLines.length + baseStripLines;
  const targetRows = bodyRowsFromHeight(model.height, stripLines, footerVisible ? 1 : 0);
  const expanded = Boolean(model.workspace?.panel || model.workspace?.evidenceVisible || model.workspace?.session.messageExpanded);
  // A focused panel or Details grow the dock only as far as their content needs, so neighbors stay when they fit.
  const usualRows = board && targetRows !== undefined ? boardDockRows(targetRows) : 0;
  const cardRows = !dock || side ? 0 : expanded && board && !model.workspace?.panel && targetRows !== undefined && targetRows >= 8
    // Details scroll, so on the board they take at most half and the lanes stay in view.
    ? Math.max(usualRows, Math.min(Math.floor(targetRows / 2), dockCard(undefined)?.rows.length ?? 0))
    : expanded && !(board && !model.workspace?.panel && targetRows !== undefined) ? Math.min(dockRows(targetRows, true), dockCard(undefined)?.rows.length ?? 0)
    : board ? usualRows : dockRows(targetRows, false);
  // A rule separates list and dock when rows allow; a focused panel may take the whole body on a tiny window.
  const dockRule = dock && !side && (targetRows === undefined || (cardRows > 0 && targetRows >= 8));
  const listRows = targetRows === undefined ? undefined : cardRows >= targetRows ? 0 : Math.max(1, targetRows - cardRows - (dockRule ? 1 : 0));
  const card = side ? selectedCard(model, paneWidth, styles, targetRows, true)
    : dock ? dockCard(targetRows === undefined ? undefined : cardRows) : undefined;
  const list = board ? renderBoard(model, shape!.columns, listWidth, listRows, styles) : renderList(model, listWidth, listRows, styles, side || model.pinMode);
  const rows = listRows ?? Math.max(list.rows.length, side ? card?.rows.length ?? 0 : 0, 8);
  // The card's keys stay on its last rows, so they do not move as the content above them changes.
  const pane: (CardRow | undefined)[] = [];
  if (side && card) {
    const firstKey = model.workspace?.panel ? -1 : card.rows.findIndex((row) => row.commands?.length);
    const keys = firstKey < 0 ? [] : card.rows.slice(firstKey);
    const content = firstKey < 0 ? card.rows : card.rows.slice(0, firstKey);
    pane.push(...content, ...Array.from({ length: Math.max(0, rows - content.length - keys.length) }, () => undefined), ...keys);
  }
  const summary = renderHeaderSummary(model, width, styles);
  const body: string[] = [summary.line, ...filterLines, ...announcement.lines, ...gapLines];
  for (let i = 0; i < rows; i += 1) {
    const leftLine = list.rows[i]?.line ?? " ".repeat(listWidth);
    // The card reads off the base background: the list row carries the selection, so the card drops its stripe.
    const paneLine = side ? `${styles.dim(glyphs.vertical)}${pane[i] === undefined ? "" : ` ${withoutStripeTone(sliceByColumn(pane[i]!.line, 1, paneWidth))}`}` : "";
    body.push(`${leftLine}${paneLine}`);
  }
  const cardStart = 1 + filterLines.length + announcement.lines.length + gapLines.length + rows + (rows && dockRule ? 1 : 0);
  // The dock keeps its rows even with nothing to show, so the footer never moves with the selection.
  const cardHeight = side ? 0 : targetRows === undefined ? card?.rows.length ?? 0 : cardRows;
  if (cardHeight) {
    if (rows && dockRule) body.push(styles.border(glyphs.horizontal.repeat(width)));
    // A subagent's card reads off the base background, like its micro row in the list.
    const plate = model.selected?.kind === "subagent" ? (text: string) => text : styles.selected;
    for (let i = 0; i < cardHeight; i += 1) {
      const line = card?.rows[i]?.line;
      body.push(line === undefined ? "" : plate(pad(line, width)));
    }
  }
  body.push(...decision.rows.map(({ line }) => line));
  const footer = footerVisible ? footerLayout(model.footer, width, styles, 1, model.footerNotice) : undefined;
  if (footer) body.push(footer.line);
  const lines = wrapShell(width, body, model.height);
  const rowTargets = lines.map(() => undefined as SessionListTarget | undefined);
  const cells: CardCell[] = [];
  const workspaceRowTargets = lines.map(() => undefined as string | undefined);
  const announcementRowTargets = lines.map(() => undefined as string | undefined);
  for (let i = 0; i < announcement.targets.length; i += 1) announcementRowTargets[1 + filterLines.length + i] = announcement.targets[i];
  const listStart = 1 + filterLines.length + announcement.lines.length + gapLines.length;
  const decisionStart = listStart + rows;
  if (card) for (let i = 0; i < Math.min(cardHeight, card.rows.length) && cardStart + i < lines.length; i += 1) rowTargets[cardStart + i] = card.target;
  const contentEnd = lines.length;
  for (let i = 0; i < decision.rows.length && decisionStart + i < contentEnd; i += 1) workspaceRowTargets[decisionStart + i] = decision.rows[i]!.target;
  const footerShown = footer && body.length <= lines.length ? footer : undefined;
  for (let i = 0; i < rows; i += 1) {
    const lineIndex = listStart + i;
    if (lineIndex >= contentEnd) break;
    rowTargets[lineIndex] = list.rows[i]?.target;
    for (const cell of list.rows[i]?.cells ?? []) cells.push({ ...cell, row: lineIndex, x: listStartX + cell.x });
  }
  return {
    lines,
    rowTargets,
    cells,
    lanes: (list.lanes ?? []).map((lane) => ({ ...lane, top: listStart + lane.top, bottom: Math.min(contentEnd, listStart + lane.bottom), x: listStartX + lane.x })),
    panelViewport: card?.panelViewport ?? decision.panelViewport,
    cardCommandHits: [
      ...pane.slice(0, rows).flatMap((cell, index) => (cell?.commands ?? []).map(hit => ({ ...hit, row: listStart + index, x: listStartX + listWidth + 1 + hit.x }))),
      ...(card && !side ? card.rows.slice(0, cardHeight).flatMap((row, index) => (row.commands ?? []).map(hit => ({ ...hit, row: cardStart + index, x: listStartX + hit.x }))) : []),
    ],
    ...headerHits(summary, lines),
    workspaceRowTargets,
    announcementRowTargets,
    listStartX,
    ...(decision.rows.length ? { workspaceStartX: 1 } : {}),
    listWidth,
    listScrollTop: list.top,
    ...(side && card ? { pane: { x: listStartX + listWidth + 1, targets: lines.map((_, row) => pane[row - listStart] ? card.target : undefined) } } : {}),
    ...(footerShown ? { footerRow: body.length - 1 } : {}),
    footerItems: footerShown?.items ?? [],
  };
}

interface DrawnList {
  /** `lane` is the index of the stacked lane a row belongs to. */
  rows: { line: string; target?: SessionListTarget; cells?: Omit<CardCell, "row">[]; lane?: number }[];
  lanes?: LaneArea[];
  top: number;
}

/** The fleet or pin list fitted to `rows`, each line padded to the list and the selected rows plated. */
function renderList(model: RenderModel, width: number, rows: number | undefined, styles: LayoutStyles, spaced: boolean): DrawnList {
  // Gaps go first, then cues. Windowing keeps identities before live statuses and restores a session
  // title whenever there is no room for the identity under an outcome.
  let list = renderSessionList(model, width, styles, "full", spaced);
  if (spaced && rows !== undefined && list.rows.length > rows) list = renderSessionList(model, width, styles, "full");
  if (rows !== undefined && list.rows.length > rows) {
    list = renderSessionList(model, width, styles, "compact");
    if (list.rows.length - list.detailCount > rows) list = renderSessionList(model, width, styles, "dense");
  }
  const window = restoreRowTitles(windowList(list, rows ?? list.rows.length, model.listScrollTop ?? 0, styles));
  return { top: window.top, rows: window.rows.map(({ line, target, meta }, index) => {
    const selected = list.selectedOwnerId ? meta?.ownerId === list.selectedOwnerId : index >= window.selectedIndex && index <= window.selectedEndIndex;
    const padded = pad(line, width);
    return { line: selected ? styles.selected(padded) : padded, target };
  }) };
}

/** Keep identity and the problem ticket when windowing drops their continuation. */
function restoreRowTitles(list: ListWindow): ListWindow {
  const rows = list.rows.map((row, index) => {
    const { target, meta } = row;
    if (target?.kind !== "session") return row;
    const next = list.rows[index + 1];
    if (meta?.identityTitle && (next?.target?.kind !== "session-continuation" || next.target.id !== target.id)) return { ...row, line: meta.identityTitle };
    return meta?.titleWithRun && !next?.meta?.runLine ? { ...row, line: meta.titleWithRun } : row;
  });
  return { ...list, rows };
}

/**
 * Rows for the docked card: a fixed height per window size, so selection never resizes the list.
 */
function dockRows(bodyRows: number | undefined, expanded: boolean): number {
  if (bodyRows === undefined) return 0;
  // A focused panel or requested Details take all but one list row, or the whole body when that is all there is.
  if (expanded) return bodyRows >= 8 ? bodyRows - 2 : bodyRows;
  if (bodyRows >= 40) return 10;
  if (bodyRows >= 28) return 8;
  if (bodyRows >= 20) return 7;
  // Below that the card still needs its identity, one body row and its keys.
  if (bodyRows >= 12) return 6;
  if (bodyRows >= 8) return 5;
  // Short windows keep only the selected list row and drop the rule.
  return bodyRows >= 3 ? bodyRows - 1 : 0;
}

/**
 * What of yours the card has the rows for: your latest prompt, then also the messages waiting in Pi's queue. Your prompt
 * under an older message always shows; `none` leaves out that one too.
 */
type Yours = "none" | false | "prompt" | "queued";
/** The card's fields in columns, as `FieldLine`s; `said` is how many rows the agent's message takes, `alone` that the work stands in another column. */
interface DrawnCard { cells: FieldLine[][]; talk: number; alone: boolean; live: boolean; said: number; recent: number }
/** Rows a message keeps before your prompt may take one, and at rest before the work below it scrolls. */
const MESSAGE_ROWS_KEPT = 4;
const isBlank = ({ line }: FieldLine) => !stripAnsi(line).trim();

/**
 * Fits the card's fields to `rows`. The message takes what the other fields leave; while the agent works it gives way
 * until NOW is in view, and an older one goes before your prompt. Your prompt, the waiting messages, then the finished
 * calls take only rows that stay free after that. `open` draws the whole message, which then scrolls.
 */
function fitCard(session: RenderSession, rows: number, open: boolean, draw: (recent: number, yours: Yours, room: number, open?: boolean) => DrawnCard): DrawnCard {
  /** The rows for the message: negative when NOW stays out of view even without it. */
  const roomFor = (yours: Yours): number => {
    if (rows === Infinity) return rows;
    const { cells, talk, alone, live } = draw(0, yours, 1);
    const lines = cells[talk] ?? [];
    const now = lines.findIndex((field) => field.now);
    const above = now < 0 ? lines : lines.slice(0, now + 1);
    const least = now >= 0 || live && !alone ? 1 : MESSAGE_ROWS_KEPT;
    const spare = rows - above.length + 1;
    if (spare >= least) return spare;
    // Blank rows give way before the message does.
    return now < 0 ? least : Math.min(least, spare + above.filter(isBlank).length);
  };
  const fits = (card: DrawnCard) => card.cells.every((lines) => lines.length <= rows);
  let yours: Yours = false;
  let room = roomFor(yours);
  if (room < 0) {
    const without = roomFor("none");
    if (without >= 0) { yours = "none"; room = without; }
  }
  const roomOf = (value: number) => value < 0 ? 1 : value;
  let fitted = draw(0, yours, roomOf(room));
  let recent = 0;
  if (yours === false && fits(fitted)) {
    for (const more of [session.lastPrompt && "prompt", session.queued && "queued"] as const) {
      if (!more) continue;
      const wanted = roomOf(roomFor(more));
      const candidate = draw(0, more, wanted);
      if (!fits(candidate) || candidate.said < (more === "prompt" ? Math.min(fitted.said, MESSAGE_ROWS_KEPT) : fitted.said)) break;
      yours = more; room = wanted; fitted = candidate;
    }
    for (let count = session.activity?.recent?.length ? RECENT_CALLS : 0; count > 0; count -= 1) {
      // With no NOW above them the calls would take the message's rows, so it keeps those it has.
      const candidate = draw(count, yours, fitted.said || roomOf(room));
      if (fits(candidate) && candidate.said >= fitted.said) { recent = count; fitted = candidate; break; }
    }
  }
  if (open) return draw(recent, yours, Infinity, true);
  return { ...fitted, cells: fitted.cells.map((lines) => {
    const kept = [...lines];
    for (let index = kept.length - 1; index >= 0 && kept.length > rows; index -= 1) if (isBlank(kept[index]!)) kept.splice(index, 1);
    return kept;
  }) };
}

interface CardRow { line: string; commands?: KeyRow["hits"] }
interface SelectedCard { rows: CardRow[]; target: SessionListTarget; panelViewport?: PanelViewport }

/**
 * The selected session's card; none for synthetic header selections. The list keeps the session's only
 * title target, so every card row is a mouse-only continuation of it. A parent's card is its identity row,
 * its fields, then its keys on the last rows; an open Answer or Reply panel takes the place of the keys.
 * `columns` sets the fields side by side when the card is wide enough (the conversation, then the work; a request
 * leads on its own when there is room for three); an open panel, Details and a subagent's card keep one reading
 * column. `short` packs a wide dock's few rows as a narrow window's are.
 */
function selectedCard(model: RenderModel, width: number, styles: LayoutStyles, rows: number | undefined, columns = false, short = false): SelectedCard | undefined {
  if (rows === 0) return undefined;
  const siblings = model.sections.flatMap((section) => section.groups.map((group) => group.sessions)).find((sessions) => sessions.some((candidate) => candidate.selected));
  const session = siblings?.find((candidate) => candidate.selected);
  if (!session) return undefined;
  const workspace = model.workspace?.session.id === session.id ? model.workspace : undefined;
  const panel = workspace?.panel;
  const child = session.kind === "subagent";
  if (columns && (child || panel || workspace?.evidenceVisible || width < TWO_COLUMN_MIN_WIDTH)) return selectedCard(model, Math.min(width, CARD_MAX_WIDTH), styles, rows, false, short);
  // Text on the selection plate reads at muted or stronger.
  const plated = { ...styles, dim: styles.muted };
  const head = child ? undefined : selectedCardIdentity(session, width, model.width, plated, model.fleetGrouping === "repo", model.now);
  // Fields and keys start under the title text, after the stripe and the state glyph.
  const indent = " ".repeat(head?.indent ?? 2);
  const inner = Math.max(1, width - indent.length);
  const keys = workspace && !panel ? cardKeyRows(workspace, inner, plated, !child) : undefined;
  const keyRows = (keys ?? []).map((row): CardRow => ({ line: `${indent}${truncate(row.line, inner)}`, commands: row.hits.map((hit) => ({ ...hit, x: hit.x + indent.length })) }));
  const card = (cardRows: CardRow[], panelViewport?: PanelViewport): SelectedCard =>
    ({ rows: cardRows, target: { kind: "session-continuation", id: session.id }, ...(panelViewport ? { panelViewport } : {}) });
  const top = head ? [head.top, ...(head.metadata ? [`${indent}${head.metadata}`] : [])] : [];

  if (columns) {
    const bodyRows = rows === undefined ? undefined : Math.max(0, rows - top.length - keyRows.length);
    const gap = ` ${styles.dim(glyphs.vertical)} `;
    // A request or fault earns a column of its own when there are three; otherwise it leads the conversation.
    const three = width >= THREE_COLUMN_MIN_WIDTH && Boolean(session.attention || session.pendingQuestion || faultText(session));
    const columnCount = three ? 3 : 2;
    const columnWidth = Math.min(CARD_COLUMN_MAX_WIDTH, Math.floor((inner - (columnCount - 1) * 3) / columnCount));
    const options = { terminalWidth: model.width, now: model.now, short };
    // A card without a message, or without work, reads as one column at a full reading width.
    const plain = detailFieldSections(session, columnWidth, styles, options);
    const single = !plain.said || !plain.work.length;
    const cellWidth = single ? Math.min(inner, CARD_MAX_WIDTH) : columnWidth;
    const around = {
      closure: workspaceClosureLine(session, styles).map((line) => ({ line: truncate(line, cellWidth), priority: 0 })),
      // The ERROR field already states the error; guidance adds only what to do about it.
      guidance: (workspace?.guidance ? wrapWords(workspace.guidance, Math.min(cellWidth, PROSE_MEASURE), Math.min(cellWidth, PROSE_MEASURE)) : []).map((line) => ({ line, priority: 0 })),
    };
    const fitted = fitCard(session, bodyRows ?? Infinity, Boolean(session.messageExpanded), (recent, yours, room, open = false) => {
      const sections = detailFieldSections(session, cellWidth, styles, { ...options, recent, yours, room, open, alone: !single });
      const head = [...around.closure, ...sections.head, ...around.guidance];
      const cells = single ? [stackBlocks([head, sections.talk, sections.work], short)]
        : three && head.length ? [head, sections.talk, sections.work] : [stackBlocks([head, sections.talk], short), sections.work];
      return { cells, talk: cells.length === 3 ? 1 : 0, alone: !single, live: sections.live, said: sections.said, recent: sections.recent };
    });
    const cells = fitted.cells
      .map((lines) => lines.map((field) => field.line))
      .filter((lines) => lines.length)
      .map((lines) => lines.slice(Math.min(model.cardScrollOffset ?? 0, Math.max(0, lines.length - (bodyRows ?? lines.length)))));
    const height = bodyRows ?? Math.max(0, ...cells.map((lines) => lines.length));
    const body = Array.from({ length: height }, (_, row) =>
      `${indent}${cells.map((lines, index) => index === cells.length - 1 ? truncate(lines[row] ?? "", inner - index * (cellWidth + 3)) : pad(lines[row] ?? "", cellWidth)).join(gap)}`.trimEnd());
    const cardRows = [...[...top, ...body].map((line): CardRow => ({ line })), ...keyRows].slice(0, rows);
    // Beside the list the card drops its stripe; docked, it keeps it on every row.
    return card(short ? cardRows.map((row) => ({ ...row, line: `${cardStripe(head!.tone)}${sliceByColumn(pad(row.line, width), 1, width)}` })) : cardRows);
  }

  const full = activeParent(session);
  const archived = !child && session.section === "archived";
  const fieldOptions = { terminalWidth: model.width, now: model.now, short, replying: Boolean(panel) };
  const fieldCard = (full || archived) && !model.compactRows;
  const sections = (recent: number, yours: Yours, room: number, open: boolean) => fieldCard
    ? detailFieldSections(session, inner, plated, { ...fieldOptions, recent, yours, room, open, hideQuestion: panel?.kind === "answer" })
    // A child's field card already holds its request and receipt.
    : child ? detailFieldSections(session, inner, plated, { ...fieldOptions, recent, yours, room, open }) : undefined;
  // The card's own FROM names the original, so Details does not repeat it.
  const blocksWith = (recent: number) => workspace ? actionWorkspaceBlocks({ ...workspace, session: { ...workspace.session, forkedFrom: undefined } }, inner, model.now, plated, false, recent) : [];
  const linesOf = (blocks: WorkspaceBlock[], ...blockKeys: WorkspaceBlock["key"][]) => blocks.flatMap((candidate) => blockKeys.includes(candidate.key) ? candidate.rows.map(({ line }) => line) : []);
  const fixed = blocksWith(0);
  const plainLines = (lines: string[]): FieldLine[] => lines.map((line) => ({ line: truncate(line, inner), priority: 0 }));
  const closure = plainLines(workspaceClosureLine(session, styles));
  // A parent's ERROR field already states the error; guidance adds only what to do about it.
  const guidance = plainLines(full || archived ? (workspace?.guidance ? wrapWords(workspace.guidance, inner, inner) : []) : linesOf(fixed, "guidance"));
  const other = plainLines(full || child || archived ? [] : [...linesOf(fixed, "request", "receipt", "kept", "task"), ...(panel ? [] : forkedFromLine(session, inner, plated).map((field) => field.line))]);
  const shown = rows === undefined || panel ? Infinity : Math.max(1, rows - 1 - (head?.metadata ? 1 : 0) - (head ? Math.max(1, keyRows.length) : keyRows.length));
  const fitted = fitCard(session, shown, Boolean(session.messageExpanded) && !panel, (recent, yours, room, open = false) => {
    const fields = sections(recent, yours, room, open);
    const lines = fields ? stackBlocks([[...closure, ...fields.head, ...(child ? [] : guidance)], fields.talk, [...fields.work, ...(child ? guidance : [])]], fields.compact) : [...closure, ...other, ...guidance];
    return { cells: [lines], talk: 0, alone: false, live: fields?.live ?? false, said: fields?.said ?? 0, recent: fields?.recent ?? 0 };
  });
  const body = fitted.cells[0]!.map((field) => field.line);
  // Details: the card above already shows the stepper or run, the count and DOING, so of the workflow block only its step line is new.
  // The calls RECENT shows leave LOG.
  const blocks = blocksWith(fitted.recent);
  const details = workspace?.evidenceVisible ? [
    ...blocks.flatMap((candidate) => candidate.key === "identity" ? candidate.rows.slice(1, -1) : candidate.key === "workflow" ? candidate.rows.slice(0, candidate.stepLines ?? 0) : candidate.key === "lifecycle" ? candidate.rows : []).map(({ line }) => line),
    ...linesOf(blocks, "evidence"),
  ].map((line) => truncate(line, inner)) : [];

  if (!head && panel) {
    const rendered = renderFocusedPanel(renderSessionRow(session, width, plated, { repoMode: false, terminalWidth: model.width, childLast: lastChild(session, siblings!) }), panel, width, rows, plated, indent);
    return card(rendered.lines.map((line) => ({ line, ...(rendered.fallback ? { commands: [{ x: 0, width: 16, commandId: `action:${session.id}:open` }] } : {}) })), rendered.panelViewport);
  }
  if (!head) {
    // A subagent's card is its micro row with its fields under it, without a plate; its keys stay in view as it scrolls.
    const title = { line: renderSessionRow(session, width, plated, { repoMode: false, terminalWidth: model.width, childLast: lastChild(session, siblings!) }) };
    const indented = (lines: string[]) => lines.map((line) => ({ line: `${indent}${line}` }));
    if (rows === undefined) return card([title, ...indented(body), ...keyRows, ...indented(details)]);
    const kept = keyRows[0]?.commands?.length && rows > 1 ? [keyRows[0]] : [];
    const rest = [...indented(body), ...(kept.length ? keyRows.slice(1) : keyRows), ...indented(details)];
    const room = Math.max(0, rows - 1 - kept.length);
    const offset = Math.min(model.cardScrollOffset ?? 0, Math.max(0, rest.length - room));
    return card([title, ...rest.slice(offset, offset + room), ...kept]);
  }

  // The card is a panel: its fields scroll between the identity rows and the keys. An open Answer or Reply
  // panel follows the fields, which give way from their end when the pane is short.
  const context = panel?.kind && panel.kind !== "answer" && panel.kind !== "reply" ? [] : [...body, ...details];
  if (panel && context.length && model.height) {
    const own = renderFocusedPanel("", panel, width, undefined, plated, indent).lines.length;
    const spare = rows !== undefined && panel.kind === "reply" ? Math.min(rows - 1, model.height - 3) : model.height - 3;
    context.length = Math.min(context.length, Math.max(0, spare - own - (head.metadata ? 1 : 0)));
  }
  const receipt = panel && session.deliveryResult ? plainAttentionText(session.deliveryResult) : undefined;
  if (receipt) {
    const shown = stripAnsi(truncate(receipt, inner)).trim();
    const index = context.findIndex((line) => stripAnsi(line).trim() === shown);
    if (index >= 0) context.splice(index, 1);
  }
  // A rule sets the question or reply apart from the context kept above it.
  if (panel && context.length) {
    const ruleHead = panel.kind === "answer" ? `${plated.dim(glyphs.horizontal.repeat(2))} ${plated.warning(requestLabel("question"))} ` : "";
    context.push(`${ruleHead}${plated.dim(glyphs.horizontal.repeat(Math.max(0, inner - displayWidth(ruleHead))))}`);
  }
  const content = panel
    ? { ...panel, body: [...context, ...panel.body],
      hangingIndents: [...context.map(() => 0), ...(panel.hangingIndents ?? panel.body.map(() => 0))],
      focusRows: panel.focusRows?.map((index) => index + context.length), clipRows: panel.clipRows?.map((index) => index + context.length), proseFrom: context.length }
    : { body: context.length ? context : [""], keyLine: keys?.filter((row) => row.plain).map((row) => row.plain).join("\n") ?? "Enter Open in Pi", offset: model.cardScrollOffset ?? 0 };
  const rendered = renderFocusedPanel("", content, width, rows === undefined ? undefined : rows - (head.metadata ? 1 : 0), plated, indent, receipt ? [plated.accent(receipt)] : []);
  if (rendered.fallback) return card([{ line: ` ${rendered.lines[0]!}`, commands: [{ x: 1, width: 16, commandId: `action:${session.id}:open` }] }], rendered.panelViewport);
  const stripe = cardStripe(head.tone);
  const lines = [...top, ...rendered.lines.slice(1).map((line) => `${stripe}${sliceByColumn(line, 1, width)}`)];
  if (head.metadata) lines[1] = `${stripe}${sliceByColumn(lines[1]!, 1, width)}`;
  const firstKey = lines.length - keyRows.length;
  return card(lines.map((line, index) => index >= firstKey ? { line, commands: keyRows[index - firstKey]!.commands } : { line }), rendered.panelViewport);
}

function renderAttentionAnnouncement(
  model: RenderModel,
  width: number,
  styles: LayoutStyles,
  visible: boolean,
): { lines: string[]; targets: (string | undefined)[] } {
  const active = model.attentionAnnouncements.filter((announcement) => model.now < announcement.expiresAt);
  const newest = active[0];
  if (!visible || !newest) return { lines: [], targets: [] };
  const tone = styles.panel ? styles.warning : newest.kind === "blocked" ? styles.error : newest.kind === "ready" ? styles.success : styles.warning;
  const glyph = newest.kind === "blocked" ? glyphs.requestBlocked : newest.kind === "ready" ? glyphs.requestReady : glyphs.requestQuestion;
  const label = active.length > 1 ? `${glyph} ${active.length} NEW` : `${glyph} ${newest.kind.toUpperCase()}`;
  const identity = plainAttentionText(newest.ownerTitle ? `${newest.title} ${glyphs.right} ${newest.ownerTitle}` : newest.title);
  const workspaceDuplicatesRequest = model.workspace?.session.id === newest.sessionId;
  const more = model.width >= 100 && active.length > 1 ? styles.muted(`+${active.length - 1} more`) : undefined;
  const leftPrefix = [tone(glyphs.attentionBar), tone(label)].join("  ");
  const left = `${leftPrefix}  ${identity}`;
  const locate = `${styles.accent(":")} ${styles.muted("locate")}`;
  const fixedTail = [more, locate, model.width >= 160 ? styles.muted("6s") : undefined]
    .filter((part): part is string => Boolean(part)).join("  ");
  const request = model.width >= 100 && !model.pinMode && !workspaceDuplicatesRequest
    ? `${glyphs.quoteLeft}${plainAttentionText(newest.text)}${glyphs.quoteRight}`
    : undefined;
  const requestBudget = request
    ? Math.max(0, width - displayWidth(leftPrefix) - Math.min(16, displayWidth(identity)) - displayWidth(fixedTail) - 3)
    : 0;
  const detail = request && requestBudget > 1 ? styles.muted(truncate(request, requestBudget)) : undefined;
  const tail = [detail, fixedTail].filter(Boolean).join("  ");
  const commandId = `view:locate-attention:${encodeURIComponent(newest.sessionId)}:${encodeURIComponent(newest.requestId)}`;
  const content = pad(twoColumn(left, tail, width), width);
  if (model.pinMode) return { lines: [content], targets: [commandId] };
  return { lines: [content, styles.border(glyphs.horizontal.repeat(width))], targets: [commandId, undefined] };
}

function plainAttentionText(value: string): string {
  return plainTerminalText(stripAnsi(value));
}

/** Windows this tall keep a blank row under the header band. */
const HEADER_GAP_MIN_HEIGHT = 30;

function bodyRowsFromHeight(height: number | undefined, stripLines: number, footerRows: number): number | undefined {
  if (!height || height <= 0) return undefined;
  return Math.max(1, height - 1 - footerRows - stripLines);
}

function fitBody(lines: string[], height: number | undefined): string[] {
  if (!height || height <= 0) return lines;
  const target = height;
  if (lines.length >= target) return lines.slice(0, target);
  return [...lines, ...Array.from({ length: target - lines.length }, () => "")];
}

interface LayoutStyles {
  theme: SessionsTheme;
  /** Account quota bars keep the theme's own success, warning and error colors in every palette. */
  usageTheme: SessionsTheme;
  accent(text: string): string;
  border(text: string): string;
  dim(text: string): string;
  error(text: string): string;
  success(text: string): string;
  muted(text: string): string;
  text(text: string): string;
  /** Bold primary text; the only emphasis that does not borrow a semantic color. */
  strong(text: string): string;
  warning(text: string): string;
  diffAdded(text: string): string;
  diffRemoved(text: string): string;
  selected(text: string): string;
  /** Live work: running glyphs and running-subagent counts, which keep `success` in the panel palette. */
  live(text: string): string;
  /** The no-pin fleet's instrument-panel palette: every request kind reads as the one signal color. */
  panel: boolean;
  /** Header and footer band. */
  band(text: string): string;
  /** A key drawn as a key; bold accent text when surfaces cannot be derived. Panel keys read in accent. */
  keycap(key: string): string;
  /** The header's mode label: accent text, or a pill where keycaps are pills. */
  mode(label: string): string;
  /** Whether bands, plates and keycaps carry backgrounds. */
  painted: boolean;
  /**
   * Whether keycaps keep their one-cell padding. Geometry depends only on NO_COLOR, so a quiet
   * (unfocused) or unpainted theme never moves text or hit targets.
   */
  padded: boolean;
  option(text: string): string;
  status(status: RenderSession["displayStatus"], text: string): string;
}

function createStyles(theme: SessionsTheme, live: string | number = theme.success, panel = false): LayoutStyles {
  const surfaces = surfaceTokens(theme);
  const plain = noColor();
  const padded = !plain;
  const painted = padded && surfaces.keycapBg !== "";
  const bold = (text: string) => `\u001b[1m${text}\u001b[22m`;
  // Rounded caps take the cells a painted keycap pads with, so a pill is exactly as wide as the square key.
  const pill = painted && icons
    ? (text: string, ink: "accent" | "text") => `${styleFg(surfaces.keycapBg, icons!.capLeft, plain)}${styleBg(surfaces.keycapBg, bold(styleToken(theme, ink, text, plain)), plain)}${styleFg(surfaces.keycapBg, icons!.capRight, plain)}`
    : undefined;
  return {
    theme,
    usageTheme: theme,
    painted,
    padded,
    panel,
    live: (text) => styleFg(live, text, plain),
    accent: (text) => styleToken(theme, "accent", text, plain),
    border: (text) => styleToken(theme, "border", text, plain),
    dim: (text) => styleToken(theme, "dim", text, plain),
    error: (text) => styleToken(theme, "error", text, plain),
    success: (text) => styleToken(theme, "success", text, plain),
    muted: (text) => styleToken(theme, "muted", text, plain),
    text: (text) => styleToken(theme, "text", text, plain),
    strong: (text) => text ? `\u001b[1m${styleToken(theme, "text", text, plain)}\u001b[22m` : text,
    warning: (text) => styleToken(theme, "warning", text, plain),
    diffAdded: (text) => styleToken(theme, "toolDiffAdded", text, plain),
    diffRemoved: (text) => styleToken(theme, "toolDiffRemoved", text, plain),
    selected: (text) => styleBgToken(theme, "selectedBg", text, plain),
    band: (text) => styleBg(surfaces.bandBg, text, plain),
    keycap: (key) => {
      const label = padded ? ` ${key} ` : key;
      const ink = panel ? "accent" : "text";
      if (pill) return pill(key, ink);
      return painted ? styleBg(surfaces.keycapBg, bold(styleToken(theme, ink, label, plain)), plain) : bold(styleToken(theme, "accent", label, plain));
    },
    // Unpainted icon mode keeps the cap cells as spaces, so the header does not shift when the sidebar goes quiet.
    mode: (label) => pill ? pill(label, "accent") : styleToken(theme, "accent", icons && padded ? ` ${label} ` : label, plain),
    option: (text) => styleBgToken(theme, "statusLineBg", text.replace(/\x1b\[0m/gu, "\x1b[39m"), plain),
    status: (status, text) => status === "running" ? styleFg(live, text, plain) : styleToken(theme, status === "error" ? "error" : status === "waiting" ? "warning" : "muted", text, plain),
  };
}

function plainStyles(panel = false): LayoutStyles {
  return createStyles({ ...darkTheme, accent: "", border: "", dim: "", error: "", muted: "", success: "", warning: "", selectedBg: "", statusLineBg: "", toolDiffAdded: "", toolDiffRemoved: "" }, "", panel);
}

function emptyLines(inner: number, styles: LayoutStyles): string[] {
  return [
    "",
    styles.accent("No managed Pi sessions yet."),
    "",
    `${styles.accent(glyphs.primary)} ${styles.accent("n")}  create a session here`,
    `  ${styles.accent("?")}  ${styles.muted("show help")}`,
    `  ${styles.accent("q")}  ${styles.muted("quit")}`,
    "",
  ].map((line) => truncate(line, inner));
}

function noBoardLines(inner: number, model: RenderModel, styles: LayoutStyles): string[] {
  return [
    "",
    styles.accent("No Active sessions."),
    "",
    `${styles.accent(glyphs.primary)} ${styles.accent("S")}  return to project view`,
    ...(model.boardHidden.nonActive ? [styles.muted(`${model.boardHidden.nonActive} backlog/archived`)] : []),
    "",
  ].map((line) => truncate(line, inner));
}

function renderFilterBar(model: RenderModel, width: number, styles: LayoutStyles): string | undefined {
  const editor = model.filterEditing;
  if (!editor && model.filter === undefined) return undefined;
  const board = model.grouping === "stage";
  const total = board ? model.boardTotalCardCount : model.summary.ownerTotal;
  const matching = board ? model.boardCardCount : model.summary.visibleOwnerTotal;
  const hidden = total - matching;
  const label = `${glyphs.filter} ${editor ? "FILTERING" : "FILTERED"} `;
  const tone = model.noMatches ? styles.warning : styles.accent;
  const hiddenLabel = `${hidden} hidden`;
  const hints = editor
    ? [`Enter Apply ${glyphs.pendingStep} Esc Cancel`, `Enter ${glyphs.pendingStep} Esc Cancel`, "Esc Cancel"]
    : model.empty
      ? [`${hiddenLabel} ${glyphs.pendingStep} Esc Clear`, "Esc Clear"]
      : [`${hiddenLabel} ${glyphs.pendingStep} / Edit ${glyphs.pendingStep} Esc Clear`, `${hiddenLabel} ${glyphs.pendingStep} Esc Clear`, "Esc Clear"];
  const hint = hints.find((candidate) => displayWidth(label) + displayWidth(candidate) + 6 <= width) ?? hints[hints.length - 1]!;
  const fieldWidth = Math.max(1, width - displayWidth(label) - displayWidth(hint) - 2);
  const query = editor
    ? styles.selected(renderCursorValue(editor.value, editor.cursor, fieldWidth, "start", inputCursor(model.now)))
    : truncate(model.filter ?? "", fieldWidth);
  return twoColumn(`${tone(label)}${query}`, styles.muted(hint), width);
}

function sessionCountLabel(model: RenderModel): string {
  const board = model.grouping === "stage";
  const visible = board ? model.boardCardCount : model.summary.visibleOwnerTotal;
  const total = board ? model.boardTotalCardCount : model.summary.ownerTotal;
  return model.filter !== undefined
    ? `${visible}/${total}${board ? " active" : ""} sessions`
    : `${visible}${board ? " active" : ""} ${visible === 1 ? "session" : "sessions"}`;
}

/** Follow view is one pane, so only its hidden state is worth a header signal. */
function pinSummaryLabel(model: RenderModel): string {
  const summary = model.pinSummary;
  if (!summary?.count) return "";
  if (summary.following) return summary.hidden ? "follow view hidden" : "";
  return summary.hidden ? `${summary.count} ${summary.count === 1 ? "pin" : "pins"} hidden` : `${summary.count} pinned`;
}

interface HeaderSummary { line: string; chips: TierChip[]; quota?: { x: number; width: number }; web?: { x: number; width: number } }

const BRAND = icons ? `${icons.brand} pi hub` : "pi hub";

const WEB_SIGNAL = "web";
const WEB_GAP = ` ${glyphs.pendingStep} `;
const WEB_GAP_WIDTH = displayWidth(WEB_GAP);

/**
 * The brand is the header's lowest priority: it shows only when mode, signals and quota leave room.
 * The web app's `web` is fitted last, into whatever gap remains, so it never shortens anything else.
 */
function headerWithQuota(mode: string, right: string, model: RenderModel, width: number, styles: LayoutStyles): HeaderSummary {
  const brandWidth = displayWidth(BRAND) + 2;
  const label = styles.mode(mode);
  const modeWidth = displayWidth(label);
  const room = width - modeWidth - displayWidth(right) - 5;
  const quota = quotaSegment(model.usage, room, model.now, styles.usageTheme);
  const brand = room - (quota ? displayWidth(quota) + 3 : 0) >= brandWidth ? `${styles.strong(BRAND)}  ` : "";
  const modeX = displayWidth(brand);
  const left = brand + label + (quota ? `   ${quota}` : "");
  const webSuffix = `${styles.border(WEB_GAP)}${styles.muted(WEB_SIGNAL)}`;
  const web = model.webPorts?.length && displayWidth(left) + displayWidth(right) + displayWidth(webSuffix) + 1 <= width;
  return {
    line: headerBand(twoColumn(left, web ? right + webSuffix : right, width), width, styles),
    chips: [],
    ...(quota ? { quota: { x: modeX + modeWidth + 3, width: displayWidth(quota) } } : {}),
    ...(web ? { web: { x: width - displayWidth(WEB_SIGNAL), width: displayWidth(WEB_SIGNAL) } } : {}),
  };
}

/** Fleet meter cells: a distinct shape per tier, so the tiers read without color. */
const METER_CELLS: Record<CockpitTier, { glyph: keyof typeof glyphs; tone: "warning" | "error" | "text" | "dim" }> = {
  "needs-you": { glyph: "running", tone: "warning" },
  health: { glyph: "error", tone: "error" },
  new: { glyph: "activeStep", tone: "text" },
  active: { glyph: "waiting", tone: "text" },
  quiet: { glyph: "pendingStep", tone: "dim" },
  archived: { glyph: "pendingStep", tone: "dim" },
};
/** The glyph one tier's owners take in the header fleet meter; Help's legend reads it too. */
export function meterGlyph(tier: CockpitTier): string {
  return icons?.tiers[tier] ?? glyphs[METER_CELLS[tier].glyph];
}
/** A tier with more owners than this shows its glyph and count instead of one cell per owner. */
const METER_GROUP_CELLS = 10;

/**
 * The Status header's fleet meter: one cell per owner tree, grouped in tier order. Width fitting shortens
 * large groups to `glyph N`, then every group, then plain counts, then drops QUIET, ARCHIVED, ACTIVE and NEW
 * before HEALTH or NEEDS YOU. Each group's columns are its tier chip.
 */
function renderHeaderSummary(model: RenderModel, width: number, styles: LayoutStyles): HeaderSummary {
  if (model.grouping !== "project" || model.fleetGrouping !== "status" || model.pinMode) {
    return renderTopSummary(model, width, styles);
  }
  let entries = model.cockpitNavigation.filter((entry) => entry.ownerCount > 0);
  const pinLabel = pinSummaryLabel(model);
  const signals = [
    styles.muted(sessionCountLabel(model)),
    ...(pinLabel ? [styles.muted(pinLabel)] : []),
    ...(model.pinSummary?.constrained ? [styles.warning("constrained")] : []),
  ];
  const separator = styles.border(` ${glyphs.pendingStep} `);
  const shapes = [
    (count: number) => count > METER_GROUP_CELLS ? "short" : "cells",
    () => "short",
    () => "count",
  ] as const;
  let shape: (typeof shapes)[number] = shapes[0];
  const group = (entry: (typeof entries)[number]) => {
    const cell = METER_CELLS[entry.tier];
    const glyph = meterGlyph(entry.tier);
    const form = shape(entry.ownerCount);
    const counted = (count: number) => form === "cells" ? glyph.repeat(count) : form === "short" ? `${glyph}${count}` : `${count}`;
    // Unread replies follow the requests in their own tone, and after a count as `2+3`, so the requests stay readable.
    const replies = entry.replyCount ?? 0;
    const requests = entry.ownerCount - replies;
    if (!replies) return styles[cell.tone](counted(requests));
    if (!requests) return styles.text(counted(replies));
    return styles[cell.tone](counted(requests)) + styles.text(form === "cells" ? counted(replies) : `+${replies}`);
  };
  const meter = () => entries.map(group).join(" ");
  const right = () => [meter(), signals.join(separator)].filter(Boolean).join(entries.length ? "  " : "");
  const fits = () => displayWidth(styles.mode("FLEET")) + 1 + displayWidth(right()) <= width;
  for (const candidate of shapes) {
    shape = candidate;
    if (fits()) break;
  }
  for (const tier of ["quiet", "archived", "active", "new", "health", "needs-you"] as const) {
    if (fits()) break;
    entries = entries.filter((entry) => entry.tier !== tier);
  }
  if (!fits()) return renderTopSummary(model, width, styles);
  const line = right();
  const header = headerWithQuota("FLEET", line, model, width, styles);
  // Chips are right-aligned with the signals, so a fitted `web` suffix moves them left by its width.
  let x = (header.web ? header.web.x - WEB_GAP_WIDTH : width) - displayWidth(line);
  const chips = entries.map((entry) => {
    const chip = { tier: entry.tier, x, width: displayWidth(group(entry)) };
    x += chip.width + 1;
    return chip;
  });
  return { ...header, chips };
}

function renderTopSummary(model: RenderModel, width: number, styles: LayoutStyles): HeaderSummary {
  const board = model.grouping === "stage";
  const parentRows = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions))
    .filter((session) => session.kind !== "subagent");
  const following = model.pinSummary?.following === true;
  const mode = model.pinMode ? following ? "FOLLOWING" : "PINNED FLEET" : board ? "WORKFLOW" : "FLEET";
  const countLabel = sessionCountLabel(model);
  const pinLabel = pinSummaryLabel(model);
  const constrained = model.pinSummary?.constrained ? styles.warning("constrained") : "";
  const asking = model.cockpitNavigation.find((entry) => entry.tier === "needs-you");
  const needsYou = board
    ? new Set(parentRows.filter((session) => session.cockpitTier === "needs-you" && !isReply(session.cockpitPlacement)).map((session) => session.cockpitOwnerId)).size
    : (asking?.ownerCount ?? 0) - (asking?.replyCount ?? 0);
  const health = board
    ? new Set(parentRows.filter((session) => session.cockpitTier === "health").map((session) => session.cockpitOwnerId)).size
    : model.cockpitNavigation.find((entry) => entry.tier === "health")?.ownerCount ?? 0;
  const ordered = [
    styles.accent(countLabel),
    ...(pinLabel ? [styles.muted(pinLabel)] : []),
    ...(constrained ? [constrained] : []),
    ...(needsYou ? [styles.warning(`${needsYou} needs you`)] : []),
    ...(health ? [styles.error(`${health} health`)] : []),
  ];
  const required = ordered[0] ?? "";
  const needs = needsYou ? ordered.find((part) => stripAnsi(part) === `${needsYou} needs you`) : undefined;
  const candidates = [
    ordered,
    ordered.filter((part) => !stripAnsi(part).endsWith(" health")),
    [required, ...(constrained ? [constrained] : []), ...(needs ? [needs] : [])],
    [required, ...(needs ? [needs] : [])],
    [required],
  ].map((parts) => parts.join(styles.border(` ${glyphs.pendingStep} `)));
  const right = candidates.find(right => right && displayWidth(styles.mode(mode)) + displayWidth(right) + 1 <= width);
  return right ? headerWithQuota(mode, right, model, width, styles) : { line: headerBand(truncate(styles.mode(mode), width), width, styles), chips: [] };
}

function pinnedDecisionRows(height: number | undefined): number {
  if (height === undefined || height <= 0 || height >= 24) return 6;
  if (height >= 14) return 4;
  if (height >= 10) return 3;
  if (height >= 9) return 2;
  if (height >= 8) return 1;
  return 0;
}

function renderPinnedDecisionStrip(workspace: RenderWorkspace, width: number, rows: number, now: number, styles: LayoutStyles, narrow: boolean): WorkspaceRendered {
  if (rows <= 0) return { rows: [] };
  if (workspace.panel) return renderActionWorkspace(workspace, width, rows, now, styles, narrow);
  const rendered = renderActionWorkspace(workspace, width, Math.max(2, rows), now, styles, narrow);
  if (rows > 1) return rendered;
  const primaryId = workspace.actions[0]?.id ?? workspace.moreCommand.id;
  const primary = rendered.rows.find(({ target }) => target === primaryId);
  return { rows: primary ? [primary] : [] };
}

/** Active parents render as modules; Backlog and Archived parents and subagents stay one line. */
function activeParent(session: RenderSession): boolean {
  return session.kind !== "subagent" && session.section === "active";
}

/** A subagent row closes its parent's branch when no later sibling shares the parent. */
function lastChild(session: RenderSession, siblings: RenderSession[]): boolean {
  return session.kind === "subagent" && !siblings.slice(siblings.indexOf(session) + 1).some((candidate) => candidate.kind === "subagent" && candidate.parentId === session.parentId);
}

/** The line under a tree's last row that stands for its ended subagents. */
function endedFoldLine({ endedFold: fold }: RenderSession, width: number, styles: LayoutStyles): string | undefined {
  if (!fold) return undefined;
  const line = `${width < BOARD_WIDE_CARD ? " " : "  "}${styles.accent(fold.open ? glyphs.expanded : glyphs.collapsed)} ${styles.muted(fold.text)}`;
  // It has no card, so the selected line names its own key.
  return fold.selected ? `${cardStripe(styles.accent)}${sliceByColumn(twoColumn(line, `${styles.accent("d")} ${styles.muted("Remove")}`, width), 1, width)}` : truncate(line, width);
}
const endedFoldTarget = (session: RenderSession): SessionListTarget => ({ kind: "ended-fold", id: session.cockpitOwnerId });

interface SessionLineMeta {
  ownerId?: string;
  sectionOwnerIds?: string[];
  runLine?: true;
  /** The title for when the line that reads ORCH is dropped: with the run's badge and the ticket that needs a look. */
  titleWithRun?: string;
  identityTitle?: string;
}

interface ListRow {
  line: string;
  target?: SessionListTarget;
  meta?: SessionLineMeta;
  /** A module or board detail line's windowing priority; only those lines have one. */
  priority?: number;
  /** The heading rows windowing keeps above this title row. */
  context?: number[];
}

interface SessionListContent {
  rows: ListRow[];
  /** How many rows are detail lines, which the dense rung drops. */
  detailCount: number;
  selectedOwnerId?: string;
  docked?: boolean;
  selectedIndex: number;
  selectedEndIndex: number;
  priorityIndexes?: number[];
  /** The fleet scrolls a selection taller than the list (the release cue) by this many rows. */
  spanScroll?: number;
}

/** The last turn died on an error, while its Pi still lives and takes a reply. */
const turnFailed = (session: RenderSession): boolean => session.turnEnd?.kind === "failed";
const isFault = (session: RenderSession): boolean => session.displayStatus === "error" || turnFailed(session);
/** What went wrong in words; empty without a fault, or with one that says nothing. */
const faultText = (session: RenderSession): string => plainAttentionText((session.displayStatus === "error" ? session.error : turnFailed(session) ? turnEndLine(session.turnEnd!) : undefined) ?? "");
const stateMark = (session: RenderSession, styles: LayoutStyles): string => turnFailed(session) ? styles.error(glyphs.error) : styles.status(session.displayStatus, session.symbol);

/** The selected fleet module: a tone stripe down its left edge on the selection plate. */
/** The selected card's stripe: the request tone, the health tone for errors, else accent. */
function selectionTone(session: RenderSession, styles: LayoutStyles): (text: string) => string {
  return turnFailed(session) ? styles.error : session.pendingQuestion || (styles.panel && session.attention) ? styles.warning
    : session.attention?.kind === "ready" ? styles.success
    : session.attention?.kind === "question" ? styles.warning
    : session.attention?.kind === "blocked" || session.displayStatus === "error" ? styles.error
    : styles.accent;
}

function selectedCardIdentity(session: RenderSession, width: number, terminalWidth: number, styles: LayoutStyles, repoMode: boolean, now: number) {
  const roomy = terminalWidth >= 40;
  const tone = selectionTone(session, styles);
  const contentWidth = Math.max(1, width - 2);
  // Body text aligns under the title, after the stripe and state glyph; tiny panes keep those two columns for text.
  const indent = terminalWidth < 40 ? 2 : 4;
  // Running subagents and extra repositories ride the title like on roster rows; tiny panes keep them on the metadata line.
  const counts = roomy ? cardMarkers(session, styles) : "";
  const marker = `${stripAnsi(titleMarkers(session, styles))}${stripAnsi(counts)}${session.unopened ? " new" : ""}`;
  const state = session.attention && !turnFailed(session) ? attentionGlyph(session.attention.kind, styles) : stateMark(session, styles);
  const disclosure = session.boardExpanded === undefined ? "" : `${session.boardExpanded ? glyphs.expanded : glyphs.collapsed} `;
  const prefix = `${disclosure}${state} `;
  // The age ends the title row like every other module's, when it leaves the title readable.
  const ageText = rowAge(session) ?? "";
  const outcome = session.attention && !turnFailed(session) && outcomeHeadline(session.attention) !== session.attention.text ? session.attention : undefined;
  const headline = outcome ? plainAttentionText(outcomeHeadline(outcome)) : session.title;
  const age = ageText && contentWidth - displayWidth(prefix + marker) - displayWidth(ageText) - 2 >= Math.min(IDENTITY_WHOLE, (outcome ? 0 : projectCells(session, repoMode)) + Math.min(12, displayWidth(headline))) ? styles.muted(ageText) : "";
  const titleRoom = contentWidth - displayWidth(prefix + marker) - (age ? displayWidth(age) + 2 : 0);
  const project = outcome ? "" : projectLead(session, titleRoom, styles, repoMode);
  // When no repo name shares its line, the branch would sit alone there; it follows the title instead,
  // without repeating the worktree marker the title already carries.
  const branchName = session.worktreeBranch ?? session.worktreeLifecycle?.repositories?.find(item => item.role === "primary" && item.state !== "cleaned")?.branch;
  const word = worktreeWord(session);
  const branch = branchName ? styles.muted(` ${glyphs.pendingStep} ${word ? `${word} ${glyphs.pendingStep} ` : ""}${branchName}`) : "";
  const branchOnTop = !outcome && roomy && branch !== "" && !repoNameSignal(session, styles, repoMode)
    && displayWidth(project + session.title + branch) <= titleRoom;
  const fitted = truncate(headline, Math.max(1, titleRoom - displayWidth(project)));
  const title = `${prefix}${project}${outcome ? styles.strong(fitted) : styles.text(fitted)}${titleMarkers(session, styles)}${counts}${styles.muted(session.unopened ? " new" : "")}${branchOnTop ? branch : ""}`;
  const top = `${selectionMarker(tone(glyphs.selected))} ${age ? twoColumn(title, age, contentWidth) : title}`;
  // A request leads with its outcome. Its original session identity moves to the quieter metadata line.
  const metadata = inboxMetadataLine(session, Math.max(1, width - indent), terminalWidth, styles, repoMode, now, !branchOnTop, !roomy, Boolean(outcome));
  return { top, tone, indent, metadata: stripAnsi(metadata).trim() ? metadata : undefined };
}

type ListRung = "full" | "compact" | "dense";

/** `spaced` puts a blank row between fleet and pin modules in a group; Archived rows stay packed. */
function renderSessionList(model: RenderModel, width: number, styles: LayoutStyles, rung: ListRung, spaced = false): SessionListContent {
  const dense = rung === "dense";
  if (model.noMatches) return { rows: noMatchListLines(width, model, styles).map((line) => ({ line })), detailCount: 0, selectedIndex: -1, selectedEndIndex: -1 };

  // The card or pin strip sits outside the list, so selecting a row never changes its detail budget.
  const docked = !model.empty;
  const visibleSessions = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));
  const selectedOwnerId = visibleSessions.find((session) => session.selected)?.cockpitOwnerId;
  const rows: ListRow[] = [];
  let detailCount = 0;
  const priorityIndexes: number[] = [];
  let selectedIndex = -1;
  let selectedEndIndex = -1;
  const pushLine = (line: string, target?: SessionListTarget, owner?: RenderSession, meta?: SessionLineMeta): ListRow => {
    const row: ListRow = { line, target, meta: meta ?? (owner ? {
      ownerId: owner.cockpitOwnerId,
    } : undefined) };
    rows.push(row);
    return row;
  };
  const shortRows = model.width < 100 && model.height !== undefined && model.height > 0 && model.height < SHORT_FLEET_HEIGHT;
  const pushRow = (session: RenderSession, siblings: RenderSession[], context: number[]) => {
    // Text on the selection plate reads at muted or stronger.
    const rowStyles = session.cockpitOwnerId === selectedOwnerId ? { ...styles, dim: styles.muted } : styles;
    if (session.selected) selectedIndex = rows.length;
    // Fleet and pin parents are modules: a title row, then status lines.
    const module = activeParent(session);
    const rowStart = rows.length;
    const oneLine = shortRows || dense || (model.compactRows && !model.pinMode);
    // Detail lines start under the state glyph.
    const detailIndent = 4;
    const plated = rowStyles !== styles;
    const rosterOptions = { cue: rung === "full", receipt: !model.pinMode, repoMode: model.fleetGrouping === "repo" };
    const roster = (callAge: boolean) => memoRow(styles, session, ["roster", width - detailIndent, plated, rosterOptions, callAge], () => rosterLines(session, Math.max(1, width - detailIndent), rowStyles, { ...rosterOptions, callAge }));
    let details = module && !oneLine ? roster(true) : [];
    const rowOptions = { repoMode: model.fleetGrouping === "repo", terminalWidth: model.width, childLast: lastChild(session, siblings), module };
    const titleRow = (options: SessionRowOptions) => memoRow(styles, session, ["row", width, plated, options], () => renderSessionRow(session, width, rowStyles, options));
    const runLine = details[0]?.runLine;
    const outcome = Boolean(module && session.attention && !turnFailed(session) && details.length);
    const titleLine = titleRow({ ...rowOptions, runLine, outcome });
    if (details.length && endsWithAge(titleLine, session.callAge)) details = roster(false);
    const title = pushLine(titleLine, { kind: "session", id: session.id }, session);
    if (runLine) title.meta!.titleWithRun = titleRow(rowOptions);
    if (outcome) title.meta!.identityTitle = titleRow(rowOptions);
    title.context = context;
    for (const detail of details) {
      const row = pushLine(`${" ".repeat(detailIndent)}${detail.line}`, { kind: "session-continuation", id: session.id }, session);
      if (detail.runLine) row.meta!.runLine = true;
      row.priority = detail.priority;
    }
    detailCount += details.length;
    if (docked && !model.pinMode && session.selected) {
      // The selection keeps its module's rows and only gains the card's stripe.
      const stripe = cardStripe(selectionTone(session, rowStyles));
      const striped = (line: string) => `${stripe}${sliceByColumn(line, 1, width)}`;
      for (let index = rowStart; index < rows.length; index++) rows[index]!.line = striped(rows[index]!.line);
      if (title.meta!.titleWithRun) title.meta!.titleWithRun = striped(title.meta!.titleWithRun);
    }
    if (session.selected) selectedEndIndex = rows.length - 1;
    const fold = endedFoldLine(session, width, rowStyles);
    if (fold !== undefined) {
      const row = pushLine(fold, endedFoldTarget(session), session);
      // Selected, it windows like a title of its own.
      if (session.endedFold!.selected) { row.context = context; selectedIndex = selectedEndIndex = rows.length - 1; }
      else { row.priority = 3; detailCount += 1; }
    }
  };
  const releaseCue = model.guidance.releaseCue;
  let releaseCueRendered = false;
  const pushReleaseCue = () => {
    if (!releaseCue || releaseCueRendered) return;
    const prefix = releaseCue.selected ? `${styles.accent(glyphs.selected)} ` : "  ";
    const copy = [styles.accent(`${releaseCue.label} ${glyphs.pendingStep} Enter Dismiss`),
      ...releaseCue.text.split("\n").flatMap(line => wrapWords(line, Math.max(1, width - 2), Math.max(1, width - 2))).map(styles.muted)];
    if (rows.length) pushLine("");
    if (releaseCue.selected) {
      selectedIndex = rows.length;
      selectedEndIndex = rows.length;
    }
    for (const [index, line] of copy.entries()) pushLine(`${index === 0 ? prefix : "  "}${truncate(line, Math.max(0, width - 2))}`, { kind: "release-cue" });
    if (releaseCue.selected) selectedEndIndex = rows.length - 1;
    releaseCueRendered = true;
  };
  let firstSection = true;
  if (releaseCue && model.sections[0]?.cockpitTier !== "needs-you") pushReleaseCue();
  for (const section of model.sections) {
    if (!firstSection) pushLine("");
    // A fleet tier heading's icon and its space widen the title that the right-side signals fit against.
    const tierIcon = !section.repoKey && section.cockpitTier ? icons?.tiers[section.cockpitTier] : undefined;
    const headingTitle = section.cockpitTier ? `${tierIcon ? `${tierIcon} ` : ""}${section.title} ${tierCounts(section).filter(Boolean).join(` ${glyphs.pendingStep} `)}` : section.title;
    const headingRight = section.repoKey
        ? [
          styles.muted(section.sessionsVisible !== undefined && section.sessionsVisible !== section.sessionsTotal
            ? `${section.sessionsVisible}/${section.sessionsTotal}` : `${glyphs.pendingStep}${section.sessionsTotal}`),
          ...(section.ownerAttentionCount ? [styles.warning(`${section.ownerAttentionCount} needs you`)] : []),
          ...(section.hiddenChildRequestCount ? [styles.warning(`?${section.hiddenChildRequestCount} child`)] : []),
        ].join(styles.border(` ${glyphs.pendingStep} `))
        : cockpitHeadingRight(section, displayWidth(headingTitle), width, styles);
    const sectionHeadingIndex = rows.length;
    const headerTarget = section.repoKey
      ? { kind: "repo-header" as const, repoKey: section.repoKey }
      : section.collapsible && section.cockpitTier && !alwaysExpanded(section.cockpitTier)
        ? { kind: "section-header" as const, section: section.cockpitTier }
        : undefined;
    if (section.selected) {
      selectedIndex = rows.length;
      selectedEndIndex = rows.length;
    }
    const sectionOwnerIds = [...new Set(section.groups.flatMap((group) => group.sessions.map((session) => session.cockpitOwnerId)))];
    pushLine(
      fleetSectionHeader(section.title, section.repoKey === undefined && section.cockpitTier ? tierCounts(section) : undefined, headingRight, width, styles, section.collapsible ? section.collapsed : undefined, section.selected, section.cockpitTier, tierIcon, section.runningSubagentCount),
      headerTarget,
      undefined,
      { sectionOwnerIds },
    );
    if (model.guidance.coach && model.empty && section.cockpitTier === "needs-you") priorityIndexes.push(sectionHeadingIndex);
    if (section.lesson) pushLine(`  ${styles.muted(truncate(section.lesson, Math.max(0, width - 2)))}`);
    firstSection = false;
    for (const [groupIndex, group] of section.groups.entries()) {
      if (groupIndex && model.width >= 100) pushLine("");
      const context = [sectionHeadingIndex];
      for (const [index, session] of group.sessions.entries()) {
        // Where the requests end and the replies begin, also in a packed list.
        const firstReply = isReply(session.cockpitPlacement) && !isReply(group.sessions[index - 1]?.cockpitPlacement);
        if ((spaced || rung === "full" && firstReply && section.cockpitTier === "needs-you") && index > 0 && session.kind !== "subagent" && session.cockpitTier !== "archived" && session.cockpitTier !== "quiet") pushLine("");
        pushRow(session, group.sessions, context);
      }
    }
    if (section.cockpitTier === "needs-you") pushReleaseCue();
    if (section.archiveDisclosure) {
      if (section.archiveDisclosure.selected) {
        selectedIndex = rows.length;
        selectedEndIndex = rows.length;
      }
      const label = section.archiveDisclosure.expanded ? `${glyphs.fewer} show fewer` : `${glyphs.ellipsis} ${section.archiveDisclosure.hiddenParents} older archived`;
      const prefix = section.archiveDisclosure.selected ? `${styles.accent(glyphs.selected)} ` : "  ";
      pushLine(`${prefix}${styles.muted(truncate(label, Math.max(0, width - 2)))}`, { kind: "archive-disclosure" }).context = [sectionHeadingIndex];
    }
  }
  pushReleaseCue();
  if (model.guidance.coach && model.empty) {
    pushLine("");
    priorityIndexes.push(rows.length);
    pushLine(`${styles.accent(glyphs.primary)} ${styles.accent("n")}  create the first managed Pi session`);
    priorityIndexes.push(rows.length);
    pushLine(`${styles.accent("Enter")} Open ${glyphs.pendingStep} ${styles.accent("Ctrl+Q")} Return ${glyphs.pendingStep} ${styles.accent("?")} Keys ${glyphs.pendingStep} ${styles.accent(":")} Actions`);
  }
  return { rows, detailCount, docked, ...(!model.pinMode ? { spanScroll: model.cardScrollOffset ?? 0 } : {}), ...(selectedOwnerId ? { selectedOwnerId } : {}), selectedIndex, selectedEndIndex,
    ...(priorityIndexes.length ? { priorityIndexes } : {}) };
}

/**
 * A row's title and status lines depend only on the session, the width, the styles and the row options, so
 * they are fitted once per `renderSessions` call (its styles object) and reused on every ladder rung.
 */
const rowMemos = new WeakMap<LayoutStyles, WeakMap<RenderSession, Map<string, unknown>>>();

function memoRow<T>(styles: LayoutStyles, session: RenderSession, key: unknown[], compute: () => T): T {
  let bySession = rowMemos.get(styles);
  if (!bySession) rowMemos.set(styles, bySession = new WeakMap());
  let entries = bySession.get(session);
  if (!entries) bySession.set(session, entries = new Map());
  const id = JSON.stringify(key);
  if (entries.has(id)) return entries.get(id) as T;
  const value = compute();
  entries.set(id, value);
  return value;
}

function noMatchListLines(width: number, model: RenderModel, styles: LayoutStyles): string[] {
  const controls = model.filterEditing ? `Enter Apply ${glyphs.pendingStep} Esc Cancel` : `/ Edit ${glyphs.pendingStep} Esc Clear`;
  return [styles.warning("No sessions match."), "", `${styles.warning(glyphs.primary)} ${controls}`, ""]
    .map((line) => truncate(line, width));
}

interface ListWindow {
  rows: ListRow[];
  selectedIndex: number;
  selectedEndIndex: number;
  top: number;
}

/** A window over the list: each row is a source index, or a string for a row with no target, such as a `more` indicator. */
function pickRows(list: SessionListContent, rows: (number | string)[], selected: number, selectedEnd: number, top: number): ListWindow {
  return {
    rows: rows.map((row) => typeof row === "string" ? { line: row } : list.rows[row] ?? { line: "" }),
    selectedIndex: rows.indexOf(selected),
    selectedEndIndex: rows.indexOf(selectedEnd),
    top,
  };
}

const moreRows = (count: number, arrow: string, styles: LayoutStyles): string[] => count ? [styles.muted(`${arrow} ${count} more`)] : [];

function windowList(list: SessionListContent, capacity: number, scrollTop: number, styles: LayoutStyles): ListWindow {
  capacity = Math.max(1, capacity);
  if (list.rows.length <= capacity) return { ...list, top: 0 };
  if (list.selectedIndex < 0) {
    const chosen = new Set((list.priorityIndexes ?? []).slice(0, capacity));
    const tierHeadings = list.rows.flatMap((row, index) => row.meta?.sectionOwnerIds ? [index] : []);
    const usefulRows = list.rows.flatMap((row, index) => displayWidth(row.line) > 0 ? [index] : []);
    for (const index of [...tierHeadings, ...usefulRows]) {
      if (chosen.size >= capacity) break;
      chosen.add(index);
    }
    const indexes = [...chosen].sort((left, right) => left - right);
    return pickRows(list, indexes, -1, -1, indexes[0] ?? 0);
  }
  // Only a board selection reserves its own continuations.
  const selectedLength = list.docked ? 1 : list.selectedEndIndex - list.selectedIndex + 1;
  if (selectedLength >= capacity) return windowSelectedSpan(list, capacity, styles);
  const span = Array.from({ length: selectedLength }, (_, offset) => list.selectedIndex + offset);

  // The archive disclosure row windows like a title so an overflowing list still offers older archived trees.
  const titles = (keep: (index: number) => boolean) => list.rows.flatMap(({ target }, index) => (target?.kind === "session" || target?.kind === "archive-disclosure") && keep(index) ? [index] : []);
  // A selected heading is already in the selected span; it must not repeat as another row's context.
  const contextOf = (index: number) => (list.rows[index]?.context ?? []).filter((context) => context < list.selectedIndex || context > list.selectedEndIndex);
  const beforeIndexes = titles((index) => index < list.selectedIndex);
  const afterIndexes = titles((index) => index > list.selectedEndIndex);
  // The most titles that fit with their headings: balanced around the selection, then nearest the last scroll position.
  const titleLimit = capacity - selectedLength;
  let best: { before: number; after: number; distance: number; contexts: Set<number> } | undefined;
  const beforeContexts = new Set(contextOf(list.selectedIndex));
  for (let before = 0; before <= Math.min(beforeIndexes.length, titleLimit); before += 1) {
    if (before) for (const contextIndex of contextOf(beforeIndexes.at(-before)!)) beforeContexts.add(contextIndex);
    const contexts = new Set(beforeContexts);
    for (let after = 0; after <= Math.min(afterIndexes.length, titleLimit - before); after += 1) {
      if (after) for (const contextIndex of contextOf(afterIndexes[after - 1]!)) contexts.add(contextIndex);
      if (selectedLength + before + after + contexts.size > capacity) continue;
      const distance = Math.abs((before ? beforeIndexes.at(-before)! : list.selectedIndex) - scrollTop);
      const shown = before + after;
      const bestShown = (best?.before ?? 0) + (best?.after ?? 0);
      const balance = Math.abs(before - after);
      const bestBalance = best ? Math.abs(best.before - best.after) : Number.POSITIVE_INFINITY;
      if (!best || shown > bestShown || (shown === bestShown && balance < bestBalance) || (shown === bestShown && balance === bestBalance && distance < best.distance)) {
        best = { before, after, distance, contexts: new Set(contexts) };
      }
    }
  }
  if (!best) {
    const context = (list.rows[list.selectedIndex]?.context ?? []).slice(-titleLimit);
    return pickRows(list, [...context.map((index) => list.rows[index]?.line ?? ""), ...span], span[0]!, span.at(-1)!, context[0] ?? list.selectedIndex);
  }

  const shownBefore = beforeIndexes.slice(beforeIndexes.length - best.before);
  const shownAfter = afterIndexes.slice(0, best.after);
  const hiddenBefore = beforeIndexes.length - shownBefore.length;
  const hiddenAfter = afterIndexes.length - shownAfter.length;
  let remaining = capacity - selectedLength - shownBefore.length - shownAfter.length - best.contexts.size;
  // With one spare row and titles hidden on both sides, the side hiding more gets the indicator.
  const beforeIndicator = remaining > 0 && hiddenBefore > 0 && (remaining > 1 || hiddenBefore >= hiddenAfter);
  const afterIndicator = remaining > (beforeIndicator ? 1 : 0) && hiddenAfter > 0;
  remaining -= Number(beforeIndicator) + Number(afterIndicator);

  const continuationCandidates = [...shownBefore, ...(list.docked ? [list.selectedIndex] : []), ...shownAfter].flatMap((ownerIndex) => {
    const distance = ownerIndex < list.selectedIndex ? list.selectedIndex - ownerIndex : ownerIndex - list.selectedEndIndex;
    const candidates: { index: number; distance: number; priority: number }[] = [];
    for (let index = ownerIndex + 1; list.rows[index]?.priority !== undefined; index += 1) candidates.push({ index, distance, priority: list.rows[index]!.priority! });
    return candidates;
  // Requests and faults first, then live work and quiet notes; docked roster allocation stays independent of selection.
  }).sort((a, b) => Math.min(a.priority, 2) - Math.min(b.priority, 2) || (list.docked ? 0 : a.distance - b.distance) || a.priority - b.priority || a.index - b.index);
  const keptContinuations = new Set(continuationCandidates.slice(0, remaining).map((candidate) => candidate.index));
  const emittedContexts = new Set<number>();
  const rowsForTitle = (titleIndex: number) => {
    const rows = contextOf(titleIndex).filter((index) => !emittedContexts.has(index));
    for (const index of rows) emittedContexts.add(index);
    if (titleIndex === list.selectedIndex && !list.docked) return [...rows, ...span];
    rows.push(titleIndex);
    for (let index = titleIndex + 1; list.rows[index]?.priority !== undefined; index += 1) if (keptContinuations.has(index)) rows.push(index);
    return rows;
  };
  const before = shownBefore.flatMap(rowsForTitle);
  const selectedRows = rowsForTitle(list.selectedIndex);
  const sourceRows = [...before, ...selectedRows, ...shownAfter.flatMap(rowsForTitle)];
  return pickRows(list, [...moreRows(beforeIndicator ? hiddenBefore : 0, glyphs.up, styles), ...sourceRows, ...moreRows(afterIndicator ? hiddenAfter : 0, glyphs.down, styles)],
    list.selectedIndex, selectedRows.at(-1)!, sourceRows[0] ?? list.selectedIndex);
}

/** A line cut after the card's stripe still opens in the stripe's color; reset it before the first cell. */
function withoutStripeTone(line: string): string {
  return line.replace(/^((?:\u001b\[[0-9;:]*m)*)/u, "$1\u001b[39m");
}

function cardStripe(tone: (text: string) => string): string {
  return selectionMarker(tone(glyphs.selected));
}

/** The selection alone fills the window. A board or pin row keeps its title, its last row, then its other rows by priority, then `more` indicators. */
function windowSelectedSpan(list: SessionListContent, capacity: number, styles: LayoutStyles): ListWindow {
  const header = list.selectedIndex;
  const footer = list.selectedEndIndex;
  if (list.spanScroll !== undefined) {
    const body = Array.from({ length: footer - header }, (_, index) => header + index + 1);
    const offset = Math.min(list.spanScroll, Math.max(0, body.length - (capacity - 1)));
    const rows = [header, ...body.slice(offset, offset + capacity - 1)];
    return pickRows(list, rows, header, rows.at(-1)!, header);
  }
  if (capacity === 1) return pickRows(list, [header], header, header, header);
  const sessions = (from: number, to?: number) => list.rows.slice(from, to).filter(({ target }) => target?.kind === "session").length;
  const indicators = [moreRows(sessions(0, header), glyphs.up, styles), moreRows(sessions(footer + 1), glyphs.down, styles)];
  const details = Array.from({ length: Math.max(0, footer - header - 1) }, (_, offset) => header + offset + 1)
    .sort((a, b) => (list.rows[a]?.priority ?? 99) - (list.rows[b]?.priority ?? 99) || a - b);
  const available = capacity - 2;
  // Two details outrank the indicators; the indicator above outranks the one below.
  let indicatorRoom = Math.min(indicators.flat().length, available - Math.min(2, details.length, available));
  const [above, below] = indicators.map((indicator) => indicator.length && indicatorRoom-- > 0 ? indicator : []);
  const kept = details.slice(0, Math.max(0, available - above!.length - below!.length)).sort((a, b) => a - b);
  return pickRows(list, [...above!, header, ...kept, footer, ...below!], header, footer, header);
}

export function workflowStepMarker(workflow: WorkflowRuntimeSnapshot, index: number): string {
  const done = index < workflow.activeIndex
    || (index === workflow.activeIndex && workflow.currentStepComplete === true);
  return done ? glyphs.ready : index === workflow.activeIndex ? glyphs.activeStep : glyphs.pendingStep;
}

function styledWorkflowMarker(workflow: WorkflowRuntimeSnapshot, index: number, styles: LayoutStyles): string {
  const marker = workflowStepMarker(workflow, index);
  return styles[marker === glyphs.ready ? "success" : marker === glyphs.activeStep ? "accent" : "dim"](marker);
}

function receiptLine(session: RenderSession, width: number, styles: LayoutStyles): string {
  const text = truncate(plainAttentionText(session.deliveryResult ?? ""), width);
  return session.deliveryResult?.startsWith(`${glyphs.ready} `)
    ? session.deliveryEmphasis ? styles.strong(styles.success(text)) : styles.muted(text)
    : styles.accent(text);
}

/** Cards from this width keep the list's own indents; a narrower column spends its cells on text. */
const BOARD_WIDE_CARD = 40;
/** A request or fault wraps to this many rows in a column, and keeps two under pressure. */
const EVIDENCE_ROWS = 3;

const stepComplete = (session: RenderSession): boolean => session.workflow?.currentStepComplete === true;

/** Beside the title whenever the current step is complete, in any runtime state. */
function doneCheck(session: RenderSession, styles: LayoutStyles): string {
  return stepComplete(session) ? ` ${styles.text(glyphs.ready)}` : "";
}

/** A request or fault, which leads its card: the word, its tone and the producer's text. */
function boardEvidence(session: RenderSession, styles: LayoutStyles): { label: string; glyph: string; text: string } | undefined {
  const { attention } = session;
  if (attention && !turnFailed(session)) {
    return { label: styles.warning(requestLabel(attention.kind)), glyph: attentionGlyph(attention.kind, styles), text: plainAttentionText(outcomeHeadline(attention)) };
  }
  return isFault(session)
    ? { label: styles.error("ERROR"), glyph: stateMark(session, styles), text: faultText(session) } : undefined;
}

/** The lead word, then its text over at most `rows` rows, cut only on the last. */
function evidenceRows(lead: string, text: string, width: number, rows: number, styles: LayoutStyles): string[] {
  const words = wrapWords(text, Math.max(1, width - displayWidth(lead) - 1), width);
  const shown = words.length > rows ? [...words.slice(0, rows - 1), words.slice(rows - 1).join(" ")] : words;
  return [`${lead}${shown[0] ? ` ${styles.text(truncate(shown[0], width - displayWidth(lead) - 1))}` : ""}`, ...shown.slice(1).map((line) => styles.text(truncate(line, width)))];
}

/** A board card's one status without a request or fault: what it does now, else the finished step, else its task. */
function boardStatusLine(session: RenderSession, width: number, styles: LayoutStyles, identity: string): string {
  const workflow = session.workflow;
  const live = session.displayStatus === "running";
  const compacting = isCompacting(session.activity);
  if (stepComplete(session) && !live && !compacting && !session.waiting && !session.notReportingAge && !session.turnEnd) {
    const next = workflow!.steps[workflow!.activeIndex + 1];
    return styles.muted(truncate(`Done ${glyphs.pendingStep} ${next ? `next ${plainAttentionText(next.label ?? next.short)}` : "last step"}`, width));
  }
  const age = endsWithAge(identity, session.callAge) ? "" : callAgeTail(session, styles);
  if (session.run && !session.notReportingAge && !session.turnEnd) return `${boardRunRecap(session, Math.max(1, width - displayWidth(age)), styles)}${age}`;
  const right = rosterProgress(session, styles, width);
  const room = Math.max(1, width - displayWidth(age) - (right ? displayWidth(right) + 1 : 0));
  const stepper = session.notReportingAge || session.waiting || session.turnEnd ? "" : stepperLine(session, room, styles, "compact", false);
  const lead = rowLead({
    stale: session.notReportingAge, ...(session.turnEnd ? { turnEnd: session.turnEnd } : {}), live, activity: session.activity, ...(session.waiting ? { waiting: session.waiting } : {}),
    stepper: Boolean(stepper), doing: lensOf(session)?.doing, child: session.boardExpanded ? undefined : session.runningSubagent,
    task: session.ticketSubtitle ?? session.ticketDescription ?? session.progress?.goal,
  });
  const words = (text: string, tone = styles.text) => tone(truncate(plainAttentionText(text), room));
  const call = lead?.kind === "now" ? callWords(lead.action) : undefined;
  const activity = stepComplete(session) ? "" : activityLabel(workflow?.activity);
  // The producer's own word for the work says more than the ticket copy.
  const text = !lead || activity && lead.kind === "task" ? words(activity)
    : lead.kind === "stepper" ? stepper
    : lead.kind === "stale" ? words(`Not reporting ${lead.age}`, styles.muted)
    : lead.kind === "turn-end" ? words(turnEndLine(lead.end))
    : lead.kind === "compacting" ? words(`Compacting${glyphs.ellipsis}`)
    : lead.kind === "waiting" ? truncate(`${styles.text("Waiting ")}${waitText(lead.wait, styles)}`, room)
    : call ? callLine(call, room, (lead as { live: boolean }).live ? styles.text : styles.muted)
    : lead.kind === "sub" ? truncate(`${styles.text(lead.child.agentName)}${lead.child.taskPreview ? ` ${styles.muted(plainAttentionText(lead.child.taskPreview))}` : ""}`, room)
    : lead.kind === "doing" ? words(lead.text) : lead.kind === "task" ? words(lead.text, styles.muted) : "";
  return right ? twoColumn(`${text}${age}`, right, width) : `${text}${age}`;
}

/** The age of a call that runs long, after what the row says. */
const callAgeTail = (session: RenderSession, styles: LayoutStyles): string => session.callAge ? styles.muted(` ${glyphs.pendingStep} ${session.callAge}`) : "";
/** The row's own age column already reads the same. */
const endsWithAge = (line: string, age: string | undefined): boolean => age !== undefined && stripAnsi(line).trimEnd().endsWith(` ${age}`);

/** A call in words; a path gives way from its start, so the file name stays. */
function callLine({ tool, text }: ReturnType<typeof callWords>, width: number, tone: (text: string) => string): string {
  const lead = tool && tool !== "bash" ? `${tool} ` : "";
  const detail = plainAttentionText(text);
  const path = detail.includes("/") && !/\s/u.test(detail);
  return tone(truncate(`${lead}${path ? truncateValue(detail, Math.max(1, width - displayWidth(lead)), "start") : detail}`, width));
}

/** A column card's project row: hidden child requests, the tree and the age at the right; the age gives way first. */
function columnIdentity(session: RenderSession, glyph: string, width: number, styles: LayoutStyles): string {
  const count = session.hiddenChildRequestCount;
  const child = count ? styles.warning(`?${count} child`) : "";
  const childShort = count ? styles.warning(`?${count}`) : "";
  const disclosure = session.boardDescendantCount ? styles.accent(session.boardExpanded ? glyphs.expanded : glyphs.collapsed) : "";
  const running = session.runningSubagentCount ? styles.live(`${glyphs.subagents}${session.runningSubagentCount}`) : "";
  const tree = [disclosure, running, failedChildren(session, styles)].filter(Boolean).join(" ");
  const age = rowAge(session) ? styles.muted(rowAge(session)!) : "";
  const left = remainingTails(session, styles);
  const tails = [...left.flatMap((words) => [[childShort, tree, words, age], [childShort, tree, words]]), [child, tree, age], [child, tree], [childShort, tree, age], [childShort, tree]].map((parts) => parts.filter(Boolean).join(" "));
  const lead = `${glyph ? `${glyph} ` : ""}${pinGlyph(session, styles)}`;
  const room = (tail: string) => width - displayWidth(lead) - (tail ? displayWidth(tail) + 1 : 0);
  const tail = tails.find((candidate) => room(candidate) >= displayWidth(session.group)) ?? tails.at(-1)!;
  return twoColumn(`${lead}${styles.text(truncate(session.group, Math.max(1, room(tail))))}`, tail, width);
}

/** Whether a board card's status says the run's committed count, so its badge does not repeat it. */
const saysTally = (status: string, { runTally }: RenderSession): boolean => runTally !== undefined && stripAnsi(status).split(/\s+/u).includes(runTally);

/** A card in a column. A request or fault leads it; any other card is its project, its title and one status. */
function columnCard(session: RenderSession, width: number, styles: LayoutStyles, rows: number): string[] {
  const evidence = boardEvidence(session, styles);
  const identity = columnIdentity(session, evidence ? "" : stateMark(session, styles), width, styles);
  const status = evidence ? "" : boardStatusLine(session, width, styles, identity);
  const markers = `${titleMarkers(session, styles, false, saysTally(status, session))}${doneCheck(session, styles)}`;
  const badge = newBadge(session, width - displayWidth(markers), styles);
  const title = `${styles.strong(truncate(session.title, Math.max(1, width - displayWidth(markers + badge))))}${markers}${badge}`;
  if (evidence) return [
    ...evidenceRows(`${evidence.glyph} ${evidence.label}`, evidence.text, width, rows, styles),
    identity, title,
  ];
  return [identity, title, ...(status ? [status] : [])];
}

/** A full-width card: the fleet's title row, then one status or evidence line. */
function wideCard(session: RenderSession, width: number, styles: LayoutStyles, terminalWidth: number, ownStep: boolean): string[] {
  const titleRow = (counted: boolean) => renderSessionRow(session, width, styles, { board: { ownStep }, repoMode: false, terminalWidth, childLast: false, module: true, counted });
  const inner = Math.max(1, width - 4);
  const evidence = boardEvidence(session, styles);
  let title = titleRow(!evidence);
  let status = evidence ? "" : boardStatusLine(session, inner, styles, title);
  if (!saysTally(status, session)) {
    title = titleRow(false);
    // The count can push the age off the title.
    if (!evidence) status = boardStatusLine(session, inner, styles, title);
  }
  const lines = evidence ? evidenceRows(evidence.label, evidence.text, inner, width < BOARD_WIDE_CARD ? 2 : 1, styles) : status ? [status] : [];
  return [title, ...lines.map((line) => `    ${line}`)];
}

/** What a lane's cards need: requests, faults, finished steps, then live work, which gives way first. */
function laneSignals(section: RenderSection, room: number, styles: LayoutStyles): string {
  const parents = section.groups.flatMap((group) => group.sessions).filter((session) => session.kind !== "subagent");
  const count = (test: (session: RenderSession) => boolean) => parents.filter(test).length;
  const signals = [
    [count((session) => Boolean(session.attention) && !turnFailed(session)), glyphs.question, styles.warning],
    [count((session) => turnFailed(session) || !session.attention && session.displayStatus === "error"), glyphs.error, styles.error],
    [count(stepComplete), glyphs.ready, styles.text],
    [count((session) => session.displayStatus === "running"), glyphs.running, styles.live],
  ] as const;
  const parts = signals.flatMap(([total, glyph, tone]) => total ? [tone(`${glyph}${total}`)] : []);
  while (parts.length && displayWidth(parts.join(" ")) > room) parts.pop();
  return parts.join(" ");
}

/** A session's rows on the board, painted for their width; the rows of the selected owner's tree are plated. */
interface BoardBlock { session: RenderSession; lines: string[]; }
/** What a lane scrolls by: a card or subagent row, two cards side by side with their trees, or the empty-lane note. */
interface BoardUnit { lane: number; cells: { width: number; blocks: BoardBlock[] }[]; rows: number; note?: string }

function boardBlock(session: RenderSession, siblings: RenderSession[], width: number, styles: LayoutStyles, owner: string | undefined, draw: (styles: LayoutStyles) => string[]): BoardBlock {
  const plated = session.cockpitOwnerId === owner;
  const inner = plated ? { ...styles, dim: styles.muted } : styles;
  const lines = session.kind === "subagent"
    ? [renderSessionRow(session, width, inner, { repoMode: false, terminalWidth: width, childLast: lastChild(session, siblings) })]
    : draw(inner);
  const stripe = session.selected ? cardStripe(selectionTone(session, inner)) : "";
  const fold = endedFoldLine(session, width, inner);
  return { session, lines: [...lines, ...(fold === undefined ? [] : [fold])].map((line, index) => {
    const padded = pad(line, width);
    const striped = stripe ? `${stripe}${sliceByColumn(padded, 1, width - 1)}` : padded;
    return plated || (session.endedFold?.selected && index === lines.length) ? styles.selected(striped) : striped;
  }) };
}

/** Rows drawn from blocks side by side, `BOARD_GAP` apart, each row knowing which card is where. */
function unitRows(unit: BoardUnit, width: number): DrawnList["rows"] {
  if (unit.note !== undefined) return [{ line: pad(unit.note, width) }];
  const columns = unit.cells.map((cell) => cell.blocks.flatMap(({ session, lines }) => lines.map((line, index) => ({
    line, target: session.endedFold && index === lines.length - 1 ? endedFoldTarget(session) : { kind: index ? "session-continuation" as const : "session" as const, id: session.id },
  }))));
  return Array.from({ length: unit.rows }, (_, row) => {
    let x = 0;
    const cells: Omit<CardCell, "row">[] = [];
    const line = unit.cells.map((cell, index) => {
      const at = columns[index]![row];
      if (at) cells.push({ x, width: cell.width, target: at.target });
      x += cell.width + BOARD_GAP;
      return at?.line ?? " ".repeat(cell.width);
    }).join(" ".repeat(BOARD_GAP));
    return { line: pad(line, width), ...(unit.cells.length > 1 || unit.cells[0]!.width < width ? { cells } : cells[0] ? { target: cells[0].target } : {}) };
  });
}

const unitSessions = (unit: BoardUnit) => unit.cells.flatMap((cell) => cell.blocks.map((block) => block.session));
/** The session whose row, or whose tree's line of ended subagents, is selected. */
const holdsSelection = (session: RenderSession) => session.selected || session.endedFold?.selected === true;
const blockUnit = (lane: number, width: number, block: BoardBlock): BoardUnit => ({ lane, cells: [{ width, blocks: [block] }], rows: block.lines.length });

/** Rows of `units` from their first to their last: the units, a blank row before each card, and each lane's heading. */
function scrollBoard(units: BoardUnit[], capacity: number, gaps: { card: number; lane: number }, headings: DrawnList["rows"][], width: number, styles: LayoutStyles): DrawnList["rows"] {
  const lead = (index: number, first: boolean): number => {
    const unit = units[index]!;
    const newLane = first || units[index - 1]!.lane !== unit.lane;
    if (newLane) return (first ? 0 : gaps.lane) + (headings[unit.lane]?.length ?? 0);
    return unit.note === undefined && unitSessions(unit)[0]!.kind !== "subagent" ? gaps.card : 0;
  };
  // The rows up to each unit, so a range costs one subtraction.
  const ends = [0];
  for (const [index, unit] of units.entries()) ends.push(ends[index]! + unit.rows + lead(index, index === 0));
  const rowsOf = (from: number, to: number) => to <= from ? 0 : ends[to]! - ends[from]! - lead(from, from === 0) + lead(from, true);
  const selected = units.findIndex((unit) => unitSessions(unit).some(holdsSelection));
  const window = windowCards(units.length, capacity, selected, rowsOf);
  const hidden = (from: number, to: number) => {
    const sessions = units.slice(from, to).flatMap(unitSessions);
    return sessions.filter((session) => session.kind !== "subagent").length || sessions.length;
  };
  const more = (from: number, to: number, arrow: string, word: string) => ({ line: pad(` ${styles.muted(`${arrow} ${hidden(from, to)} ${word}`)}`, width) });
  const blank = { line: " ".repeat(width) };
  const rows: DrawnList["rows"] = [];
  for (let index = window.from; index < window.to; index += 1) {
    const newLane = index === window.from || units[index - 1]!.lane !== units[index]!.lane;
    const heading = newLane ? headings[units[index]!.lane] ?? [] : [];
    rows.push(...[...Array.from({ length: lead(index, index === window.from) - heading.length }, () => blank), ...heading, ...unitRows(units[index]!, width)]
      .map((row) => ({ ...row, lane: units[index]!.lane })));
  }
  const room = Math.max(0, capacity - Number(window.above) - Number(window.below));
  // Taller than the lane: keep the selected session's own rows.
  if (rows.length > room) {
    const own = (row: DrawnList["rows"][number]) => [row.target, ...(row.cells ?? []).map((cell) => cell.target)];
    const held = selected < 0 ? undefined : unitSessions(units[selected]!).find(holdsSelection)!;
    const isOwn = (row: DrawnList["rows"][number]) => own(row).some((target) => target && "id" in target
      && (held?.selected ? target.id === held.id : held && target.kind === "ended-fold" && target.id === held.cockpitOwnerId));
    const from = rows.findIndex(isOwn);
    const to = rows.reduce((end, row, index) => isOwn(row) ? index + 1 : end, 0);
    rows.splice(0, Math.min(Math.max(0, to - room), Math.max(0, from)));
    rows.length = Math.min(rows.length, room);
  }
  return [...(window.above ? [more(0, window.from, glyphs.up, "above")] : []), ...rows, ...(window.below && hidden(window.to, units.length) ? [more(window.to, units.length, glyphs.down, "below")] : [])];
}

/**
 * The workflow board. With `columns`, every canonical step is one column of the same width and OTHER ACTIVE spans the
 * board below them; otherwise lanes stack in one list, and empty ones share a line. Lanes and cards keep the order of
 * the board projection. No line or height here depends on the selection: only the plate, the stripe and each lane's
 * window do.
 */
function renderBoard(model: RenderModel, columns: number, width: number, rows: number | undefined, styles: LayoutStyles): DrawnList {
  const sessionsOf = (section: RenderSection) => section.groups.flatMap((group) => group.sessions);
  const steps = model.sections.filter((section) => section.step !== undefined);
  const others = model.sections.filter((section) => section.step === undefined);
  const owner = model.sections.flatMap(sessionsOf).find((session) => session.selected)?.cockpitOwnerId;
  if (!columns) {
    const stacked = stackedLanes(model, model.sections, width, styles, owner);
    const drawn = stacked.draw(rows);
    return { rows: drawn, top: 0, lanes: stacked.occupied.flatMap((section, index) => {
      const top = drawn.findIndex((row) => row.lane === index);
      return top < 0 ? [] : [{ top, bottom: top + drawn.filter((row) => row.lane === index).length, x: 0, width, ids: sessionsOf(section).map((session) => session.id) }];
    }) };
  }
  const other = stackedLanes(model, others, width, styles, owner);

  const cardWidth = columnWidth(width, columns);
  const lanes = steps.map((section) => {
    const sessions = sessionsOf(section);
    const drawn = new Map<number, BoardUnit[]>();
    const units = (evidence: number) => drawn.get(evidence) ?? drawn.set(evidence, sessions.map((session) => blockUnit(0, cardWidth, boardBlock(session, sessions, cardWidth, styles, owner,
      (inner) => memoRow(inner, session, ["column", cardWidth, evidence], () => columnCard(session, cardWidth - 1, inner, evidence)).map((line) => ` ${line}`))))).get(evidence)!;
    const height = (evidence: number, gap: number) => units(evidence).reduce((sum, unit, index) => sum + unit.rows + (index && sessions[index]!.kind !== "subagent" ? gap : 0), 0);
    return { section, sessions, units, height };
  });
  // The heading and its rule; short boards keep the heading alone.
  const headRows = rows !== undefined && rows < 8 ? 1 : 2;
  const tallest = (evidence: number, gap: number) => headRows + Math.max(0, ...lanes.map((lane) => lane.height(evidence, gap)));
  const [packed, full] = [tallest(2, 0), tallest(EVIDENCE_ROWS, 1)];
  const otherRows = [other.height(false), other.height(true)] as const;
  const available = rows ?? full + (otherRows[1] ? 1 + otherRows[1] : 0);
  const roomy = full + 1 + otherRows[1] <= available;
  const split = splitBoardRows(available, { packed, full }, roomy ? otherRows[1] : otherRows[0], others.some((section) => sessionsOf(section).some(holdsSelection)));
  const capacity = Math.max(0, split.columns - headRows);
  const drawn = lanes.map((lane) => {
    // Blank rows go before the third row of a request.
    const [evidence, gap] = [[EVIDENCE_ROWS, 1], [EVIDENCE_ROWS, 0]].find(([lines, blank]) => lane.height(lines!, blank!) <= capacity) ?? [2, 0];
    return [...columnHead(lane.section, cardWidth, styles).slice(0, headRows).map((line) => ({ line })),
      ...scrollBoard(lane.units(evidence!), capacity, { card: gap!, lane: 0 }, [], cardWidth, styles)] as DrawnList["rows"];
  });
  const list: DrawnList["rows"] = Array.from({ length: split.columns }, (_, row) => {
    const cells = drawn.flatMap((column, index) => column[row]?.target ? [{ x: index * (cardWidth + BOARD_GAP), width: cardWidth, target: column[row]!.target! }] : []);
    return { line: pad(drawn.map((column) => column[row]?.line ?? " ".repeat(cardWidth)).join(" ".repeat(BOARD_GAP)), width), cells };
  });
  if (split.gap) list.push({ line: " ".repeat(width) });
  if (split.other) list.push(...other.draw(split.other));
  return { rows: list, top: 0, lanes: [
    ...lanes.map((lane, index) => ({ top: 0, bottom: split.columns, x: index * (cardWidth + BOARD_GAP), width: cardWidth, ids: lane.sessions.map((session) => session.id) })),
    ...(split.other ? [{ top: split.columns + split.gap, bottom: split.columns + split.gap + split.other, x: 0, width, ids: others.flatMap(sessionsOf).map((session) => session.id) }] : []),
  ] };
}

/** A column's heading: the step and its total, its signals at the right, then a rule. An empty step stays, muted. */
function columnHead(section: RenderSection, width: number, styles: LayoutStyles): string[] {
  const total = `${section.sessionsTotal}`;
  const name = plainAttentionText(section.title);
  // The first two signals outrank the end of a long step name.
  const signals = laneSignals(section, Math.max(6, width - displayWidth(name) - total.length - 3), styles);
  const fitted = truncate(name, Math.max(1, width - total.length - 2 - (signals ? displayWidth(signals) + 1 : 0)));
  const head = section.sessionsTotal ? ` ${styles.strong(fitted)} ${styles.muted(total)}` : ` ${styles.muted(`${fitted} ${total}`)}`;
  return [pad(twoColumn(head, signals, width), width), styles.dim(glyphs.horizontal.repeat(width))];
}

/** Lanes one under another at the full width; OTHER ACTIVE sets two cards beside each other when both stay readable. */
function stackedLanes(model: RenderModel, sections: RenderSection[], width: number, styles: LayoutStyles, owner: string | undefined): { occupied: RenderSection[]; height: (roomy: boolean) => number; draw: (rows: number | undefined) => DrawnList["rows"] } {
  const occupied = sections.filter((section) => section.sessionsTotal > 0 || section.groups.some((group) => group.sessions.length));
  const empty = sections.filter((section) => !occupied.includes(section));
  const units: BoardUnit[] = [];
  const headings = occupied.map((section): DrawnList["rows"] => {
    const name = plainAttentionText(section.title);
    return [{ line: fleetSectionHeader(name, tierCounts(section), laneSignals(section, Math.max(6, width - displayWidth(name) - 10), styles), width, styles) }];
  });
  const note = () => {
    if (!empty.length || units.some((unit) => unit.note !== undefined)) return;
    const names = empty.map((section) => plainAttentionText(section.step ?? section.title)).join(", ");
    units.push({ lane: headings.length, cells: [], rows: 1, note: ` ${styles.muted(truncate(`Empty: ${names}`, width - 1))}` });
  };
  for (const [lane, section] of occupied.entries()) {
    const ownStep = section.step === undefined;
    if (ownStep) note();
    const sessions = section.groups.flatMap((group) => group.sessions);
    const block = (session: RenderSession, cardWidth: number) => boardBlock(session, sessions, cardWidth, styles, owner,
      (inner) => memoRow(inner, session, ["wide", cardWidth, ownStep], () => wideCard(session, cardWidth, inner, model.width, ownStep)));
    const { perRow, cardWidth } = ownStep ? pairedCards(width) : { perRow: 1, cardWidth: width };
    if (perRow === 1) { units.push(...sessions.map((session) => blockUnit(lane, width, block(session, width)))); continue; }
    // A tree stays with its card in one cell.
    const trees: BoardBlock[][] = [];
    for (const session of sessions) {
      if (session.kind === "subagent" && trees.length) trees.at(-1)!.push(block(session, cardWidth));
      else trees.push([block(session, cardWidth)]);
    }
    for (let index = 0; index < trees.length; index += perRow) {
      const cells = trees.slice(index, index + perRow).map((blocks) => ({ width: cardWidth, blocks }));
      units.push({ lane, cells, rows: Math.max(...cells.map((cell) => cell.blocks.reduce((sum, item) => sum + item.lines.length, 0))) });
    }
  }
  note();
  const height = (gaps: { card: number; lane: number }) => units.reduce((sum, unit, index) => {
    const newLane = !index || units[index - 1]!.lane !== unit.lane;
    const card = unit.note === undefined && unitSessions(unit)[0]!.kind !== "subagent" ? gaps.card : 0;
    return sum + unit.rows + (newLane ? (index ? gaps.lane : 0) + (headings[unit.lane]?.length ?? 0) : card);
  }, 0);
  const steps = [{ card: 1, lane: 1 }, { card: 0, lane: 1 }, { card: 0, lane: 0 }];
  return {
    occupied,
    height: (roomy) => height(steps[roomy ? 0 : 1]!),
    draw: (rows) => {
      const gaps = rows === undefined ? steps[0]! : steps.find((candidate) => height(candidate) <= rows) ?? steps[2]!;
      return scrollBoard(units, rows ?? height(gaps), gaps, headings, width, styles);
    },
  };
}

/** Repo grouping names the repo in its header, and groups usually name the repo; only a differing name earns the slot. */
function repoNameSignal(session: RenderSession, styles: LayoutStyles, repoMode: boolean): string {
  if (repoMode || sameName(session.repoLabel, session.group)) return "";
  return styles.muted(session.repoLabel);
}

/** A board card's run: RUN, the gauge, the count, the steps with tickets, and the one ticket that matters. */
function boardRunRecap(session: RenderSession, room: number, styles: LayoutStyles): string {
  const run = session.run!;
  const exception = runException(run, styles, 18);
  const steps = run.steps.map(({ step, count }) => styles.accent(`${step} ${count}`)).join(" ");
  const fixed = displayWidth(`RUN  ${run.done}/${run.total}  `) + (exception ? displayWidth(exception) + 2 : 0);
  const parts = [styles.accent("RUN"), runGauge(run, Math.min(run.total, room - fixed), styles), styles.text(`${run.done}/${run.total}`), steps, exception].filter(Boolean);
  for (let keep = parts.length; keep > 1; keep -= 1) {
    const line = [...parts.slice(0, keep - 1), parts.at(-1)!].join("  ");
    if (displayWidth(line) <= room) return line;
  }
  return truncate(parts.join("  "), room);
}

/** The lens's overall count as the pin strip's eight-cell square bar. */
function boardProgressBar(session: RenderSession, styles: LayoutStyles): string {
  const count = lensProgress(lensOf(session));
  if (!count) return "";
  const filled = Math.max(0, Math.min(8, Math.round((count.completed / count.total) * 8)));
  const unit = lensOf(session)?.progress?.unit;
  return `${styles.accent(glyphs.progressFilled.repeat(filled))}${styles.muted(glyphs.progressEmpty.repeat(8 - filled))} ${count.completed}/${count.total}${unit ? ` ${plainAttentionText(unit)}` : ""}`;
}

interface WorkspaceRow {
  line: string;
  target?: string;
}

interface WorkspaceRendered {
  panelViewport?: PanelViewport;
  rows: WorkspaceRow[];
}

interface WorkspaceBlock extends WorkspaceRendered {
  key: "identity" | "closure" | "request" | "receipt" | "kept" | "task" | "workflow" | "guidance" | "lifecycle" | "actions" | "evidence";
  /** How many of the workflow block's leading lines Details adds; the card above shows the rest. */
  stepLines?: number;
}

/** Rows a panel's text input takes at most. */
const INPUT_ROWS = 10;

function renderFocusedPanel(title: string, panel: NonNullable<RenderWorkspace["panel"]>, width: number, maxRows: number | undefined, styles: LayoutStyles, indent = "", retained: string[] = []): { lines: string[]; panelViewport: PanelViewport; fallback: boolean } {
  const contentWidth = Math.max(1, width - indent.length);
  // Before the first hunk, `---` and `+++` name the file; from there each sign is a removed or added line.
  const keyLines = completeKeyLines(panel.keyLine, contentWidth, styles).map(line => indent + line);
  const fixed = 1 + retained.length + keyLines.length + (panel.statusLine ? 1 : 0);
  const firstHunk = panel.kind === "diff" ? panel.body.findIndex((line) => typeof line === "string" && line.startsWith("@@")) : -1;
  const drawRow = (line: RenderCardPanel["body"][number], index: number): string[] => {
    if (typeof line !== "string") {
      if ("markdown" in line) {
        const room = Math.max(1, Math.min(PROSE_MEASURE, contentWidth - displayWidth(line.lead)));
        const under = `${" ".repeat(Math.max(0, displayWidth(line.lead) - 2))}${styles.border(glyphs.vertical)} `;
        return renderMarkdown(line.markdown, room, styles.theme, true).map((part, at) => `${indent}${at ? under : line.lead}${part}`);
      }
      if ("siteLink" in line) {
        return wrapTextWithAnsi(line.siteLink, contentWidth).map(part => indent + styles.accent(hyperlink(part, line.siteLink)));
      }
      if ("path" in line) {
        const path = truncateValue(line.path, contentWidth - displayWidth(line.lead) - (line.tail ? displayWidth(line.tail) + 2 : 0), "start");
        const row = twoColumn(`${line.lead}${path}`, line.tail, contentWidth);
        return [indent + (panel.focusRows?.includes(index) ? styles.option(pad(row, contentWidth)) : row)];
      }
      return [];
    }
    if (panel.kind === "diff") {
      const hunk = index >= firstHunk ? hunkLabel(line) : undefined;
      if (hunk) return wrapTextWithAnsi([inGlyphs(hunk.lines), hunk.context].filter(Boolean).join(` ${glyphs.pendingStep} `), contentWidth).map(part => indent + styles.muted(part));
      const tone = firstHunk < 0 || index < firstHunk ? styles.text
        : line.startsWith("+") ? styles.diffAdded : line.startsWith("-") ? styles.diffRemoved : styles.text;
      return wrapTextWithAnsi(line, contentWidth).map(part => indent + tone(part));
    }
    if (panel.clipRows?.includes(index)) {
      const row = truncate(line, contentWidth);
      return [indent + (panel.focusRows?.includes(index) ? styles.option(pad(row, contentWidth)) : row)];
    }
    const hangingIndent = Math.max(0, Math.min(contentWidth - 1, panel.hangingIndents?.[index] ?? 0));
    const prefix = hangingIndent ? sliceByColumn(line, 0, hangingIndent) : "";
    const text = hangingIndent ? sliceByColumn(line, hangingIndent, displayWidth(line)) : line;
    // Options and questions wrap at the reading measure; the focus plate still spans the pane.
    const measure = panel.proseFrom !== undefined && index >= panel.proseFrom ? PROSE_MEASURE : contentWidth;
    const parts = wrapTextWithAnsi(text, Math.max(1, Math.min(contentWidth - hangingIndent, measure)))
      .map((part, partIndex) => (partIndex ? " ".repeat(hangingIndent) : prefix) + part);
    return parts.map(part => indent + (panel.focusRows?.includes(index) ? styles.option(pad(part, contentWidth)) : part));
  };
  const rows = panel.body.map(drawRow);
  // The text input takes the rows its panel leaves, and shows the ones around its cursor; what it needs beside it stays in view.
  const inputAt = panel.body.findIndex((line) => typeof line !== "string" && "cursor" in line);
  if (inputAt >= 0) {
    const others = rows.slice(panel.proseFrom ?? 0).flat().length;
    const limit = Math.max(1, Math.min(INPUT_ROWS, maxRows === undefined ? INPUT_ROWS : maxRows - fixed - others));
    rows[inputAt] = renderCursorRows(panel.body[inputAt] as TextInputState, contentWidth, limit).map((row) => indent + styles.accent(row));
  }
  const body = rows.flat();
  // A blank row sets the keys apart from the last option when the panel has rows to spare.
  const spare = maxRows === undefined || body.length + retained.length + keyLines.length + 2 + (panel.statusLine ? 1 : 0) <= maxRows;
  const keys = panel.kind && spare && body.length && stripAnsi(body.at(-1)!).trim() ? ["", ...keyLines] : keyLines;
  const retainedLines = retained.map(line => indent + truncate(line, contentWidth));
  const reserved = 1 + retainedLines.length + keys.length;
  const capacity = maxRows ?? body.length + reserved + (panel.statusLine ? 1 : 0);
  if (capacity < reserved + 1) return { lines: [styles.accent("Enter Open in Pi")], panelViewport: { pageSize: 1, maxOffset: 0, fallback: true }, fallback: true };
  const status = panel.statusLine && capacity > reserved + 1 ? [indent + styles.muted(truncate(plainAttentionText(panel.statusLine), contentWidth))] : [];
  const bodyCapacity = Math.max(0, capacity - reserved - status.length);
  const maxOffset = Math.max(0, body.length - bodyCapacity);
  const start = (index: number) => rows.slice(0, index).reduce((sum, part) => sum + part.length, 0);
  // As little as brings the wanted rows into view; one taller than the pane is read from its start.
  const reveal = panel.reveal ?? (inputAt < 0 ? undefined : { from: inputAt, to: inputAt });
  const wanted = reveal ? Math.min(start(reveal.from), Math.max(panel.offset, start(reveal.to + 1) - bodyCapacity)) : panel.offset;
  const offset = Math.max(0, Math.min(wanted, maxOffset));
  return { lines: [truncate(title, width), ...retainedLines, ...status, ...body.slice(offset, offset + bodyCapacity), ...keys],
    panelViewport: { pageSize: Math.max(1, bodyCapacity), maxOffset, offset, ...(inputAt < 0 ? {} : { inputWidth: contentWidth - 1 }) }, fallback: false };
}

function actionWorkspaceBlocks(workspace: RenderWorkspace, width: number, now: number, styles: LayoutStyles, pinned = false, shownRecent = 0): WorkspaceBlock[] {
  const session = workspace.session;
  const block = (key: WorkspaceBlock["key"], lines: string[], targets: (string | undefined)[] = []): WorkspaceBlock => ({
    key,
    rows: lines.map((line, index) => ({ line: truncate(line, width), target: targets[index] })),
  });
  const forkedFrom = session.forkedFrom ? `fork of ${plainAttentionText(session.forkedFrom)}` : undefined;
  const meta = [
    session.ticketId ? ticketText(session.ticketId) : undefined,
    session.repoLabel,
    session.repoCount > 1 ? `${glyphs.repos}${session.repoCount}` : undefined,
    session.worktreeBranch ? stripAnsi(worktreeBranchLabel(session, session.worktreeBranch, styles)) : session.worktreeMarker ? `${session.worktreeMarker} worktree` : undefined,
    session.kind === "subagent" && workspace.owner ? `subagent of ${workspace.owner.title}` : undefined,
    forkedFrom,
  ].filter(Boolean).join(` ${glyphs.pendingStep} `);
  const titleLines = pinned ? wrapWords(session.title, width, width) : [];
  const identity = block("identity", [
    ...(pinned ? [titleLines[0] ?? "", ...(titleLines.length > 1 ? [truncate(titleLines.slice(1).join(" "), width)] : [])] : [titleStatusRow(session, width, styles)]),
    ...(pinned ? [styles.muted([`Repo: ${session.repoLabel}`, forkedFrom].filter(Boolean).join(` ${glyphs.pendingStep} `))] : meta ? [styles.muted(meta)] : []),
    ...(session.worktreeLifecycle ? [styles.muted(`Worktree owner: ${session.worktreeLifecycle.producer}`)] : []),
    styles.border(glyphs.horizontal.repeat(width)),
  ]);

  const closure = block("closure", workspaceClosureLine(session, styles));
  const attention = session.attention;
  const request = block("request", attention ? [
    ...prefixedWorkspaceText(attentionGlyph(attention.kind, styles), `${glyphs.quoteLeft}${stripAnsi(attention.text)}${glyphs.quoteRight}`, width),
    ...(attention.recommendation ? prefixedWorkspaceText(glyphs.right, stripAnsi(attention.recommendation), width).map((line) => styles.muted(line)) : []),
    ...(attention.reply ? wrapWords(suggestedReply(attention.reply), width, width).map((line) => styles.muted(line)) : []),
    ...(attention.artifact ? [styles.muted(`${glyphs.artifact} ${truncateValue(attention.artifact, Math.max(1, width - 2), "start")}`)] : []),
  ] : []);
  const receipt = block("receipt", session.deliveryResult ? [receiptLine(session, width, styles)] : []);
  const kept = block("kept", (session.kept ?? []).flatMap((text) => keptWords(text, width - FIELD_INDENT.length, pinned && workspace.evidenceVisible ? Infinity : 1))
    .map((line, index) => `${index ? FIELD_INDENT : fieldLabel("KEPT", styles.muted)}${styles.text(line)}`));
  const taskText = workspaceTaskText(workspace);
  const task = block("task", taskText ? wrapWords(taskText, width, width).slice(0, width >= 40 ? 3 : 2) : []);
  // A child names its own workflow step when it runs one, else its owner's.
  const workflowSession = session.kind === "subagent" && !session.workflow ? workspace.owner ?? session : session;
  const stepLine = workspaceWorkflowLine(workflowSession, styles);
  const workflow = block("workflow", [
    ...stepLine,
    ...(session.run ? [boardRunRecap(session, width, styles)] : [stepperLine(session, width, styles, "full", false), boardProgressBar(session, styles)].filter(Boolean)),
    ...((workflowStepper(session.workflow) || lensRun(session)) && lensOf(session)?.doing ? wrapWords(plainAttentionText(lensOf(session)!.doing!), width, width) : []),
    ...(session.helperSplit ? [styles.muted(`Subagents: ${session.helperSplit}`)] : []),
  ]);
  // Without a step line the block starts with a run, which the card above already shows.
  workflow.stepLines = stepLine.length || !lensRun(session) ? 1 : 0;
  const guidanceText = [session.error ? `Error ${glyphs.pendingStep} ${stripAnsi(session.error)}` : session.turnEnd ? turnEndLine(session.turnEnd) : undefined, workspace.guidance].filter(Boolean).join(` ${glyphs.pendingStep} `);
  const lifecycleLines = session.worktreeLifecycle?.repositories?.flatMap((item) => {
    const state = item.state === "cleaned" ? `cleaned${item.outcome ? ` (${item.outcome})` : ""}` : item.state.replace(/-/gu, " ");
    const verification = item.verifiedAt ? ` ${glyphs.pendingStep} verified ${ageLabel(Math.max(0, now - item.verifiedAt), "now")} ago` : "";
    return wrapWords(`${item.role}: ${state} ${glyphs.pendingStep} ${item.branch}${verification} ${glyphs.pendingStep} ${item.worktreePath} ${glyphs.right} ${item.sourcePath}${item.branchDeleted === false ? ` ${glyphs.pendingStep} branch retained` : ""}${item.issue ? ` ${glyphs.pendingStep} ${item.issue}` : ""}`, width, width);
  }) ?? [];
  const guidance = block("guidance", guidanceText ? wrapWords(guidanceText, width, width) : []);
  const lifecycle = block("lifecycle", lifecycleLines);
  const hasBody = [closure, request, receipt, kept, task, workflow, guidance, lifecycle].some((candidate) => candidate.rows.length > 0);
  const actions = workspaceActionBlock(workspace, width, styles, block, hasBody);
  const evidence = block("evidence", workspaceEvidenceLines(workspace, width, now, styles, shownRecent));
  return [identity, closure, request, receipt, kept, task, workflow, guidance, lifecycle, actions, evidence];
}

function renderActionWorkspace(workspace: RenderWorkspace, width: number, maxRows: number | undefined, now: number, styles: LayoutStyles, pinned = false): WorkspaceRendered {
  if (workspace.panel) {
    const retained = workspace.session.deliveryResult ? [styles.accent(plainAttentionText(workspace.session.deliveryResult))] : [];
    const rendered = renderFocusedPanel(titleStatusRow(workspace.session, width, styles), workspace.panel, width, maxRows, styles, "", retained);
    return { panelViewport: rendered.panelViewport, rows: rendered.lines.map((line, index) => ({ line, target: rendered.fallback && index === 0 ? `action:${workspace.session.id}:open` : undefined })) };
  }
  const blocks = actionWorkspaceBlocks(workspace, width, now, styles, pinned);
  const rowCount = blocks.reduce((sum, candidate) => sum + candidate.rows.length, 0);
  if (maxRows !== undefined && rowCount > maxRows) return compactActionWorkspace(workspace, blocks, maxRows, width, pinned);
  return { rows: blocks.flatMap((candidate) => candidate.rows) };
}

/** One kept text on at most `rows` rows, cut on the last. */
function keptWords({ label, text }: KeptText, width: number, rows: number): string[] {
  const words = wrapWords(`${label} ${glyphs.pendingStep} ${plainAttentionText(text)}`, width, width);
  return words.length > rows ? [...words.slice(0, rows - 1), truncate(words.slice(rows - 1).join(" "), width)] : words;
}

/** KEPT: folded with the message, and what can be done with it. */
function keptLines(session: RenderSession, width: number, styles: LayoutStyles, options: DetailFieldOptions, compact: boolean): FieldLine[] {
  if (!session.kept) return [];
  const all = session.kept.flatMap((text) => keptWords(text, Math.min(width, PROSE_MEASURE), Infinity));
  const cap = options.open ? all.length : compact ? 1 : KEPT_LINES;
  const left = all.length > cap + (compact ? 0 : 1) ? all.length - cap : 0;
  const shown = left ? all.slice(0, cap) : all;
  if (left && compact) shown[0] = truncate(all.slice(0, 2).join(" "), Math.min(width, PROSE_MEASURE));
  // The panel owns the keys while it is open.
  const hint = options.replying || compact && !options.open ? [] : [styles.muted([left && `${glyphs.ellipsis} ${left} more ${left === 1 ? "line" : "lines"} ${glyphs.pendingStep} C`, ": Put in reply or clear"].filter(Boolean).join(` ${glyphs.pendingStep} `))];
  return fieldLines("KEPT", styles.muted, [...shown.map(styles.text), ...hint], [1]);
}

function prefixedWorkspaceText(prefix: string, value: string, width: number): string[] {
  const prefixWidth = displayWidth(prefix) + 1;
  return wrapWords(value, Math.max(4, width - prefixWidth), Math.max(4, width - prefixWidth))
    .map((line, index) => `${index ? " ".repeat(prefixWidth) : `${prefix} `}${line}`);
}

function suggestedReply(reply: string): string {
  return `Reply: ${glyphs.quoteLeft}${plainAttentionText(reply)}${glyphs.quoteRight}`;
}

function workspaceTaskText(workspace: RenderWorkspace): string {
  const session = workspace.session;
  if (session.kind === "subagent") return stripAnsi(session.taskPreview?.trim() ?? "");
  return stripAnsi(session.ticketSubtitle?.trim() || session.ticketDescription?.trim() || "");
}

function workspaceWorkflowLine(session: RenderSession, styles: LayoutStyles): string[] {
  const workflow = session.workflow;
  const step = workflow?.steps[workflow.activeIndex];
  if (!workflow || !step) return [];
  const mode = activeWorkflowMode(session);
  const label = mode?.label?.trim() || mode?.short.trim() || step.label?.trim() || step.short;
  return [`${styles.accent(label)}${styles.muted(` ${glyphs.pendingStep} step ${workflow.activeIndex + 1} of ${workflow.steps.length}`)}`];
}

function workspaceActionBlock(
  workspace: RenderWorkspace,
  width: number,
  styles: LayoutStyles,
  block: (key: WorkspaceBlock["key"], lines: string[], targets?: (string | undefined)[]) => WorkspaceBlock,
  includeSeparator: boolean,
): WorkspaceBlock {
  const commands = [...workspace.actions];
  if (!commands.some((command) => command.id === workspace.evidenceCommand.id)) commands.push(workspace.evidenceCommand);
  if (!commands.some((command) => command.id === workspace.moreCommand.id)) commands.push(workspace.moreCommand);
  const primaryId = workspace.actions[0]?.id ?? workspace.moreCommand.id;
  const lines = includeSeparator ? [styles.border(glyphs.horizontal.repeat(width))] : [];
  const targets: (string | undefined)[] = lines.map(() => undefined);
  for (const command of commands) {
    const primary = command.id === primaryId;
    const key = formatKey(command.displayKey ?? "");
    const label = command.id === workspace.evidenceCommand.id && workspace.evidenceVisible ? "Hide details"
      : command.id === workspace.moreCommand.id ? "All actions" : command.label;
    const prefix = primary ? `${styles.accent(glyphs.selected)} ` : "  ";
    const fittedLabel = truncate(label, Math.max(0, width - 3 - displayWidth(key)));
    const labelText = primary ? styles.strong(fittedLabel) : fittedLabel;
    const gap = " ".repeat(Math.max(1, width - 2 - displayWidth(fittedLabel) - displayWidth(key)));
    lines.push(`${prefix}${labelText}${gap}${styles.accent(key)}`);
    targets.push(command.id);
  }
  return block("actions", lines, targets);
}

function workspaceEvidenceLines(workspace: RenderWorkspace, width: number, now: number, styles: LayoutStyles, shownRecent = 0): string[] {
  if (!workspace.evidenceVisible) return [];
  const session = workspace.session;
  const fields = statusEvidenceFields(session, now).filter((field) => {
    if (field.kind === "result") return hasUsefulStatusResult(session);
    if (field.label === "workflow" && field.value === "no workflow reported") return false;
    if (field.label === "read" && field.value === "read state does not affect this result") return false;
    return true;
  });
  // The finished tool calls the card leaves out: its NOW line shows the live one, and RECENT the newest `shownRecent`.
  const recent = (session.activity?.recent ?? []).slice(shownRecent).map((action) => actionRow(action, now, Math.max(4, width - FIELD_INDENT.length), styles, styles.muted));
  return [
    styles.border(glyphs.horizontal.repeat(width)),
    styles.muted("LIVE DETAILS"),
    ...fields.flatMap((field) => renderStatusEvidenceField(field, width, styles)),
    ...fieldLines("LOG", styles.muted, recent, [3]).map((field) => field.line),
  ];
}

function compactActionWorkspace(workspace: RenderWorkspace, blocks: WorkspaceBlock[], maxRows: number, width: number, pinned = false): WorkspaceRendered {
  if (maxRows <= 0) return { rows: [] };
  const rowsOf = (key: WorkspaceBlock["key"]) => blocks.find((candidate) => candidate.key === key)!.rows;
  const identity = rowsOf("identity");
  const title = identity[0] ?? { line: "" };
  const closure = rowsOf("closure").slice(0, maxRows >= 3 ? 1 : 0);
  const actionRows = rowsOf("actions").filter(({ target }) => target);
  const primary = actionRows[0];
  const evidenceFacts = rowsOf("evidence").slice(2);
  const reservePrimary = primary && maxRows >= 2 ? 1 : 0;
  const reserveEvidence = evidenceFacts.length && maxRows >= 3 ? 1 : 0;
  let budget = Math.max(0, maxRows - 1 - closure.length - reservePrimary - reserveEvidence);
  const identityDetails = identity.slice(1, -1);
  const bodyDetails = blocks.filter((candidate) => ["request", "receipt", "kept", "task", "workflow", "guidance", "lifecycle"].includes(candidate.key))
    .flatMap((candidate) => candidate.rows);
  const optionalContent = pinned ? [...identityDetails, ...bodyDetails] : [...bodyDetails, ...identityDetails];
  const content = optionalContent.slice(0, budget);
  budget -= content.length;
  const secondary = actionRows.slice(1, 1 + budget);
  const evidenceBudget = Math.max(0, maxRows - 1 - closure.length - reservePrimary - content.length - secondary.length);
  const rows = [
    title,
    ...closure,
    ...content,
    ...(reservePrimary && primary ? [primary] : []),
    ...secondary,
    ...evidenceFacts.slice(0, evidenceBudget),
  ];
  return { rows: rows.slice(0, maxRows).map(({ line, target }) => ({ line: truncate(line, width), target })) };
}

/** Static glyph: a second spinner here makes the main-screen diff repaint every row between it and the selected row. */
function titleStatusRow(session: RenderSession, width: number, styles: LayoutStyles): string {
  const symbol = session.displayStatus === "running" ? glyphs.running : session.symbol;
  const status = session.turnEnd ? turnFailed(session) ? styles.error(`${glyphs.error} turn failed`) : styles.muted(`${symbol} interrupted`) : styles.status(session.displayStatus, `${symbol} ${session.waiting ? waitingWord(session.waiting).toLowerCase() : session.displayStatus}`);
  const statusWidth = displayWidth(status);
  if (statusWidth >= width) return truncate(status, width);
  const title = truncate(styles.accent(session.title), Math.max(0, width - statusWidth - 2));
  const gap = Math.max(1, width - displayWidth(title) - statusWidth);
  return `${title}${" ".repeat(gap)}${status}`;
}

function activeWorkflowMode(session: RenderSession): WorkflowModeDisplay | undefined {
  return session.status === "stopped" ? undefined : session.workflow?.activeMode;
}

function activeStepShort(workflow: WorkflowRuntimeSnapshot, mode?: WorkflowModeDisplay): string {
  const step = workflow.steps[workflow.activeIndex];
  return step ? mode?.short ?? step.short : "";
}

function railCompact(workflow: WorkflowRuntimeSnapshot, mode: WorkflowModeDisplay | undefined, styles: LayoutStyles): string {
  const short = activeStepShort(workflow, mode);
  return short ? `${styledWorkflowMarker(workflow, workflow.activeIndex, styles)}${styles.accent(short)}` : "";
}

/** The selected module's identity line: group, repo and branch, then counts the title row had no room for. */
function inboxMetadataLine(session: RenderSession, width: number, terminalWidth: number, styles: LayoutStyles, repoMode: boolean, now: number, includeBranch = true, includeCounts = true, includeIdentity = false): string {
  const hidden = session.hiddenChildRequestCount ? ` ?${session.hiddenChildRequestCount}` : "";
  const budget = Math.max(0, width - displayWidth(hidden));
  const branchName = session.worktreeBranch ?? session.worktreeLifecycle?.repositories?.find(item => item.role === "primary" && item.state !== "cleaned")?.branch;
  const repo = terminalWidth >= 40 ? repoNameSignal(session, styles, repoMode) : "";
  const branch = includeBranch && terminalWidth >= 40 && branchName ? worktreeBranchLabel(session, branchName, styles) : "";
  let left = includeIdentity ? sessionIdentity(session, budget, styles, repoMode) : "";
  // Context use comes last and only when no earlier part was dropped or cut.
  // A tiny pane leaves the row to the fields.
  let dropped = terminalWidth < 40;
  for (const part of [repo, branch]) {
    if (!part) continue;
    if (displayWidth(left) + displayWidth(part) + 1 <= budget) left += ` ${part}`;
    else { dropped = true; break; }
  }
  if (repoMode && terminalWidth >= 100) {
    const tier = COCKPIT_ROW_LABELS[session.cockpitTier];
    if (displayWidth(left) + tier.length + 1 <= budget) left += ` ${cockpitTone(session.cockpitTier, styles)(tier)}`;
    else dropped = true;
  }
  if (displayWidth(left) > budget) dropped = true;
  left = truncate(left, budget) + styles.warning(hidden);
  const running = includeCounts && session.runningSubagentCount ? ` ${glyphs.subagents}${session.runningSubagentCount}` : "";
  if (displayWidth(left) + displayWidth(running) <= width) left += styles.live(running);
  else dropped = true;
  const repos = includeCounts && session.repoCount > 1 ? ` ${glyphs.repos} ${session.repoCount}` : "";
  if (displayWidth(left) + displayWidth(repos) <= width) left += styles.muted(repos);
  else dropped = true;
  // The model takes only the room left after every other signal.
  const model = session.model ? ` ${modelCardText(session.model)}` : "";
  if (displayWidth(left) + displayWidth(model) <= width) left += styles.muted(model);
  else dropped = true;
  const context = session.contextPercent !== undefined ? ` ${glyphs.pendingStep} ctx ${session.contextPercent}%`
    : session.afterCompaction ? ` ${glyphs.pendingStep} ctx after compaction` : "";
  if (context && !dropped && displayWidth(left) + displayWidth(context) <= width) left += ((session.contextPercent ?? 0) >= CONTEXT_HIGH_PERCENT ? styles.warning : styles.muted)(context);
  // How long the agent has been silent: a fact in the room left, never a warning.
  const eventAt = session.displayStatus === "running" ? lastEventAt(session.activity, session.eventAt) : undefined;
  const activity = eventAt === undefined ? "" : ` ${glyphs.pendingStep} last activity ${agoLabel(Math.max(0, now - eventAt))}`;
  if (activity && !dropped && displayWidth(left) + displayWidth(activity) <= width) left += styles.muted(activity);
  // Parts join with a leading separator; drop it when no identity precedes them.
  return trimLeadingSeparator(left);
}

/** At or over this percent of the context window used, the card's ctx reads in the warning role, as on the web. */
const CONTEXT_HIGH_PERCENT = 80;

interface KeyItem { key: string; label: string; commandId?: string }

/** A painted keycap's own padding separates it from its label. */
function keyItemText(key: string, label: string, styles: LayoutStyles): string {
  return `${styles.keycap(key)}${label ? styles.muted(styles.padded ? label : ` ${label}`) : ""}`;
}
interface KeyRow { line: string; plain: string; hits: { x: number; width: number; commandId: string }[] }

const KEY_GAP = "   ";

/** Packs keycap items into rows; `plain` is the catalog notation that lays out to the same row again. */
function layoutKeyRows(items: KeyItem[], width: number, styles: LayoutStyles, wrap = true): KeyRow[] {
  const rows: KeyRow[] = [];
  for (const item of items) {
    const text = keyItemText(item.key, item.label, styles);
    const textWidth = displayWidth(text);
    const plain = item.label ? `${item.key} ${item.label}` : item.key;
    const last = rows.at(-1);
    const x = last ? displayWidth(last.line) + KEY_GAP.length : 0;
    if (last && x + textWidth <= width) {
      last.line += `${KEY_GAP}${text}`;
      last.plain += ` ${glyphs.pendingStep} ${plain}`;
      if (item.commandId) last.hits.push({ x, width: textWidth, commandId: item.commandId });
    } else if (wrap || !last && textWidth <= width) {
      for (const [index, line] of wrapTextWithAnsi(text, width).entries()) {
        rows.push({ line, plain: index ? "" : plain, hits: item.commandId ? [{ x: 0, width: displayWidth(line), commandId: item.commandId }] : [] });
      }
    }
  }
  return rows;
}

function keyItems(line: string): KeyItem[] {
  return line.split(` ${glyphs.pendingStep} `).map((part) => {
    const match = /^(\S+)(?: (.*))?$/u.exec(part);
    return { key: match?.[1] ?? part, label: match?.[2] ?? "" };
  });
}

/** Drops leading spaces and separators from a styled string while keeping its styles. */
function trimLeadingSeparator(text: string): string {
  let styles = "";
  let rest = text;
  for (;;) {
    const sgr = /^\u001b\[[0-9;:]*m/u.exec(rest);
    if (sgr) {
      styles += sgr[0];
      rest = rest.slice(sgr[0].length);
    } else if (rest.startsWith(" ")) rest = rest.slice(1);
    else if (rest.startsWith(glyphs.pendingStep)) rest = rest.slice(glyphs.pendingStep.length);
    else return styles + rest;
  }
}

function completeKeyLines(keyLine: string, width: number, styles: LayoutStyles): string[] {
  return keyLine.split("\n").flatMap(line => line ? layoutKeyRows(keyItems(line), width, styles).map(row => row.line) : [""]);
}

/** Shorter card key labels, applied one at a time in this order while the keys would wrap. */
const SHORT_KEY_LABELS: [string, string][] = [["Pin next free slot", "Pin"], ["All actions", "Actions"], ["Open in Pi", "Open"]];

function cardKeyRows(workspace: RenderWorkspace, width: number, styles: LayoutStyles, wrap = true): KeyRow[] {
  const commands = [...new Map([...workspace.actions, workspace.evidenceCommand, workspace.moreCommand].map(command => [command.id, command])).values()];
  // An action without a key is its own keycap. No-break spaces keep its label one item when `keyItems()` re-reads
  // the framed card's key line: such a part does not match there, so it stays whole as the key.
  const items = commands.map((command) => command.displayKey ? {
    key: formatKey(command.displayKey),
    label: command.id === workspace.moreCommand.id ? "All actions" : command.label,
    commandId: command.id,
  } : { key: command.label.replaceAll(" ", "\u00a0"), label: "", commandId: command.id });
  let rows = layoutKeyRows(items, width, styles, wrap);
  let shortened = items;
  // Later is a quiet extra: it leaves the card before any other label shortens, and stays in the palette.
  const later = workspace.actions.find((command) => command.action === "later");
  if (rows.length > 1 && later) {
    shortened = shortened.filter((item) => item.commandId !== later.id);
    rows = layoutKeyRows(shortened, width, styles, wrap);
  }
  for (const [full, short] of SHORT_KEY_LABELS) {
    if (rows.length <= 1) break;
    shortened = shortened.map((item) => item.label === full ? { ...item, label: short } : item);
    const fitted = layoutKeyRows(shortened, width, styles, wrap);
    if (fitted.length < rows.length) rows = fitted;
  }
  // Still too wide: drop keys from the right, keeping the primary key and `: Actions`; dropped keys still work and stay in the palette.
  const more = shortened.find((item) => item.commandId === workspace.moreCommand.id);
  while (rows.length > 1 && shortened.length > (more ? 2 : 1)) {
    const drop = [...shortened].reverse().find((item) => item !== more && item !== shortened[0]);
    if (!drop) break;
    shortened = shortened.filter((item) => item !== drop);
    rows = layoutKeyRows(shortened, width, styles, wrap);
  }
  return rows.length ? rows : [{ line: "", plain: "", hits: [] }];
}

/** Lowest-priority row metadata: fitting ladders drop it before any other tail item. */
function rowModel(session: RenderSession, styles: LayoutStyles): string {
  return session.model ? styles.muted(modelBadge(session.model)) : "";
}

/** Running rows show how long they have run; the spinner already says "now". A deferred request's wake time takes the slot. */
function rowAge(session: RenderSession): string | undefined {
  if (session.laterAt) return session.laterAt;
  return session.displayStatus === "running" && session.activityAge === "now" ? undefined : session.activityAge;
}

/** What is left to do, whole then short, as a row's right side takes it: quieter than a request, stronger than the age. */
function remainingTails(session: RenderSession, styles: LayoutStyles): string[] {
  const items = session.kind === "subagent" || session.section === "archived" ? undefined : session.context?.remaining;
  return items ? [...new Set([remainingWords(items), remainingWords(items, true)])].map((words) => styles.text(inGlyphs(plainAttentionText(words)))) : [];
}

function pinGlyph(session: RenderSession, styles: LayoutStyles): string {
  if (!session.pinned) return "";
  return `${session.pinFocused ? styles.accent(`${glyphs.pinned}${session.pinSlot}`) : styles.muted(`${glyphs.pin}${session.pinSlot}`)} `;
}

function rowRightAdornment(session: RenderSession, styles: LayoutStyles, repoMode: boolean, width: number, terminalWidth: number): string {
  if (session.kind === "subagent") return "";
  const mode = activeWorkflowMode(session);
  const fits = (right: string): boolean => Boolean(right) && width - displayWidth(right) - 1 >= 8;
  const join = (parts: string[]) => parts.filter(Boolean).join(styles.border(` ${glyphs.pendingStep} `));
  const hidden = session.hiddenChildRequestCount ? styles.warning(`?${session.hiddenChildRequestCount}`) : "";
  // Failed children count where none run, and always beside a run.
  const running = [session.runningSubagentCount && styles.live(`${glyphs.subagents}${session.runningSubagentCount}`),
    (!session.runningSubagentCount || session.run) && failedChildren(session, styles)].filter(Boolean).join(" ");
  const compact = session.workflow ? railCompact(session.workflow, mode, styles) : "";
  const workflow = session.workflow && terminalWidth >= 120 ? railFull(session.workflow, mode, styles) : compact;
  const age = terminalWidth >= 80 && rowAge(session) ? styles.muted(rowAge(session)!) : "";
  const model = rowModel(session, styles);
  // The model fills only spare room: the candidate must leave the whole title and its `new` marker.
  const withModel = (parts: string[]) => model && width - displayWidth(join(parts)) - 1 >= displayWidth(session.title) + (session.unopened ? NEW_BADGE.length : 0) ? [parts] : [];
  const hierarchy = (tail: string[]) => [
    ...withModel([hidden, running, model, ...tail, age]),
    [hidden, running, ...tail, age],
    [hidden, running, ...tail],
    [hidden, running, compact],
    [hidden, compact],
    [hidden],
    [running, compact],
    [compact],
    [running],
    [age],
  ].map(join);

  if (session.section === "archived") {
    // The meaning is atomic: drop age first, then omit it whole rather than leave an ambiguous lone marker.
    const meaning = archivedMeaning(session, styles);
    const age = session.archivedAge ? styles.muted(session.archivedAge) : "";
    return [join([hidden, meaning, age]), join([hidden, meaning]), join([hidden, age]), hidden, age].find(fits) ?? "";
  }
  if (repoMode) {
    const label = cockpitTone(session.cockpitTier, styles)(COCKPIT_ROW_LABELS[session.cockpitTier]);
    const lifecycle = session.section === "backlog" ? styles.muted("backlog") : "";
    return [...hierarchy([lifecycle, label, ...(workflow ? [workflow] : [])]), label].find(fits) ?? "";
  }
  // Only Backlog and Archived parents reach here: Active parents are modules.
  const backlog = styles.muted("backlog");
  return [...remainingTails(session, styles).map((left) => join([hidden, left, backlog])), join([hidden, backlog]), hidden, backlog].find(fits) ?? "";
}

/** The most cells a row's identity asks for before a request or the mode, and before the age. */
const IDENTITY_MIN = 16;
const IDENTITY_TIGHT = 12;
const IDENTITY_WHOLE = 40;
/** The title keeps the mode, not the workflow position. The model fills only spare room. */
function fleetOneLineTail(session: RenderSession, width: number, styles: LayoutStyles, repoMode: boolean, runLine = false, board?: { ownStep: boolean }): string {
  const projectWidth = projectCells(session, repoMode);
  // The whole project and a readable title come before the age; a request or the mode asks for less, so a long project
  // never hides it.
  const identity = projectWidth + Math.min(TITLE_MIN, displayWidth(session.title));
  const fits = (tail: string, room: number) => Boolean(tail) && width - displayWidth(tail) - 1 >= Math.min(identity, room);
  const hidden = session.hiddenChildRequestCount ? styles.warning(`?${session.hiddenChildRequestCount}${board && width >= PROSE_MEASURE ? " child" : ""}`) : "";
  const age = rowAge(session) ? styles.muted(rowAge(session)!.padStart(3)) : "";
  const mode = activeWorkflowMode(session);
  const step = board?.ownStep ? session.workflow?.steps[session.workflow.activeIndex] : undefined;
  const signal = board ? step ? styles.accent(plainAttentionText(mode?.label ?? step.label ?? step.short)) : mode ? styles.accent(mode.short) : "" : session.run && !runLine && !session.attention && !isFault(session)
    ? runException(session.run, styles, 14, false) : mode ? styles.accent(mode.short) : "";
  const model = board ? "" : rowModel(session, styles);
  const withModel = [hidden, model, signal, age].filter(Boolean).join("  ");
  // The whole project and title must still fit beside the model.
  const modelFits = Boolean(model) && width - displayWidth(withModel) - 1 >= projectWidth + displayWidth(session.title) + (session.unopened ? NEW_BADGE.length : 0);
  // What is left to do is written short before the title is cut; then it asks for as much room as the mode does, and
  // never takes the place of a request, a run's exception or the mode.
  const remaining = remainingTails(session, styles);
  for (const [index, left] of remaining.entries()) {
    const whole = index < remaining.length - 1 ? projectWidth + displayWidth(session.title) : 0;
    const tail = [[hidden, signal, left, age], [hidden, signal, left]].map((parts) => ({ aged: Boolean(age) && parts.includes(age), text: parts.filter(Boolean).join("  ") }))
      .find(({ aged, text }) => fits(text, aged ? IDENTITY_WHOLE : IDENTITY_MIN) && width - displayWidth(text) - 1 >= whole);
    if (tail) return tail.text;
  }
  return [...(modelFits ? [[hidden, model, signal, age]] : []),
    [hidden, signal, age], [hidden, signal], [hidden, age], [hidden], [signal], [age]]
    // A hidden request alone asks for the least: it says which row owns it.
    .find((parts) => fits(parts.filter(Boolean).join("  "), age && parts.includes(age) ? IDENTITY_WHOLE : hidden && parts.length === 1 && parts[0] === hidden ? IDENTITY_TIGHT : IDENTITY_MIN))?.filter(Boolean).join("  ") ?? "";
}

function archivedMeaning(session: RenderSession, styles: LayoutStyles): string {
  if (session.closure === "done") return styles.success(glyphs.ready);
  if (session.closure === "abandoned") return styles.muted(glyphs.abandoned);
  const workflow = session.workflow;
  const step = workflow?.steps[workflow.activeIndex];
  return workflow && step ? `${styles.muted(step.short)} ${styledWorkflowMarker(workflow, workflow.activeIndex, styles)}` : "";
}

function workspaceClosureLine(session: RenderSession, styles: LayoutStyles): string[] {
  if (!session.closure) return [];
  const outcome = session.closure === "done" ? styles.success(`${glyphs.ready} Closed ${glyphs.pendingStep} Done`) : styles.muted(`${glyphs.abandoned} Closed ${glyphs.pendingStep} Abandoned`);
  // Closing never stops children, so keep live descendants visible beside the outcome.
  const children = session.runningSubagentCount ? `${styles.dim(` ${glyphs.pendingStep} `)}${styles.live(`${glyphs.subagents}${session.runningSubagentCount}`)} running` : "";
  return [`${outcome}${children}`];
}

function railFull(workflow: WorkflowRuntimeSnapshot, mode: WorkflowModeDisplay | undefined, styles: LayoutStyles): string {
  return workflow.steps
    .map((step, index) => {
      const short = index === workflow.activeIndex ? activeStepShort(workflow, mode) : step.short;
      const styledShort = index === workflow.activeIndex ? styles.accent(short) : styles.muted(short);
      return `${styledWorkflowMarker(workflow, index, styles)} ${styledShort}`;
    })
    .join(styles.border(glyphs.horizontal));
}

function renderStatusEvidenceField(field: StatusEvidenceField, width: number, styles: LayoutStyles): string[] {
  const label = field.label === "heartbeat" ? "beat" : field.label === "workflow" ? "flow" : field.label;
  if (field.kind === "result") {
    const tier = field.tier.toUpperCase().replace("-", " ");
    const value = `${styles.status(field.status, field.status)} ${glyphs.pendingStep} ${cockpitTone(field.tier, styles)(tier)} ${glyphs.pendingStep} ${field.reason}`;
    return workField(label, value, width, styles, `${styles.accent(field.marker)} `);
  }
  const marker = field.tone === "success" ? styles.success(field.marker) : field.tone === "error" ? styles.error(field.marker) : styles.muted(field.marker);
  const value = field.label === "tmux"
    ? field.value.replace(/^tmux /, "")
    : field.label === "heartbeat"
      ? field.value.replace(/^heartbeat /, "")
      : field.label === "workflow"
        ? field.value.replace(/^producer /, "")
        : field.label === "hub" ? styles.muted(field.value) : field.value;
  return workField(label, value, width, styles, `${marker} `);
}

function workField(label: string, value: string, width: number, styles: LayoutStyles, marker = ""): string[] {
  const labelWidth = 6;
  const labelText = styles.muted(pad(label, labelWidth));
  const firstPrefix = `${labelText} `;
  const nextPrefix = `${pad("", labelWidth)} `;
  const firstWidth = Math.max(4, width - displayWidth(firstPrefix) - displayWidth(marker));
  const nextWidth = Math.max(4, width - displayWidth(nextPrefix));
  return wrapWords(value, firstWidth, nextWidth).map((line, index) => index === 0 ? `${firstPrefix}${marker}${line}` : `${nextPrefix}${line}`);
}

export function wrapWords(value: string, firstWidth: number, nextWidth: number): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let width = firstWidth;
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (displayWidth(candidate) <= width) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
      width = nextWidth;
    }
    let remainder = word;
    while (displayWidth(remainder) > width) {
      const [head, tail] = splitAtWidth(remainder, width);
      lines.push(head);
      remainder = tail;
      width = nextWidth;
    }
    current = remainder;
  }
  if (current) lines.push(current);
  return lines;
}

function splitAtWidth(value: string, width: number): [string, string] {
  let head = "";
  let consumed = 0;
  for (const char of value) {
    if (head && displayWidth(`${head}${char}`) > width) break;
    head += char;
    consumed += char.length;
  }
  return [head, value.slice(consumed)];
}

function cockpitTone(tier: CockpitTier | undefined, styles: LayoutStyles): (text: string) => string {
  if (tier === "needs-you") return styles.warning;
  if (tier === "health") return styles.error;
  if (tier === "new") return styles.accent;
  if (tier === "active") return styles.success;
  return tier ? styles.muted : styles.border;
}

/** A tier heading's count, and apart from it the unread replies in NEEDS YOU, such as `2` and `3 replies`; no count without a request. */
function tierCounts({ sessionsTotal, replyCount = 0 }: RenderModel["sections"][number]): [count: string, replies: string] {
  const requests = sessionsTotal - replyCount;
  return [replyCount && !requests ? "" : `${requests}`, replyCount ? `${replyCount} ${replyCount === 1 ? "reply" : "replies"}` : ""];
}

/**
 * Fleet headings are ruled panel sections: a bold label, its count in the tier's signal tone (warning for
 * NEEDS YOU, error for HEALTH, else muted) and its unread replies, then a dim rule up to any right-side signals. The running subagents
 * follow the count where the rule leaves them room, so they never move a signal.
 */
function fleetSectionHeader(title: string, counts: [count: string, replies: string] | undefined, right: string, width: number, styles: LayoutStyles, collapsed?: boolean, selected = false, tier?: CockpitTier, icon?: string, subagents?: number): string {
  const countTone = tier === "needs-you" ? styles.warning : tier === "health" ? styles.error : styles.muted;
  const [count, replies] = counts ?? ["", ""];
  const counted = [count && countTone(count), replies && styles.muted(replies)].filter(Boolean).join(styles.border(` ${glyphs.pendingStep} `));
  // Selection and disclosure keep separate columns so a selected, collapsed tier still shows both.
  const prefix = `${selected ? cardStripe(styles.accent) : " "}${collapsed ? styles.muted(glyphs.collapsed) : styles.dim(glyphs.horizontal)}${styles.dim(glyphs.horizontal)} `;
  const left = `${prefix}${icon ? `${countTone(icon)} ` : ""}${styles.strong(title)}${counted && ` ${counted}`} `;
  const tail = right ? ` ${right}` : "";
  const rule = width - displayWidth(left) - displayWidth(tail);
  const running = subagents ? `${glyphs.subagents}${subagents} ` : "";
  if (running && rule > displayWidth(running)) return `${left}${styles.live(running)}${styles.dim(glyphs.horizontal.repeat(rule - displayWidth(running)))}${tail}`;
  return rule > 0 ? `${left}${styles.dim(glyphs.horizontal.repeat(rule))}${tail}` : twoColumn(left, right, width);
}

/** Child requests keep priority; the unread count shortens, then drops, before the tier title is cut. */
function cockpitHeadingRight(section: RenderModel["sections"][number], titleWidth: number, width: number, styles: LayoutStyles): string {
  const separator = ` ${glyphs.pendingStep} `;
  const child = section.hiddenChildRequestCount ? `?${section.hiddenChildRequestCount} child` : "";
  const unread = section.hiddenUnreadCount;
  // fleetSectionHeader renders a four-cell prefix and the title with its count and a space, then at least one
  // rule cell and a space before the signals.
  const available = width - (titleWidth + 7) - (child ? displayWidth(child) + displayWidth(separator) : 0);
  const unreadLabel = !unread ? ""
    : [`${glyphs.waiting} ${unread} unread`, `${glyphs.waiting}${unread}`].find((label) => displayWidth(label) <= available) ?? "";
  return [child && styles.warning(child), unreadLabel && styles.warning(unreadLabel)].filter(Boolean).join(styles.border(separator));
}

function attentionGlyph(kind: NonNullable<RenderSession["attention"]>["kind"], styles: LayoutStyles): string {
  const glyph = kind === "ready" ? glyphs.requestReady : kind === "question" ? glyphs.requestQuestion : glyphs.requestBlocked;
  if (styles.panel) return styles.warning(glyph);
  return styles[kind === "ready" ? "success" : kind === "question" ? "warning" : "error"](glyph);
}

interface SessionRowOptions {
  /** A full-width board card: a check once its step is complete, no model, and its own step where its lane names none. */
  board?: { ownStep: boolean };
  repoMode: boolean;
  terminalWidth: number;
  childLast: boolean;
  /** A fleet or pin module's title row. */
  module?: boolean;
  runLine?: boolean;
  /** The line under the title says the run's committed count. */
  counted?: boolean;
  outcome?: boolean;
}

/** Running and failed descendants and extra repositories travel with the title on rows and cards. */
function cardMarkers(session: RenderSession, styles: LayoutStyles): string {
  const running = session.runningSubagentCount ? styles.live(` ${glyphs.subagents}${session.runningSubagentCount}`) : "";
  const failed = failedChildren(session, styles);
  const repos = session.repoCount > 1 ? styles.muted(` ${glyphs.repos}${session.repoCount}`) : "";
  return `${running}${failed ? ` ${failed}` : ""}${repos}`;
}

/** What of a title still reads: the project shows whole until the title is cut to this. */
const TITLE_MIN = 10;
/** The fewest cells of a cut project. */
const PROJECT_MIN = 8;
const PROJECT_GAP = ` ${glyphs.pendingStep} `;

/** The project a row or card starts with; empty under a repo heading that already says it. */
function projectOf(session: RenderSession, repoMode: boolean): string {
  return repoMode && sameName(session.repoLabel, session.group) ? "" : session.group;
}

/** The cells the whole project and its separator take. */
function projectCells(session: RenderSession, repoMode: boolean): number {
  const project = projectOf(session, repoMode);
  return project ? displayWidth(project) + displayWidth(PROJECT_GAP) : 0;
}

/** The project in bold and its separator, before the title: whole while the title keeps `TITLE_MIN` cells beside it. */
function projectLead(session: RenderSession, width: number, styles: LayoutStyles, repoMode: boolean): string {
  const project = projectOf(session, repoMode);
  if (!project) return "";
  const gap = displayWidth(PROJECT_GAP);
  const room = Math.max(PROJECT_MIN, width - gap - Math.min(TITLE_MIN, displayWidth(session.title)));
  return `${styles.strong(truncate(project, room))}${styles.muted(PROJECT_GAP)}`;
}

/** The project, then the title, on one line, as every row and card names a session. */
function sessionIdentity(session: RenderSession, width: number, styles: LayoutStyles, repoMode: boolean): string {
  const project = projectLead(session, width, styles, repoMode);
  return `${project}${styles.text(truncate(session.title, Math.max(1, width - displayWidth(project))))}`;
}

/** Field labels take seven cells (a step name such as EXECUTE) and two spaces, so every module's values start in one column. */
const FIELD_LABEL_WIDTH = 7;
/** A field icon and its space lead the label, so the value column moves right with them. */
const FIELD_ICON_WIDTH = icons ? 2 : 0;
export const FIELD_INDENT = " ".repeat(FIELD_ICON_WIDTH + FIELD_LABEL_WIDTH + 2);

function fieldIcon(label: string): string {
  return icons ? `${icons.fields[label] ?? icons.fieldDefault} ` : "";
}
const TASK_METER_CELLS = 8;

/** `now`: the live call's first row. */
type FieldLine = { line: string; priority: number; runLine?: true; now?: true };

function requestLabel(kind: NonNullable<RenderSession["attention"]>["kind"]): string {
  return kind === "ready" ? "READY" : kind === "question" ? "ASKS" : "BLOCKED";
}

/** Producer labels can be wider than the column; they keep one space before the value instead of throwing. */
export function fieldLabel(label: string, tone: (text: string) => string): string {
  return `${tone(`${fieldIcon(label)}${label}`)}${" ".repeat(Math.max(1, FIELD_LABEL_WIDTH + 2 - displayWidth(label)))}`;
}

/** A labeled field: the label, then its value lines hanging at the shared value column. */
function fieldLines(label: string, tone: (text: string) => string, values: string[], priorities: number[]): FieldLine[] {
  return values.map((value, index) => ({ line: `${index ? FIELD_INDENT : fieldLabel(label, tone)}${value}`, priority: priorities[Math.min(index, priorities.length - 1)]! }));
}

function taskMeter(count: { completed: number; total: number }, styles: LayoutStyles): string {
  const filled = Math.max(0, Math.min(TASK_METER_CELLS, Math.round((count.completed / count.total) * TASK_METER_CELLS)));
  const cells = Array.from({ length: TASK_METER_CELLS }, (_, index) => meterCell(index, TASK_METER_CELLS, index < filled));
  return `${styles.text(cells.slice(0, filled).join(""))}${styles.muted(cells.slice(filled).join(""))}`;
}

/** The producer's lens is work state like the rail: a stopped or stale session keeps it. */
function lensOf(session: RenderSession): WorkflowLens | undefined {
  return session.workflow?.lens ?? session.lens;
}

function lensProgress(lens: WorkflowLens | undefined): { completed: number; total: number } | undefined {
  return lens?.progress && lens.progress.total > 0 ? lens.progress : undefined;
}

/** A lens run, shown only without a positioned stepper; its producer labels are plain. */
function lensRun(session: RenderSession): WorkflowLensRun | undefined {
  const run = workflowStepper(session.workflow) ? undefined : lensOf(session)?.run;
  return run && { label: plainAttentionText(run.label), nodes: run.nodes.map((node) => ({ ...node, label: plainAttentionText(node.label) })) };
}

const styledParts = (parts: readonly StepperPart[], styles: LayoutStyles) => parts.map((part) => styles[part.tone](part.text)).join("");

/**
 * The stepper: the current workflow step's nodes, or a lens run's tickets, fitted to one line. As a field its
 * label is the step's name or the run's label; the board, whose lane or workflow line already names the step,
 * draws a step's nodes alone, while a run names itself, since nothing else does.
 */
function stepperLine(session: RenderSession, width: number, styles: LayoutStyles, form: "full" | "compact", labelled = true): string {
  const stepper = workflowStepper(session.workflow);
  const run = lensRun(session);
  if (!stepper && !run) return "";
  // A producer's label is cut to the label column, so it cannot push the nodes off the line.
  const label = run && form === "compact" ? "ORCH" : truncate(plainAttentionText((stepper ?? run)!.label), FIELD_LABEL_WIDTH);
  // A board card's title badge already marks an orchestrator.
  const inline = run && !labelled && !session.orchestrator ? `${styles.accent(label)} ` : "";
  const room = Math.max(1, width - (labelled ? FIELD_INDENT.length : displayWidth(inline)));
  const parts = stepper ? fitStepper(stepper.stages.map((stage) => ({ ...stage, label: plainAttentionText(stage.label) })), stepper.pass, room, form, glyphs) : fitRun(run!, room, glyphs);
  const value = truncate(styledParts(parts, styles), room);
  return labelled ? `${fieldLabel(label, styles.accent)}${value}` : `${inline}${value}`;
}

/** A lens run on the selected card: every ticket with its label, wrapped between nodes at the value column. */
function runFieldLines(session: RenderSession, width: number, styles: LayoutStyles): FieldLine[] {
  const run = lensRun(session);
  if (!run) return [];
  const room = Math.max(1, width - FIELD_INDENT.length);
  const nodes: StepperPart[][] = [];
  for (const part of runParts(run, glyphs)) {
    if (part.start || !nodes.length) nodes.push([]);
    nodes.at(-1)!.push(part);
  }
  const rows: string[] = [];
  let row: StepperPart[] = [];
  const cells = (parts: readonly StepperPart[]) => parts.reduce((sum, part) => sum + displayWidth(part.text), 0);
  for (const node of nodes) {
    if (row.length && cells(row) + cells(node) > room) {
      rows.push(truncate(styledParts(row, styles), room));
      row = [];
    }
    row.push(...(row.length ? node : [{ ...node[0]!, text: node[0]!.text.trimStart() }, ...node.slice(1)]));
  }
  if (row.length) rows.push(truncate(styledParts(row, styles), room));
  return fieldLines(truncate(run.label, FIELD_LABEL_WIDTH), styles.accent, rows, [1]);
}

/**
 * WHERE: the rail, the task meter and count, and the mode. A session with a stepper shows its lens stages
 * and `pass N` there, and no summary: the nodes say what a summary would. A lens without a workflow
 * position has no rail and keeps its stages, summary and pass here, after a rule, with a count that names
 * its unit. Narrow widths drop the summary, the mode, the pass, the meter (its count stays), the stages,
 * then the count, before the rail turns compact.
 */
function whereLine(session: RenderSession, width: number, styles: LayoutStyles, terminalWidth: number): string {
  const workflow = session.workflow;
  const step = workflow?.steps[workflow.activeIndex];
  const lens = lensOf(session);
  if (!(workflow && step) && !lens) return "";
  const mode = activeWorkflowMode(session);
  const progress = lensProgress(lens);
  // A run's nodes say what stages, a pass or a summary would; its count stays.
  const stepped = Boolean(workflowStepper(session.workflow) || lens?.run);
  const stageParts = stepped ? [] : lens?.stages?.map(({ label, state }) =>
    `${styles.muted(label)}${styles[state === "done" ? "success" : state === "active" ? "accent" : "dim"](state === "done" ? glyphs.ready : state === "active" ? glyphs.activeStep : glyphs.pendingStep)}`) ?? [];
  const stages = stageParts.join(" ");
  // Without a rail the count names its unit, such as `2/6 committed`.
  const unit = !workflow && progress && lens?.progress?.unit ? ` ${lens.progress.unit}` : "";
  const count = progress ? styles.text(`${progress.completed}/${progress.total}${unit}`) : "";
  const meter = progress ? `${taskMeter(progress, styles)} ` : "";
  const summary = lens?.summary && !stepped ? styles.muted(plainAttentionText(lens.summary)) : "";
  const pass = lens?.pass && !stepped ? styles.muted(`pass ${lens.pass}`) : "";
  // Producer markers at 80+; a plain step name below, which already names the mode.
  const full = !workflow || !step ? ""
    : terminalWidth >= 80
      ? workflow.steps.map((item, index) => `${styles.muted(item.short)}${styledWorkflowMarker(workflow, index, styles)}`).join(" ")
      : styles.text(mode?.short ?? step.label ?? step.short);
  const compact = workflow && terminalWidth >= 80 ? railCompact(workflow, mode, styles) : full;
  const line = (rail: string, parts: { stages?: boolean; meter?: boolean; count?: boolean; summary?: boolean; pass?: boolean; mode?: boolean }) => {
    // A separator leads a part only after an earlier one, so a lens without a rail starts at its first part.
    let value = rail;
    const append = (separator: string, part: string) => { if (part) value += `${value ? separator : ""}${part}`; };
    const rule = styles.dim(` ${glyphs.vertical} `);
    append(rule, parts.stages ? stages : "");
    const counted = parts.count && count;
    append("  ", counted ? `${parts.meter ? meter : ""}${count}` : "");
    append(counted ? styles.dim(` ${glyphs.pendingStep} `) : rule, parts.summary ? summary : "");
    append("  ", parts.pass ? pass : "");
    // The compact rail and the plain step already name the mode.
    append("  ", parts.mode && mode && rail !== compact ? styles.text(mode.short) : "");
    return value;
  };
  const ladder = [
    { stages: true, meter: true, count: true, summary: true, pass: true, mode: true },
    { stages: true, meter: true, count: true, pass: true, mode: true },
    { stages: true, meter: true, count: true, pass: true },
    { stages: true, meter: true, count: true },
    { stages: true, count: true },
    { count: true },
    {},
  ];
  const room = width - FIELD_INDENT.length;
  for (const rail of full === compact ? [full] : [full, compact]) {
    for (const parts of ladder) {
      const value = line(rail, parts);
      if (value && displayWidth(value) <= room) return `${fieldLabel("WHERE", styles.muted)}${value}`;
    }
  }
  const fallback = compact || (!workflow ? stageParts[lens?.stages?.findIndex(stage => stage.state === "active") ?? -1] : "");
  return fallback ? truncate(`${fieldLabel("WHERE", styles.muted)}${fallback}`, width) : "";
}

const LENS_MARKS: Record<NonNullable<WorkflowLens["list"]>["items"][number]["state"], { glyph: string; tone: keyof Pick<LayoutStyles, "muted" | "accent" | "dim" | "warning"> }> = {
  done: { glyph: glyphs.ready, tone: "muted" },
  active: { glyph: glyphs.activeStep, tone: "accent" },
  pending: { glyph: glyphs.pendingStep, tone: "dim" },
  attention: { glyph: glyphs.blocked, tone: "warning" },
  skipped: { glyph: glyphs.range, tone: "muted" },
};

/** A list head meter cell takes its item's tone; a pending item is the hollow cell. */
const LIST_CELL_TONES: Record<WorkflowLensState, "text" | "accent" | "muted" | "warning"> = { done: "text", active: "accent", pending: "muted", attention: "warning", skipped: "muted" };

const LIST_ITEMS_BEFORE = 2;
const LIST_ITEMS_SHOWN = 7;

/** The lens list: its head, then items around the first open one, with the producer's and the window's skips counted. */
function lensListLines(session: RenderSession, valueWidth: number, styles: LayoutStyles, compact: boolean): FieldLine[] {
  const list = lensOf(session)?.list;
  if (!list) return [];
  const items = list.items;
  const active = items.findIndex((item) => item.state === "active");
  const next = active >= 0 ? active : items.findIndex((item) => item.state !== "done" && item.state !== "skipped");
  // Below the roster the card has few rows: it keeps the head and the open item only, or a run's one ticket, also once committed.
  const start = compact ? Math.max(0, next) : Math.max(0, Math.min((next < 0 ? items.length : next) - LIST_ITEMS_BEFORE, items.length - LIST_ITEMS_SHOWN));
  const shown = compact ? items.slice(start, next < 0 && !(session.orchestrator && items.length === 1) ? start : start + 1) : items.slice(start, start + LIST_ITEMS_SHOWN);
  const earlier = list.before + start;
  const later = list.after + Math.max(0, items.length - start - shown.length);
  const values: string[] = [];
  if (list.progress && list.progress.total > 0) {
    // One cell per item when the list shows them all, so each cell is the row under it; else the fixed meter.
    const whole = list.before + list.after === 0 && items.length === list.progress.total;
    const meter = whole
      ? items.map((item, index) => styles[LIST_CELL_TONES[item.state]](meterCell(index, items.length, item.state !== "pending"))).join("")
      : taskMeter(list.progress, styles);
    const count = `${meter} ${styles.text(`${list.progress.completed}/${list.progress.total}`)}`;
    const head = list.head ? `  ${styles.muted(truncate(plainAttentionText(list.head), Math.max(0, valueWidth - displayWidth(count) - 2)))}` : "";
    values.push(`${count}${head}`);
  } else if (list.head) values.push(styles.text(truncate(plainAttentionText(list.head), valueWidth)));
  if (earlier && !compact) values.push(styles.muted(`${glyphs.ready} ${earlier} earlier`));
  for (const [offset, item] of shown.entries()) {
    const mark = LENS_MARKS[item.state];
    const text = truncate(plainAttentionText(item.text), Math.max(1, valueWidth - 2));
    const focus = start + offset === next;
    values.push(`${styles[mark.tone](mark.glyph)} ${item.state === "done" || item.state === "skipped" ? styles.muted(text) : focus ? styles.strong(text) : styles.text(text)}`);
  }
  if (later && !compact) values.push(styles.muted(`${glyphs.pendingStep} ${later} more`));
  return values.length ? fieldLines(plainAttentionText(list.label), styles.muted, values, [1]) : [];
}

/** What one tool call was for: the tool's name in a fixed column, then its short argument. */
function actionText(action: SessionAction, width: number, styles: LayoutStyles, tone: (text: string) => string): string {
  const icon = icons ? `${icons.tools[action.tool] ?? icons.toolDefault} ` : "";
  const tool = pad(truncate(action.tool, ACTION_TOOL_WIDTH), ACTION_TOOL_WIDTH);
  return `${tone(`${icon}${tool}`)} ${styles.muted(truncate(plainAttentionText(action.detail ?? ""), Math.max(0, width - displayWidth(icon) - ACTION_TOOL_WIDTH - 1)))}`;
}
/** A timeline row: how long ago in a fixed column beside the call, so the eye does not cross the pane for it. */
function actionRow(action: SessionAction, now: number, width: number, styles: LayoutStyles, tone: (text: string) => string): string {
  return `${styles.dim(pad(ageLabel(Math.max(0, now - action.at)), ACTION_AGE_WIDTH))} ${actionText(action, width - ACTION_AGE_WIDTH - 1, styles, tone)}`;
}
const ACTION_TOOL_WIDTH = 8;
const ACTION_AGE_WIDTH = 3;
const PROSE_MEASURE = 76;

/** Single-line subagents keep the step short beside their name. */
function subagentStep(session: RenderSession, styles: LayoutStyles): string {
  const workflow = session.workflow;
  const step = workflow?.steps[workflow.activeIndex];
  if (!workflow || !step) return "";
  const mode = activeWorkflowMode(session);
  return (mode ? styles.accent : styles.muted)(`${mode?.short ?? step.short}${workflow.currentStepComplete === true ? glyphs.ready : ""}`);
}

/**
 * The run gauge: one square per ticket, committed, then active by step, parked, then queued, so it fills left
 * to right as the run advances. A stalled ticket is a warning triangle, a failed or parked one an error cross; every
 * state keeps its own shape, so the gauge reads without color. A room under one cell per ticket shows each
 * kind's share instead, with at least one cell for every kind present.
 */
function runGauge(run: RunView, room: number, styles: LayoutStyles): string {
  const cell = (ticket: RunTicketView): string => ticket.kind === "done" ? styles.text(glyphs.progressFilled)
    : ticket.kind === "queued" ? styles.dim(glyphs.progressEmpty)
    : ticket.kind === "failed" || ticket.kind === "parked" ? styles.error(glyphs.failed)
    : ticket.stalled ? styles.warning(glyphs.stalled)
    : styles.accent(glyphs.progressFilled);
  const ordered = gaugeOrder(run.tickets, run.stepOrder);
  if (room >= ordered.length) return ordered.map(cell).join("");
  if (room < 4) return "";
  // Too narrow for a cell per ticket: each kind takes its share of the room, at least one cell when present.
  const kinds = [
    { mark: styles.text(glyphs.progressFilled), count: ordered.filter((ticket) => ticket.kind === "done").length },
    { mark: styles.accent(glyphs.progressFilled), count: ordered.filter((ticket) => ticket.kind === "active" && !ticket.stalled).length },
    { mark: styles.warning(glyphs.stalled), count: ordered.filter((ticket) => ticket.stalled).length },
    { mark: styles.error(glyphs.failed), count: ordered.filter((ticket) => ticket.kind === "failed" || ticket.kind === "parked").length },
    { mark: styles.dim(glyphs.progressEmpty), count: ordered.filter((ticket) => ticket.kind === "queued").length },
  ].filter((kind) => kind.count);
  // Fewer cells than kinds would hide one: no gauge beats a misleading one.
  if (kinds.length > room) return "";
  // Every kind keeps one cell; the cells left over go by share, then remainders to the largest kinds.
  const spare = room - kinds.length;
  const cells = kinds.map((kind) => 1 + Math.floor(kind.count * spare / ordered.length));
  const bySize = kinds.map((_, index) => index).sort((x, y) => kinds[y]!.count - kinds[x]!.count);
  for (let left = room - cells.reduce((sum, value) => sum + value, 0), turn = 0; left > 0; left -= 1, turn += 1) cells[bySize[turn % bySize.length]!]! += 1;
  return kinds.map((kind, index) => kind.mark.repeat(cells[index]!)).join("");
}

/** The ticket a row names: a stalled `003 RV 36m`, a failed `006`, the slowest `003 RV 9m`, or the merged pull request. */
function runException(run: RunView, styles: LayoutStyles, room: number, showStep = true): string {
  const exception = run.exception;
  if (!exception) return "";
  if (exception.kind === "committed") {
    const text = run.pr?.state === "merged" ? `${glyphs.gateDone} ${run.pr.label} merged` : `${glyphs.ready} all committed`;
    return styles.success(truncate(text, room));
  }
  const ticket = exception.ticket;
  // A long mixed-prefix id keeps its distinguishing end, so a stalled ticket is always named.
  const id = truncateValue(ticket.short, Math.max(4, room - 8), "start");
  const time = ticket.inStepMs !== undefined ? ` ${inStepLabel(ticket.inStepMs)}` : "";
  const step = showStep && ticket.step ? ` ${ticket.step}` : "";
  const variants = exception.kind === "parked" ? [`${glyphs.failed} ${id} parked`, `${glyphs.failed} ${id}`]
    : exception.kind === "failed" ? [`${glyphs.failed} ${id}${step} runner failed`, `${glyphs.failed} ${id} failed`, `${glyphs.failed} ${id}`]
    : exception.kind === "stalled" ? [`${glyphs.stalled} ${id}${step}${time}`, `${glyphs.stalled} ${id}${time}`, `${glyphs.stalled} ${id}`]
    : [`${id}${step}${time}`, `${id}${time}`, id];
  const tone = exception.kind === "slowest" ? styles.muted : exception.kind === "stalled" ? styles.warning : styles.error;
  const text = variants.find((variant) => displayWidth(variant) <= room);
  return text ? tone(text) : "";
}

const PR_STATE_TONES = { open: "accent", "checks-failed": "error", merged: "success" } as const;

/** The card keeps producer order so a ticket changing state does not move its row. */
function runCardLines(session: RenderSession, width: number, styles: LayoutStyles): { position: FieldLine[]; tickets: FieldLine[] } {
  const run = session.run!;
  const room = Math.max(4, width - FIELD_INDENT.length);
  const count = styles.text(`${run.done}/${run.total} committed`);
  const pr = run.pr ? styles[run.pr.state ? PR_STATE_TONES[run.pr.state] : "muted"](`${run.pr.state === "merged" ? glyphs.gateDone : glyphs.gatePending} ${run.pr.label}${run.pr.state ? ` ${run.pr.state.replace("-", " ")}` : ""}`) : "";
  // The pull request drops whole before the count would be cut.
  const tail = pr && displayWidth(`${run.done}/${run.total} committed  `) + displayWidth(pr) <= room ? `${count}  ${pr}` : count;
  const position: FieldLine[] = [{ line: `${fieldLabel("RUN", styles.muted)}${truncate(tail, room)}`, priority: 1 }];
  const blocked = run.tickets.filter((ticket) => ticket.blocker);
  // The blocker is the point: a long id gives way from its start first.
  const tickets: FieldLine[] = blocked.map((ticket, index) => ({ line: `${index ? FIELD_INDENT : fieldLabel("STUCK", styles.warning)}${truncate(`${styles.warning(truncateValue(ticket.short, Math.max(4, Math.floor(room / 3)), "start"))} ${styles.text(plainAttentionText(ticket.blocker!))}`, room)}`, priority: 0 }));
  const stepLabel = (ticket: RunTicketView) => ticket.kind === "done" ? "Done" : ticket.kind === "queued" ? "Queued"
    : ticket.kind === "parked" ? "Parked" : ticket.kind === "failed" ? "Failed" : ticket.step ?? "Running";
  // Reserve the mark, id, state and elapsed time before fitting titles. Runner activity uses spare room.
  const stepWidth = Math.min(Math.max(0, ...run.tickets.map((ticket) => displayWidth(stepLabel(ticket)))), RUN_STEP_MAX);
  const timeWidth = run.tickets.some((ticket) => ticket.inStepMs !== undefined) ? 6 : 0;
  const remaining = room - stepWidth - timeWidth - 4;
  const idWidth = Math.min(Math.max(...run.tickets.map((ticket) => displayWidth(ticket.short)), 0), Math.max(4, remaining));
  const titles = run.tickets.map((ticket) => ticket.title ? plainAttentionText(ticket.title) : "");
  const titleWidth = Math.min(Math.max(0, ...titles.map((title) => displayWidth(title))), remaining - idWidth - 2);
  const values = run.tickets.map((ticket, index) => {
    const warning = ticket.kind === "parked" || ticket.blocker;
    const tone = ticket.kind === "failed" ? styles.error : warning || ticket.stalled ? styles.warning
      : ticket.kind === "queued" ? styles.muted : styles.text;
    const mark = ticket.kind === "failed" ? tone(glyphs.failed) : warning ? tone(glyphs.blocked)
      : ticket.kind === "done" ? tone(glyphs.ready) : ticket.kind === "queued" ? tone(glyphs.progressEmpty)
      : ticket.stalled ? tone(glyphs.stalled) : styles.success(glyphs.running);
    const title = titleWidth >= 3 ? `${pad(truncate(titles[index]!, titleWidth), titleWidth)}  ` : "";
    const step = pad(truncate(stepLabel(ticket), stepWidth), stepWidth);
    const time = ticket.inStepMs !== undefined ? `  ${pad(inStepLabel(ticket.inStepMs), 4)}` : "";
    const runner = ticket.kind === "failed" ? ticket.step ?? ""
      : ticket.runner && ticket.runner.status !== "running" && ticket.runner.status !== "error" ? `runner ${ticket.runner.status}`
      : ticket.runner?.doing ? plainAttentionText(ticket.runner.doing) : "";
    const lead = `${mark} ${tone(pad(truncateValue(ticket.short, idWidth, "start"), idWidth))}  ${styles.muted(title)}${tone(step)}${tone(time)}`;
    const runnerRoom = room - displayWidth(lead) - 2;
    const runnerTone = ticket.runner && ticket.runner.status !== "running" ? styles.warning : styles.muted;
    return `${lead}${runner && runnerRoom >= 8 ? `  ${runnerTone(truncate(runner, runnerRoom))}` : ""}`;
  });
  if (values.length) tickets.push(...fieldLines("TICKETS", styles.muted, values.map((value) => truncate(value, room)), [1]));
  return { position, tickets };
}

/** A roster status line's right edge: the lens progress meter and count. */
function rosterProgress(session: RenderSession, styles: LayoutStyles, width: number): string {
  // A run says its count in words, or in the board recap.
  const tasks = !isFault(session) && !session.run ? lensProgress(lensOf(session)) : undefined;
  if (!tasks) return "";
  const count = styles.text(`${tasks.completed}/${tasks.total}`);
  return width >= 40 ? `${taskMeter(tasks, styles)} ${count}` : count;
}

/** The identity and explicit action cue below a default-fleet outcome headline. */
function outcomeRosterLines(session: RenderSession, width: number, styles: LayoutStyles, repoMode: boolean): FieldLine[] {
  const evidence = session.evidence;
  const action = evidence && evidenceAction(evidence, session.attention?.artifact ?? "");
  const prefix = `${action} ${glyphs.pendingStep} `;
  // A site's words name it already; a diff names its file.
  const cue = evidence
    ? evidence.kind === "site" ? action! : prefix + truncateValue(evidence.label, Math.max(1, width - displayWidth(prefix)), "start")
    : session.attention?.recommendation ? `${glyphs.right} ${plainAttentionText(session.attention.recommendation)}` : "";
  return [
    { line: sessionIdentity(session, width, styles, repoMode), priority: 0 },
    ...(cue ? [{ line: styles.muted(truncate(cue, width)), priority: 2 }] : []),
  ];
}

/** Whom it waits for, then what a single helper does. */
function waitText(wait: HelperWait, styles: LayoutStyles): string {
  const { whom, doing } = waitWords(wait);
  return styles.text(plainAttentionText(whom)) + (doing ? styles.muted(` ${glyphs.pendingStep} ${inGlyphs(plainAttentionText(doing))}`) : "");
}

/** A request keeps its identity and optional cue. Other live rows show a single status. */
function rosterLines(session: RenderSession, width: number, styles: LayoutStyles, options: { cue: boolean; receipt: boolean; repoMode: boolean; callAge: boolean }): FieldLine[] {
  const receipt = session.deliveryResult && options.receipt ? { line: receiptLine(session, width, styles), priority: 0 } : undefined;
  if (session.cockpitTier === "quiet" && !session.notReportingAge && !session.turnEnd) return receipt ? [receipt] : [];
  const attention = session.attention;
  const error = session.displayStatus === "error" ? faultText(session) : "";
  const interrupted = attention || error || session.notReportingAge || session.turnEnd;
  const age = options.callAge ? callAgeTail(session, styles) : "";
  const stepper = interrupted || session.waiting || session.orchestrator || !workflowStepper(session.workflow) ? "" : stepperLine(session, width - displayWidth(age), styles, "compact");
  const workflow = interrupted || stepper ? undefined : session.workflow;
  const step = workflow?.steps[workflow.activeIndex];
  // A declared run reads ORCH, also while its agent plans or waits.
  const position = session.orchestrator ? "ORCH" : step ? truncate(plainAttentionText((step.label ?? step.short).toUpperCase()), FIELD_LABEL_WIDTH) : undefined;
  const lines: FieldLine[] = [];
  const live = session.displayStatus === "running";
  const lead = rowLead({
    attention,
    error,
    stale: session.notReportingAge,
    ...(session.turnEnd ? { turnEnd: session.turnEnd } : {}),
    live,
    activity: session.activity,
    ...(session.waiting ? { waiting: session.waiting } : {}),
    ...(session.reply ? { reply: session.reply } : {}),
    stepper: Boolean(stepper),
    doing: rowDoing(session),
    child: session.boardExpanded ? undefined : session.runningSubagent,
    runGoal: session.runGoal,
    // As the web's `sessionCopy()`: a run never borrows its last planning ticket's words.
    task: session.orchestrator ? session.runGoal : session.ticketSubtitle ?? session.ticketDescription ?? session.progress?.goal,
  });
  const check = workflow?.currentStepComplete && lead && lead.kind !== "waiting" ? `${styles.text(glyphs.ready)} ` : "";
  const runLine = Boolean(session.orchestrator) && leadNamesRun(lead);
  const count = runLine ? session.runCount : undefined;
  const right = !stepper && !count ? rosterProgress(session, styles, width) : "";
  const tail = `${count ? `${styles.muted(` ${glyphs.pendingStep} `)}${styles.text(count)}` : ""}${age}`;
  const room = width - FIELD_INDENT.length - displayWidth(check) - (right ? displayWidth(right) + 2 : 0);
  // The count and the call's age keep their cells: the text before them is cut, and goes when under four are left. The
  // count comes before the age, and without a count some text and the age always show.
  const textWidth = room - displayWidth(tail);
  const valueWidth = Math.max(4, textWidth);
  const first = (label: string, tone: (text: string) => string, value: string, priority = 0): FieldLine => {
    // The count is written short before the age is lost.
    const alone = () => !count ? styles.muted(session.callAge!)
      : displayWidth(count) + displayWidth(age) <= room ? `${styles.text(count)}${age}` : `${styles.text(truncate(age ? session.runTally! : count, Math.max(1, room - displayWidth(age))))}${age}`;
    const counted = !tail ? value : value && textWidth >= (count ? 4 : 1) ? `${truncate(value, textWidth)}${tail}` : alone();
    const left = `${fieldLabel(label, tone)}${check}${counted}`;
    return { line: right ? twoColumn(left, right, width) : left, priority, ...(runLine ? { runLine: true as const } : {}) };
  };
  const prose = (label: string, tone: (text: string) => string, text: string, ink: (text: string) => string, priority: number) => {
    lines.push(first(label, tone, ink(truncate(text, valueWidth)), priority));
  };
  if (lead?.kind === "request") {
    const [identity, cue] = outcomeRosterLines(session, width, styles, options.repoMode);
    const extra = receipt ?? (options.cue ? cue : undefined);
    return extra ? [identity!, extra] : [identity!];
  }
  if (lead?.kind === "error") prose("ERROR", styles.error, lead.text, styles.text, 0);
  else if (lead?.kind === "turn-end") {
    // A sentence of its own, not a labelled field: the word and what is known about it.
    const { word, detail } = turnEndWords(lead.end);
    const tail = ` ${glyphs.pendingStep} ${plainAttentionText(detail)}`;
    lines.push({ line: truncate(lead.end.kind === "failed" ? `${styles.error(word)}${styles.text(tail)}` : `${styles.text(word)}${styles.muted(tail)}`, width), priority: 0 });
  } else if (lead?.kind === "stale") lines.push(first("STALE", styles.muted, styles.muted(`not reporting ${lead.age}`), 1));
  // The reply speaks for itself, so it takes no label.
  else if (lead?.kind === "reply") lines.push({ line: styles.muted(truncate(plainAttentionText(lead.text), width)), priority: 1 });
  else if (lead?.kind === "stepper") lines.push({ line: `${stepper}${age}`, priority: 1 });
  else if (lead?.kind === "compacting") prose(position ?? "DOING", position ? styles.accent : styles.live, `Compacting${glyphs.ellipsis}`, styles.text, 1);
  else if (lead?.kind === "waiting") lines.push(session.orchestrator
    ? first("ORCH", styles.accent, truncate(`${styles.text("Waiting ")}${waitText(lead.wait, styles)}`, valueWidth), 1)
    : first("WAITING", styles.muted, truncate(waitText(lead.wait, styles), valueWidth), 1));
  else if (lead?.kind === "now") lines.push(first(position ?? (lead.live ? "DOING" : "LAST"), position ? styles.accent : lead.live ? styles.live : styles.muted, actionText(lead.action, valueWidth, styles, lead.live ? styles.text : styles.muted), 1));
  else if (lead?.kind === "sub") {
    const child = [styles.text(lead.child.agentName), lead.child.taskPreview && styles.muted(plainAttentionText(lead.child.taskPreview))].filter(Boolean).join(" ");
    lines.push(first(position ?? "SUB", position ? styles.accent : styles.live, truncate(child, valueWidth), 1));
  } else if (lead) {
    const text = lead.kind === "said" ? lead.attention.title ?? lead.attention.text : lead.text;
    const doing = lead.kind === "doing";
    const prefix = position && !doing ? { said: "Said: ", task: session.orchestrator ? "" : "Task: " }[lead.kind] : "";
    const tone = position ? styles.accent : doing && live ? styles.live : styles.muted;
    const ink = doing ? styles.text : styles.muted;
    prose(position ?? lead.kind.toUpperCase(), tone, prefix + plainAttentionText(text), ink, doing ? 1 : 2);
  } else if (count) lines.push(first("ORCH", styles.accent, "", 1));
  else if (workflow && position) {
    const activity = !workflow.currentStepComplete && activityLabel(workflow.activity);
    const value = activity ? truncate(plainAttentionText(activity), valueWidth) : workflowStepMarker(workflow, workflow.activeIndex);
    lines.push(first(position, styles.accent, styles.text(value), 2));
  } else if (right) lines.push({ line: twoColumn("", right, width), priority: 2 });
  if (receipt) lines.push(receipt);
  return lines;
}

interface DetailFieldOptions {
  terminalWidth: number;
  /** The card docks below a wide board: pack its fields as below 100 columns. */
  short?: boolean;
  now: number;
  hideQuestion?: boolean;
  /** An Answer or Reply panel is open: keep what the agent asked and said, drop position and activity. */
  replying?: boolean;
  /** Rows the message may take, its age and fold rows included; none at 0, no limit when absent. */
  room?: number;
  /** The message has a column of its own, or shares it with the request only: its rows are the only limit. */
  alone?: boolean;
  /** `C` opened the message: all of it shows. */
  open?: boolean;
  /** Your latest prompt as YOU, and the waiting messages; the card asks for them only when it has the rows. */
  yours?: Yours;
  /** Finished calls RECENT may show under NOW, 0 to `RECENT_CALLS`; the card picks how many fit. */
  recent?: number;
}

/** Your latest prompt takes two lines at most, as on the web. */
const PROMPT_LINES = 2;

/** Finished calls the card shows under NOW at most; Details lists the rest. */
const RECENT_CALLS = 3;

/** Text lines a message shows in the work's column: at rest, and while the agent works or a panel is open. */
const MESSAGE_LINES = 14;
const MESSAGE_LINES_WORKING = 4;
const KEPT_LINES = 4;

const HELPER_TASK_LINES = 4;
const HELPER_ENDS = { finished: "Finished", failed: "Failed", stopped: "Stopped" } as const;

/** A subagent's own facts: what it was asked, how its run goes or went, who does it, what it used, and where. */
function helperFields(session: RenderSession, width: number, styles: LayoutStyles): { task: FieldLine[]; run: FieldLine[]; facts: FieldLine[] } {
  const { parent, agent, task, spend, repoName, ended, endedAge, runAge } = session.helper!;
  const words = wrapWords(plainAttentionText(task ?? session.taskPreview ?? ""), width, width).filter(Boolean);
  const shown = words.length > HELPER_TASK_LINES ? [...words.slice(0, HELPER_TASK_LINES - 1), truncate(words.slice(HELPER_TASK_LINES - 1).join(" "), width)] : words;
  const run = ended ? [`${HELPER_ENDS[ended]}${endedAge ? ` ${endedAge === "now" ? "just now" : `${endedAge} ago`}` : ""}`, runAge && `ran ${runAge}`]
    : [runAge && `${session.displayStatus === "running" ? "Working" : "last ran"} ${runAge}`];
  const who = [agent !== session.agentName && agent, session.model && `${modelBadge(session.model)}${session.model.thinking ? ` ${session.model.thinking}` : ""}`, session.contextPercent !== undefined && `ctx ${session.contextPercent}%`];
  const used = [spend?.cost !== undefined && usageCost(spend.cost), spend?.tokens !== undefined && `${usageTokens(spend.tokens)} tokens`];
  const field = (label: string, parts: (string | false | undefined)[], priority: number) => {
    const text = parts.filter(Boolean).join(` ${glyphs.pendingStep} `);
    return text ? fieldLines(label, styles.muted, [truncate(plainAttentionText(text), width)], [priority]) : [];
  };
  return { task: fieldLines("TASK", styles.muted, shown.map(styles.text), [1]), run: field("RUN", run, 1),
    facts: [...field("FOR", [parent], 2), ...field("WHO", who, 2), ...field("USED", used, 3), ...field("IN", [repoName, session.worktreeBranch], 3)] };
}

function forkedFromLine(session: RenderSession, width: number, styles: LayoutStyles): FieldLine[] {
  return session.forkedFrom ? fieldLines("FROM", styles.muted, [styles.muted(truncate(plainAttentionText(session.forkedFrom), Math.max(1, width - FIELD_INDENT.length)))], [3]) : [];
}

/** Blocks under each other, set apart by a blank row where the card has room for them. */
function stackBlocks(blocks: FieldLine[][], compact: boolean): FieldLine[] {
  return blocks.filter((block) => block.length).flatMap((block, index) => index && !compact ? [{ line: "", priority: 4 }, ...block] : block);
}

/** Markdown whose first line is no plain sentence, so nothing may stand before it. */
const BLOCK_START = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)|^ {4}|^[^\n]*\n\s*(?:=+|-+|[\s|:-]*\|[\s|:-]*)\s*(?:\n|$)/u;

/** The agent's message as AGENT: its age leads the first line, or takes its own over a heading, list, quote, table or code. */
function messageLines(session: RenderSession, { text, at }: { text: string; at?: number }, width: number, styles: LayoutStyles, options: DetailFieldOptions, cap: number): FieldLine[] {
  const all = options.open ? Infinity : options.room ?? Infinity;
  if (all < 1) return [];
  const before = options.replying ? "" : earlierNote(session);
  const measure = Math.min(width, PROSE_MEASURE);
  // The count has a row of its own; a message cut to one line ends with it where both can be read.
  const single = !options.open && (cap === 1 || all === 1);
  const beside = before && single && measure - displayWidth(before) - 2 >= TITLE_MIN * 2;
  const above = before && !beside && all > 1 ? [styles.muted(before)] : [];
  const room = all - above.length;
  const age = at === undefined ? "" : agoLabel(options.now - at);
  const lead = `${age} ${glyphs.pendingStep} `;
  const drawn = (source: string) => renderMarkdown(source, measure, styles.theme, true)
    .filter((line, index, all) => stripAnsi(line).trim() || stripAnsi(all[index - 1] ?? "").trim())
    // Markdown pads its lines to the full width.
    .map((line) => line.replace(/ +((?:\x1b\[[\d;]*m)*)$/u, "$1"));
  const led = age && !BLOCK_START.test(text) ? drawn(lead + text.trimStart()) : undefined;
  const inline = led !== undefined && stripAnsi(led[0]!).startsWith(lead);
  const said = inline ? [`${styles.muted(lead)}${sliceByColumn(led![0]!, displayWidth(lead), measure)}`, ...led!.slice(1)] : drawn(text);
  while (said.length && !stripAnsi(said.at(-1)!).trim()) said.pop();
  // The start of a Markdown block draws no row yet.
  if (!said.length) return [];
  const ageRow = age && !inline && room > 1 ? [styles.muted(age)] : [];
  const rows = room - ageRow.length;
  const isText = (line: string) => Boolean(stripAnsi(line).trim());
  // Paragraph breaks do not count towards the fold, and one line more than it is shown rather than counted.
  const total = said.filter(isText).length;
  const whole = options.open || said.length <= rows && (total <= cap || total === cap + 1 && cap > 1);
  let shown = said;
  if (beside && (whole ? displayWidth(said[0]!) + displayWidth(before) + 2 > measure : true) || !whole && (rows < 2 || cap === 1)) {
    const first = said[0]!;
    const fits = measure - (beside ? displayWidth(before) + 2 : 0);
    shown = [`${displayWidth(first) < fits ? first : sliceByColumn(first, 0, fits - 1)}${styles.muted(glyphs.ellipsis)}`];
  } else if (!whole) {
    let texts = 0;
    const past = said.findIndex((line) => isText(line) && ++texts > cap);
    shown = said.slice(0, Math.min(past < 0 ? said.length : past, rows - 1));
    while (shown.length && !isText(shown.at(-1)!)) shown.pop();
    // The panel owns the keys while it is open, so the fold names no key there.
    const left = said.slice(shown.length).filter(isText).length;
    shown.push(styles.muted(`${glyphs.ellipsis} ${left} more ${left === 1 ? "line" : "lines"}${options.replying ? "" : ` ${glyphs.pendingStep} ${session.helper ? "c Read all" : "C Full message"}`}`));
  } else {
    // Still being written: a quiet cursor after the last word, where the row has a cell for it.
    if (session.writing && displayWidth(said.at(-1)!) < measure) shown = [...said.slice(0, -1), `${said.at(-1)}${styles.muted(glyphs.cursor)}`];
    if (options.open) shown = [...shown, styles.muted(`C Fold ${glyphs.pendingStep} c Conversation`)];
  }
  if (beside) shown = [twoColumn(shown[0]!, styles.muted(before), measure), ...shown.slice(1)];
  return fieldLines("AGENT", styles.muted, [...above, ...ageRow, ...shown], [3]);
}

/** How many messages came before the latest one in this turn, with the key that lists them. */
const earlierNote = ({ earlier }: RenderSession): string => earlier ? [`${earlier.count} earlier`, earlier.key].filter(Boolean).join(` ${glyphs.pendingStep} `) : "";

/**
 * `head`: the request (READY/ASKS/BLOCKED), the receipt, ERROR or TURN, the ticket line or GOAL. `talk`: YOU and the
 * agent's latest message as AGENT, which stands above YOU when you wrote after it. `work`: where it stands and what it does.
 * `said` is how many rows the message takes, `live` that the agent works.
 */
interface CardBlocks { head: FieldLine[]; talk: FieldLine[]; work: FieldLine[]; said: number; live: boolean; compact: boolean; recent: number }

/**
 * The selected session's fields. A label appears only with a value. The work is WHERE, FROM on a fork, the stepper named
 * after the workflow step, the lens DOING, the lens list, the live NOW tool call, RECENT, SUB and QUEUED. Below the roster a
 * card with a stepper shows WHERE after NOW, and a run's card FROM after its tickets.
 */
function detailFieldSections(session: RenderSession, width: number, styles: LayoutStyles, options: DetailFieldOptions): CardBlocks {
  const lines: FieldLine[] = [];
  const compact = Boolean(options.short) || options.terminalWidth < WIDE_FLEET_MIN_WIDTH;
  const valueWidth = Math.max(4, width - FIELD_INDENT.length);
  // Sentences wrap at a reading measure; a wide pane does not stretch them edge to edge.
  const proseWidth = Math.min(valueWidth, PROSE_MEASURE);
  const attention = session.attention;
  const question = session.pendingQuestion;
  // A focused answer panel already shows the question, and the request it answers.
  const request = question && options.hideQuestion ? undefined
    : question ? { kind: "question" as const, text: `${question.header} ${glyphs.pendingStep} ${question.question}` } : attention;
  if (request) {
    const words = wrapWords(plainAttentionText(request.text), proseWidth, proseWidth);
    const recommendations = attention?.recommendation ? wrapWords(`${glyphs.right} ${plainAttentionText(attention.recommendation)}`, proseWidth, proseWidth).map(styles.muted) : [];
    const reply = attention?.reply && !question ? wrapWords(suggestedReply(attention.reply), proseWidth, proseWidth).map(styles.muted) : [];
    // One line that keeps the file name: a long path loses its start, not its end.
    const artifact = attention?.artifact ? [styles.muted(`${glyphs.artifact} ${truncateValue(attention.artifact, Math.max(1, valueWidth - 2), "start")}`)] : [];
    lines.push(...fieldLines(requestLabel(request.kind), styles.warning, [...words.map(styles.strong), ...recommendations, ...reply, ...artifact], [0]));
  }
  const previous = session.context?.attention;
  const previousReady = !request && !options.replying && session.kind !== "subagent" && (session.cockpitTier === "quiet" || session.section === "archived")
    && session.displayStatus !== "running" && previous?.kind === "ready" ? previous : undefined;
  const latest = shownMessage(session, previousReady && { text: previousReady.text, at: session.context!.updatedAt });
  const lastOutcome = previousReady && (session.lastMessage || latest!.text !== previousReady.text || previousReady.title) ? plainAttentionText(outcomeHeadline(previousReady)) : undefined;
  if (lastOutcome) lines.push(...fieldLines("LAST", styles.muted, wrapWords(lastOutcome, proseWidth, proseWidth).map(styles.text), [0]));
  if (session.deliveryResult) lines.push({ line: receiptLine(session, width, styles), priority: 0 });
  lines.push(...keptLines(session, valueWidth, styles, options, compact));
  const helper = session.helper;
  const error = faultText(session) || (helper?.ended === "failed" ? plainAttentionText(session.error ?? "") : "");
  if (error) lines.push(...fieldLines("ERROR", styles.error, wrapWords(error, proseWidth, proseWidth).map(styles.text), [0]));
  else if (session.turnEnd) lines.push(...fieldLines("TURN", styles.muted, wrapWords(turnEndLine(session.turnEnd), proseWidth, proseWidth).map(styles.text), [0]));
  const summary = session.kind === "subagent" ? undefined : session.ticketSubtitle ?? session.ticketDescription;
  if (summary) lines.push(...wrapWords(plainAttentionText(summary), Math.min(width, PROSE_MEASURE), Math.min(width, PROSE_MEASURE)).map((line) => ({ line: styles.muted(line), priority: 2 })));
  const goal = session.progress?.goal;
  const goalLines = !options.replying && !session.ticketSubtitle && !session.ticketDescription && goal
    ? fieldLines("GOAL", styles.muted, wrapWords(plainAttentionText(goal), proseWidth, proseWidth).map(styles.text), [2]) : [];
  const head = stackBlocks([lines.splice(0), goalLines], compact);
  const live = session.displayStatus === "running";
  const message = latest?.text !== lastOutcome && latest?.text !== request?.text ? latest : undefined;
  const cap = options.replying ? MESSAGE_LINES_WORKING : options.alone ? Infinity : live ? compact ? 1 : MESSAGE_LINES_WORKING : MESSAGE_LINES;
  // The request can say the same as the latest message, which then does not show; what came before it still counts.
  const said = message ? messageLines(session, message, valueWidth, styles, options, cap)
    : session.earlier && !options.replying ? fieldLines("AGENT", styles.muted, [styles.muted(earlierNote(session))], [3]) : [];
  const beside = [session.title, goal, session.ticketSubtitle, session.ticketDescription, request?.text, attention?.title, attention?.recommendation, question?.question, lastOutcome, lensOf(session)?.doing];
  const prompt = session.lastPrompt;
  const you: FieldLine[] = [];
  // Under an older message your prompt always shows: the order says who wrote last.
  if (prompt && options.yours !== "none" && (message?.earlier || options.yours && !options.replying && !repeatsText(prompt, beside))) {
    const age = session.lastPromptAt === undefined ? "" : `${agoLabel(options.now - session.lastPromptAt)} ${glyphs.pendingStep} `;
    const words = wrapWords(plainAttentionText(prompt), Math.max(1, proseWidth - displayWidth(age)), proseWidth);
    const shown = words.length > PROMPT_LINES ? [...words.slice(0, PROMPT_LINES - 1), truncate(words.slice(PROMPT_LINES - 1).join(" "), proseWidth)] : words;
    you.push(...fieldLines("YOU", styles.muted, shown.map((line, index) => `${index ? "" : styles.muted(age)}${styles.text(line)}`), [3]));
  }
  const talk = message?.earlier ? [...said, ...you] : [...you, ...said];
  // A blank row separates position, list and activity where the card has rows to spare.
  const group = () => { if (!compact && lines.length && lines.at(-1)!.line !== "") lines.push({ line: "", priority: 4 }); };
  // Position first: the workflow rail, then the nodes inside the current step. The short dock shows its
  // first rows only, and the stepper already names the step, so there the rail follows the live call.
  const runCard = session.run && !options.replying ? runCardLines(session, width, styles) : undefined;
  const where = options.replying || runCard ? "" : whereLine(session, width, styles, options.terminalWidth);
  const positioned = !options.replying && Boolean(workflowStepper(session.workflow));
  const stepper = options.replying ? [] : runCard ? runCard.position : positioned ? [{ line: stepperLine(session, width, styles, "full"), priority: 1 }] : runFieldLines(session, width, styles);
  // A run has no rail to move: its card keeps WHERE first.
  const railLast = compact && positioned;
  // What is left to do comes before the finished work it follows.
  const remaining = options.replying || session.kind === "subagent" ? undefined : session.context?.remaining;
  if (remaining) {
    lines.push(...fieldLines("LEFT", styles.muted, remaining.map((item) => styles.text(truncate(plainAttentionText([item.label, item.detail].filter(Boolean).join(` ${glyphs.pendingStep} `)), valueWidth))), [1]));
    group();
  }
  if (where && !railLast) lines.push({ line: where, priority: 3 });
  const from = options.replying ? [] : forkedFromLine(session, width, styles);
  const fromLast = railLast || Boolean(runCard);
  if (!fromLast) lines.push(...from);
  lines.push(...stepper);
  const doing = helper?.ended ? undefined : lensOf(session)?.doing;
  if (doing) lines.push(...fieldLines("DOING", styles.muted, wrapWords(plainAttentionText(doing), proseWidth, proseWidth).map(styles.strong), [1]));
  group();
  if (runCard) lines.push(...runCard.tickets);
  else if (!options.replying) lines.push(...lensListLines(session, valueWidth, styles, compact));
  group();
  // An orchestrator waits on its runners; the run already describes their work.
  const compacting = isCompacting(session.activity) && session.displayStatus !== "stopped";
  const current = session.displayStatus === "running" && !runCard && !compacting ? session.activity?.current : undefined;
  const waiting = options.replying || runCard || question ? undefined : session.waiting;
  const now = waiting ? [styles.text(`Waiting for ${plainAttentionText(waitedFor(waiting))}`)] : options.replying || !current ? [] : [actionRow(current, options.now, valueWidth, styles, styles.text)];
  // Between tool calls a running agent waits for the model, which thinks or writes; the card says so instead of looking idle.
  const waitingForModel = !options.replying && !runCard && !now.length && session.displayStatus === "running" && session.kind !== "subagent";
  if (compacting && !options.replying) now.push(styles.text(`Compacting${glyphs.ellipsis}`));
  else if (waitingForModel) now.push(styles.text(session.writing ? `Writing${glyphs.ellipsis}` : session.thinking ? `Thinking${glyphs.ellipsis}` : "waiting for the model"));
  lines.push(...fieldLines("NOW", waiting ? styles.muted : styles.live, now, [2]).map((field, index) => index ? field : { ...field, now: true as const }));
  // The newest finished calls, muted and aged, never in the live tone. A question, a blocker or a run keeps them in Details.
  const recent = options.replying || runCard || question || attention && attention.kind !== "ready" ? [] : (session.activity?.recent ?? []).slice(0, options.recent ?? 0);
  if (recent.length) lines.push(...fieldLines("RECENT", styles.muted, recent.map((action) => actionRow(action, options.now, valueWidth, styles, styles.muted)), [3]));
  if (where && railLast) lines.push({ line: where, priority: 3 });
  if (fromLast) lines.push(...from);
  // A collapsed tree is doing whatever its running subagents are doing; an expanded tree lists them.
  const child = session.boardExpanded || options.replying || runCard ? undefined : session.runningSubagent;
  const more = (session.runningSubagentCount ?? 1) - 1;
  // NOW has just named the one helper it waits for.
  const asking = child && session.askingSubagent;
  const words = asking ? `${attentionGlyph("question", styles)} ${styles.text(plainAttentionText(asking.question))}` : child?.taskPreview && styles.muted(plainAttentionText(child.taskPreview));
  const subs = child && !(waiting && !more && !words)
    ? [truncate([styles.text((asking ?? child).agentName), words, more > 0 && styles.muted(`+${more} more`)]
      .filter(Boolean).join(styles.muted(` ${glyphs.pendingStep} `)), valueWidth)] : [];
  if (session.helperSplit && !options.replying) subs.push(styles.text(truncate(session.helperSplit, valueWidth)));
  if (subs.length) lines.push(...fieldLines("SUB", styles.muted, subs, [3]));
  if (options.yours === "queued" && !options.replying) {
    const { lines: queued, rest } = queuedLines(session.queued, [...beside, prompt]);
    const count = queuedRest(queued.length, rest);
    const rows = queued.map((message) => {
      const when = `  ${QUEUED_WHEN[message.delivery]}`;
      const room = proseWidth - displayWidth(when);
      const text = plainAttentionText(message.text);
      return room >= Math.min(TITLE_MIN, displayWidth(text)) ? `${styles.text(truncate(text, room))}${styles.muted(when)}` : styles.text(truncate(text, proseWidth));
    });
    if (count) rows.push(styles.muted(count));
    lines.push(...fieldLines("QUEUED", styles.muted, rows, [3]));
  }
  while (lines.at(-1)?.line === "") lines.pop();
  const blocks = { talk, said: said.length, live, compact, recent: recent.length };
  if (helper) {
    const own = helperFields(session, proseWidth, styles);
    // The helper page's order: what it was asked, its latest words, what it does now, its facts. One that ended leads with
    // its answer, or first with how it ended when that was not by finishing. The short dock shows its first rows only:
    // there a working one leads with what it says and does.
    if (helper.ended) {
      const broken = helper.ended === "failed" || helper.ended === "stopped";
      return { ...blocks, head: broken ? [...head, ...own.run] : head, work: stackBlocks([own.task, lines, broken ? own.facts : [...own.run, ...own.facts]], compact) };
    }
    const facts = [...own.run, ...own.facts];
    return compact && live ? { ...blocks, head, work: [...lines, ...own.task, ...facts] }
      : { ...blocks, head: stackBlocks([head, own.task], compact), work: stackBlocks([lines, facts], compact) };
  }
  // A card with nothing to report says so, with how long the session has been quiet; where it came from is no report.
  if (!session.closure && !head.length && !message && !lines.some((field) => !from.includes(field)) && !options.replying && session.kind !== "subagent") {
    if (session.start && !from.length && session.displayStatus !== "stopped") {
      const { folders, branch } = session.start;
      const field = (label: string, values: string[], mode?: "start") => fieldLines(label, styles.muted, values.map((value) => styles.text(truncateValue(plainAttentionText(value), valueWidth, mode))), [2]);
      return { ...blocks, work: [], head: [{ line: styles.strong("Ready for its first message"), priority: 1 },
        ...field(folders.length > 1 ? "FOLDERS" : "FOLDER", folders, "start"), ...(branch ? field("BRANCH", [branch]) : []),
        ...(session.model ? field("MODEL", [[modelBadge(session.model), session.model.thinking].filter(Boolean).join(" ")]) : [])] };
    }
    const quiet = `${session.displayStatus === "stopped" ? "Stopped" : "Idle"}${session.activityAge && session.activityAge !== "now" ? ` ${session.activityAge}` : ""}`;
    return { ...blocks, head: [{ line: styles.muted(`${quiet} ${glyphs.pendingStep} nothing reported yet`), priority: 3 }], work: lines };
  }
  return { ...blocks, head, work: lines };
}

function renderSessionRow(session: RenderSession, width: number, styles: LayoutStyles, options: SessionRowOptions): string {
  const selection = session.selected ? selectionMarker(styles.accent(glyphs.selected)) : " ";
  const ended = session.helper?.ended;
  const state = session.attention && !turnFailed(session) ? attentionGlyph(session.attention.kind, styles)
    : session.question ? attentionGlyph(session.question.kind, styles)
    : ended ? ended === "failed" ? styles.error(glyphs.error) : ended === "finished" ? styles.text(glyphs.ready) : styles.muted(glyphs.stopped)
    : session.section === "active" ? stateMark(session, styles)
    : styles.muted(session.symbol);
  const sidePaneMarker = pinGlyph(session, styles);

  if (session.kind === "subagent") {
    const branch = session.depth > 1 ? `${glyphs.vertical}${glyphs.treeEnd}` : options.childLast ? `${glyphs.treeEnd}${glyphs.horizontal}` : `${glyphs.treeBranch}${glyphs.horizontal}`;
    // A board column gives the branch one cell.
    const prefix = width < BOARD_WIDE_CARD ? `${selection}${styles.dim(branch[0]!)}${state} ` : `${selection} ${styles.dim(branch)} ${state} ${sidePaneMarker}`;
    // A run's ticket runner is named by its ticket, kept whole: ids that differ only in their number must stay apart.
    const identity = session.orchestratedTicket ? `${glyphs.orchestration} ${session.orchestratedTicket}` : session.agentName ?? "subagent";
    if (session.question) return truncate(`${prefix}${subagentQuestion(session, session.question, identity, width - displayWidth(prefix), styles)}`, width);
    // A child running a workflow names its step and what it is doing in place of its launch task.
    const step = subagentStep(session, styles);
    const lead = session.helper?.lead;
    const doing = !ended && isCompacting(session.activity) ? `Compacting${glyphs.ellipsis}`
      : lead?.kind === "now" ? `${lead.action.tool}${lead.action.detail ? ` ${lead.action.detail}` : ""}` : lead?.kind === "doing" ? lead.text : undefined;
    // How long it runs, or ran; the first thing to go on a narrow row.
    const ranFor = session.helper?.runAge && (ended || session.displayStatus === "running") && width >= 40 ? styles.muted(session.helper.runAge) : "";
    const identityCap = session.orchestratedTicket ? displayWidth(identity) : 20;
    const whole = Math.max(0, width - displayWidth(prefix) - (step ? displayWidth(step) + 2 : 0));
    // The call's age outlives the text it follows and the run time, but never cuts a ticket's id.
    const idFits = (...parts: string[]) => !session.orchestratedTicket || whole - displayWidth(parts.join("")) >= identityCap;
    const tail = callAgeTail(session, styles);
    const same = session.callAge !== undefined && session.callAge === session.helper?.runAge;
    const time = ranFor && (!tail || idFits(same ? "" : tail, " ", ranFor)) ? ranFor : "";
    const age = time && same || !idFits(tail) ? "" : tail;
    const room = Math.max(0, whole - displayWidth(age) - (time ? displayWidth(time) + 1 : 0));
    const badge = rowModel(session, styles);
    // The model is spare-room metadata: it shows only beside a readable agent name.
    // A runner's model repeats on every sibling; its step and DOING say more.
    const model = badge && !session.orchestratedTicket && room - displayWidth(badge) - 2 >= Math.min(identityCap, displayWidth(identity)) + 9 ? badge : "";
    const available = Math.max(0, room - (model ? displayWidth(model) + 2 : 0));
    const task = (doing ? plainAttentionText(doing) : session.taskPreview)?.trim() ?? "";
    // A runner's ticket id outranks its task, which takes only the room left; an ordinary agent name yields room to it.
    const reserveTask = Boolean(task) && !session.orchestratedTicket && width >= BOARD_WIDE_CARD;
    const minTask = reserveTask ? Math.min(8, Math.max(0, available - 10)) : 0;
    const nameWidth = Math.max(0, Math.min(identityCap, available - (reserveTask ? minTask + 1 : 0)));
    const name = styles.muted(truncate(identity, nameWidth));
    const taskWidth = Math.max(0, available - displayWidth(name) - (task ? 1 : 0));
    const taskText = task && taskWidth > 0 ? ` ${doing ? styles.text(truncate(task, taskWidth)) : styles.muted(truncate(task, taskWidth))}` : "";
    const left = `${prefix}${name}${step ? `  ${step}` : ""}${model ? `  ${model}` : ""}${taskText}${age}`;
    return time ? twoColumn(left, time, width) : truncate(left, width);
  }

  const disclosure = session.boardDescendantCount
    ? styles.accent(session.boardExpanded ? glyphs.expanded : glyphs.collapsed)
    : " ";
  const prefix = `${selection} ${disclosure} ${state} ${sidePaneMarker}`;
  const worktree = `${titleMarkers(session, styles, options.runLine, options.counted)}${options.board ? doneCheck(session, styles) : ""}`;
  if (options.module) {
    const markers = cardMarkers(session, styles);
    const available = Math.max(0, width - displayWidth(prefix) - displayWidth(worktree) - displayWidth(markers));
    if (options.outcome && session.attention) {
      const hidden = session.hiddenChildRequestCount ? styles.warning(`?${session.hiddenChildRequestCount}`) : "";
      const headline = plainAttentionText(outcomeHeadline(session.attention));
      const mode = activeWorkflowMode(session);
      const [remaining, remainingShort] = remainingTails(session, styles);
      const tails = [[hidden, mode && styles.accent(mode.short), remaining], [hidden, remaining], [hidden, remainingShort]].map((parts) => parts.filter(Boolean).join("  "));
      // The mode asks for the whole headline; what is left to do, for a readable one.
      const right = tails.find((tail, index) => tail && available >= (index || !mode ? Math.min(IDENTITY_WHOLE, displayWidth(headline)) : displayWidth(headline)) + displayWidth(tail) + (remaining ? 1 : 5)) ?? hidden;
      const room = available - (right ? displayWidth(right) + 1 : 0);
      const badge = newBadge(session, room, styles);
      const left = `${prefix}${styles.strong(truncate(headline, room - displayWidth(badge)))}${worktree}${markers}${badge}`;
      return right ? twoColumn(left, right, width) : truncate(left, width);
    }
    const right = fleetOneLineTail(session, available, styles, options.repoMode, options.runLine, options.board);
    const titleSpace = available - (right ? displayWidth(right) + 1 : 0);
    const project = projectLead(session, titleSpace, styles, options.repoMode);
    const newMarker = newBadge(session, titleSpace - displayWidth(project), styles);
    const title = truncate(session.title, titleSpace - displayWidth(project) - displayWidth(newMarker));
    // Repo grouping names the tier whole or not at all: a cut label reads as noise.
    const tier = options.repoMode && options.terminalWidth >= 100 ? `   ${cockpitTone(session.cockpitTier, styles)(COCKPIT_ROW_LABELS[session.cockpitTier])}` : "";
    const tierFits = displayWidth(project) + displayWidth(title) + displayWidth(newMarker) + displayWidth(tier) <= titleSpace;
    const left = `${prefix}${project}${styles.text(title)}${worktree}${markers}${newMarker}${tierFits ? tier : ""}`;
    return right ? twoColumn(left, right, width) : truncate(left, width);
  }
  const repoCount = options.terminalWidth >= 80 && session.repoCount > 1 ? styles.muted(` ${glyphs.repos} ${session.repoCount}`) : "";
  const badgeBudget = Math.min(options.terminalWidth <= NARROW_LAYOUT_MAX_WIDTH ? 8 : options.terminalWidth >= 100 ? 24 : 18, Math.max(8, Math.floor(width * 0.4)));
  const badge = `${renderGroupBadge(session.group, badgeBudget, styles)} `;
  const adornments = `${badge}${repoCount}`;
  const rightWidthBase = Math.max(0, width - displayWidth(prefix) - displayWidth(worktree) - displayWidth(adornments));
  let right = rowRightAdornment(session, styles, options.repoMode, rightWidthBase, options.terminalWidth);
  if (options.terminalWidth <= NARROW_LAYOUT_MAX_WIDTH && session.section === "active" && !activeWorkflowMode(session)
    && rightWidthBase - displayWidth(right) - 1 < Math.min(18, displayWidth(session.title))) {
    right = session.hiddenChildRequestCount ? styles.warning(`?${session.hiddenChildRequestCount}`) : "";
  }
  const rightSpace = right ? displayWidth(right) + 1 : 0;
  const minimumTitle = Math.min(8, Math.max(0, width - displayWidth(prefix) - displayWidth(worktree) - 4));
  const availableAdornments = Math.max(0, width - displayWidth(prefix) - displayWidth(worktree) - minimumTitle - rightSpace);
  const fittedBadgeWidth = Math.min(badgeBudget, Math.max(0, availableAdornments - 1));
  const fittedBadge = fittedBadgeWidth >= 3 ? `${renderGroupBadge(session.group, fittedBadgeWidth, styles)} ` : "";
  const fittedCount = displayWidth(fittedBadge) + displayWidth(repoCount) <= availableAdornments ? repoCount : "";
  const fittedAdornments = `${fittedBadge}${fittedCount}`;
  const titleSpace = Math.max(0, width - displayWidth(prefix) - displayWidth(worktree) - displayWidth(fittedAdornments) - rightSpace);
  const newMarker = newBadge(session, titleSpace, styles);
  const title = styles.strong(truncate(session.title, titleSpace - displayWidth(newMarker)));
  const left = `${prefix}${fittedBadge}${title}${worktree}${newMarker}${fittedCount}`;
  return right ? twoColumn(left, right, width) : truncate(left, width);
}

/** The cells a subagent's question keeps before its own name. */
const QUESTION_MIN = 12;

/**
 * A subagent's name and the question it waits on, in place of its task. The step shows only beside the whole question; the
 * model and the run time never do. In a narrow column the name gives way too, a ticket from its start, so its number stays.
 */
function subagentQuestion(session: RenderSession, request: SessionAttention, identity: string, room: number, styles: LayoutStyles): string {
  const question = plainAttentionText(outcomeHeadline(request));
  const nameRoom = Math.max(0, Math.min(session.orchestratedTicket ? displayWidth(identity) : 20, room - 1 - Math.min(QUESTION_MIN, displayWidth(question))));
  const name = truncateValue(identity, nameRoom, session.orchestratedTicket ? "start" : "end");
  const step = subagentStep(session, styles);
  const left = room - displayWidth(name) - 1;
  const shownStep = step && left - displayWidth(step) - 2 >= displayWidth(question) ? `  ${step}` : "";
  return `${styles.muted(name)}${shownStep} ${styles.text(truncate(question, left - displayWidth(shownStep)))}`;
}

const NEW_BADGE = " new";

/** Drops before the title would truncate below its readable minimum. */
function newBadge(session: RenderSession, titleSpace: number, styles: LayoutStyles): string {
  if (!session.unopened) return "";
  const titleNeed = Math.min(12, displayWidth(session.title));
  return titleSpace - NEW_BADGE.length >= titleNeed ? styles.accent(NEW_BADGE) : "";
}

/**
 * Identity markers that follow every parent title and outlive its truncation: worktree, then the
 * orchestrator badge, which names the run wherever the row's status line does not (`runLine`), with its committed count
 * (such as 4/10 after the marker) unless the line under it says it (`counted`).
 */
function titleMarkers(session: RenderSession, styles: LayoutStyles, runLine = false, counted = false): string {
  const worktree = session.worktreeMarker ? ` ${worktreeMarkerStyle(session.worktreeMarker, styles)}` : "";
  return `${worktree}${session.orchestrator && !runLine ? ` ${styles.accent(`${glyphs.orchestration}${!counted && session.runTally || ""}`)}` : ""}`;
}

/** Failed descendants, as a count beside the title: it never moves the row to another tier. */
function failedChildren(session: RenderSession, styles: LayoutStyles): string {
  return session.failedSubagentCount ? styles.error(`${glyphs.failed}${session.failedSubagentCount}`) : "";
}

function worktreeMarkerStyle(marker: NonNullable<RenderSession["worktreeMarker"]>, styles: LayoutStyles): string {
  return marker === glyphs.worktreeCheck ? styles.warning(marker) : styles.muted(marker);
}

/** The card names the state a row marker only hints at: merge or check after its glyph, else the plain worktree glyph. */
function worktreeBranchLabel(session: RenderSession, branch: string, styles: LayoutStyles): string {
  const word = worktreeWord(session);
  return `${worktreeMarkerStyle(session.worktreeMarker ?? glyphs.worktree, styles)}${styles.muted(`${word ? ` ${word}` : ""} ${branch}`)}`;
}

function worktreeWord(session: RenderSession): string {
  return session.worktreeMarker === glyphs.worktreeMerge ? "merge" : session.worktreeMarker === glyphs.worktreeCheck ? "check" : "";
}

/** `#id`, or a tag icon and the id where icons are on. */
function ticketText(id: string): string {
  return `${glyphs.ticket}${icons ? " " : ""}${id}`;
}

function renderGroupBadge(group: string, width: number, styles: LayoutStyles): string {
  return `${styles.dim("[")}${styles.muted(truncate(group, width - 2))}${styles.dim("]")}`;
}

export interface FormField {
  key: string;
  label: string;
  value: string;
  cursor?: number;
  hint?: string;
  error?: string;
  section?: string;
  truncate?: "end" | "start";
  readonly?: boolean;
  primary?: boolean;
  frame?: "input" | "picker";
}

export interface FormSpec {
  title: string;
  fields: FormField[];
  focus: string;
  footer: string;
  narrowFooter?: string;
  compact?: boolean;
  height?: number;
  detailOffset?: number;
  /** Receives one whole-row hit per visible field line, plus footer key taps. */
  hits?: DialogHitSink<string>;
}

interface FormLine {
  text: string;
  key?: string;
}

export function renderForm(spec: FormSpec, width: number, theme?: SessionsTheme): string[] {
  const styles = theme ? createStyles(theme) : plainStyles();
  const inner = Math.max(20, Math.min(Math.max(20, width - 2), 86));
  const narrow = width <= NARROW_LAYOUT_MAX_WIDTH;
  const showHints = inner >= 38;
  const labelWidth = Math.max(...spec.fields.map((field) => displayWidth(field.label)), 5);
  let previousSection: string | undefined;
  const fieldBlocks = spec.fields.map((field) => {
    const lines: FormLine[] = [];
    if (field.section && field.section !== previousSection) {
      lines.push({ text: `  ${styles.muted(field.section)}` });
      previousSection = field.section;
    }
    const focused = field.key === spec.focus;
    const stacked = narrow && (!field.readonly || Boolean(field.frame));
    const valueWidth = stacked ? Math.max(0, inner - 2) : inner - labelWidth - 4;
    const caret = focused ? styles.accent(glyphs.focus) : " ";
    const label = focused ? field.label : styles.muted(field.label);
    const prefix = field.frame ? "[ " : "";
    const suffix = field.frame === "picker" ? ` ${glyphs.expanded} ]` : field.frame ? " ]" : "";
    const contentWidth = Math.max(0, valueWidth - prefix.length - suffix.length);
    const focusedValue = field.readonly
      ? truncateValue(field.value, contentWidth, field.truncate)
      : renderCursorValue(field.value, field.cursor, contentWidth, field.truncate);
    const rawValue = focused ? styles.accent(focusedValue) : truncateValue(field.value, contentWidth, field.truncate);
    const content = field.readonly && !focused
      ? field.primary ? styles.accent(rawValue) : styles.muted(rawValue)
      : rawValue;
    const value = `${styles.border(prefix)}${content}${styles.border(suffix)}`;
    if (stacked) {
      lines.push({ text: `${caret} ${truncate(label, Math.max(0, inner - 2))}`, key: field.key });
      lines.push({ text: `  ${value}`, key: field.key });
    } else {
      lines.push({ text: `${caret} ${pad(label, labelWidth)}  ${value}`, key: field.key });
    }
    const hintText = !narrow && !spec.compact
      ? field.error ? styles.error(field.error) : (showHints && field.hint ? styles.muted(field.hint) : "")
      : "";
    if (hintText) lines.push({ text: `  ${pad("", labelWidth)}  ${truncate(hintText, valueWidth)}`, key: field.key });
    if (!spec.compact) lines.push({ text: "" });
    return lines;
  });
  const focusedField = spec.fields.find((field) => field.key === spec.focus);
  const detailText = focusedField?.error
    ? `${focusedField.label}: ${focusedField.error}`
    : showHints && focusedField?.hint ? focusedField.hint : "";
  const detailLines = detailText ? wrapWords(detailText, inner, inner) : [];
  const contentRows = spec.height && spec.height > 0 ? Math.max(1, spec.height - 7) : undefined;
  const detailLimit = narrow
    ? contentRows !== undefined
      ? contentRows >= 3 ? Math.min(detailLines.length ? 3 : 1, contentRows - 2) : 0
      : Math.max(1, Math.min(3, detailLines.length))
    : spec.compact ? 1 : 0;
  const detailOffset = Math.max(0, Math.min(spec.detailOffset ?? 0, Math.max(0, detailLines.length - detailLimit)));
  const visibleDetail = !narrow && spec.compact
    ? [truncate(focusedField?.error ? styles.error(detailText) : detailText ? styles.muted(detailText) : "", inner)]
    : detailLines.slice(detailOffset, detailOffset + detailLimit).map((line) =>
      focusedField?.error ? styles.error(line) : styles.muted(line));
  while (visibleDetail.length < detailLimit) visibleDetail.push("");
  const availableFieldRows = contentRows === undefined ? undefined : Math.max(1, contentRows - visibleDetail.length);
  const visibleBlocks = availableFieldRows === undefined
    ? fieldBlocks
    : windowFormBlocks(fieldBlocks, Math.max(0, spec.fields.findIndex((field) => field.key === spec.focus)), availableFieldRows);
  const visibleFields = visibleBlocks.flat();
  const fieldPadding = contentRows === undefined
    ? []
    : Array.from({ length: Math.max(0, contentRows - visibleFields.length - visibleDetail.length) }, () => "");
  const body: string[] = [
    styles.accent(spec.title),
    styles.border(glyphs.horizontal.repeat(inner)),
    "",
    ...visibleFields.map((line) => line.text),
    ...fieldPadding,
    ...visibleDetail,
    styles.border(glyphs.horizontal.repeat(inner)),
  ];
  const footer = narrow && displayWidth(spec.footer) > inner ? (spec.narrowFooter ?? `Enter Confirm ${glyphs.pendingStep} Esc Cancel`) : spec.footer;
  if (spec.hits) {
    // The frame's top border precedes the title, rule and blank row.
    visibleFields.forEach((line, index) => {
      const action = line.key === undefined ? undefined : spec.hits!.target(line.key);
      if (action) spec.hits!.out.push({ ...action, row: 4 + index });
    });
    spec.hits.out.push(...footerHits(body.length + 1, footer, DIALOG_CONTENT_X, inner));
  }
  body.push(truncate(styles.muted(footer), inner));
  return frameBox(body, inner, styles.border);
}

function windowFormBlocks(blocks: FormLine[][], focusIndex: number, rowLimit: number): FormLine[][] {
  if (blocks.reduce((total, block) => total + block.length, 0) <= rowLimit) return blocks;
  const focusedBlock = blocks[focusIndex] ?? [];
  if (focusedBlock.length > rowLimit) {
    const required = [...focusedBlock];
    while (required.at(-1)?.text === "") required.pop();
    return rowLimit > 0 ? [required.slice(-rowLimit)] : [];
  }
  let start = focusIndex;
  let end = focusIndex + 1;
  let rows = focusedBlock.length;
  let before = focusIndex - 1;
  let after = focusIndex + 1;
  let preferBefore = true;
  while (before >= 0 || after < blocks.length) {
    const candidates: Array<{ index: number; side: "before" | "after" }> = preferBefore
      ? [{ index: before, side: "before" }, { index: after, side: "after" }]
      : [{ index: after, side: "after" }, { index: before, side: "before" }];
    const candidate = candidates.find(({ index }) => index >= 0 && index < blocks.length && rows + blocks[index]!.length <= rowLimit);
    if (!candidate) break;
    rows += blocks[candidate.index]!.length;
    if (candidate.side === "before") {
      start = candidate.index;
      before = candidate.index - 1;
    } else {
      end = candidate.index + 1;
      after = candidate.index + 1;
    }
    preferBefore = candidate.side !== "before";
  }
  return blocks.slice(start, end);
}

export function inputCursor(now: number): string {
  const marker = Math.floor(now / 1_000) % 2 === 0 ? glyphs.cursor : glyphs.selected;
  return `\u001b[5m${marker}\u001b[25m`;
}

export function renderCursorValue(value: string, cursor: number | undefined, width: number, mode: "end" | "start" | undefined, marker = glyphs.cursor): string {
  if (width <= 0) return "";
  const chars = [...value];
  const pos = Math.max(0, Math.min(cursor ?? chars.length, chars.length));
  const rendered = renderTextInput(createTextInput(value, pos), marker);
  if (displayWidth(rendered) <= width) return rendered;
  if (mode === "start" || displayWidth(chars.slice(0, pos).join("")) >= width - 1) {
    let start = pos;
    let before = "";
    const markerWidth = displayWidth(marker);
    const prefixWidth = displayWidth(glyphs.ellipsis);
    while (start > 0 && displayWidth(chars[start - 1]! + before) <= width - markerWidth - prefixWidth) {
      before = chars[--start]! + before;
    }
    const prefix = start > 0 && width >= prefixWidth + markerWidth ? glyphs.ellipsis : "";
    let result = `${prefix}${before}${marker}`;
    for (const char of chars.slice(pos)) {
      if (displayWidth(result + char) > width) break;
      result += char;
    }
    return result;
  }
  return truncate(rendered, width);
}

/** The drawn rows of a multiline input around its cursor; each row keeps a cell free for the marker, so moving never rewraps. */
export function renderCursorRows(input: TextInputState, width: number, limit: number): string[] {
  const rows = textRows(input.value, width - 1);
  const at = cursorRow(rows, input.cursor);
  const start = windowStart(rows.length, at, limit);
  return rows.slice(start, start + limit).map((row, index) => {
    if (start + index !== at) return row.text;
    const before = rowTextBefore(row, input.value, input.cursor);
    return `${before}${glyphs.cursor}${row.text.slice(before.length)}`;
  });
}

export function truncateValue(value: string, width: number, mode: "end" | "start" | undefined): string {
  if (width <= 0) return "";
  if (displayWidth(value) <= width) return value;
  if (mode !== "start") return truncate(value, width);
  const prefixWidth = displayWidth(glyphs.ellipsis);
  if (width <= prefixWidth) return "";
  const visible = stripAnsi(value);
  const tail = sliceByColumn(visible, displayWidth(visible) - width + prefixWidth, width - prefixWidth, true);
  return `${glyphs.ellipsis}${tail}`;
}

export function renderDialog(title: string, rows: string[], width: number, theme?: SessionsTheme): string[] {
  const styles = theme ? createStyles(theme) : plainStyles();
  const inner = Math.max(20, Math.min(Math.max(20, width - 2), 86));
  const body = [styles.accent(title), styles.border(glyphs.horizontal.repeat(Math.min(inner, Math.max(0, displayWidth(title) + 8)))), ...rows];
  return frameBox(body, inner, styles.border);
}

/** Box frame around `body` at a fixed inner width; the dashboard itself is frameless. */
export function frameBox(body: string[], inner: number, border: (text: string) => string): string[] {
  const top = `${border(glyphs.topLeft)}${border(glyphs.horizontal.repeat(inner))}${border(glyphs.topRight)}`;
  const bottom = `${border(glyphs.bottomLeft)}${border(glyphs.horizontal.repeat(inner))}${border(glyphs.bottomRight)}`;
  return [top, ...body.map((line) => `${border(glyphs.vertical)}${pad(line, inner)}${border(glyphs.vertical)}`), bottom];
}

/** First row of a `capacity`-row window that keeps `selected` near the middle of `length` rows. */
export function windowStart(length: number, selected: number, capacity: number): number {
  return Math.max(0, Math.min(selected - Math.floor(capacity / 2), length - capacity));
}

/** The window of `indexes` around the `selected` index (the first when absent). */
export function windowIndexes(indexes: number[], selected: number | undefined, capacity: number): number[] {
  if (indexes.length <= capacity) return indexes;
  const start = windowStart(indexes.length, selected === undefined ? 0 : Math.max(0, indexes.indexOf(selected)), capacity);
  return indexes.slice(start, start + capacity);
}

/** Moves a scroll offset by `delta`, kept within a `limit`-row view of `total` rows. */
export function clampScroll(offset: number | undefined, delta: number, total: number, limit: number): number {
  const maxOffset = Math.max(0, total - limit);
  return Math.max(0, Math.min(Math.min(offset ?? 0, maxOffset) + delta, maxOffset));
}

function twoColumn(left: string, right: string, width: number): string {
  if (!right) return truncate(left, width);
  const rightWidth = displayWidth(right);
  if (rightWidth >= width) return truncate(right, width);
  const visibleLeft = truncate(left, Math.max(0, width - rightWidth - 1));
  const gap = Math.max(1, width - displayWidth(visibleLeft) - rightWidth);
  return `${visibleLeft}${" ".repeat(gap)}${right}`;
}

export function pad(value: string, width: number): string {
  const valueWidth = width > 1 ? fittingWidth(value, width) : undefined;
  if (valueWidth !== undefined) return `${value}${" ".repeat(width - valueWidth)}`;
  const text = truncate(value, width);
  return `${text}${" ".repeat(Math.max(0, width - displayWidth(text)))}`;
}

export function truncate(value: string, width: number): string {
  if (width <= 1) return "";
  if (fittingWidth(value, width) !== undefined) return value;
  return truncateToWidth(value, width, glyphs.ellipsis);
}

/**
 * Escape codes, tabs, printable ASCII, and ranges whose characters never join a neighbor into one grapheme
 * cluster: Latin, punctuation, symbols, box drawing, CJK, kana without voicing marks, and private-use icons.
 * Widen it only after a byte comparison with `truncateToWidth`.
 */
const CLUSTER_SAFE = /^[\x07\t\x1b\x20-\x7e\u00a0-\u00ac\u00ae-\u02ff\u2010-\u2027\u2030-\u205f\u2070-\u20cf\u2100-\u2bff\u2e00-\u2e7f\u3000-\u3029\u3030-\u3098\u309b-\u30ff\u3100-\u9fff\ue000-\uf8ff\uf900-\ufaff\uff01-\uff9d\u{f0000}-\u{10fffd}]*$/u;

/**
 * The value's width when it fits and `truncateToWidth` would return it unchanged; that check is far cheaper
 * than a styled truncation scan. pi-tui truncates the runs between escape codes and tabs on their own, and
 * measures a tab as three spaces, so such text takes the fast path only when no cluster can span a run edge.
 */
function fittingWidth(value: string, width: number): number | undefined {
  const valueWidth = visibleWidth(value);
  if (valueWidth > width) return undefined;
  return (value.includes("\u001b") || value.includes("\t")) && !CLUSTER_SAFE.test(value) ? undefined : valueWidth;
}

function displayWidth(value: string): number {
  return visibleWidth(value);
}
