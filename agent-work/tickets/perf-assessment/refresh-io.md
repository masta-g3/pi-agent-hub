# Refresh loop, I/O and persistence — performance assessment

Scope: `src/app/refresh-loop.ts`, `controller.ts`, `run-tui.ts`, `session-observation.ts`, `attention-delivery.ts`,
`state-sweep.ts`, `src/core/{heartbeat,registry,atomic-json,status,usage,config,session-context,worktree*,pi-session-name}.ts`, theme refresh.
Read-only. All numbers come from throwaway scripts against built `dist/` with `PI_AGENT_HUB_DIR` set to a **copy** of live state
(registry 71→64 rows after the first pruning tick, 64 heartbeats, 650 KB usage history) and a synthetic 200-row fleet
(120 parents + 80 subagents, real heartbeat bodies). fs calls and `child_process` were counted by monkeypatching. Machine: macOS, Node 26.7.

## Headline numbers

| Measure | 59-session real copy | 200 synthetic |
|---|---|---|
| Tick interval | 1 000 ms (`refresh-loop.ts:37`), guarded against overlap | same |
| `controller.refresh()` wall, median / p90 | 14.6 / 18.9 ms | 19.9 / 21.7 ms |
| `controller.refresh()` CPU per tick | 10.7 ms | 27.6 ms |
| fs per steady tick | 73 `readFile`, 2 `stat`, 1 `readdir`, 2 `mkdir`, 1 `writeFile`, 1 `unlink`, 1 `rmdir`; **0 registry writes** | 202 `readFile`, same rest |
| Bytes read+parsed per tick | ~485 KB (registry 2× ≈ 264 KB + all heartbeats ≈ 220 KB) | ~1.29 MB |
| Subprocesses per refresh | 1 (`tmux list-sessions`) | 1 |
| Full view render after each tick | 2.2–2.5 ms (W=100–220) | 6.2 ms |
| First `controller.refresh()` at startup | 27–31 ms | — |
| Heap over 600 ticks + renders | 14.2 → 14.5 MB (stable) | — |

Live idle CPU (sampled with `ps` over 30 s and 60 s, no interaction): dashboard TUI **2.2–2.3 % of a core**; tmux server
2.6 % at the same time; headless `pi-hub web` averages 1.1 % (42 min CPU over 2 d 14 h). The TUI process holds 242 MB RSS.

Estimated idle subprocess spawns from the TUI alone (inside tmux): 60 `tmux list-sessions` + ~120 `tmux list-panes;list-clients`
(side-pane presence loop, 500 ms) + **~220 `tmux set-option` (attention-count resync)** + 12 `/usr/bin/defaults` ≈ **410 spawns/min**.

## Findings (ranked)

### 1. MEDIUM (HIGH at 100+ sessions) — attention-count resync spawns one `tmux set-option` per live parent every 15 s
- Where: `src/app/run-tui.ts:113` (`ATTENTION_COUNT_RESYNC_MS = 15_000`), `:115-133` `syncAttentionCounts`, called from `afterRefresh` `:471`.
- What: every 15 s the cache is cleared and `setSessionAttentionCount` runs for **every** present parent (`otherRequestCounts`
  emits an entry per present parent, value 0 or N), even when nothing changed.
- Measured: 61 simulated 1 s ticks over the real fleet → **275 `set-option` calls** (55 present parents × 5 resyncs). Issuing
  55 parallel tmux spawns costs ~33 ms Node CPU and **25–30 ms synchronous event-loop time** (spawn setup is synchronous), so
  keystrokes that land in that window wait up to ~30 ms; at 200 sessions it scales linearly (~100 ms burst). Each spawn is also a
  tmux client connection that the tmux server must handle (tmux server showed 2.6 % idle CPU).
- Frequency: burst every 15 s, forever, in every dashboard process that owns the `pi-agent-hub` tmux session.
- Fix (identical behavior): the refresh already runs `tmux list-sessions -F …` every second (`tmux.ts:56`). Add `#{@pi_hub_needs}`
  to that format, expose it on the presence result, and in `syncAttentionCounts` set only where the observed tmux value differs from the
  desired count. That covers the "restarted tmux session lost its option" case the resync exists for (`run-tui.ts:112` comment) with
  zero extra spawns, and the 15 s clear can go. Lower-effort alternative: also skip sessions whose `count` is 0 and were 0 last time,
  and resync only sessions whose `session_created` changed.
- Risk: low; the option is user-owned, and the change only skips writes that would set the same value.

### 2. MEDIUM — startup blocks first paint for ~0.4–0.65 s, mostly on loading the Pi package for the theme catalog
- Where: `src/app/run-tui.ts:362-436` (every `await` before `tui.start()` at `:878`); `src/tui/theme.ts:138` `loadGlobalThemeCatalog`
  → `import("@earendil-works/pi-coding-agent")` (`theme.ts:131`).
- Measured (cumulative, copied state, warm disk; 3 runs):
  `import run-tui.js` 58–75 ms → cleanup 1 ms → first `controller.refresh()` +27 ms → `defaults` appearance +6 ms →
  **theme catalog +280–520 ms** (the Pi package import alone is 283 ms) → 9 config reads +2 ms → skill pool, MCP, repo history ~1 ms →
  `readWebStatuses` (HTTP probe) +8 ms → `hasTmux` +5 ms. Total ≈ **400–640 ms before the first frame**, plus Node boot ≈ 30 ms.
  Loading the Pi package also adds **~75 MB RSS** (75 → 150 MB) that stays for the dashboard's lifetime. `NODE_COMPILE_CACHE`
  did not change the numbers materially (58 → 60 ms import, catalog still ~300 ms).
- Frequency: every dashboard start, including every return path that recreates the dashboard.
- Fix (identical end state): paint first with the theme the dashboard can resolve without the catalog (built-in dark/light, or a theme
  cached in `ui-state.json` by name), then load the catalog after `tui.start()` and apply it through the existing
  `applyDashboardThemeLocal` (the theme loop already handles a changed theme). Also run the independent awaits
  (`effective*` config reads, skill pool, MCP catalog, repo history, `readWebStatuses`, `dashboardOwnsTmuxSession`) with one `Promise.all`.
- Risk: medium-low — one frame may draw in the fallback theme before switching; avoidable by caching the last resolved theme tokens.

### 3. MEDIUM-LOW — every tick re-reads and re-parses every heartbeat and the registry, regardless of mtime
- Where: `src/app/session-observation.ts:15-26,50-58` (`readHeartbeat` per row, no cache), `src/core/heartbeat.ts:28`;
  registry read twice per tick: `controller.ts:68` `loadRegistry()` and again inside `updateStore` (`atomic-json.ts:172`).
- Measured: heartbeat read+parse for 64 rows = **4.6 ms CPU** per tick (2.2 ms wall); a `stat` of the same files = 0.7 ms.
  At 200 rows: 14.9 ms vs 2.2 ms. CPU profile of 300 ticks at 200 rows: `readJson`/`readStore`/fd close/read ≈ 25 % of samples,
  `plainTerminalText` + `session-context.boundedText` ≈ 7 %, `sessionStateKey` (JSON.stringify per row, `status.ts:124`) 3 %,
  registry `snapshot` stringify 2 %, `statusEvidenceFingerprint` 2 %.
- Frequency: every second, in the TUI **and** in `pi-hub web` (both run the same loop), so the work is doubled when both run.
- Fix: cache parsed heartbeats keyed by id with `{mtimeMs, size, ino}` like `readUsageDir` already does (`usage.ts:93`); stat first,
  re-read only on change. Freshness stays correct because `isFreshHeartbeat` compares `updatedAt` against `now` each tick.
  For the registry, keep the parsed text from `loadRegistry` and skip the second parse in `updateStore` when the file's
  `mtime/size/ino` is unchanged under the lock (or pass the text through). Saves ~60–70 % of tick CPU.
- Risk: low; rename-based atomic writes always change ino/mtime. Keep the existing 2 s abort/race path for stalled reads.

### 4. LOW-MEDIUM — the dashboard probes the web server over HTTP every second
- Where: `run-tui.ts:458` `await readWebPorts()` inside `afterRefresh` → `web-status.ts:40` → `fetch http://127.0.0.1:<port>/api/instance`.
- Measured: 2.1 ms per call; one HTTP request per second to the web process for the dashboard's lifetime, which wakes that process too.
- Fix: probe only when the `web/` status directory listing changes (readdir is cheap) or at most every 15–30 s, and immediately
  after `startWebInbox`. Behavior is unchanged except that a web server killed with SIGKILL is noticed later (the pid check still runs).
- Risk: low.

### 5. LOW-MEDIUM — opening a session waits for a full mutation cycle before `switch-client`
- Where: `side-pane-lifecycle.ts:380-407` `handoffNow` → `revealAndAcknowledge` awaits `touchSession`, which goes through
  `createRegistryMutator` (`refresh-loop.ts:52`): pause (waits for any in-flight tick) → durable write → full `refreshDashboard()` → render.
- Measured: touch through the mutator, with the loop running: **35 ms median, 42 ms max**; the touch write alone is 23 ms
  (durable write = `.prev` copy + registry, each fsync'd, plus two directory fsyncs: 4 `open`, 2 `rename`). The `switch-client`
  happens only after this, so Enter→switch is ~40–60 ms slower than necessary.
- Also: after every mutation, `resume()` starts a new loop that ticks immediately (`refresh-loop.ts:38`), so each user action runs
  **two** back-to-back full refreshes (~15 ms CPU wasted).
- Fix: in `createRegistryMutator`, let `resume()` start the interval without the immediate tick (the mutator just refreshed);
  for handoff, run the touch's refresh after the switch (await only the registry write before switching). Not observable otherwise.
- Risk: low for the double tick; medium for reordering handoff (keep the write before the switch so the return path sees it).

### 6. LOW — every tick re-renders, and runtime row objects are never reused
- Where: `refresh-loop.ts:27` unconditional `tui.requestRender()`; `controller.ts:166` `metadataRevision += 1` on every tick;
  `loadRegistry` returns freshly parsed rows, and `updateStore` returns the mutated copy even when the snapshot is unchanged.
- Measured: after an unchanged tick **0 of 69 rows** are the same object, so `sessionsWithMetadata()` rebuilds and the
  `layout.ts:1171` per-row memo misses each second. But the render itself is cheap: 2.0 ms with identical snapshot vs 2.2–2.5 ms
  after a tick (5.0 vs 6.2 ms at 200). Ages and animation need periodic renders anyway, and pi-tui diffs lines before writing.
- Fix (only if render costs grow): reuse previous row objects when a row's JSON is unchanged; bump `metadataRevision` only when a
  live-metadata map actually changes. Not worth doing alone.

### 7. LOW — theme loop spawns `/usr/bin/defaults` and re-creates Pi `SettingsManager` every 5 s
- Where: `run-tui.ts:294,856-861`; `theme.ts:113` (`defaults export NSGlobalDomain`), `theme.ts:199-201` → `SettingsManager.create`.
- Measured: 7.8 ms wall, 2.4 ms CPU per run; 1 spawn + 2 async reads + 1 each `existsSync/statSync/readFileSync` (sync fs inside the
  Pi package, ~3 KB). Suspended while another pane has focus. Fine as is.

### 8. LOW — registry lock taken every second even when nothing changes
- Where: `controller.ts:86` `updateRegistry` every tick → `withLockDir` (`atomic-json.ts:136`).
- Measured: lock cycle 0.24 ms (mkdir ×2, owner `writeFile`, `unlink`, `rmdir`); lock held ≈ 1–2 ms (re-read + mutate + 2 stringify).
  No registry write when unchanged (verified: live `registry.json` mtime constant over 60 s; no `rename`/`open` in steady ticks).
  With the TUI, `pi-hub web` and pi-tmux-subagents sharing the lock, contention is possible but short; the 25 ms poll + 5 s timeout
  never triggered in tests. Fix if wanted: skip the locked update when no row would change (compute it on the pre-lock snapshot,
  then take the lock only for a real change, re-checking inside). Not user-visible today.

## Checked and fine (do not re-investigate)
- **No overlapping ticks**: `inFlight` guard (`refresh-loop.ts:15-33`); `stop()` clears the interval and drains. Mutator serializes
  actions and pauses the loop; `resume` is skipped after `stopped`.
- **No lost updates between refresh and user mutations**: refresh applies an observation only when `observedUpdatedAt === session.updatedAt`
  (`controller.ts:525`), under the lock with a fresh re-read; user mutations also re-read under the lock. The web process uses the same lock.
- **No registry write on an unchanged tick** (`atomic-json.ts:174` snapshot comparison; `updateSession` keeps the object when its
  state key is equal, `status.ts:118`).
- **No sync subprocess on any hot path**: no `execFileSync`/`spawnSync` in `src/`; `statSync` only on path-completion input
  (`run-tui.ts:763`) and session creation; `readdirSync` only in the repo picker browse.
- **Usage**: stat-gated cache (`usage.ts:93`), warm read 0.08 ms; cold 650 KB parse 5.7 ms only when the file changes; capped at 16 files.
- **State sweep**: at most hourly, off the tick path (`state-sweep.ts:113`).
- **identifySession** socket calls run only on a fresh heartbeat whose Pi id differs from the row (0 candidates on the live fleet).
- **Timers/maps**: `pendingHeartbeatReads` deletes on settle; per-read abort timers cleared; controller maps cleared for removed ids
  and `statusEvidence` rebuilt each tick; attention `seen` filtered by live ids and capped at 512; usage cache pruned to listed files.
  Heap flat over 600 ticks (14.2 → 14.5 MB).
- **Worktree / pi-session-name**: `git` and session-file reads run only on explicit actions (finish/discard, `N` sync), never per tick.
- **Action loop** (`run-tui.ts:888`, 250 ms): one `readFile` → ENOENT when idle; negligible.

## Not measured / caveats
- The side-pane presence loop (`side-pane-lifecycle.ts:690`, 500 ms, one `tmux list-panes;list-clients` spawn per run while inside tmux)
  is outside this area; it is ~2 of the ~7 idle spawns/s. Interaction polling of the selected session (`refreshInteraction`, 1/s socket
  request) is also outside this area.
- tmux server CPU attribution to Hub spawns is inferred, not isolated.
