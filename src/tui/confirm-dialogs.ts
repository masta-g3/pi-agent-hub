import { glyphs } from "./glyphs.js";
import { Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { sessionCascadeIds } from "../core/session-tree.js";
import { isWorktreeSession, primaryWorktree } from "../core/worktree.js";
import type { ManagedSession, SessionClosure } from "../core/types.js";
import { effectiveSnooze, outstandingAttention } from "../core/unread.js";
import { restartAllTargets } from "../core/session-bucket.js";
import { SNOOZE_PRESETS, snoozeUntil, wakeTime } from "../core/snooze.js";
import { errorMessage } from "../core/atomic-json.js";
import { isPromise, type ConfirmDialogContext } from "./dialog.js";
import { renderDialog } from "./layout.js";
import { stripAnsi, styleToken, type SessionsTheme } from "./theme.js";
import { DIALOG_CONTENT_X, footerHits, type DialogHit } from "./dialog-mouse.js";

interface BoundedConfirmation {
  scroll: number;
  contentKey?: string;
  readThrough?: number;
}

export interface ConfirmationReview {
  targetId: string;
  targetKey: string;
  contentKey: string;
  start: number;
  end: number;
  total: number;
  pageSize: number;
  actionable: boolean;
}

export interface ConfirmationRender {
  lines: string[];
  review: ConfirmationReview;
}

export interface ConfirmDialog extends BoundedConfirmation {
  kind: "confirm";
  purpose: "delete" | "finish";
  targetId: string;
  busy: false | "session" | "subagents" | "worktree" | "finish";
  openedAt: number;
}

/** Confirm keys that arrive faster than this after opening are typing, not a decision. */
export const CONFIRM_ARM_MS = 500;

/** Binds the chooser to the parent row and Pi conversation captured when A was pressed. */
export interface ArchiveDialog {
  kind: "archive";
  targetId: string;
  piSessionId?: string;
}

/** Binds Later to the exact parent, conversation, request and snooze revision listed when it opened. */
export interface LaterDialog {
  kind: "later";
  targetId: string;
  piSessionId: string;
  requestId: string;
  revision?: string;
}

export interface RestartDialog extends BoundedConfirmation {
  targetId: string;
}

export type RestartDialogResult = RestartDialog | "cancel" | "restart" | "new" | "all";

function confirmationState(): BoundedConfirmation {
  return { scroll: 0 };
}

export function createRestartDialog(targetId: string): RestartDialog {
  return { targetId, ...confirmationState() };
}

export function openArchiveDialog(ctx: ConfirmDialogContext, targetId: string): ArchiveDialog | undefined {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === targetId);
  if (!archiveTargetAvailable(target, undefined)) {
    ctx.setMessage("target changed; archive cancelled");
    return undefined;
  }
  return { kind: "archive", targetId, ...(target!.piSessionId ? { piSessionId: target!.piSessionId } : {}) };
}

/** Consumes every key while open so chooser letters never reach Delete, Mark read, or close-pin. */
export function handleArchiveInput(dialog: ArchiveDialog, data: string, ctx: ConfirmDialogContext): ArchiveDialog | undefined {
  if (matchesKey(data, Key.escape)) { ctx.setMessage(undefined); return undefined; }
  if (data !== "d" && data !== "x" && data !== "a") return dialog;
  const closure: SessionClosure | undefined = data === "d" ? "done" : data === "x" ? "abandoned" : undefined;
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  if (!archiveTargetAvailable(target, dialog.piSessionId)) {
    ctx.setMessage("target changed; archive cancelled");
    return undefined;
  }
  if (!closure && target!.bucket === "archived") {
    ctx.setMessage("session is already Archived");
    return undefined;
  }
  const expected = { piSessionId: dialog.piSessionId };
  const done = closure === "done" ? `Archived ${glyphs.pendingStep} Done` : closure === "abandoned" ? `Archived ${glyphs.pendingStep} Abandoned` : "Archived";
  ctx.runAction(
    () => ctx.actions.archiveSession
      ? ctx.actions.archiveSession(target!.id, closure, expected)
      : closure ? ctx.controller.closeSession(target!.id, closure, expected) : ctx.controller.moveSessionToBucket(target!.id, "archived", undefined, expected),
    "archiving session...",
    (result) => ctx.recordUndo("lifecycle", target!.id, `${done} ${glyphs.right} ${target!.title}`, result),
  );
  return undefined;
}

export function renderArchiveDialog(dialog: ArchiveDialog, width: number, ctx: ConfirmDialogContext, hits?: DialogHit[]): string[] {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  const choice = (key: string, label: string, detail: string, token: "success" | "muted" | "text") => {
    const text = `${key}  ${label.padEnd(14)}${detail}`;
    return ctx.theme ? styleToken(ctx.theme, token, text) : text;
  };
  const innerWidth = Math.max(20, Math.min(width - 2, 86));
  const rows = [
    target ? target.title : "target unavailable",
    "",
    choice("d", "Done", "Finished what I needed", "success"),
    choice("x", "Abandoned", "Decided not to continue", "muted"),
    choice("a", "Archive only", target?.bucket === "archived" ? "Already archived" : "No outcome recorded", "text"),
    "",
    ...wrapTextWithAnsi("Moves to Archived. Keeps workflow and conversation.", innerWidth),
    ...wrapTextWithAnsi("Ends failed and stopped subagents; Pi and running ones keep going. U reopens.", innerWidth),
    hintLine("Esc Cancel", ctx.theme),
  ];
  if (hits) {
    // renderDialog adds the top border, title and rule above the rows.
    ["d", "x", "a"].forEach((key, index) => hits.push({ id: `archive:${key}`, row: 5 + index, key }));
    hits.push(...footerHits(2 + rows.length, rows.at(-1)!, DIALOG_CONTENT_X, innerWidth));
  }
  return renderDialog("Archive session", rows, width, ctx.theme);
}

const LATER_KEYS = ["1", "2", "3"] as const;

/** `expected` is the command's binding: the request and snooze the palette or card listed. */
export function openLaterDialog(ctx: ConfirmDialogContext, targetId: string, expected: { piSessionId: string; requestId: string; revision?: string }): LaterDialog | undefined {
  const target = ctx.controller.snapshot().sessions.find((session) => session.id === targetId);
  if (!target || !laterTargetCurrent(target, expected)) {
    ctx.setMessage("Request changed; Later cancelled");
    return undefined;
  }
  return { kind: "later", targetId, ...expected };
}

const laterTargetCurrent = (target: Parameters<typeof effectiveSnooze>[0], expected: { piSessionId: string; requestId: string; revision?: string }) =>
  target.kind !== "subagent" && target.piSessionId === expected.piSessionId && outstandingAttention(target)?.requestId === expected.requestId
    && effectiveSnooze(target)?.revision === expected.revision;

/** Consumes every key while open. The deadline is computed when a choice is made, never when the chooser opened. */
export function handleLaterInput(dialog: LaterDialog, data: string, ctx: ConfirmDialogContext): LaterDialog | undefined {
  if (matchesKey(data, Key.escape)) { ctx.setMessage(undefined); return undefined; }
  const index = LATER_KEYS.indexOf(data as typeof LATER_KEYS[number]);
  if (index < 0) return dialog;
  const target = ctx.controller.snapshot().sessions.find((session) => session.id === dialog.targetId);
  const expected = { piSessionId: dialog.piSessionId, requestId: dialog.requestId, ...(dialog.revision ? { revision: dialog.revision } : {}) };
  if (!target || !laterTargetCurrent(target, expected)) {
    ctx.setMessage("Request changed; Later cancelled");
    return undefined;
  }
  const now = ctx.now();
  const until = snoozeUntil(SNOOZE_PRESETS[index]!.id, now);
  ctx.runAction(
    () => ctx.actions.snoozeRequest ? ctx.actions.snoozeRequest(target.id, until, expected) : ctx.controller.snoozeRequest(target.id, until, expected, now),
    "deferring request...",
    () => ctx.flashMessage(`Later ${wakeTime(until, now)} ${glyphs.right} ${target.title}`),
  );
  return undefined;
}

export function renderLaterDialog(dialog: LaterDialog, width: number, ctx: ConfirmDialogContext, hits?: DialogHit[]): string[] {
  const target = ctx.controller.snapshot().sessions.find((session) => session.id === dialog.targetId);
  const now = ctx.now();
  const innerWidth = Math.max(20, Math.min(width - 2, 86));
  const choice = (key: string, label: string, detail: string) => `${key}  ${label.padEnd(18)}${ctx.theme ? styleToken(ctx.theme, "muted", detail) : detail}`;
  const rows = [
    target ? target.title : "target unavailable",
    "",
    ...SNOOZE_PRESETS.map((preset, index) => choice(LATER_KEYS[index]!, preset.label, wakeTime(snoozeUntil(preset.id, now), now))),
    "",
    ...wrapTextWithAnsi("Hides this request until then; it stays unread. A new request shows at once.", innerWidth),
    hintLine("Esc Cancel", ctx.theme),
  ];
  if (hits) {
    LATER_KEYS.forEach((key, index) => hits.push({ id: `later:${key}`, row: 5 + index, key }));
    hits.push(...footerHits(2 + rows.length, rows.at(-1)!, DIALOG_CONTENT_X, innerWidth));
  }
  return renderDialog("Later", rows, width, ctx.theme);
}

function archiveTargetAvailable(target: ManagedSession | undefined, piSessionId: string | undefined): boolean {
  return Boolean(target && target.kind !== "subagent" && target.closure === undefined
    && (piSessionId === undefined || target.piSessionId === piSessionId));
}

export function openDeleteDialog(ctx: ConfirmDialogContext): ConfirmDialog | undefined {
  const selected = ctx.controller.selected();
  if (!selected) return undefined;
  return { kind: "confirm", purpose: "delete", targetId: selected.id, busy: false, openedAt: ctx.now(), ...confirmationState() };
}

export function openFinishDialog(ctx: ConfirmDialogContext): ConfirmDialog | undefined {
  const selected = ctx.controller.selected();
  if (!selected) return undefined;
  if (selected.kind === "subagent") {
    ctx.setMessage("subagent rows cannot be finished");
    return undefined;
  }
  if (!isWorktreeSession(selected) || selected.worktreeOwnedByHub !== true) {
    ctx.setMessage("selected session is not a worktree");
    return undefined;
  }
  if (!ctx.actions.finishWorktree) {
    ctx.setMessage("finish worktree unavailable");
    return undefined;
  }
  return { kind: "confirm", purpose: "finish", targetId: selected.id, busy: false, openedAt: ctx.now(), ...confirmationState() };
}

export function handleConfirmInput(dialog: ConfirmDialog, data: string, ctx: ConfirmDialogContext, review: ConfirmationReview | undefined): ConfirmDialog | undefined {
  if (dialog.busy) return dialog;
  if (matchesKey(data, Key.escape)) { ctx.setMessage(undefined); return undefined; }
  const paging = matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown);
  // Stray typing must disarm the dialog: any other key, or a choice pressed too soon, cancels it.
  const choice = confirmChoices(dialog, ctx).includes(data);
  if (!paging && (!choice || ctx.now() - dialog.openedAt < CONFIRM_ARM_MS)) {
    ctx.setMessage(`${dialog.purpose === "delete" ? "delete" : "finish"} cancelled${choice ? ` ${glyphs.dash} pause before confirming` : ""}`);
    return undefined;
  }
  if (!review || review.targetId !== dialog.targetId) return dialog;
  const seen = readConfirmation(dialog, review);
  if (matchesKey(data, Key.pageUp)) return scrollConfirmation(seen, -review.pageSize);
  if (matchesKey(data, Key.pageDown)) return scrollConfirmation(seen, review.pageSize);
  if (!review.actionable || (seen.readThrough ?? 0) < review.total) return seen;
  if (dialog.purpose === "delete") return handleDeleteInput(seen, data, ctx, review.targetKey);
  return handleFinishInput(seen, data, ctx, review.targetKey);
}

export function handleRestartDialogInput(dialog: RestartDialog, data: string, ctx: ConfirmDialogContext, review: ConfirmationReview | undefined): RestartDialogResult {
  if (matchesKey(data, Key.escape)) return "cancel";
  if (!review || review.targetId !== dialog.targetId) return dialog;
  const seen = readConfirmation(dialog, review);
  if (matchesKey(data, Key.pageUp)) return scrollConfirmation(seen, -review.pageSize);
  if (matchesKey(data, Key.pageDown)) return scrollConfirmation(seen, review.pageSize);
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  if (!review.actionable || (seen.readThrough ?? 0) < review.total || !target || target.kind === "subagent"
    || review.targetKey !== targetReviewKey(target, [])) return seen;
  if (data === "r" || data === "R") return "restart";
  if (data === "n" || data === "N") return "new";
  if (data === "a") return "all";
  return seen;
}

function confirmChoices(dialog: ConfirmDialog, ctx: ConfirmDialogContext): string[] {
  if (dialog.purpose === "finish") return ["w"];
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  const worktree = Boolean(target && isWorktreeSession(target) && target.worktreeOwnedByHub === true);
  const subagents = target?.kind !== "subagent" && subagentTargets(dialog.targetId, ctx).length > 0;
  return ["d", ...(subagents ? ["s"] : []), ...(worktree ? ["D", "w"] : [])];
}

function readConfirmation<T extends BoundedConfirmation>(dialog: T, review: ConfirmationReview): T {
  const readThrough = dialog.contentKey === review.contentKey ? dialog.readThrough ?? 0 : 0;
  return { ...dialog, scroll: review.start, contentKey: review.contentKey,
    readThrough: review.start <= readThrough ? Math.max(readThrough, review.end) : readThrough };
}

/** Delete and Finish expose only the Esc tap; their destructive choices stay keyboard-only. */
export function renderConfirmDialog(dialog: ConfirmDialog, width: number, height: number | undefined, ctx: ConfirmDialogContext, hits?: DialogHit[]): ConfirmationRender {
  const rendered = dialog.purpose === "delete" ? renderDeleteDialog(dialog, width, height, ctx) : renderFinishDialog(dialog, width, height, ctx);
  hits?.push(...confirmationHits(rendered, []).filter((hit) => hit.id === "key:\u001b"));
  return rendered;
}

const isWorking = (session: ManagedSession) => session.status === "running" || session.status === "starting";

export function renderRestartDialog(dialog: RestartDialog, width: number, height: number | undefined, ctx: ConfirmDialogContext, hits?: DialogHit[]): ConfirmationRender {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  // The registry's status can trail the live one.
  const live = ctx.controller.snapshot().sessions.find((session) => session.id === dialog.targetId);
  const working = restartAllTargets(ctx.controller.snapshot().sessions).filter(isWorking);
  const body = [
    target ? `target  ${target.title}` : "target  unavailable",
    ...(live && isWorking(live) ? ["Working now: r and n stop its turn."] : []),
    "r resumes this session; n starts a new conversation.",
    `a restarts every Active session${working.length ? ` (${working.length} working)` : ""}.`,
  ];
  const controls = [
    confirmLine("warning", "r Restart selected", ctx.theme),
    confirmLine("warning", "n New conversation", ctx.theme),
    confirmLine("warning", "a Restart active", ctx.theme),
    hintLine(`Esc Cancel ${glyphs.pendingStep} PgUp/PgDn Read`, ctx.theme),
  ];
  const rendered = renderBoundedConfirmation("Restart session", body, controls, dialog, width, height, ctx.theme, Boolean(target && target.kind !== "subagent"), dialog.targetId, targetReviewKey(target, []));
  hits?.push(...confirmationHits(rendered, ["r", "n", "a"]));
  return rendered;
}

/** Maps rendered `<primary glyph> <key> <label>` control rows and the closing `Esc Cancel` hint to taps. */
function confirmationHits(rendered: ConfirmationRender, keys: string[]): DialogHit[] {
  const marker = `${glyphs.primary} `;
  const hits: DialogHit[] = [];
  rendered.lines.forEach((line, row) => {
    // Drop the left border column before reading the row text.
    const text = stripAnsi(line).slice(1).trimEnd();
    const choice = text.startsWith(marker) && text[marker.length + 1] === " " ? text[marker.length]! : undefined;
    if (choice && keys.includes(choice)) hits.push({ id: `confirm:${choice}`, row, key: choice });
    else if (text.startsWith("  Esc Cancel")) hits.push(...footerHits(row, text, DIALOG_CONTENT_X, text.length));
  });
  return hits;
}

function scrollConfirmation<T extends BoundedConfirmation>(dialog: T, delta: number): T {
  return { ...dialog, scroll: Math.max(0, dialog.scroll + delta) };
}

function handleDeleteInput(dialog: ConfirmDialog, data: string, ctx: ConfirmDialogContext, reviewedTarget: string): ConfirmDialog | undefined {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  const subagents = subagentTargets(dialog.targetId, ctx);
  if (reviewedTarget !== targetReviewKey(target, subagents)) {
    ctx.setMessage("target changed; review the confirmation again");
    return { ...dialog, contentKey: undefined, readThrough: 0 };
  }
  const closeSubagents = data === "s";
  const finishWorktree = data === "w";
  const discardWorktree = data === "D";
  const deleteSession = data === "d";
  if (!closeSubagents && !finishWorktree && !discardWorktree && !deleteSession) return dialog;
  const worktree = Boolean(target && isWorktreeSession(target) && target.worktreeOwnedByHub === true);
  const eligible = target && (
    deleteSession ? Boolean(ctx.actions.deleteSession)
      : closeSubagents ? target.kind !== "subagent" && subagents.length > 0 && Boolean(ctx.actions.closeSubagents)
        : finishWorktree ? worktree && Boolean(ctx.actions.finishWorktree)
          : worktree && Boolean(ctx.actions.discardWorktree)
  );
  if (!eligible) {
    ctx.setMessage("target or operation is no longer available");
    return { ...dialog, contentKey: undefined, readThrough: 0 };
  }
  const action = closeSubagents ? ctx.actions.closeSubagents : finishWorktree ? ctx.actions.finishWorktree : discardWorktree ? ctx.actions.discardWorktree : ctx.actions.deleteSession;
  const successMessage = closeSubagents ? "subagents closed" : finishWorktree ? "worktree finished" : discardWorktree ? "worktree discarded" : "session deleted";
  const busy = closeSubagents ? "subagents" : finishWorktree ? "finish" : discardWorktree ? "worktree" : "session";
  const busyDialog: ConfirmDialog = { ...dialog, busy };
  return runConfirmAction(busyDialog, action, successMessage, ctx);
}

function handleFinishInput(dialog: ConfirmDialog, data: string, ctx: ConfirmDialogContext, reviewedTarget: string): ConfirmDialog | undefined {
  if (data !== "w") return dialog;
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  if (reviewedTarget !== targetReviewKey(target, subagentTargets(dialog.targetId, ctx)) || !target || target.kind === "subagent" || !isWorktreeSession(target) || target.worktreeOwnedByHub !== true || !ctx.actions.finishWorktree) {
    ctx.setMessage("target or operation is no longer available");
    return { ...dialog, contentKey: undefined, readThrough: 0 };
  }
  const busyDialog: ConfirmDialog = { ...dialog, busy: "finish" };
  return runConfirmAction(busyDialog, ctx.actions.finishWorktree, "worktree finished", ctx);
}

function runConfirmAction(dialog: ConfirmDialog, action: ((id: string) => void | Promise<void>) | undefined, successMessage: string, ctx: ConfirmDialogContext): ConfirmDialog | undefined {
  try {
    const result = action?.(dialog.targetId);
    if (isPromise(result)) {
      void result.then(() => {
        if (ctx.dialog() !== dialog) return;
        ctx.close();
        ctx.setMessage(successMessage);
      }).catch((error: unknown) => {
        if (ctx.dialog() !== dialog) return;
        ctx.setDialog({ ...dialog, busy: false });
        ctx.setMessage(errorMessage(error));
      });
      return dialog;
    }
    ctx.setMessage(successMessage);
    return undefined;
  } catch (error) {
    ctx.setMessage(errorMessage(error));
    return { ...dialog, busy: false };
  }
}

function renderDeleteDialog(dialog: ConfirmDialog, width: number, height: number | undefined, ctx: ConfirmDialogContext): ConfirmationRender {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  const subagents = subagentTargets(target?.id, ctx);
  const action = dialog.busy === "subagents" ? "closing subagents..." : dialog.busy === "finish" ? "finishing worktree..." : dialog.busy === "worktree" ? "discarding worktree..." : dialog.busy ? "deleting..." : "d Delete session";
  const worktree = Boolean(target && isWorktreeSession(target) && target.worktreeOwnedByHub === true);
  const choices = deleteChoices({ action, busy: Boolean(dialog.busy), subagentCount: subagents.length, targetIsSubagent: target?.kind === "subagent", worktree, canFinishWorktree: worktree && Boolean(ctx.actions.finishWorktree), theme: ctx.theme });
  const body = [
    target ? `target  ${target.title}` : "target  unavailable",
    worktree ? "Worktree session: choose whether to only forget it or discard and archive after verified cleanup." : "Removes this session from pi-agent-hub.",
    "Pi conversation files are kept.",
    ...(ctx.message() ? [`Error: ${ctx.message()}`] : []),
    ...(worktree ? [ctx.actions.finishWorktree ? "d keeps worktree and branch; D discards then archives; w merges then archives." : "d keeps worktree and branch; D discards then archives."] : []),
  ];
  return renderBoundedConfirmation("Delete session", body, [...choices.filter(Boolean), hintLine(`Esc Cancel ${glyphs.pendingStep} PgUp/PgDn Read`, ctx.theme)], dialog, width, height, ctx.theme, Boolean(target) && !dialog.busy, dialog.targetId, targetReviewKey(target, subagents));
}

function renderFinishDialog(dialog: ConfirmDialog, width: number, height: number | undefined, ctx: ConfirmDialogContext): ConfirmationRender {
  const target = ctx.controller.snapshot().registry.sessions.find((session) => session.id === dialog.targetId);
  const worktree = target ? primaryWorktree(target) : undefined;
  const branch = worktree?.branch ?? target?.worktreeBranch ?? "unknown";
  const base = worktree?.baseBranch ?? target?.worktreeBaseBranch ?? "unknown";
  const eligible = Boolean(target && target.kind !== "subagent" && isWorktreeSession(target) && target.worktreeOwnedByHub === true && ctx.actions.finishWorktree);
  const body = [
    target ? `target   ${target.title}` : "target   unavailable",
    `branch   ${branch}`,
    `merge    ${branch} ${glyphs.right} ${base}`,
    "cleanup  verify removal, report retained branch, archive parent record",
    ...(ctx.message() ? [`Error: ${ctx.message()}`] : []),
  ];
  const controls = [
    dialog.busy ? "finishing worktree..." : confirmLine("warning", "w Finish and merge", ctx.theme),
    hintLine(`Esc Cancel ${glyphs.pendingStep} PgUp/PgDn Read`, ctx.theme),
  ];
  return renderBoundedConfirmation("Finish worktree", body, controls, dialog, width, height, ctx.theme, eligible && !dialog.busy, dialog.targetId, targetReviewKey(target, subagentTargets(dialog.targetId, ctx)));
}

function renderBoundedConfirmation(title: string, bodyRows: string[], controls: string[], state: BoundedConfirmation, width: number, height: number | undefined, theme: SessionsTheme | undefined, eligible: boolean, targetId: string, targetKey: string): ConfirmationRender {
  const innerWidth = Math.max(1, Math.min(width - 2, 86));
  const body = bodyRows.flatMap((row) => row ? wrapTextWithAnsi(row, innerWidth) : [""]);
  const controlLines = controls.flatMap((row) => wrapTextWithAnsi(row, innerWidth));
  height ??= body.length + controlLines.length + 4;
  const contentKey = `${innerWidth}\n${title}\n${bodyRows.join("\n")}\n${controls.join("\n")}`;
  const available = Math.max(0, height - 4);
  const pageSize = Math.max(1, available - controlLines.length);
  const start = state.contentKey === contentKey ? Math.min(state.scroll, Math.max(0, body.length - pageSize)) : 0;
  const review: ConfirmationReview = { targetId, targetKey, contentKey, start, end: Math.min(body.length, start + pageSize), total: body.length, pageSize, actionable: eligible };
  if (height < 6 || available < controlLines.length + 1) {
    const rows = ["Resize to review this action safely.", hintLine("Esc Cancel", theme)];
    return { lines: height < 6 ? rows.slice(0, Math.max(0, height)) : renderDialog(title, rows, width, theme).slice(0, height), review: { ...review, actionable: false, end: start } };
  }
  const visibleBody = Array.from({ length: pageSize }, (_, index) => body[start + index] ?? "");
  return { lines: renderDialog(title, [...visibleBody, ...controlLines], width, theme), review };
}

function targetReviewKey(target: ManagedSession | undefined, subagents: ManagedSession[]): string {
  return JSON.stringify([target?.id, target?.title, target?.cwd, target?.kind, target?.worktreeOwnedByHub,
    target ? primaryWorktree(target) : undefined, target?.worktrees, subagents.map((session) => session.id).sort()]);
}

function subagentTargets(parentId: string | undefined, ctx: ConfirmDialogContext): ManagedSession[] {
  if (!parentId) return [];
  const sessions = ctx.controller.snapshot().registry.sessions;
  const target = sessions.find((session) => session.id === parentId);
  if (!target || target.kind === "subagent") return [];
  const ids = sessionCascadeIds(sessions, parentId);
  ids.delete(parentId);
  return sessions.filter((session) => ids.has(session.id));
}

function confirmLine(token: "warning" | "error", text: string, theme?: SessionsTheme): string {
  const line = `${glyphs.primary} ${text}`;
  return theme ? styleToken(theme, token, line) : line;
}

function hintLine(text: string, theme?: SessionsTheme): string {
  const line = `  ${text}`;
  return theme ? styleToken(theme, "muted", line) : line;
}

function deleteChoices(input: { action: string; busy: boolean; subagentCount: number; targetIsSubagent: boolean; worktree: boolean; canFinishWorktree: boolean; theme?: SessionsTheme }): string[] {
  if (input.busy) return [input.action];
  const choices = [];
  if (input.subagentCount && !input.targetIsSubagent) {
    choices.push(`This session has ${input.subagentCount} ${input.subagentCount === 1 ? "subagent" : "subagents"}.`, "", confirmLine("warning", "s Close subagents only", input.theme));
  }
  if (!input.worktree) {
    choices.push(confirmLine("error", input.subagentCount && !input.targetIsSubagent ? "d Delete session + subagents" : input.action, input.theme));
    return choices;
  }
  choices.push(
    confirmLine("warning", input.subagentCount && !input.targetIsSubagent ? "d Forget dashboard row + subagents only" : "d Forget dashboard row only", input.theme),
    "  keeps worktree and branch",
    confirmLine("error", "D Discard worktree and branch", input.theme),
    "  requires a clean worktree; does not merge",
    ...(input.canFinishWorktree ? [confirmLine("warning", `w Finish instead ${glyphs.dash} merge and remove`, input.theme)] : []),
  );
  return choices;
}
