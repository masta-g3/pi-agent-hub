**Feature:** audit-007 → Idle cost
**Branch:** `audit-007` → `audit-integration` (epic `audit-000`)
**Evidence:** `agent-work/tickets/audit-007/validation.md` (before/after numbers and method)

# Idle cost

Cut the dashboard's idle and per-action cost without changing rendered output.

## Implemented

- **Registry:** a heartbeat from a rejected or mismatched conversation contributes no identity (`piSessionId`, `sessionFile`, `piSessionName` title, worktree snapshot). A settled row therefore compares equal and `registry.json` is not rewritten (6 writes over 6 refreshes → 0). Real status changes still write.
- **Theme loop:** appearance polling runs every 5 s, not 1 s, and is suspended while `dashboardFocus` is `unfocused`.
- **Presence loop:** `inspectWindow()` (`src/core/tmux.ts`) reads panes, the window `@pi_hub_follow` flag and client sessions in one chained tmux call. A settled tick runs 1 process (was 2–3). `listWindowPanes`, `clientSessionsByTty`, `clientSessionByTty` and `windowFollowFlag` were removed.
- **Enter:** touch and mark-read are one registry write (`controller.touchSession(id, now, read)`, sharing `readPlan` with `acknowledgeSession`). The lifecycle dependency `acknowledgeSession` was removed, and so was the outer touch in `switchInsideTmux`. Return and sidebar bindings read the root table once (`rootKeyBindings`, replacing `currentKeyBinding`) and bind in one `;`-chained invocation; the existing rollbacks restore every saved key. A settled no-pin open: 19 tmux / 2 writes → 12 / 1. A pinned open: 27 → 19.
- **Startup:** `theme.ts` loads `@earendil-works/pi-coding-agent` dynamically, and `cli.ts` lazy-imports `runTui`/`runWeb`. `DEFAULT_WEB_PORT` moved to `src/web/port.ts`. `--help` takes 445 → 162 ms.
- **Render:** `memoRow` in `layout.ts` fits each row's title and status lines once per `renderSessions` call, reusing them across ladder rungs. The controller caches rows-with-metadata and visible rows by row identity, metadata revision and filter. Frame time at 50 / 200 rows: 4.94 / 17.2 → 3.51 / 7.25 ms. 100 sample frames are byte-identical before and after.
- **Tests:** counter-based gates cover registry writes, the theme interval, presence spawns per tick, the Enter tmux count and registry writes, the Pi package not loading for non-dashboard subcommands, and title fits per frame. `test/fixtures/tmux-chain.ts` runs `;` chains in the fakes.
- **Docs:** `docs/STRUCTURE.md` states the one-process presence tick and the 5 s appearance poll.

## Review

code-critic cleared the binding save/restore path in these cases: a partial chain failure, an unbound key, bindings containing `;`/quotes/`-r`, a reused handoff, and the padded `list-keys` columns. It also cleared `inspectWindow` parsing: tmux rejects tabs in session names and strips control characters from pane titles. Applied its simplifications: a lazy table read, dead exports and a redundant revision bump removed, and a settled-tick wait in place of a fixed sleep.

## Discovered Work (not ticketed, by decision)

- A pinned Enter still runs 7 `unbind-key` processes when removing the sidebar binding. Chaining them would bring it to about 13.
- `SessionsView.commandSessions` rebuilds an uncached projection on every `dashboardCommands()` call (about 8% of a 200-row frame).
- Skipping the render on an unchanged tick: about 0.35% of a core at 50 rows; not worth a new invalidation path.
