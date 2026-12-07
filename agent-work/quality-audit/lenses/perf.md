# perf audit: TUI responsiveness and idle cost

Measured against the current `dist/` (it is fresh: built 12:33 today, after the last commit, with no src files newer). The live dashboard runs the installed 1.2.0 (`/opt/homebrew/lib/node_modules/pi-agent-hub`, pid 84611, started Dec 2). The live `pi-hub web` is pid 93705, started Nov 29 15:27. All scripts ran in a `mktemp -d` dir against copies of live state, and that dir is now removed.

## Headline numbers

| What | N=20 | N=50 | N=200 |
|---|---|---|---|
| `buildDashboardProjection` | 0.08 ms | 0.13 ms | 0.59 ms |
| `buildRenderModel` (cached projection) | 0.10 ms | 0.17 ms | 0.61 ms |
| `renderSessions` (layout only) | 1.9 ms | 5.1 ms | 14.1 ms |
| `SessionsView.render(160)` at 160x50 | 2.4 ms | 6.4 ms | 18.4 ms |
| `j` + render | 2.7 ms | 6.9 ms | 19.9 ms |
| board render at 160 | 2.8 ms | 4.6 ms | 10.1 ms |

Other measurements:
- `controller.refresh()` on a copy of live state (29 rows) takes 10.5 ms and spawns 1 tmux process.
- Reading the 29 registry heartbeats takes 1.3 ms. Reading and parsing all 245 heartbeat files takes 5.4 ms, but no code path reads the whole directory.
- A cold start (module import, first refresh, themes) takes about 415 ms. Of that, 352 ms is the module graph, and about 330 ms of it is `@earendil-works/pi-coding-agent`.
- One subprocess spawn (`tmux list-*` or `defaults`) costs 6 ms wall time and 0.7–1 ms of parent CPU.
- The live idle TUI used 0.77 s CPU in 20 s, about 3.9% of one core. The web server used 0.18 s in the same 20 s.

Sizes of the hottest functions:
- `renderSessionList`: 319 lines (layout.ts:906).
- `renderSessions`: 198 lines (layout.ts:118).
- `SessionsView.renderFrame`: 214 lines (sessions-view.ts:507).
- `buildRenderModel`: 147 lines (render-model.ts:635).
- `windowFilledSelectedSpan`: 135 lines (layout.ts:1348).

In a CPU profile of `renderSessions` at N=200, 35.6% of self time is in pi-tui `truncateToWidth`. Another ~17% is in `visibleWidth`, `ansiCodeLength` and `asciiVisibleWidth`, and 4.3% is in `noColor()`, which reads `process.env` on every style call.

## 1. registry.json is rewritten about every second, forever, even when nothing changed
- **Story:** 2 (cheap idle). The user sees nothing. The cost is a disk write, a lock (`mkdir`+`rm`), and a 45 KB pretty-printed JSON stringify every tick, in both the TUI and web processes. It also bumps `updatedAt`, which `matchingObservation` uses to discard observations.
- **Evidence:** I sampled live registry.json 12 times over 3 s. `updatedAt` changed on every tick, and only `updatedAt` changed, on 2 rows. There are two separate causes:
  - **(a) Heartbeat with a different Pi conversation id ("Post Engagement Review").** The heartbeat's `piSessionId` (`01a21647…`) differs from the registry row's (`01a112a4…`).
    - `applyComputedStatus` (status.ts:101–118) sets the heartbeat's `piSessionId`, so `updateSession` bumps `updatedAt` (status.ts:135–139).
    - controller.ts:89–91 then reverts `piSessionId` to the old value but keeps the bumped `updatedAt`.
    - The row's content never changes, but `updatedAt` grows each tick. This defeats the cleanup-009 write guard, and every tick writes.
    - I reproduced it with only a TUI controller on a copy of the state: 6 refreshes gave 6 registry writes.
  - **(b) Version skew between the TUI and the old web process ("Three-tone ground").**
    - `pi-hub web` (started Nov 29 15:27) predates commit 8e72d50 (Nov 29 22:58), which removed `workflow.plan` parsing.
    - The old web process writes `workflow.plan` back. The current TUI strips it.
    - The live samples show `plan` flipping True/False each tick, with the two processes alternating writes.
    - This cause would end when the web server restarts. Cause (a) would not.
- **Status:** CONFIRMED. I reproduced (a) on copied state and observed (b) live.
- **Ticketed:** no. cleanup-009 (done) meant to stop exactly this, and (a) is a hole in it.
- **Fix sketch:** In controller.ts, when the heartbeat is rejected or mismatched (lines 87–91), build `updated` from `applyComputedStatus` with the heartbeat's `piSessionId`, `sessionFile` and `worktree` fields removed. Then `updateSession` sees no change and does not bump `updatedAt`. One file. Add a test: a heartbeat with a mismatched id twice in a row gives an identical registry. For (b), show a "web server is older than dashboard" note, or restart the web server on version change (optional).
- **Effort:** S
- **Impact:** Every user with one old-conversation heartbeat (common after restart-new or `/new` in Pi) pays a constant write per second, in each dashboard process. That means SSD wear and battery use. It also churns `matchingObservation`, so the two processes discard each other's observations.

## 2. The theme loop spawns `/usr/bin/defaults` every second
- **Story:** 2. Background CPU and battery use. One extra process per second, all day.
- **Evidence:**
  - run-tui.ts:808–822 starts `startThemeRefreshLoop` with `intervalMs` 1000 (run-tui.ts:289).
  - Each tick calls `readDashboardAppearance()` (theme.ts:107–118), which runs `execFile("/usr/bin/defaults", ["export","NSGlobalDomain","-"])`.
  - Each tick also calls `effectiveDashboardThemePreference()`, which reads config.json, and `effectiveDashboardTheme()`. That function creates a `SettingsManager` and reads the theme JSON.
  - Measured: 7.4 ms wall and 1 spawn per tick. Live sampling of the TUI's process group shows `defaults export NSGlobalDomain -` among its children.
- **Status:** CONFIRMED
- **Ticketed:** no
- **Fix sketch:** Poll appearance every 5–10 s, or only while the dashboard has focus (`dashboardUnfocused()` already exists). Cache the config/settings reads by file mtime. Files: run-tui.ts and theme.ts.
- **Effort:** S
- **Impact:** All macOS users. About 86k extra process spawns per day of dashboard uptime.

## 3. With pins or follow view open, the side-pane presence loop spawns 3–4 tmux processes every 500 ms
- **Story:** 2. Idle CPU use. When pins or follow are open, Hub runs about 6–8 subprocesses per second in total.
- **Evidence:**
  - `startPresenceRefreshLoop` (side-pane-lifecycle.ts:678–689) defaults to 500 ms.
  - Each `refreshPresence` (side-pane-lifecycle.ts:282–318) runs:
    - `sidePaneStatus` → `listWindowPanes` (tmux list-panes)
    - `clientSessionsByTty` (tmux list-clients), when the window has any other pane
    - `windowFollowFlag` (tmux show-options), when there is 1 pin
  - It also runs a `stat` pair for the binding fingerprint, plus any title or footer writes.
  - A live sample of pid 84611's children over 8 s shows the commands that ran most: `list-panes -t %511` and `list-clients` (5 each), then `list-sessions` (3), `defaults` (2), and `show-options @pi_hub_follow`. Follow is on (`@pi_hub_follow=1`, pane %1647).
  - The 1 s refresh tick adds `list-sessions`. `syncAttentionCounts` re-asserts every 15 s.
  - The TUI used 3.9% of one core at idle. The web process, which has no presence or theme loop, used 0.9%.
- **Status:** CONFIRMED for the spawn mix. SUSPECTED that this loop is the main source of the 3.9% CPU. A CPU profile of the live TUI would prove it.
- **Ticketed:** no. STRUCTURE.md documents the presence loop, but not its rate.
- **Fix sketch:** Combine `list-panes` and `list-clients` into one `tmux list-panes … \; list-clients …` exec. Read `@pi_hub_follow` as a list-panes format field (`#{@pi_hub_follow}`) instead of a separate show-options call. Optionally back off to 1–2 s while the layout has not changed for N ticks. Files: side-pane.ts and side-pane-lifecycle.ts.
- **Effort:** S–M
- **Impact:** Users of pins or follow view, which is the hands-on mode, whenever the dashboard is open.

## 4. Each frame re-renders every row up to 5 times, including rows that are off screen
- **Story:** 1 (instant keys), 4 (spinner), 2 (each tick redraws).
- **Evidence:**
  - layout.ts:212–223 calls `renderSessionList` once, then again for each ladder rung (`whole`/`brief`/`line`) while the list is taller than `listRows`, then again for `dense`.
  - Each call renders every visible-projection session before `windowList` cuts the result to the screen (layout.ts:231).
  - Instrumented count at 160x50: N=20 → 1 call, N=50 → 4, N=200 → 5. At 200x60, N=50 → 3.
  - The cost scales with the total fleet, not with the 50 rows that are visible. Profile: `truncateToWidth` and the ANSI width helpers take more than 50% of time.
  - Per-frame overhead also adds up:
    - One `render` makes 17 `sessionsWithMetadata()` rebuilds and 5 full `orderedSessionRows` sorts.
    - `j` + render makes 21–34 rebuilds. `]` + render makes 36–41 rebuilds, 11 sorts and 12 `dashboardProjection()` lookups.
    - `controller.selected()` costs 23 µs at N=50 and 89 µs at N=200.
    - `commandSessions` (sessions-view.ts:1210) builds an uncached `buildDashboardProjection` on every `dashboardCommands()` call, and a keypress makes several.
  - Full renders happen on every 1 s tick, every 250 ms while the selected row animates (run-tui.ts:825), and on every key.
- **Status:** CONFIRMED by timings and call counts. At N≤50 a keypress is under 7 ms, which feels instant. At N=200 it is about 20 ms, more than one 16 ms frame. Spinner cost at N=50 is about 4 × 6.4 ms = 2.6% of a core while a running row is selected.
- **Ticketed:** no
- **Fix sketch:**
  - Smallest fix: memoize row output per (session object, width, rung-relevant options) inside one `renderSessions` call. Most rows render the same at every rung; only module status lines change. This cuts the work by about 3–5×.
  - Next fix: in `SessionsView`, cache `controller.snapshot().sessions` and `visibleSessions()` per controller revision. A counter in `refresh`/mutations would do it, and `snapshot()` would return the same array until it changes.
  - Optionally cache `noColor()` once at module load. Tests that toggle `NO_COLOR` need care.
  - Files: layout.ts, controller.ts, sessions-view.ts.
- **Effort:** M
- **Impact:** Every user on every frame. Felt latency only appears at about 100+ rows, which archived trees with subagents can reach. Below that, the cost is CPU and battery.

## 5. Opening a session (Enter) is a long serial chain of tmux calls and a full refresh
- **Story:** 3 (switching is fast).
- **Evidence:**
  - `switchInsideTmux` (run-tui.ts:577) first runs `touchByTmuxSession` → `mutateRegistry`. That pauses the refresh loop, waits for any in-flight tick, takes the lock, writes, then runs `refreshDashboard()`: a full `controller.refresh()` (tmux list-sessions plus heartbeat reads) and `afterRefresh`, which can make more tmux calls.
  - Only after that does `sidePanes.handoff` run (side-pane-lifecycle.ts:393–405), and it is serial:
    1. `pausePresence`
    2. `reconcileSidePanes`: list-panes, plus list-clients when there are pins
    3. `revealAndAcknowledge`: another `touchSession` → a second mutateRegistry with a full refresh, plus an acknowledge mutation if the session was waiting
    4. `configureManagedSession`: reads theme files, then 1 tmux `set` exec
    5. `removeSidebarReturnBinding`
    6. `switchClientWithReturn`
  - A counting fake exec records 12 sequential tmux execs inside `switchClientWithReturn`: 3× display-message, 4× list-keys, 4× bind-key, then switch-client.
  - Rough total: about 20 sequential subprocesses at about 6 ms each, plus 2–3 lock-and-write cycles and 2–3 full refreshes. That is about 150–250 ms.
- **Status:** CONFIRMED for the tmux-call count (fake exec) and the duplicate touch (code read). SUSPECTED for the end-to-end wall time. Timing `Enter` against a scratch tmux server would prove it.
- **Ticketed:** no
- **Fix sketch:**
  - Drop the outer `touchByTmuxSession` in `switchInsideTmux`, because `handoffNow` → `revealAndAcknowledge` already touches the session. Better: fold touch and acknowledge into one mutation.
  - Batch the four `list-keys` reads and the four `bind-key` writes into one tmux invocation each, using `\;` chaining.
  - Files: run-tui.ts, side-pane-lifecycle.ts, tmux.ts.
- **Effort:** S for the duplicate touch. M for batching.
- **Impact:** The daily `Enter` loop for every user inside tmux.

## 6. Cold start and every `pi-hub` subcommand load the whole pi-coding-agent package (~330 ms)
- **Story:** 3 (startup is fast).
- **Evidence:**
  - cli.ts:13 statically imports `runTui`. That imports src/tui/theme.ts, which imports `SettingsManager`/`DefaultResourceLoader` from `@earendil-works/pi-coding-agent`.
  - Measured `import("@earendil-works/pi-coding-agent")` at 329 ms, against 46 ms for pi-tui. The whole run-tui module graph takes 352 ms.
  - `node dist/src/cli.js --help` takes 0.72 s real time.
  - Startup also runs `controller.refresh()` (26 ms cold), `loadGlobalThemeCatalog` (19.5 ms, 27 themes), and about 15 awaited config reads. Each re-reads config.json; together they take under 1 ms.
- **Status:** CONFIRMED (timed)
- **Ticketed:** no
- **Fix sketch:** Use a dynamic `await import("@earendil-works/pi-coding-agent")` inside `loadGlobalThemeCatalog`, `readGlobalPiThemeSetting` and `saveGlobalPiTheme` in theme.ts. Also lazy-import `runTui`/`runWeb` in cli.ts, so other subcommands skip both graphs. The TUI still pays the cost at startup, but the dashboard can paint first: start the theme catalog load in parallel with `controller.refresh()`.
- **Effort:** S
- **Impact:** Every dashboard launch, including the restart-from-return-key path, and every CLI subcommand.

## 7. The live TUI repaints the whole frame on every refresh tick, even when nothing changed
- **Story:** 2.
- **Evidence:**
  - `startRefreshLoop` (refresh-loop.ts:15–19) always calls `tui.requestRender()` after a tick.
  - `afterRefresh` (run-tui.ts:443) also starts `view.refreshInteraction()`, which calls `requestRender` again when the bridge answers (sessions-view.ts:767).
  - The pi-tui diff stops terminal writes when lines are unchanged (tui-main-screen.js:321–341), so there is no flicker. But each tick still runs a full `renderFrame` (2.4–6.4 ms at N=20–50), and the projection cache is keyed on registry identity (sessions-view.ts:2583), which `loadRegistry` replaces every tick.
  - Combined with finding 1, nothing on this path can short-circuit.
- **Status:** CONFIRMED by code read. The CPU share is small, about 0.5% of a core at N=50.
- **Ticketed:** no
- **Fix sketch:** Have `controller.refresh` return `changed` by comparing the registry snapshot string, which `updateStore` already computes, plus the live-detail maps. Request a render only when something changed, a minute boundary passed for ages, or the bridge state changed. Files: controller.ts and refresh-loop.ts.
- **Effort:** S–M
- **Impact:** Low by itself. It is worth doing together with findings 1 and 4.

## 8. Stale per-session state files are never pruned
- **Story:** 2 (housekeeping). Not a hot-path cost.
- **Evidence:**
  - Live state has:
    - 245 heartbeat files. Only 29 match registry rows; the median age is 209 days.
    - 4 orphan `*.tmp` heartbeat files.
    - 382 files under `session-summary/`. They belong to the retired pi-session-summary package, were last written Jun 12, and no src code refers to them.
    - 88 `interactions/*.sock` entries for 29 rows.
    - 2 leftover `registry.json.*.tmp` files and old `.bak`/`.corrupt` files.
  - Deletion (session-lifecycle.ts:451, 597) and archive pruning (controller.ts:489–496) remove only the heartbeat and name-command files of rows they remove. Heartbeats from sessions that never reached the registry, and sockets of crashed Pi processes, stay forever. `cleanupRetiredSessionMetadata` removes `session-metadata/` only, not `session-summary/`.
  - Reads are keyed by registry id (session-observation.ts, heartbeat.ts:28), so the cost does not grow with the stale files. Reading the whole directory would take 5.4 ms, against 1.3 ms for the registry rows.
- **Status:** CONFIRMED
- **Ticketed:** no
- **Fix sketch:** Extend `cleanupRetiredSessionMetadata` (state-migration.ts) to remove `session-summary/` once. At dashboard start, unlink heartbeat files whose id is not in the registry and is older than about 1 day, and `*.tmp` files older than 1 hour. Do not touch sockets: the extension owns them and checks their inode on close.
- **Effort:** S
- **Impact:** Low. Disk clutter only. It makes manual debugging of state dirs confusing.

## Checked and found solid
- Heartbeat intake reads one file per registry row with a 2 s abort and in-flight dedupe (session-observation.ts:15–27). It does not scan the directory, so 245 stale files cost nothing.
- Tmux presence uses one `list-sessions` per tick, not one `has-session` per row (tmux.ts:58–70).
- Usage snapshots are cached by mtime and size (usage.ts readUsageDir). The 540 KB history file is not re-parsed each tick.
- `readWebStatuses` takes 0.03 ms with no spawn: a `kill(pid,0)` check plus a localhost probe.
- The SAID/live-message bridge reads only the selected session, at most once a second, with one request in flight (conversation.ts:44). It is called on each tick and on selection change. The extension side is cheap (`structuredClone` of pending requests, plus a last-assistant scan).
- Spinner animation changes only 2–3 of 50 lines per 250 ms frame. The pi-tui diff writes only those lines, there is no full-screen clear, and renders are capped at 16 ms. Only the selected visible row animates, and an unfocused dashboard stops it.
- In the extension (src/extension/index.ts):
  - Heartbeats are written every 15 s, plus lifecycle events, plus tool start/end debounced at 750 ms. Writes are serialized through `heartbeatWrite` and contain no tool output.
  - The heartbeat body walks the branch about 3 times and builds one projection. On a real 699-entry, 105 MB session that takes 0.2 ms.
  - The 1 s command timer reads 2 small files per session. Hot event handlers make no synchronous fs calls.
- The registry write guard works as designed when heartbeats are consistent. Finding 1 is a hole in it, not a missing guard.
- Undo (session-undo.ts) compares fields, not `updatedAt`, so the churn in finding 1 does not break undo.
- The web SSE `publish` skips unchanged snapshots by key, so registry churn does not push frames to phones.
- `startDashboardActionLoop` at 250 ms makes one `readFile` that gets ENOENT. That is negligible.
