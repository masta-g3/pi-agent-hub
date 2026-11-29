**Feature:** web-parity-004 → Action palette
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-004`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Action palette

Make `⌘K` the dashboard's `:` palette for the web: the open session's actions, sessions, and filters. Add next request, the desktop key footer, and the summary's three action keys. This ticket adds no new write: every action it lists already has a guarded route. Rename, group, restart, fork, delete and undo come in `web-parity-008`. Parity map group "Find". Mockup sections 5 and 6; design spec sections 2 (actions), 5 and 8.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks".

## Context files

**Core:** `src/web/server.ts` (routes, `advanceSkill`, the archive, backlog, restore, read, next and shortcut routes), `src/web/run-web.ts`, a new `src/web/commands.ts`, `web/app.js` (search row, `cardActions`, global keys, receipts), `web/app.css`, `test/web-server.test.ts`, `scripts/web-check.mjs`, `docs/FEATURES.md`, `docs/STRUCTURE.md`.

**Reference:** `src/tui/dashboard-commands.ts`: `buildDashboardCommands`, `DashboardCommandInput`, `DashboardCommandCapabilities`, `actionSpecs`, the availability functions, `filterCommands` (labels "Lifecycle: Active", "Status: Waiting", "Group: beta"). `src/core/dashboard-filter.ts`. The web process already loads this module: `src/web/inbox.ts` imports `src/tui/render-model.ts`, which imports it.

## Reuse

- `buildDashboardCommands` as it is, called with web capabilities. No extraction to `src/core`, no copy, and no call to any TUI renderer or startup function.
- The existing guarded routes: reply, answer, next, shortcut, read, archive, backlog, restore, stop.
- The page's existing session matcher for search; the archive chooser's step pattern; `write()` receipts.

New module `src/web/commands.ts`: the one place that says which catalog actions the web offers and what extra limit the web puts on each. The existing files have no home for a table that both a GET route and several POST routes must read.

## Behaviour

### Server: which actions, and why not
`src/web/commands.ts` holds `WEB_ACTIONS`: an ordered table keyed by the exact catalog action name (the part after `action:<sessionId>:` in a catalog command id; configured shortcuts by their `shortcut:` id). A catalog action that is not in the table is never sent, whatever its capability says, so a later catalog addition (for example the dashboard's own Compact and Stop turn from `web-parity-006`) does not appear on the web by itself.

| Name | The web runs it as | Needs the bridge |
|---|---|---|
| `answer` | page: opens the conversation at its answer form | yes |
| `send` (Reply) | page: focuses the reply box | yes |
| `next-skill` | `POST …/next` `{ skill }` | yes |
| configured shortcut | `POST …/shortcut` `{ index, send }` | yes |
| `mark-read` | `POST …/read` `{ requestId }` | no |
| `archive` | `POST …/archive`, after the palette's outcome step | no |
| `backlog`, `restore` | their existing routes | no |
| `web:compact`, `web:reload` | `POST …/reply` with `/compact`, `/reload` | yes |

- `web:compact` ("Compact") and `web:reload` ("Reload Pi") are the web's own entries, not catalog commands, and keep those names so they never collide with a catalog action.
- `GET /api/commands?session=<id>` returns `{ actions: [{ name, label, hint, key?, enabled, reason?, skill?, index?, send? }] }` for a parent session; a subagent id or unknown id is 404. `next-skill` carries its `skill`; a shortcut carries its `index` and `send`; every other action needs only the target the page already displays.
- It calls `buildDashboardCommands` with capabilities `sendMessage`, `runConfiguredShortcut`, `acknowledge` and `answerQuestion` true and nothing else. With only these set the catalog still returns other actions as disabled, and every view and filter entry: the table, matched on exact names, is what removes them.
- **Bridge state:** for a live session the route loads the interaction state. If that read fails, the actions that need the bridge are listed unavailable with the reason the detail view already shows for an unreachable session, and the registry-only actions stay as the row allows.
- **Web guards**, only for limits the web's routes enforce beyond the catalog: `next-skill` is unavailable while a question is pending ("Answer the pending question first"); `archive` is unavailable for a session that is already archived. The route for that action and its palette entry call the same guard function. No catalog check is added to `/reply` or to any other route: the bridge's own refusals and the stale-target checks stay authoritative, and the busy state of Compact and Reload in the palette is advice (the bridge refuses a busy `/compact` itself).
- Labels, hints and reasons pass through `plainTerminalText` and a length bound; the terminal's ellipsis glyph is written as "…".
- Sessions, Go entries and filters are not in this response: the page builds them from the snapshot it already has.

### Palette
- Opens on `⌘K` (`Ctrl+K` elsewhere), `:` and `/`, the search icon in the list band and in the chat band, and the summary's **All actions** key. From 760 a centred panel 560px wide; below 760 a full-height sheet with the field at the top. One layer: it replaces any open sheet or popover.
- With a session open, its actions come first under its title (loaded from the commands route when the palette opens), then **Go** (Next request, Help; `web-parity-005` adds Board and Usage), then **Filter**, then **Sessions** once text is typed. With no session open: Go, Filter, Sessions.
- Typing narrows every group with the page's existing matcher over label and hint; sessions rank first once there is text. `↑`/`↓` move, Enter runs, Esc closes. A session result opens that session exactly as a row tap does.
- An unavailable action stays in place, muted, with its reason at the right. Enter on it repeats the reason in the palette's footer line and does nothing else.
- Each action shows the dashboard's key at the right. Outside text fields those keys also act on the open session: `p` Reply, `>` Next skill, `a` Mark read, `A` Archive…, `B` Backlog, `U` Restore. A direct key asks the commands route first and runs the action only when it is enabled; otherwise the reason shows as a status line.
- Archive… keeps its three outcomes as a step inside the palette.

### Filters
- Filter entries toggle, with the dashboard's labels: "Status: <one of the six statuses>", "Lifecycle: Active | Backlog | Archived", "Group: <each group in the fleet>". Different kinds combine with AND; several values of one kind with OR.
- Applied filters show as removable chips in the palette field and in the list's meter row, in the order applied; Backspace in an empty palette field removes the last chip.
- Typed text applied from the palette (Enter on the "Search for …" row) becomes a text chip. The search row under the meter is removed.
- Filtering happens in the page over the snapshot (tiers, backlog, archived). Filters are page memory, not stored. The meter row's "N/M · K hidden" counts follow them. A filter that selects Backlog or Archived unfolds that section.
- The open question card rule from `web-parity-003` uses the filtered list.

### Next request
- `]` opens the next session with a visible request after the open one, in list order, wrapping; with none, a status line says so.
- In the chat band a warning-tone key `?N ›` shows while other sessions have requests and does the same.

### Summary actions
- Three keys, pinned at the bottom of the host: slot 1 contextual (`Resume` when stopped or failed, using the existing resume route; `Compact` when idle; else absent), slot 2 lifecycle (`Archive…` when Active; `Restore` when Backlog or Archived), slot 3 **All actions**. Reload and Backlog are reached through the palette.

### Desktop key footer
- With a fine pointer from 1200 wide, the list pane ends in a 44px band of keycaps: `]` Next request, `n` New, `⌘K` All actions, `?` Help. A click does what the key does. Never on touch or below 1200.

## Implementation Phases

### Phase 1: Commands route
- [ ] Server tests first: for an idle parent the route's action names equal the table's, in order, with catalog labels; `next-skill` carries its skill and a shortcut its index and send; Compact and Reload are unavailable while working; Next skill carries the pending-question reason and the next route refuses with the same text; Archive is unavailable for an archived session and the archive route refuses with the same text; when the bridge read fails, bridge actions are unavailable and mark-read, archive, backlog and restore are still offered; pins, open in Pi, skills, MCP, rename, fork, delete and every view and filter entry are absent; a subagent id is 404; strings are bounded; a reply that is not a palette action is still accepted exactly as before.
- [ ] The dashboard's catalog tests pass unchanged.
- [ ] Implement `src/web/commands.ts`, the route, and the shared guards in the POST routes.
- [ ] Verify: `npm test`.

### Phase 2: Palette
- [ ] Browser checks first: `⌘K`, `:`, `/`, both search icons and All actions open it; arrows and Enter run an action and show its receipt; a session result opens the session; an unavailable action shows its reason and Enter changes nothing; below 760 it is a full-height sheet; opening it closes an open sheet; the old search row is gone and typed text still finds a session; `B`, `A`, `U`, `>`, `a`, `p` act on the open session and do nothing while typing; a direct key on an unavailable action shows the reason.
- [ ] Implement; remove `searchRow` and its CSS and checks, moving their assertions to the palette.
- [ ] Verify: `npm run test:web`.

### Phase 3: Filters, next request, summary keys, footer
- [ ] Checks first: Status: Waiting with Group: beta lists only rows matching both; two groups list either; chips show in the meter row and remove on tap; Backspace removes the last chip; the count reads "N/M · K hidden"; Lifecycle: Archived unfolds the archived section; `]` and the `?N ›` key open the next request and wrap; the summary has at most three action keys and they stay in view at 760; the footer shows at 1440 with a mouse, not at 1180, not on touch, and its keys work with `press()`.
- [ ] Implement.
- [ ] Docs: `docs/FEATURES.md` (palette, filters, next request, keys), `docs/STRUCTURE.md` (`src/web/commands.ts` as the web's allowlist over the dashboard catalog; filters are page memory).
- [ ] Verify: `npm test`, then `npm run test:web` (never together), no skip warning.

## Acceptance Criteria

- [ ] `⌘K` lists the open session's actions, sessions and filters, and runs them. (Phase 2 checks.)
- [ ] An action that cannot run says why, with the dashboard's reason or the web's own limit; where the web has its own limit, the route refuses with the same reason. (Phase 1 tests.)
- [ ] Filters by status, lifecycle and group combine, show as chips, and the list says how many sessions they hide. (Phase 3 checks.)
- [ ] `]` and the band key open the next request. (Phase 3 checks.)
- [ ] The summary shows at most three action keys. (Phase 3 check.)
- [ ] This ticket adds no write route and no new way to change a session. (Review of the diff.)
- [ ] The dashboard's catalog tests pass unchanged. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md` and `AGENTS.md`: the web offers dashboard actions only through `src/web/commands.ts`; a new catalog action is not a web action until it is added there.

## Discovered Work
