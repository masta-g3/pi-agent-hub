import assert from "node:assert/strict";
import { SessionsController } from "../src/app/controller.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import { renderSessions, type SessionsLayout } from "../src/tui/layout.js";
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
