**Feature:** tidy-009 → Guards and rows
**Branch:** `tidy-009` → `tidy-integration` (epic `agent-work/plans/tidy-000.md`)

# Guards and rows

A tidy with behavior frozen, from the second-wave scout reports `agent-work/tidy/scout/w2-view.md` (items 1, 2, 4) and `w2-layout.md` (items 1–3).

## Done

- **Guards as ordered checks** (`src/tui/dashboard-commands.ts`): `guards(...checks)` returns the first failing check's reason, so argument order is the precedence. The checks: `capable`, `live`, `delivery`, `notSubagent`, `notClosed`, `notFollowing`, and `bridge()` for Reply, Stop turn, Compact and Next skill. They replace 22 hand-written guard functions and the `capability`/`mainCapability`/`liveMainCapability`/`bridgeAvailability` wrappers. The guard consts sit above `actionSpecs`, which the module builds at load. Open, slot, pin, pin count and follow branch, so they keep their own ladders. Backlog lists its own `notClosed` check; its reasons and their order are the same as before.
- **Commands carry their action name:** `DashboardCommand.action` is set from `spec.name`, `answer`, `dismiss-result` and `shortcut`. `executeDashboardCommand` switches on it. So do `selectWorkspaceCommands`, the Tab answer check, the conversation actions and the site copy lookup. The web's `actionName()` parser is gone: `webActions` groups by `command.action` and skips an Evidence command with no token, as the parser did. IDs are unchanged. The `; Open in Pi` refusal suffix keeps its `id.endsWith(":send")` test, because a copy-path ID for request ID `send` also takes it.
- **Row records** (`src/tui/layout.ts`): the session list is one `ListRow[]` (`line`, `target`, `meta`, `priority`, `context`) instead of three arrays and two maps. `detailCount` drives the dense rung. `pickRows` makes one pass instead of three. The workspace is one `WorkspaceRow[]`, so `compactActionWorkspace` no longer splits and rejoins rows. `SessionsLayout` is unchanged.
- **Footer:** `footerLayout` parses with `keyItems()`.
- **Docs:** the web allowlist entry in `docs/STRUCTURE.md` and the `WEB_ACTIONS` comment name `DashboardCommand.action` instead of ID parsing.

## Skipped

- Selection-scoped state object (`w2-view` 4): the three fields reset at different points, so one object needs as many resets.
- Ticket-mark helper (`w2-layout` 2): the gauge and the ticket table use different marks and tones; a shared helper would need both, for about 3 lines saved.
- Handlers in the catalog (`w2-view` 3): no line saving and an import cycle.

## Tests

- `test/web-server.test.ts`: the parser test now asserts the `action` that real catalog commands carry. The parser it tested is gone.
- `test/dashboard-commands.test.ts`: three asserts on the parser were dropped. The dismissed-handoff check now asserts that no Evidence action is listed at all; this passes on the base build too.

## Review

code-critic ran two passes. Fixed: the refusal-suffix drift above, and `renderActionWorkspace` now counts rows before it flattens them. Kept: `restoreRowTitles` copies a row only when it restores a title.

## Verification

- `npm run typecheck`; `npm test` 2207 pass (baseline 2207).
- Equivalence against base `633f3f7` (`agent-work/tickets/tidy-009/`, see its README): all identical.
  - `matrix.mjs`: 34,848 full `SessionsLayout` cases and 362,880 generated command states.
  - `web-matrix.mjs`: `GET /api/commands` and every write route's `registryActionRefusal`, over 69,120 cases.
  - The tidy-006 frame driver, in Unicode and ASCII.
- Four mutation checks were each caught.
- `bench.mjs`: `buildDashboardCommands` and `renderSessions` are within noise of the base.
- Lines on base `633f3f7` → after: src 28513 → 28397 (−116), test 35639 → 35637 (−2), web 6322, scripts 8308.
