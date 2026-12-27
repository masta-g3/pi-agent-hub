import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { inStepLabel, type RunTicketView, type RunView } from "../core/run-view.js";
import { createSessionTreeIndex } from "../core/session-tree.js";
import { plainTerminalText } from "../core/terminal-text.js";
import { ConversationReader } from "./conversation.js";
import type { DialogContext } from "./dialog.js";
import { ENTER, type DialogHit } from "./dialog-mouse.js";
import { glyphs } from "./glyphs.js";
import { pad, truncateValue, windowStart, wrapWords } from "./layout.js";
import { blank, dialogInner, footerRows, frame, tone } from "./message-fork-dialog.js";
import { orchestratorRun } from "./render-model.js";
import { isEnterKey } from "./text-input.js";

type Group = "queued" | "done";
type Row = { key: string; ticket: RunTicketView } | { key: Group; count: number; expanded: boolean };
type RunnerRead = { sessionId: string; reader: ConversationReader; notice?: string };
export interface TicketMapDialog {
  kind: "ticketMap";
  sourceId: string;
  sourceTitle: string;
  piSessionId?: string;
  selected: string;
  queued?: boolean;
  done?: boolean;
  read?: RunnerRead;
}

function currentRun(dialog: TicketMapDialog, ctx: DialogContext): RunView | undefined {
  const { sessions } = ctx.controller.snapshot();
  const source = sessions.find(session => session.id === dialog.sourceId);
  if (source && source.piSessionId === dialog.piSessionId) return orchestratorRun(source, createSessionTreeIndex(sessions), ctx.now(), ctx.actions.stallMinutes);
}

function rowsOf(run: RunView, dialog: TicketMapDialog): Row[] {
  const tickets = run.tickets.map(ticket => ({ key: `ticket:${ticket.id}`, ticket }));
  const rows: Row[] = tickets.filter(({ ticket }) => ticket.kind !== "done" && ticket.kind !== "queued");
  for (const key of ["queued", "done"] as const) {
    const group = tickets.filter(({ ticket }) => ticket.kind === key);
    if (!group.length) continue;
    // Keep the selected ticket visible even when a refresh commits it.
    const expanded = dialog[key] || group.some(row => row.key === dialog.selected);
    rows.push({ key, count: group.length, expanded });
    if (expanded) rows.push(...group);
  }
  return rows;
}

export function openTicketMap(ctx: DialogContext, sourceId: string): TicketMapDialog | undefined {
  const source = ctx.controller.snapshot().sessions.find(session => session.id === sourceId);
  if (!source) return;
  const dialog: TicketMapDialog = { kind: "ticketMap", sourceId, sourceTitle: plainTerminalText(source.title), piSessionId: source.piSessionId, selected: "" };
  const run = currentRun(dialog, ctx);
  if (!run?.total) return;
  const first = run.summary.issues[0] ?? run.summary.slowIds[0];
  dialog.selected = first ? `ticket:${first}` : rowsOf(run, dialog)[0]!.key;
  return dialog;
}

function runnerId(ticket: RunTicketView | undefined, ctx: DialogContext): string | undefined {
  if (ctx.actions.helper && ctx.actions.loadConversation && ticket?.runner?.status !== "stopped") return ticket?.runner?.sessionId;
}

/** One newest-page read through the helper's own bridge. Never change the fleet's selection or write target. */
async function readRunner(dialog: TicketMapDialog, read: RunnerRead, ctx: DialogContext): Promise<void> {
  try {
    const identity = await ctx.actions.helper!.identify(read.sessionId);
    const ticket = currentRun(dialog, ctx)?.tickets.find(ticket => `ticket:${ticket.id}` === dialog.selected);
    if (ctx.dialog() !== dialog) return;
    if (runnerId(ticket, ctx) !== read.sessionId) { read.notice = "Runner changed"; return; }
    const page = await ctx.actions.loadConversation!({ managedId: read.sessionId, ...identity });
    if ("items" in page) read.reader.accept(page);
    read.notice = read.reader.items.length ? undefined : "No messages";
  } catch {
    read.notice = "Runner conversation unavailable";
  }
  if (ctx.dialog() === dialog) ctx.actions.requestRender?.();
}

export function handleTicketMapInput(dialog: TicketMapDialog, data: string, ctx: DialogContext): TicketMapDialog | undefined {
  if (matchesKey(data, Key.escape)) return dialog.read ? { ...dialog, read: undefined } : undefined;
  const step = data === "j" || matchesKey(data, Key.down) ? 1 : data === "k" || matchesKey(data, Key.up) ? -1 : 0;
  if (dialog.read) {
    const { reader } = dialog.read;
    if (matchesKey(data, Key.pageUp)) reader.scroll(-reader.pageSize);
    else if (matchesKey(data, Key.pageDown)) reader.scroll(reader.pageSize);
    else if (step) reader.scroll(step);
    return dialog;
  }
  const run = currentRun(dialog, ctx);
  if (!run) return dialog;
  const rows = rowsOf(run, dialog);
  const index = rows.findIndex(row => row.key === dialog.selected);
  const row = rows[index];
  if (step && rows.length) return { ...dialog, selected: rows[Math.max(0, Math.min(rows.length - 1, index + step))]!.key };
  if (data === "n" && run.summary.issues.length) {
    const problems = run.summary.issues.map(id => `ticket:${id}`);
    const next = rows.slice(index + 1).find(row => problems.includes(row.key));
    return { ...dialog, selected: next?.key ?? problems[0]! };
  }
  if (!row) return dialog;
  if ("count" in row) {
    if (isEnterKey(data) || data === " ") return { ...dialog, [row.key]: !row.expanded };
  } else if (data === "c") {
    const sessionId = runnerId(row.ticket, ctx);
    if (sessionId) {
      const read = { sessionId, reader: new ConversationReader(), notice: `Reading${glyphs.ellipsis}` };
      const opened = { ...dialog, read };
      void readRunner(opened, read, ctx);
      return opened;
    }
  }
  return dialog;
}

function state(ticket: RunTicketView): string {
  return ticket.kind === "failed" ? "Failed" : ticket.kind === "parked" ? "Parked" : ticket.kind === "queued" ? "Queued" : ticket.kind === "done" ? "Done"
    : ticket.blocker ? "Blocked" : ticket.stalled ? "Slow" : "Active";
}

function elapsed(ticket: RunTicketView): string {
  return ticket.inStepMs === undefined ? "" : inStepLabel(ticket.inStepMs);
}

export function renderTicketMap(dialog: TicketMapDialog, width: number, ctx: DialogContext, hits?: DialogHit[]): string[] {
  const inner = dialogInner(width);
  const height = ctx.viewport.height ?? 24;
  const run = currentRun(dialog, ctx);
  if (!run?.total) return frame("Ticket map", ["Run no longer available"], ["Esc Back"], width, ctx, hits);
  const rows = rowsOf(run, dialog);
  const index = rows.findIndex(row => row.key === dialog.selected);
  const row = rows[index];
  const ticket = row && "ticket" in row ? row.ticket : undefined;
  if (dialog.read) {
    const { reader, notice, sessionId } = dialog.read;
    const message = runnerId(ticket, ctx) !== sessionId ? "Runner changed" : notice;
    const body = message ? [message] : reader.render(inner, height - 5, ctx.theme);
    return frame(`Runner ${ticket?.short ?? ""} (read only)`, body, ["j/k Scroll   Esc Back"], width, ctx, hits);
  }
  const keys = ["j/k Move", ...(run.summary.issues.length ? ["n Next problem"] : []), "Enter Group", "Esc Back"];
  const footer = footerRows(runnerId(ticket, ctx) ? [...keys, "c Runner"] : keys, inner);
  // Make room for the runner key without shifting the other controls on selection.
  const footerHeight = run.tickets.some(t => runnerId(t, ctx)) ? footerRows([...keys, "c Runner"], inner).length : footer.length;
  const available = height - 4 - footerHeight;
  const details = Math.min(4, Math.max(0, available - 2));
  const capacity = Math.min(run.total + 2, Math.max(1, available - details - 1));
  const start = windowStart(rows.length, Math.max(0, index), capacity);
  const idWidth = Math.min(Math.floor(inner / 4), Math.max(2, ...run.tickets.map(ticket => visibleWidth(ticket.short))));
  const steps = run.stepOrder.join(" ");
  // An unknown or repeated code has no unambiguous column. Use plain steps for the entire map.
  const codes = new Set(run.stepOrder);
  const grid = codes.size === run.stepOrder.length && visibleWidth(steps) + idWidth + 27 <= inner
    && run.tickets.some(t => t.step) && run.tickets.every(t => !t.step || codes.has(t.step));
  const stepWidth = grid ? Math.max(2, visibleWidth(steps)) : Math.min(10, Math.max(4, ...run.tickets.map(ticket => visibleWidth(ticket.step ?? ""))));
  const line = (id: string, step: string, status: string, time: string, title = "") => {
    const lead = `${pad(truncateValue(id, idWidth, "start"), idWidth)}  ${pad(step, stepWidth)}  ${pad(status, 7)} ${pad(time, 4)}`;
    return visibleWidth(lead) + 8 <= inner ? `${lead}  ${plainTerminalText(title)}` : lead;
  };
  const header = tone(ctx, "muted", `  ${line("ID", grid ? steps : "Step", "State", "Time", "Ticket")}`);
  const list = rows.slice(start, start + capacity).map((item, offset) => {
    const selected = item.key === dialog.selected;
    hits?.push({ id: item.key, row: 4 + offset, confirm: ENTER, select: now => {
      const current = now.dialog();
      return current?.kind === "ticketMap" && !current.read ? { ...current, selected: item.key } : current;
    } });
    let value: string;
    if ("ticket" in item) {
      const t = item.ticket;
      const at = t.step ? run.stepOrder.indexOf(t.step) : -1;
      const step = grid && at >= 0 ? run.stepOrder.map((short, i) => (i === at ? glyphs.activeStep : " ").padEnd(visibleWidth(short))).join(" ") : t.step ?? "";
      value = line(t.short, step, state(t), elapsed(t), t.title);
    } else value = `${item.expanded ? glyphs.expanded : glyphs.collapsed} ${item.key === "queued" ? "Queued" : "Committed"} (${item.count})`;
    return selected ? tone(ctx, "accent", `${glyphs.focus} ${value}`) : `  ${value}`;
  });
  const facts = !row ? ["Ticket no longer available"] : !ticket ? [] : [
    [ticket.id, state(ticket), ticket.step, elapsed(ticket)].filter(Boolean).join("  "),
    ticket.blocker && `Blocked: ${ticket.blocker}`, ticket.commit && `Commit: ${ticket.commit}`,
    ticket.runner && `Runner ${ticket.runner.status}${ticket.runner.doing ? `: ${ticket.runner.doing}` : ""}`, ticket.title,
  ].filter((value): value is string => Boolean(value)).map(plainTerminalText);
  const body = [header, ...list, ...blank(capacity - list.length)];
  if (facts.length < details && ticket?.blocker) facts.splice(1, 1, ...wrapWords(facts[1]!, inner, inner).slice(0, details - facts.length + 1));
  body.push(...facts.slice(0, details), ...blank(details - facts.length));
  const heading = `Ticket map  ${run.done}/${run.total} committed`;
  const title = inner - visibleWidth(heading) >= 12 ? `${heading}  ${glyphs.pendingStep}  ${dialog.sourceTitle}` : heading;
  return frame(title, body, [...footer, ...blank(footerHeight - footer.length)], width, ctx, hits);
}
