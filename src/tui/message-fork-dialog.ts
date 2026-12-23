import { randomUUID } from "node:crypto";
import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { SESSION_CHANGED, type HistoricalForkInput, type HistoricalForkResult } from "../app/session-lifecycle.js";
import { errorMessage } from "../core/atomic-json.js";
import { validForkText, type ConversationItem } from "../core/conversation.js";
import { sameInteractionTarget, type ForkSelection, type InteractionTarget } from "../core/session-interaction.js";
import { wakeTime } from "../core/snooze.js";
import { plainTerminalText } from "../core/terminal-text.js";
import { acceptPage, clearTranscript, newTranscript, type Transcript } from "../core/transcript.js";
import type { ManagedSession } from "../core/types.js";
import type { DialogContextFor, SessionsViewActions } from "./dialog.js";
import { DIALOG_CONTENT_X, ENTER, footerHits, type DialogHit } from "./dialog-mouse.js";
import { glyphs } from "./glyphs.js";
import { clampScroll, pad, renderCursorRows, renderCursorValue, renderDialog, truncate, windowStart, wrapWords } from "./layout.js";
import { createTextInput, editMultilineInput, editTextInput, isEnterKey, moveCursorRows, textRows, type TextInputState } from "./text-input.js";
import { styleToken } from "./theme.js";

/** A send that threw has no fork ID; only its submission can find the fork. */
export type MessageForkResult = HistoricalForkResult | { status: "unconfirmed"; forkId?: undefined; reason?: string };

/** One edit per original session, in memory until the dashboard exits. The open editor renders from it, so a send survives closing. */
export interface MessageForkDraft {
  target: InteractionTarget;
  selection: ForkSelection;
  original: string;
  input: TextInputState;
  attempt?: { submissionId: string; status: "pending" | "saved-not-sent" | "unconfirmed"; forkId?: string; reason?: string };
  /** Pi no longer has this prompt on its branch, so the edit can never be sent. */
  changed?: boolean;
  error?: string;
}

export interface MessageForkDialog {
  kind: "messageFork";
  managedId: string;
  drafts: Map<string, MessageForkDraft>;
  /** With a draft the editor shows; without one the picker. */
  draft?: MessageForkDraft;
  target?: InteractionTarget;
  /** The picker's own pages, so the Conversation view keeps its place. */
  transcript: Transcript;
  search: TextInputState;
  selected?: string;
  /** Identifies the read in flight; a reply for any other is dropped. */
  load?: object;
  error?: string;
  offset?: number;
  copied?: boolean;
}

type Context = DialogContextFor<Pick<SessionsViewActions, "interactionTarget" | "loadConversation" | "forkFromMessage" | "copy" | "requestRender">>;

const EARLIER = ":earlier";
const PICKER_ROWS = 10;
const TEXT_ROWS = 14;
const BRANCH_CHANGED = /^(?:Conversation branch changed|Conversation cursor is no longer on the current branch)$/u;
const PROMPT_CHANGED = /^(?:Conversation branch changed|The selected prompt changed|Fork (?:source|history) changed)$/u;

/** An untouched prompt that was never sent is not a draft; one that was refused keeps its reason. */
export function heldForkEdit(draft: MessageForkDraft | undefined): boolean {
  return Boolean(draft && (draft.attempt || draft.error || draft.input.value !== draft.original));
}

export function openMessageForkDialog(ctx: Context, managedId: string, drafts: Map<string, MessageForkDraft>): MessageForkDialog {
  const draft = drafts.get(managedId);
  const dialog: MessageForkDialog = { kind: "messageFork", managedId, drafts, transcript: newTranscript(), search: createTextInput() };
  return heldForkEdit(draft) ? { ...dialog, draft } : loadPrompts(dialog, ctx);
}

export function handleMessageForkInput(dialog: MessageForkDialog, data: string, ctx: Context): MessageForkDialog | undefined {
  return dialog.draft ? handleEditorInput(dialog, dialog.draft, data, ctx) : handlePickerInput(dialog, data, ctx);
}

export function renderMessageForkDialog(dialog: MessageForkDialog, width: number, ctx: Context, hits?: DialogHit[]): string[] {
  return dialog.draft ? renderEditor(dialog, dialog.draft, width, ctx, hits) : renderPicker(dialog, width, ctx, hits);
}

function sourceRow(ctx: Context, managedId: string) {
  return ctx.controller.snapshot().sessions.find((session) => session.id === managedId);
}

function currentTarget(ctx: Context, managedId: string): InteractionTarget | undefined {
  const session = sourceRow(ctx, managedId);
  return session && ctx.actions.interactionTarget?.(session);
}

// Picker

const editable = (item: ConversationItem) => item.role === "user" && item.forkToken !== undefined;

function matchingPrompts(dialog: MessageForkDialog): ConversationItem[] {
  const query = dialog.search.value.trim().toLocaleLowerCase();
  return dialog.transcript.items.filter((item) => !query || plainTerminalText(item.text).toLocaleLowerCase().includes(query));
}

/** Oldest first; the row that reads older pages leads while there are any. */
function pickerChoices(dialog: MessageForkDialog): string[] {
  return [...(dialog.transcript.before ? [EARLIER] : []), ...matchingPrompts(dialog).map((item) => item.id)];
}

/** Reads the newest page, or older ones, until another editable prompt appears or none are left. */
function loadPrompts(dialog: MessageForkDialog, ctx: Context, older = false, note?: string): MessageForkDialog {
  const read = ctx.actions.loadConversation;
  const target = older ? dialog.target : currentTarget(ctx, dialog.managedId);
  if (!read || !target) return { ...dialog, load: undefined, error: "Session is not running" };
  if (!older) clearTranscript(dialog.transcript);
  const load = {};
  const loading: MessageForkDialog = { ...dialog, target, load, error: undefined, ...(older ? {} : { selected: undefined }) };
  const { transcript } = loading;
  const open = () => {
    const current = ctx.dialog();
    return current?.kind === "messageFork" && current.load === load ? current : undefined;
  };
  const known = new Set(transcript.items.map((item) => item.id));
  void (async () => {
    let next = older;
    do {
      const page = await read(target, next ? { before: transcript.before, branchId: transcript.branchId } : undefined);
      if (!open()) return;
      if (!sameInteractionTarget(target, currentTarget(ctx, dialog.managedId))) throw new Error("Session changed");
      if ("unchanged" in page || next && page.branchId !== transcript.branchId) throw new Error("Conversation branch changed");
      // Only the prompts are kept; the page still moves the cursor.
      acceptPage(transcript, { ...page, items: page.items.filter(editable) }, next);
      next = true;
    } while (transcript.before && !transcript.items.some((item) => !known.has(item.id)));
  })().then(() => {
    const current = open();
    if (!current) return;
    const added = matchingPrompts(current).filter((item) => !known.has(item.id)).at(-1)?.id;
    const keep = current.selected !== undefined && current.selected !== EARLIER;
    ctx.setDialog({ ...current, load: undefined, error: note, selected: keep ? current.selected : added ?? pickerChoices(current)[0] });
  }, (error: unknown) => {
    const current = open();
    if (!current) return;
    const reason = errorMessage(error);
    ctx.setDialog(older && BRANCH_CHANGED.test(reason)
      ? loadPrompts(current, ctx, false, "Conversation changed; prompts reloaded")
      : { ...current, load: undefined, error: plainTerminalText(reason) });
  }).finally(() => ctx.actions.requestRender?.());
  return loading;
}

function handlePickerInput(dialog: MessageForkDialog, data: string, ctx: Context): MessageForkDialog | undefined {
  if (matchesKey(data, Key.escape)) return undefined;
  const choices = pickerChoices(dialog);
  const step = matchesKey(data, Key.up) ? -1 : matchesKey(data, Key.down) ? 1
    : matchesKey(data, Key.pageUp) ? -PICKER_ROWS : matchesKey(data, Key.pageDown) ? PICKER_ROWS : 0;
  if (step) {
    if (!choices.length) return dialog;
    const index = Math.max(0, Math.min(choices.length - 1, Math.max(0, choices.indexOf(dialog.selected ?? "")) + step));
    return { ...dialog, selected: choices[index] };
  }
  if (isEnterKey(data)) {
    if (!dialog.transcript.branchId) return dialog.load ? dialog : loadPrompts(dialog, ctx);
    if (!sameInteractionTarget(dialog.target, currentTarget(ctx, dialog.managedId))) return loadPrompts(dialog, ctx, false, "Session changed; prompts reloaded");
    if (dialog.selected === EARLIER && dialog.transcript.before) return dialog.load ? dialog : loadPrompts(dialog, ctx, true);
    const item = matchingPrompts(dialog).find((candidate) => candidate.id === dialog.selected);
    if (!item) return dialog;
    const draft: MessageForkDraft = {
      target: dialog.target!, original: item.text, input: createTextInput(item.text),
      selection: { branchId: dialog.transcript.branchId, entryId: item.id, forkToken: item.forkToken! },
    };
    dialog.drafts.set(dialog.managedId, draft);
    return { ...dialog, draft, load: undefined, error: undefined, offset: undefined };
  }
  const search = editTextInput(data, dialog.search);
  if (!search) return dialog;
  const next = { ...dialog, search };
  if (search.value === dialog.search.value) return next;
  return { ...next, error: undefined, selected: matchingPrompts(next).at(-1)?.id ?? pickerChoices(next)[0] };
}

function renderPicker(dialog: MessageForkDialog, width: number, ctx: Context, hits?: DialogHit[]): string[] {
  const inner = dialogInner(width);
  const { transcript } = dialog;
  const choices = pickerChoices(dialog);
  const prompts = new Map(matchingPrompts(dialog).map((item) => [item.id, item]));
  const retry = !transcript.branchId && !dialog.load;
  const footer = footerRows(retry ? ["Enter Retry", "Esc Cancel"]
    : [`${glyphs.up}${glyphs.down} Choose`, dialog.selected === EARLIER ? "Enter Load" : "Enter Edit", "Esc Cancel"], inner);
  const notice = dialog.error ? wrapWords(dialog.error, inner, inner).slice(0, 2)
    : dialog.load && !transcript.branchId ? [`Loading prompts${glyphs.ellipsis}`]
    : prompts.size || dialog.load || !transcript.branchId ? []
    : wrapWords(transcript.items.length ? `No loaded prompt matches.${transcript.before ? " Earlier prompts reads more." : ""}`
      : "No editable prompts. Requires Pi 1.11+; reload Pi after updating.", inner, inner);
  const rows = Math.max(1, Math.min(PICKER_ROWS + 1, (ctx.viewport.height ?? 24) - 5 - footer.length) - Math.max(1, notice.length));
  const start = windowStart(choices.length, Math.max(0, choices.indexOf(dialog.selected ?? "")), rows);
  const visible = choices.slice(start, start + rows);
  const times = new Map(visible.map((id) => {
    const at = prompts.get(id)?.at;
    return [id, at === undefined ? "" : wakeTime(at, ctx.now())];
  }));
  const timeWidth = Math.max(0, ...[...times.values()].map(visibleWidth));
  const list = visible.map((id) => {
    const text = id === EARLIER ? dialog.load ? `Loading earlier prompts${glyphs.ellipsis}` : "Earlier prompts"
      : `${timeWidth ? `${times.get(id)!.padEnd(timeWidth)}  ` : ""}${plainTerminalText(prompts.get(id)!.text)}`;
    const line = truncate(`${id === dialog.selected ? glyphs.focus : " "} ${text}`, inner);
    return id === dialog.selected ? tone(ctx, "accent", line) : line;
  });
  if (hits) {
    visible.forEach((id, index) => hits.push({
      id: `prompt:${id}`, row: 4 + index,
      select: (now) => {
        const current = now.dialog();
        return current?.kind === "messageFork" ? { ...current, selected: id } : current;
      },
      ...(id === EARLIER ? { key: ENTER } : { confirm: ENTER }),
    }));
  }
  return frame("Fork from message", [
    `Find: ${renderCursorValue(dialog.search.value, dialog.search.cursor, inner - 6, "start")}`,
    ...list, ...blank(rows - list.length),
    ...notice.map((line) => dialog.error ? tone(ctx, "error", line) : line), ...blank(1 - notice.length),
  ], footer, width, ctx, hits);
}

// Editor

type EditorMode = "edit" | "pending" | "stale" | "saved-not-sent" | "unconfirmed";

function editorMode(draft: MessageForkDraft, ctx: Context): EditorMode {
  if (draft.attempt) return draft.attempt.status;
  return draft.changed || !sameInteractionTarget(draft.target, currentTarget(ctx, draft.target.managedId)) ? "stale" : "edit";
}

/** The fork a settled send can offer. */
function attemptFork(draft: MessageForkDraft, ctx: Context): ManagedSession | undefined {
  return draft.attempt && draft.attempt.status !== "pending" ? submittedFork(draft, draft.attempt, ctx) : undefined;
}

/** The one row that this exact submission created, while it still holds that conversation. */
function submittedFork({ target, selection }: MessageForkDraft, attempt: { submissionId: string; forkId?: string }, ctx: Context): ManagedSession | undefined {
  const rows = ctx.controller.snapshot().registry.sessions.filter((row) => row.forkOrigin?.submissionId === attempt.submissionId);
  const row = rows[0];
  const origin = row?.forkOrigin;
  if (rows.length !== 1 || !row || !origin || row.kind === "subagent" || attempt.forkId !== undefined && row.id !== attempt.forkId
    || origin.sourceId !== target.managedId || origin.sourcePiSessionId !== target.piSessionId || origin.entryId !== selection.entryId
    || !row.pendingFork && row.piSessionId !== origin.piSessionId) return undefined;
  return row;
}

function handleEditorInput(dialog: MessageForkDialog, draft: MessageForkDraft, data: string, ctx: Context): MessageForkDialog | undefined {
  const mode = editorMode(draft, ctx);
  if (matchesKey(data, Key.escape)) {
    if (!heldForkEdit(draft)) dialog.drafts.delete(dialog.managedId);
    return undefined;
  }
  if (mode === "pending") return dialog;
  if (matchesKey(data, Key.ctrl("x"))) {
    dialog.drafts.delete(dialog.managedId);
    const picker: MessageForkDialog = { ...dialog, draft: undefined, error: undefined, offset: undefined, copied: undefined };
    const target = currentTarget(ctx, dialog.managedId);
    if (!target) { ctx.flashMessage("Edit discarded"); return undefined; }
    return picker.transcript.branchId && !draft.changed && sameInteractionTarget(picker.target, target) ? picker : loadPrompts(picker, ctx);
  }
  const { textWidth, textLimit } = editorLayout(draft, mode, ctx.viewport.width, ctx, dialog.copied);
  const page = matchesKey(data, Key.pageUp) ? -textLimit : matchesKey(data, Key.pageDown) ? textLimit : 0;
  if (mode === "edit") {
    // Ctrl+J reaches the terminal as a line feed, which also reads as Enter, so it is matched first.
    if (isEnterKey(data) && !matchesKey(data, Key.ctrl("j"))) { send(draft, dialog.drafts, ctx); return dialog; }
    const input = page ? moveCursorRows(draft.input, page, textWidth - 1) : editMultilineInput(data, draft.input, textWidth - 1);
    if (!input) return dialog;
    if (input.value !== draft.input.value) draft.error = undefined;
    draft.input = input;
    return dialog;
  }
  if (isEnterKey(data)) {
    const fork = attemptFork(draft, ctx);
    if (!fork) return dialog;
    ctx.revealSession?.(fork.id);
    return undefined;
  }
  if (matchesKey(data, Key.ctrl("y")) && canCopy(ctx)) {
    ctx.actions.copy!(draft.input.value);
    return { ...dialog, copied: true };
  }
  const delta = page || (matchesKey(data, Key.up) ? -1 : matchesKey(data, Key.down) ? 1 : 0);
  return delta ? { ...dialog, offset: clampScroll(dialog.offset, delta, textRows(draft.input.value, textWidth).length, textLimit) } : dialog;
}

/** The clipboard action works on macOS only and says nothing elsewhere. */
function canCopy(ctx: Context): boolean {
  return process.platform === "darwin" && Boolean(ctx.actions.copy);
}

function textRefusal(text: string): string | undefined {
  if (!text.trim()) return "Message is required";
  if (Buffer.byteLength(text) > 64 * 1024) return "Message is over 64 KiB";
  if (/^\s*\//u.test(text)) return "Commands cannot be sent here; remove the leading /";
  if (/<skill(?:\s|>)/iu.test(text)) return "Skill blocks cannot be sent here";
  return validForkText(text) ? undefined : "Message has characters that cannot be sent";
}

/** One submission per deliberate Enter. The result belongs to this draft whether or not the editor is still open. */
function send(draft: MessageForkDraft, drafts: Map<string, MessageForkDraft>, ctx: Context): void {
  const text = draft.input.value;
  const fork = ctx.actions.forkFromMessage;
  draft.error = textRefusal(text) ?? (fork ? undefined : "Fork from message is unavailable");
  if (draft.error || !fork) return;
  const submissionId = randomUUID();
  const input: HistoricalForkInput = { source: draft.target, selection: draft.selection, submissionId, text };
  draft.attempt = { submissionId, status: "pending" };
  void fork(input)
    .then((result) => settle(draft, drafts, submissionId, result, ctx))
    .finally(() => ctx.actions.requestRender?.());
}

function settle(draft: MessageForkDraft, drafts: Map<string, MessageForkDraft>, submissionId: string, result: MessageForkResult, ctx: Context): void {
  if (draft.attempt?.submissionId !== submissionId) return;
  const { managedId } = draft.target;
  const current = ctx.dialog();
  const shown = current?.kind === "messageFork" && current.draft === draft;
  if (result.status === "accepted") {
    if (drafts.get(managedId) === draft) drafts.delete(managedId);
    if (shown) ctx.close();
    const fork = submittedFork(draft, { submissionId, forkId: result.forkId }, ctx);
    if (shown && fork && ctx.controller.selected()?.id === managedId) ctx.revealSession?.(fork.id);
    else ctx.flashMessage(fork ? `Sent in new session ${glyphs.right} ${fork.title}` : "Sent in new session");
    return;
  }
  if (result.status === "refused") {
    draft.attempt = undefined;
    draft.changed = result.reason === SESSION_CHANGED || PROMPT_CHANGED.test(result.reason);
    draft.error = `Could not send: ${plainTerminalText(result.reason)}`;
  } else draft.attempt = { submissionId, status: result.status, forkId: result.forkId, reason: result.reason };
  if (!shown) {
    const outcome = result.status === "refused" ? "Edit refused" : result.status === "saved-not-sent" ? "Not sent" : "Check this fork before resending";
    ctx.setMessage(`${outcome} ${glyphs.pendingStep} ${sourceRow(ctx, managedId)?.title ?? "original session"} ${glyphs.pendingStep} : Fork from message`);
  }
}

const WARNING = "Later messages left out. Both sessions can change the same files.";
const BUSY_WARNING = "Later messages left out. Original still working. Both can change the same files.";
const SHORT_WARNING = "Later omitted; files shared.";

function editorLayout(draft: MessageForkDraft, mode: EditorMode, width: number, ctx: Context, copied = false) {
  const inner = dialogInner(width);
  const status = sourceRow(ctx, draft.target.managedId)?.status;
  const busy = status === "running" || status === "starting";
  const fork = attemptFork(draft, ctx);
  const sendable = mode === "edit" || mode === "pending";
  // The engine words a changed session for the web page; the status already says what matters here.
  const reason = draft.attempt?.reason && draft.attempt.reason !== SESSION_CHANGED ? ` ${plainTerminalText(draft.attempt.reason)}` : "";
  let note = mode === "edit" ? draft.error ?? ""
    : mode === "pending" ? `Sending${glyphs.ellipsis} Closing this does not stop it.`
    : mode === "stale" ? "Cannot send: the original stopped or changed."
    : mode === "saved-not-sent" ? `Not sent. The session is saved without this edit.${reason}`
    : fork ? "Not confirmed. Check this fork before resending."
    : `Not confirmed. No matching session found; check before resending.${reason}`;
  if (copied) note = `Copied. ${note}`;
  const wrap = (text: string) => wrapWords(text, inner, inner);
  // Both variants reserve their rows, so an original that starts or stops working never moves the keys.
  const warnings = sendable ? [wrap(WARNING), wrap(BUSY_WARNING)] : [[]];
  const warningRows = Math.max(...warnings.map((lines) => lines.length));
  let warning = sendable ? warnings[busy ? 1 : 0]! : [];
  warning = [...warning, ...blank(warningRows - warning.length)];
  let footer = footerRows(mode === "edit" ? ["Enter Send in new session", "Ctrl+J New line", "Ctrl+X Discard", "Esc Close"]
    : mode === "pending" ? ["Esc Close"]
    : [...(fork ? ["Enter Go to fork"] : []), `${glyphs.up}${glyphs.down} Scroll`, ...(canCopy(ctx) ? ["Ctrl+Y Copy"] : []), "Ctrl+X Discard", "Esc Close"], inner);
  const budget = (ctx.viewport.height ?? 24) - 4;
  // The source line, two text rows, the notice and the keys always fit; short windows shorten the words instead.
  if (1 + 2 + warning.length + Math.max(1, sendable ? 1 : wrap(note).length) + footer.length > budget) {
    if (sendable) warning = [SHORT_WARNING];
    footer = footerRows(mode === "edit" ? ["Enter Send", "Esc Close"] : fork ? ["Enter Go to fork", "Esc Close"] : ["Esc Close"], inner);
    if (!note && busy) note = "Original still working.";
  }
  const total = Math.min(budget, 1 + TEXT_ROWS + warning.length + 1 + footer.length);
  const free = total - 1 - warning.length - footer.length;
  const notice = wrap(note).slice(0, Math.max(1, free - 2));
  return { inner, textWidth: inner - 2, textLimit: Math.max(2, free - Math.max(1, notice.length)), warning, notice, footer };
}

function renderEditor(dialog: MessageForkDialog, draft: MessageForkDraft, width: number, ctx: Context, hits?: DialogHit[]): string[] {
  const mode = editorMode(draft, ctx);
  const { inner, textWidth, textLimit, warning, notice, footer } = editorLayout(draft, mode, width, ctx, dialog.copied);
  let text: string[];
  if (mode === "edit") {
    const rows = renderCursorRows(draft.input, textWidth, textLimit);
    text = [...rows, ...blank(textLimit - rows.length)].map((line, index) => `${index ? " " : tone(ctx, "accent", glyphs.focus)} ${line}`);
  } else {
    const rows = textRows(draft.input.value, textWidth);
    const offset = clampScroll(dialog.offset, 0, rows.length, textLimit);
    text = rows.slice(offset, offset + textLimit).map((row) => `  ${row.text}`);
    text.push(...blank(textLimit - text.length));
  }
  const failed = mode === "edit" ? draft.error !== undefined : mode !== "pending";
  return frame("Edit in new session", [
    `Replacing "${truncate(plainTerminalText(draft.original), inner - 12)}"`,
    ...text, ...warning,
    ...notice.map((line) => failed ? tone(ctx, "error", line) : line), ...blank(1 - notice.length),
  ], footer, width, ctx, hits);
}

// Frame shared with the fork list

export function dialogInner(width: number): number {
  return Math.max(20, Math.min(width - 2, 86));
}

export function blank(count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, () => "");
}

export function tone(ctx: Pick<Context, "theme">, token: "accent" | "error" | "muted", text: string): string {
  return ctx.theme ? styleToken(ctx.theme, token, text) : text;
}

/** Whole key hints, wrapped between hints. */
export function footerRows(items: string[], width: number): string[] {
  const rows: string[] = [];
  for (const item of items) {
    const joined = rows.length ? `${rows.at(-1)} ${glyphs.pendingStep} ${item}` : item;
    if (rows.length && visibleWidth(joined) <= width) rows[rows.length - 1] = joined;
    else rows.push(item);
  }
  return rows;
}

export function frame(title: string, body: string[], footer: string[], width: number, ctx: Pick<Context, "theme">, hits?: DialogHit[]): string[] {
  const inner = dialogInner(width);
  // The top border, title and rule come before the body.
  footer.forEach((line, index) => hits?.push(...footerHits(3 + body.length + index, line, DIALOG_CONTENT_X, inner)));
  return renderDialog(title, [...body.map((line) => pad(line, inner)), ...footer.map((line) => tone(ctx, "muted", line))], width, ctx.theme);
}
