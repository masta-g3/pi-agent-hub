# tmux-panes audit (tmux integration, pins/follow, subagents, extension, Skills/MCP, chrome)

Installed: pi-agent-hub 1.2.0 (global, pid 84611), Pi 1.8.0, tmux 3.8. Repo HEAD 3dd614e. Two clients are attached to `pi-agent-hub` right now (97 and 157 columns, so a phone and a desktop), and follow view is on.

## 1. A full-screen handoff with pins open leaves Alt+1–4, Alt+←/→ and the pin Ctrl+Q unbound until every pin closes
- Story: 2 and 1. The user has pins or follow view open and presses Enter on a row that opens full screen. That happens for an unpinned row, for any row while pins are hidden at phone width, and for slot focus while hidden. After Ctrl+Q returns to the dashboard, Alt+1–4 and Alt+←/→ go to Pi as literal keys. Ctrl+Q inside a pin no longer returns to the cockpit. The pane titles still say `Alt+1–4 · Ctrl+Q`. The keys stay dead until the pin count drops to 0 and rises again, or the dashboard restarts.
- Evidence: `handoffNow` removes the sidebar binding (`src/app/side-pane-lifecycle.ts:401`), then installs the switch binding. After return, `refreshPresence` calls `reconcileBinding(hasPins, ownPane)` (`:309`). That function skips work when `bindingStateFingerprint` is unchanged (`:205-221`). The fingerprint is `desired|ownPane|stat(sidebarDir/active.json)|stat(switchDir/active.json)`. `run-tui.ts:509-527` never passes `sidebarBindingStateDir` or `switchBindingStateDir`, so both stat parts are always `-`. The fingerprint stays `1|%pane|-|-` through install, handoff, removal and return, so reconcile never runs again. Tests pass both dirs (`test/side-pane-lifecycle.test.ts:192`), so they cannot catch this.
- Repro: a throwaway script drove `dist` `createSidePaneLifecycle` with a fake exec: one pin, then `handoff()`, then the return script's `restoreSwitchReturnBinding`, then a 500 ms wait. Without the dirs, `M-1 rebound after return: false`. With the dirs passed as in the tests, the result was `true`.
- Status: CONFIRMED
- Ticketed: no
- Fix sketch: in `bindingStateFingerprint`, fall back to the same defaults `tmux.ts` uses (`join(sessionsStateDir(), "sidebar-return" | "return-key")`). Or pass both dirs from `run-tui.ts`. Add a lifecycle test that leaves the dirs undefined. Touches `side-pane-lifecycle.ts` and maybe `run-tui.ts`.
- Effort: S
- Impact: every pin or follow user who opens a session full screen, which is the routine path from a phone because pins hide below 100 columns. Navigation keys stay dead for the rest of the dashboard session.

## 2. A heartbeat write failure becomes an unhandled rejection and Pi exits
- Story: 4. The user's Pi session dies with "exiting due to uncaughtException", which can lose an in-flight turn. If the cause is shared, such as a full disk or a state dir that cannot be written, every managed Pi dies at once.
- Evidence: `heartbeat()` awaits `write` and rethrows (`src/extension/index.ts:225-226`). Several callers fire it without a catch: `setInterval(() => void heartbeat(...))` (`:288`), `publishActivity`'s timer (`:117`), the settled timers (`:419`), `refreshHeartbeat` startup timers (`:294`) and `applyThemeCommand(...).then(... heartbeat ...)` (`:292`). Pi 1.8 registers `process.prependListener("uncaughtException", uncaughtCrash)` (interactive-mode, `chunk-F5RK6SS3.js`), and that handler calls `process.exit(1)`. Node 26 turns an unhandled rejection into an uncaughtException.
- Repro: a throwaway script loaded the real extension from `dist` with Hub env and ran `session_start`. It then ran `chmod 500` on `heartbeats/`. The next interval write raised `uncaughtException: EACCES ... open heartbeats/...tmp`, and the stand-in Pi handler exited.
- Status: CONFIRMED (mechanism). Not yet seen in the wild. ENOSPC would trigger it the same way.
- Ticketed: no
- Fix sketch: add `.catch(() => {})` at each fire-and-forget site. Better: make the timer and activity callers use one `safeHeartbeat` wrapper and keep `heartbeat()` itself rejecting for awaited lifecycle handlers, because Pi reports those as extension errors without exiting. Touches `src/extension/index.ts`.
- Effort: S
- Impact: rare trigger, worst outcome. A Hub-side fault kills the user's agent process.

## 3. If the interaction bridge fails to start, the parent's heartbeat never starts
- Story: 4 and 1. A managed session shows `starting`, then stale or error, forever. Pi shows a session_start extension error. Hub never gets a heartbeat, so it has no status, attention, name sync or model.
- Evidence: in the normal path, `await startInteraction()` runs before `startHeartbeat()` (`src/extension/index.ts:298-301`). For a parent, `await start` is not caught (`:271`, only children use `.catch`). `startSessionInteraction` throws for several reasons: `interactionSocketPath` limits the socket path to 103 bytes (`src/core/session-interaction.ts:96-97`), and the probe throws `"Interaction endpoint occupied"` when the old socket still answers (`src/extension/session-interaction.ts:77-85`). The base dir budget is about 48 characters (`<dir>/interactions/<36-char uuid>.sock`). The default `~/.pi/agent/pi-agent-hub` breaks for any home path longer than about 25 characters, and so does a long `PI_AGENT_HUB_DIR`.
- Repro: the real `dist` extension with `PI_AGENT_HUB_DIR` set to a 63-character temp dir: `session_start threw: Interaction Unix socket path is unsupported or too long`, and `heartbeat written: false`.
- Status: CONFIRMED (long path). SUSPECTED for "endpoint occupied" during a fast restart, while the old Pi still holds its socket. A restart-timing test would prove it.
- Ticketed: no
- Fix sketch: start the heartbeat first, or treat a failed bridge for parents like a failed child bridge: catch it, show a Pi notice, and continue. Then Hub shows the session with interaction features unavailable. Touches `src/extension/index.ts`.
- Effort: S
- Impact: users with long home or state paths lose Hub entirely for every session. Everyone else is exposed to the restart race.

## 4. Errored subagents keep their tmux session and Pi process forever, which blocks archive pruning
- Story: 3. Seven red subagent rows have been under their parents for up to 4.6 days. Each still runs a live `pi` process, about 200 MB RSS each (the children's pane pids sum to about 2.3 GB). The archived parent `e04a4349` ("New · pi-agent-hub · 2") can never be pruned.
- Evidence: in the live registry, `d92ee7e5`, `a0ec31e6`, `59f109ce` and `e55b3171` (parent `d5637408`, active) and `18b95a36`, `f7c4d42d` and `d6cd209e` (parent `e04a4349`, archived) all have `status: error` from Codex model or usage errors. `tmux list-panes` shows `pane_current_command=node`, alive. Their heartbeats are still refreshed by the producer (`updatedAt` less than 1 minute old). Hub prunes subagent rows only when tmux is `missing` (`src/app/controller.ts:73`). Archive pruning requires every row in the cascade to be missing (`:477`). Nothing on archive closes children. The only cleanup is the parent's Delete dialog key `s` (`confirm-dialogs.ts:253`), which also kills *running* children and is hidden behind "Delete…".
- Status: CONFIRMED (live state). Root ownership: pi-tmux-subagents does not exit Pi after a terminal error.
- Ticketed: no (`subagents-002` is about reading answers, not cleanup)
- Fix sketch: Hub side, the smallest change is to have Archive (`A`) also kill the tmux sessions of the parent's subagents that are in `error` or `stopped` state, or offer that in the Archive chooser, since archive is already a closure step. Alternatively, let archive pruning treat `error` children with fresh producer heartbeats as prunable after the 7 days. Producer side: pi-tmux-subagents should end the child Pi on a terminal error. Touches `controller.ts` / `run-tui.ts` archive path, or the producer.
- Effort: S (Hub) or M (producer)
- Impact: the fleet grows with red rows, memory leaks with every failed delegation, and archived trees never age out.

## 5. Two clients in full screen share one global return binding, so whoever returns first kills the other's Ctrl+Q
- Story: 1. With phone and desktop both on Hub, both open a session full screen. The first Ctrl+Q works. The second client's Ctrl+Q, its `⌂ hub` tap, Alt+R and Alt+W then reach Pi as raw keys. The user must know the tmux prefix to escape.
- Evidence: root bindings are server-global and there is one `return-key/active.json`. `switchClientWithReturn` first calls `restoreSwitchReturnBinding` (own pid allowed) and rebinds (`src/core/tmux.ts:418-446`). The return script ends with `unbind-key ... ; source-file previous ...; rm active.json` (`:741-746`) for *every* client as soon as one client returns. Also, `previous.tmux` captured during the second handoff is Hub's own sidebar binding or nothing, which is not the user's original binding.
- Status: CONFIRMED (code trace). Not reproduced live, because that would need attaching.
- Ticketed: no (`ctrl-q-dashboard-002` covers passthrough in non-Hub sessions only)
- Fix sketch: keep the binding while any client is still on a `pi-agent-hub-*` session. In the return script, unbind only when `tmux list-clients -F '#{client_session}'` shows no other client in a managed session. Or leave it bound for the dashboard's lifetime, since its guard already passes through outside managed sessions, and restore on dashboard stop. Touches `src/core/tmux.ts`.
- Effort: S–M
- Impact: daily for phone plus desktop users like this one. They are stuck without a return key.

## 6. MCP startup blocks session_start with no timeout; a failing server leaks earlier servers and gives no fix hint
- Story: 5. After enabling MCP servers and restarting, a server that hangs delays Pi startup and every later extension's `session_start` (Rules and others) by up to 60 s per request. A server that fails leaves a Pi extension error, the tools of servers listed before it registered, and their stdio child processes running with no cleanup. A missing pool shows a raw `connect ENOENT .../pool.sock` without "run `pi-hub mcp-pool`".
- Evidence: the normal path runs `await startMcp()` inside `session_start` (`src/extension/index.ts:301`). The docs say this init is deferred, but only the fork-compact path defers it (`:322`). In `registerMcpTools`, a loop throw (`src/mcp/register-tools.ts:35,40`) never returns the cleanup for `clients` already connected. `McpPoolClient.request` has no timeout, and its `JSON.parse` inside a socket `data` handler can throw uncaught (`src/mcp/pool-client.ts:24`), which is the same Pi-exit path as finding 2. The picker success message only says "restart session to reload MCP tools" (`picker-dialog.ts:132`).
- Status: CONFIRMED (code). This user has no MCP catalog, so they are not exposed today.
- Ticketed: no
- Fix sketch: start MCP fire-and-forget in the normal path, as fork-compact does. Wrap each server separately with its own try/catch and timeout, report failures through one Pi notify naming the server, and always return cleanup for the ones that connected. Wrap pool `JSON.parse` in a try and reject. Map ENOENT/ECONNREFUSED on the pool socket to a "run `pi-hub mcp-pool`" message. Touches `register-tools.ts`, `pool-client.ts` and `extension/index.ts`.
- Effort: S–M
- Impact: MCP users only, but it hurts startup of every session in that project.

## 7. Multi-repo worktree sessions: the Skills/MCP pickers write where Pi does not read
- Story: 5. In a Hub-owned worktree session with additional repos, the user enables skills or MCP and restarts, and nothing appears.
- Evidence: the picker targets `projectStateCwd(session)` = `session.cwd`, the primary *worktree* path (`src/core/multi-repo.ts:24`, `run-tui.ts:762`). Pi runs in the workspace, whose `.pi` links to `primaryWorktree.repoRoot/.pi` (the *source* repo) for Hub-owned worktrees (`multi-repo.ts:71-79`). The extension loads MCP from `piCtx.cwd`, the workspace (`index.ts:276`, `register-tools.ts:27`). Writes go to `<worktree>/.pi/...` and reads come from `<source>/.pi/...`.
- Status: CONFIRMED (code trace). No live worktree sessions to show it.
- Ticketed: no
- Fix sketch: make `projectStateCwd` return `primaryWorktree(session)?.repoRoot ?? session.cwd` when `worktreeOwnedByHub` and `additionalCwds` are set, matching the `.pi` link target. Touches `multi-repo.ts`.
- Effort: S
- Impact: a narrow combination, but it fails silently.

## 8. `NO_COLOR` does not reach tmux chrome, and the return path recreates the dashboard with a bare `pi-agent-hub tui`
- Story: 6 and 1. With `NO_COLOR=1`, the dashboard status bar (set in `openDashboard`), every managed session's status bar, and the pin pane borders still get theme hex colors.
- Evidence: `openDashboard` calls `configureDashboardStatusBar({ theme })` without checking (`src/app/dashboard.ts:46-50`). `applyManagedSessionTheme` (`run-tui.ts:376`) and `syncManagedSessionStatusBars` (`session-commands.ts:44`) do not check either. Only `syncDashboardChrome` checks `noColor()` (`run-tui.ts:368`). `tmuxChromeFromTheme` has no plain variant (`src/core/chrome.ts`). Separately, `dashboardCommand: "pi-agent-hub tui"` (`run-tui.ts:512`) feeds the return script's `new-session` (`tmux.ts:751`), which resolves through the tmux server's PATH. STRUCTURE requires `cliTuiCommand`. For a linked dev checkout, the recreated dashboard after a crash runs the global install.
- Status: CONFIRMED (code)
- Ticketed: no
- Fix sketch: under `noColor()`, use a plain chrome (`default` colors plus `reverse` for the active border/title) in `tmuxChromeFromTheme`'s callers. Pass `cliTuiCommand({ nodePath: process.execPath, cliPath })` as `dashboardCommand`. Touches `chrome.ts`, `dashboard.ts`, `run-tui.ts` and `session-commands.ts`.
- Effort: S
- Impact: low. Cosmetic for NO_COLOR users, and dev-only for the command.

## Checked and found solid
- The return script runs only for `pi-agent-hub-*` sessions. It recreates the dashboard with `dashboardEnv()` (PI_CODING_AGENT_DIR, PI_AGENT_HUB_DIR, NO_COLOR, glyphs) and restores bindings only after a successful switch. The status-click wrapper keeps the previous `MouseDown1Status` command (live: `switch-client -t =`).
- Stale bindings after a crash: owner pid checks, `stale` detection, reconcile on the next start, and `doctor` reporting. The live sidebar binding belongs to the live pid 84611 and pane `%511`.
- Side-pane queue: every mutation is serialized and pauses presence. The tty-to-managed-session identity check ignores user panes, deduplicates attaches, rebuilds with rollback, and always restores `window-size latest`. The <100 column hide reverts only Hub's own zoom. `fullWindow` hands zoom ownership to the hide. Follow retarget re-checks the exact live selection and never acknowledges. Stop drains intents, kills pins, and restores footers and borders.
- Managed status-right escapes `,` and `}` in branch text. Chrome overrides both style and format. The live managed and dashboard options match.
- Extension idempotency: a global symbol guard is cleared in `finally` on `session_shutdown`. Startup generation guards cover reload. Lifecycle revision ordering is correct. A typecheck of `src/` against the installed Pi 1.8.0 `.d.ts` files passed with 0 errors. All events used (`ui_prompt_start`, `agent_settled`, `session_tree`, `thinking_level_select`) exist in 1.8. A child bridge failure is caught.
- The Skills picker does a single `updateStore` write, targets the primary repo, and refuses to delete a symlink it does not own. Picker submission rechecks the bound session and cwd.
- Subagent rows: lifecycle, group and order actions are disabled. Open is allowed for present error children. Rows prune when tmux is missing. No orphan child rows (all parents exist).
- Minor, not ranked: there are 216 orphan heartbeat files (211 are old subagent jobs), 59 orphan interaction sockets and 4 leftover `.tmp` files in the state dir. Total is about 1 MB with no read cost, since heartbeats are read per row id.
