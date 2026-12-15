# TUI render and input path: performance assessment

Scope: `src/tui/sessions-view.ts`, `layout.ts`, `render-model.ts`, `theme.ts`, `mouse.ts`, dialogs, and pi-tui usage (`TuiMainScreen`).
Method: throwaway scripts that import the built `dist/src/**` against a **copy** of the live state (71 registry rows: 55 parents and 16 subagents), plus synthetic fleets of 200 and 500 rows (1/3 of parents have 2 subagents; mixed lifecycle and status). Tmux presence was faked as "present". Measurements used `node --cpu-prof`, `performance.now()`, monkeypatched call counters, and a fake `Terminal` that counts bytes passed to `TuiMainScreen`. Machine: Apple Silicon, Node 26.7.
Live process for reference: `cli.js tui` uses 11 min 26 s of CPU over 8 h 57 min of wall time (about 2.1 % average), with 241 MB RSS. This note covers only the render path's share of that cost.

## Summary verdict

The render path is **not** a user-visible problem at today's fleet size. One full frame takes about 3 ms for 71 rows, at any terminal size. Output is diffed. Mouse motion is never enabled. The projection cache works for keys and mouse. Two cheap and safe fixes halve the frame cost. These fixes matter mainly for idle CPU (spinner and tick renders) and for fleets of 200 or more rows, where one frame grows to 8–17 ms and starts to compete with key-repeat.

## Measured cost of one render (`view.render(W)`, warm)

| fleet | 80x24 | 200x60 | 300x90 |
|---|---|---|---|
| real, 71 rows | 2.6–2.9 ms | 3.0–3.2 ms | 3.3 ms |
| synthetic, 200 rows | 6.6 ms | 8.2 ms | 9.1 ms |
| synthetic, 500 rows | – | 15.1 ms | – |

- Keypress (`j`/`k`) plus render: about 0.3 ms more than a plain render (71 rows: 2.9–3.6 ms; 200 rows: 7.5–10.2 ms; 500 rows: 17.8 ms).
- Mouse wheel plus render, and click plus render: the same range as a keypress.
- First render after a refresh tick (projection rebuilt): 3.0–3.8 ms. A rebuild adds only 0.2 ms (71 rows) or 0.75 ms (200 rows).
- Cost scales with the number of **rows**, not the screen size. The model and command work run over every row, not only the visible rows.
- Heap stays flat: 11 → 15–16 MB, then stable, over 10,000 key+render cycles and 150 refresh ticks (with `--expose-gc`).

## CPU profile (1,500 key+render cycles, 71 rows, 200x60)

Self time: `truncateToWidth` (pi-tui) **30.7 %**, `toRenderSession` 6.7 %, GC 4.8 %, `noColor` 2.5 %, other pi-tui width helpers about 8 %. Everything else is below 2 % each.
Inclusive time: `renderSessions` 58 %, of which `truncate` 38 %, `pad` 33 %, and `wrapShell` 22 %. Also `dashboardCommands` 18 %, `commandSessions` → `buildDashboardProjection` **12 %** (19 % at 200 rows), and `buildRenderModel` 13 %.
No repeated sorting, regex, or theme derivation shows up above about 1 %.

## Findings (ranked)

### 1. MEDIUM: `pad()` runs a full ANSI truncation scan on every line, though every line already fits
- Where: `src/tui/layout.ts:3077` `pad()` → `truncate()` → pi-tui `truncateToWidth`. The main caller is `wrapShell()` at `layout.ts:83`, once per output line per frame, plus many per-field `pad()` calls.
- What happens: `truncateToWidth` takes its slow path for any styled line. The fast path covers only printable ASCII. A styled line runs `extractAnsiCode` and builds a new string grapheme by grapheme, even when nothing needs to be cut. Measurement on a 200x60 frame: all 60 lines already have the exact width `W`, and `truncateToWidth(line)` returns the same string for 60 of 60 lines. That scan costs **1.07 ms per frame**, while `visibleWidth` on the same lines costs 0.018 ms. The pi-tui ASCII-and-ANSI fast path makes that check about 60× cheaper.
- How often: every frame (key, mouse, spinner at 4 Hz, tick at 1 Hz or more).
- Fix sketch (behavior identical): `function pad(v, w) { const vw = visibleWidth(v); if (vw <= w) return v + " ".repeat(w - vw); const t = truncate(v, w); return t + " ".repeat(Math.max(0, w - visibleWidth(t))); }`. Optionally give `truncate()` the same guard.
- Verified: a patched copy of `dist` produced **byte-identical frames** across 96 renders (6 sizes from 30x10 to 300x90, with navigation and palette). Fixes 1 and 2 together: 71 rows 3.0 → **1.4–1.6 ms**; 200 rows 8.2 → **4.8 ms**.
- Risk: very low. `visibleWidth` and `truncateToWidth` use the same width rules (both from pi-tui).

### 2. MEDIUM: `commandSessions()` rebuilds the whole dashboard projection without the cache, on every frame and every key
- Where: `src/tui/sessions-view.ts:1260`. `buildDashboardProjection({...})` is called directly, not through `this.dashboardProjection()`. `dashboardCommands()` calls it once per render (workspace commands at `:659`) and once per keypress (`commandForKey(this.dashboardCommands(), data)` at `:504` and others).
- Measured: 12 % of key+render CPU at 71 rows, 19 % at 200 rows. `dashboardCommands()` costs 0.26 ms (71 rows), 0.86 ms (200 rows), and 2.2 ms (500 rows). Counters show `dashboardCommands` runs once per render and once per key, so this cost is paid twice per keypress.
- Fix sketch: use the cached unfiltered projection. Its input equals the cached one when the filter is empty. `filterDisclosure` and `selectedRepo` are no-ops without a filter. Prototype: `const unfiltered = this.dashboardProjection(snapshot, "")`. That cuts `dashboardCommands()` from 0.84 → 0.21 ms at 200 rows, with identical frames. **Caveat:** the cache has one slot. With an active filter, the filtered call and the unfiltered call would evict each other. Keep a second cached slot for the unfiltered projection, with the same key and without the filter.
- Risk: low. Exact-input equivalence must hold. Add `filter: ""` to the key only, and do not change projection inputs.

### 3. LOW–MEDIUM: idle redraws. The spinner renders a full frame 4 times per second, and each refresh tick causes 2 renders
- Spinner: `src/app/run-tui.ts:868`. The 250 ms action loop calls `tui.requestRender()` while `view.hasAnimatingSelectedRow` is true (selected row is running, visible, and the dashboard is focused). Each frame is a full `renderFrame` (about 3 ms, or 8 ms at 200 rows), so the cost is **about 12 ms/s (1.2 % CPU) at 71 rows and about 33 ms/s at 200 rows** just to rotate 1 glyph. Terminal output is small (see "Fine" below). An unfocused dashboard stops animating (`render()` sets `selectedRowAnimating = false`), which is good.
- Tick: `refresh-loop.ts:27` requests a render. `afterRefresh` (`run-tui.ts:455`) also calls `view.refreshInteraction()`, which ends with an unconditional `this.actions.requestRender?.()` (`sessions-view.ts:794`) after the bridge poll resolves. So 2 renders happen per second, even when no data changed. The second render writes 0 bytes but still costs 3 ms of CPU.
- Fix sketch (identical output): (a) Fixes 1 and 2 halve all of this. (b) In `refreshInteraction`, request a render only when `poll` actually ran and the observed state, error, or target changed. Compare references before and after the poll. (c) Optional, larger change: cache the last `layout.lines` keyed on render-model inputs, and swap only the spinner glyph. This is not recommended now, because it is complex for the gain.
- Risk: (b) is low. A missed render would show a stale card for at most 1 tick.

### 4. LOW: each selection-changing key renders twice
- `handleInput` (`sessions-view.ts:296`) starts `refreshInteraction()` when the selection changes. pi-tui already renders immediately after `handleInput`. The poll then requests a second render when it resolves (counter test: 1 extra `requestRender` per `j`). While the user holds `j` at 30 Hz key-repeat, this gives up to 60 renders/s, which is **about 18 % CPU at 71 rows and about 50 % at 200 rows**. pi-tui throttles non-input renders to 16 ms, so the real number is lower, and the frames stay smooth. Fix: same as 3(b).

### 5. LOW: projection rebuilt once per refresh tick even when nothing changed
- `dashboardProjection()` (`sessions-view.ts:2706`) keys on `snapshot.registry` identity. `controller.refresh()` reassigns `this.registry` from `loadRegistry()` and `updateRegistry()` every tick. `updateStore` returns the parsed object even when it skips the write, so identity always changes. The controller's `rowsCache` (`controller.ts:489`) also misses, because row objects are re-parsed. Measured: exactly 1 rebuild per tick and 0 per key or mouse event. Cost: 0.2 ms (71 rows), 0.75 ms (200 rows), and 2 ms (500 rows) per tick. Not worth fixing alone. A structural-sharing reload (reuse old row objects when JSON equal) would let both caches hit, but that belongs to the refresh-path investigator.

### 6. LOW: `noColor()` reads `process.env.NO_COLOR` 466 times per frame
- `theme.ts:255`, called from style helpers. It accounts for 2.2–2.5 % self time (about 0.07 ms per frame). Fix: read it once at module load or theme creation. The env var is fixed for the process lifetime, but tests may toggle it, so pass it through `createStyles` instead of a module constant. Low value.

### 7. LOW: mouse release events trigger a no-op render
- `mouse.ts` enables `?1000;1006h` (press and release only, **no motion**: 1002 and 1003 are never set). A release (`...m`) parses to `undefined` and does nothing. pi-tui still calls `requestImmediateRender()` after every `handleInput`, so each click costs 2 full renders (about 6 ms in total). The diff writes 0 bytes for the release render. Not noticeable.

## Checked and fine (do not re-investigate)
- **Diffed output.** `TuiMainScreen.doRender` compares line by line and rewrites only the range from `firstChanged` to `lastChanged`, inside synchronized output (`?2026`). Measured with a fake terminal (71 rows, 200x60): first frame 18.8 KB; same frame again **0 bytes**; spinner tick **about 2.8 KB** (2 lines change, rows 2 and 9: the card title and the list row; the range between them is rewritten); `j`/`k` about 3.9 KB; refresh tick with unchanged data **0 bytes**. No flicker path. A full clear happens only on width or height change.
- **Render coalescing.** `requestRender()` dedupes through `renderRequested` and a 16 ms throttle. Input uses `requestImmediateRender` once. No render storms were found.
- **Projection cache on input.** 0 rebuilds per key, wheel, or click. `dashboardProjection()` is called 4–6 times per event, and all of those calls are cache hits.
- **Row memo** (`layout.ts:1171`): a `WeakMap` keyed by the per-call `styles` object, so it lives for 1 render. It reuses rows across ladder rungs, and it cannot leak.
- **pi-tui width cache**: bounded at 512 entries (LRU-ish).
- **Unbounded maps**: the controller maps (`sessionContexts`, `interactions`, `liveDetails`, `metadataSources`, `statusEvidence`) drop removed ids every tick. `replyDrafts`, `questionDrafts`, and `deliveryResults` are pruned in `reconcileDeliveryResults` and similar functions (`sessions-view.ts:1572–1596`). `pendingHeartbeatReads` deletes entries on settle. The heap is flat under a long run.
- **Timers**: the follow-retarget timer and the focus-grace timer are cleared before they are re-armed. The theme loop runs every 5 s and only re-applies the theme on a key change. The dashboard-action loop runs every 250 ms and does a single `readFile` (ENOENT); that cost is trivial.
- **Sorting and regex**: `orderedSessions` and `orderRanks` stay at 1.3 % or less at 200 rows. `parseMouseEvent` uses one anchored regex per event.
- **Terminal size**: barely matters (80x24 vs 300x90 is +25 %). Row count drives the cost.

## Scaling note
Frame cost grows about linearly with the number of rows: about 0.04 ms per row, plus a fixed cost of about 0.3 ms. With 500 rows, a single key costs about 18 ms (about 9 ms after fixes 1 and 2), which nears one 60 Hz frame. Archived rows count even when they are collapsed, because `toRenderSession` maps `allRows`, not only the visible rows. If fleets of 500 or more rows are realistic, the next step is to map only visible rows plus the selected owner tree in `buildRenderModel` (`render-model.ts:693`). That is a larger change, so measure first.

Temp scripts and state copies lived in `/tmp/tuiperf.*` and have been removed.
