import assert from "node:assert/strict";
import { SessionsController } from "../src/app/controller.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import { sliceByColumn } from "@earendil-works/pi-tui";
import { renderSessions, type SessionListTarget, type SessionsLayout } from "../src/tui/layout.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";

/** Renders the dashboard in the dark theme, selecting the first session, 120 columns wide. */
export function renderFleet(sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}): SessionsLayout {
  return renderSessions(buildRenderModel({ sessions, selectedId: sessions[0]!.id, width: 120, guidanceHidden: true, ...input }), darkTheme);
}

/** The plain text of a session's title row. */
export function rowLine(layout: SessionsLayout, id: string): string {
  const index = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
  assert.notEqual(index, -1, `missing row for ${id}`);
  return stripAnsi(layout.lines[index]!);
}

/** The plain rows of a session's own card, wherever it is drawn; a card beside others is cut to its columns. */
export function cardRows(layout: SessionsLayout, id: string): string[] {
  const own = (target: SessionListTarget | undefined) => (target?.kind === "session" || target?.kind === "session-continuation") && target.id === id;
  const start = titleRow(layout, id);
  const cell = layout.cells.find((candidate) => candidate.row === start && own(candidate.target));
  const rows: string[] = [];
  for (let row = start; row >= 0 && row < layout.lines.length; row += 1) {
    const at = cell ? layout.cells.find((candidate) => candidate.row === row && candidate.x === cell.x)?.target : layout.rowTargets[row];
    if (!own(at)) break;
    rows.push(stripAnsi(cell ? sliceByColumn(layout.lines[row]!, cell.x - 1, cell.width) : sliceByColumn(layout.lines[row]!, 0, layout.listWidth)).trimEnd());
  }
  return rows;
}

/** The screen row of a session's first card row, or -1. */
export function titleRow(layout: SessionsLayout, id: string): number {
  const own = (target: SessionListTarget | undefined) => target?.kind === "session" && target.id === id;
  const row = layout.rowTargets.findIndex(own);
  return row >= 0 ? row : layout.cells.find((cell) => own(cell.target))?.row ?? -1;
}

/** The first row below the dock rule, or -1 when the card does not dock. */
export function dockStart(layout: { lines: string[] }): number {
  const rule = layout.lines.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(stripAnsi(line).trim()));
  return rule < 0 ? -1 : rule + 1;
}

/** A view over a fresh in-memory controller. */
export function viewOf(sessions: ManagedSession[], actions?: SessionsViewActions) {
  const controller = new SessionsController({ version: 1, sessions });
  return { controller, view: new SessionsView(controller, () => {}, actions) };
}
