import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { historicalForks } from "../core/registry.js";
import { wakeTime } from "../core/snooze.js";
import { plainTerminalText } from "../core/terminal-text.js";
import type { RuntimeSession } from "../core/types.js";
import { FORK_CHANGED } from "./dashboard-commands.js";
import type { DialogContext } from "./dialog.js";
import { ENTER, type DialogHit } from "./dialog-mouse.js";
import { glyphs } from "./glyphs.js";
import { pad, truncate, windowStart } from "./layout.js";
import { blank, dialogInner, footerRows, frame, tone } from "./message-fork-dialog.js";
import { isEnterKey } from "./text-input.js";

/** Bound to the exact original it was opened for. The list is read live, and a fork that is gone is never replaced by its neighbor. */
export interface ForkLinksDialog {
  kind: "forkLinks";
  sourceId: string;
  piSessionId?: string;
  selected?: string;
}

const LIST_ROWS = 10;
/** Below this the status glyph stands alone, so the title keeps its room. */
const STATUS_WORD_WIDTH = 50;

type Context = Omit<DialogContext, "actions">;

function listedForks(dialog: ForkLinksDialog, ctx: Context): RuntimeSession[] {
  const snapshot = ctx.controller.snapshot();
  const source = snapshot.sessions.find((session) => session.id === dialog.sourceId);
  return source && source.piSessionId === dialog.piSessionId ? historicalForks(snapshot, source.id) : [];
}

export function openForkLinksDialog(ctx: Context, sourceId: string): ForkLinksDialog {
  const piSessionId = ctx.controller.snapshot().sessions.find((session) => session.id === sourceId)?.piSessionId;
  const dialog: ForkLinksDialog = { kind: "forkLinks", sourceId, piSessionId };
  return { ...dialog, selected: listedForks(dialog, ctx)[0]?.id };
}

export function handleForkLinksInput(dialog: ForkLinksDialog, data: string, ctx: Context): ForkLinksDialog | undefined {
  if (matchesKey(data, Key.escape)) return undefined;
  const forks = listedForks(dialog, ctx);
  const index = forks.findIndex((fork) => fork.id === dialog.selected);
  if (isEnterKey(data)) {
    if (index < 0) ctx.setMessage(FORK_CHANGED);
    else ctx.revealSession?.(forks[index]!.id);
    return undefined;
  }
  const step = matchesKey(data, Key.up) ? -1 : matchesKey(data, Key.down) ? 1
    : matchesKey(data, Key.pageUp) ? -LIST_ROWS : matchesKey(data, Key.pageDown) ? LIST_ROWS : 0;
  if (!step || !forks.length) return dialog;
  return { ...dialog, selected: forks[index < 0 ? 0 : Math.max(0, Math.min(forks.length - 1, index + step))]!.id };
}

export function renderForkLinksDialog(dialog: ForkLinksDialog, width: number, ctx: Context, hits?: DialogHit[]): string[] {
  const inner = dialogInner(width);
  const forks = listedForks(dialog, ctx);
  const index = forks.findIndex((fork) => fork.id === dialog.selected);
  const footer = footerRows([`${glyphs.up}${glyphs.down} Choose`, "Enter Go", "Esc Cancel"], inner);
  // The notice keeps its own row, so it never moves the keys.
  const rows = Math.max(1, Math.min(LIST_ROWS, forks.length, (ctx.viewport.height ?? 24) - 5 - footer.length));
  const start = windowStart(forks.length, Math.max(0, index), rows);
  const visible = forks.slice(start, start + rows);
  const facts = visible.map((fork) => {
    const at = wakeTime(fork.createdAt, ctx.now());
    return inner >= STATUS_WORD_WIDTH ? `${fork.status.padEnd(8)}  ${at}` : at;
  });
  const factWidth = Math.max(0, ...facts.map(visibleWidth));
  const titleWidth = Math.max(1, inner - 6 - factWidth);
  const list = visible.map((fork, row) => {
    const status = fork.status === "starting" ? "running" : fork.status;
    const line = `${fork.id === dialog.selected ? glyphs.focus : " "} ${glyphs[status]} ${pad(truncate(plainTerminalText(fork.title), titleWidth), titleWidth)}  ${facts[row]}`;
    return fork.id === dialog.selected ? tone(ctx, "accent", line) : line;
  });
  hits?.push(...visible.map((fork, row): DialogHit => ({
    id: `fork:${fork.id}`, row: 3 + row, confirm: ENTER,
    select: (now) => {
      const current = now.dialog();
      return current?.kind === "forkLinks" ? { ...current, selected: fork.id } : current;
    },
  })));
  const notice = index < 0 ? tone(ctx, "error", truncate(FORK_CHANGED, inner)) : "";
  return frame("Forks", [...list, ...blank(rows - list.length), notice], footer, width, ctx, hits);
}
