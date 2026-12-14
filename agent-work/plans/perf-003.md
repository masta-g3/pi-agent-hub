**Feature:** perf-003 → Refresh tick
**Session:** 01a27572-50e7-7064-86b5-6925e4818d43
**Worktree:** set by the orchestrator per ticket (branch `perf-003`, based on `perf-integration`)
**Start branch:** perf-integration
**PR target:** perf-integration (integration PR targets `main`)
**Epic doc:** agent-work/plans/perf-000.md (read it first; its limits bind this plan)

# perf-003: cheaper one-second refresh and faster first paint

Evidence: `agent-work/tickets/perf-assessment/refresh-io.md` findings 2–5. The tick runs every second in the TUI and again in `pi-hub web`. Depends on perf-002 (already merged into the integration branch; it changed presence fields in `session-observation.ts`/`tmux.ts`).

## Approach

1. **Heartbeat cache** (`src/app/session-observation.ts`, `src/core/heartbeat.ts`): `stat` each heartbeat file and reuse the parsed result while `{mtimeMs, size, ino}` are unchanged, like `readUsageDir` in `src/core/usage.ts`. Freshness stays correct because staleness compares `updatedAt` with `now` each tick. Drop entries for ids no longer requested. Keep the existing abort/timeout path for stalled reads. Measured 4.6 → ~0.7 ms CPU per tick (14.9 → 2.2 at 200 rows). The cache belongs to the long-lived observer (controller), not to module state, so `pi-hub explain` and tests stay uncached.
2. **Registry parsed once per unchanged tick** (`src/app/controller.ts` refresh, `src/core/registry.ts`, `src/core/atomic-json.ts`): avoid the second read+parse inside `updateStore` when the tick has nothing to change. Preferred shape: compute the transformation on the pre-lock snapshot; take the lock (and re-read, re-apply) only when a row would change. The lost-update guard (`observedUpdatedAt`) and the "re-read under lock" rule for real changes must stay. Skip this item if it cannot be done without weakening either.
3. **Web status probe** (`src/app/run-tui.ts` `afterRefresh` → `readWebStatuses`): stop the HTTP probe every second. Keep the cheap directory/pid check each tick; do the HTTP probe when the status listing changes, right after start/stop web actions, and otherwise at most every 15 s.
4. **Double refresh after mutations** (`src/app/refresh-loop.ts` `createRegistryMutator`): `resume()` starts the interval without an immediate tick, because the mutator has just refreshed.
5. **Startup** (`src/app/run-tui.ts` before `tui.start()`): run the independent awaits (config reads, skill pool, MCP catalog, repo history, web statuses, tmux ownership, appearance, and the theme catalog load) concurrently instead of in sequence. Do not paint with a fallback theme. Keep any ordering that is a real dependency.

## Plan review amendments (binding; they override the Approach where they differ)

- Item 2 is **dropped** unless done this way: keep the locked re-read every tick; only skip the second `JSON.parse` when the bytes read under the lock are exactly equal to the bytes parsed before the lock. No unlocked no-op path. Keep `observedUpdatedAt`. Test an external rename/edit during an otherwise no-op tick.
- Item 3 is **dropped** (a live pid and unchanged record do not prove the port still serves the same instance; throttling changes timing). Remove its acceptance criterion.
- Item 1: run the stat inside the existing single-flight/abort guard for that id; cache only completed, non-aborted reads; include `ctimeMs` in the identity. Tests assert stale evidence and live-field clearing, not only a status flip.
- Item 4: skip the immediate resume tick only after the post-action refresh **completed** (and reported health); when the action or refresh throws, keep today's behavior. Some web actions in `src/web/run-web.ts` run a required preflight refresh: leave those. The criterion is "one post-action refresh", and the failure path is tested.

## Reuse

- The stat-gated cache pattern in `src/core/usage.ts`; `createRefreshLoop`/`createRegistryMutator`; `test/refresh-loop.test.ts`, `test/session-observation.test.ts`, `test/controller.test.ts`, `test/web-status.test.ts`, `test/run-tui.test.ts`.

## Context Files

- Core: `src/app/session-observation.ts`, `src/core/heartbeat.ts`, `src/app/controller.ts`, `src/app/refresh-loop.ts`, `src/app/run-tui.ts`, `src/core/web-status.ts`
- Reference: `src/core/usage.ts`, `src/core/atomic-json.ts`, `src/web/run-web.ts` (shares the controller), `docs/STRUCTURE.md`

## Implementation Phases

### Phase 1: Baseline
- [ ] Throwaway benchmark on copied state and a synthetic 200-row fleet: tick wall/CPU ms, fs reads per tick (monkeypatched counters), HTTP probes per minute, refreshes per user mutation, time from process start to `tui.start()` (instrumented, no live tmux). Record in `agent-work/tickets/perf-003/validation.md`.

### Phase 2: Tick
- [ ] Failing tests: an unchanged heartbeat file is read once across many ticks; a rewritten file (atomic rename) is re-read on the next tick; a deleted file reads as missing; a heartbeat going stale by time still flips status without a re-read.
- [ ] Implement the heartbeat cache.
- [ ] Registry single-parse item, with a test that a concurrent external registry change between observe and apply is still not lost.
- [ ] Verify tick numbers.

### Phase 3: Probes
- [ ] Failing tests: one post-action refresh per successful mutation; unchanged behavior when the action or refresh throws.
- [ ] Implement item 4.

### Phase 4: Startup
- [ ] Parallelize the startup awaits; verify start-to-`tui.start()` time and that the first frame uses the same theme as before.
- [ ] Verify: `npm test`, `npm run typecheck`; record after-numbers.

## Acceptance Criteria

- [ ] On an unchanged fleet, heartbeat file reads per tick drop from one per row to zero (stats only), and tick CPU drops by at least 40% on the copied real fleet.
- [ ] Status results (including stale/missing/error transitions and evidence) are identical to the uncached path for the same inputs.
- [ ] No lost update: a registry change made by another process between observation and apply survives a tick.
- [ ] A successful user mutation triggers one post-action refresh, not two.
- [ ] Start-to-first-paint time drops measurably, and the first frame is byte-identical to before.
- [ ] `npm test` and `npm run typecheck` pass.

## Reflection Candidates

- `docs/STRUCTURE.md`: heartbeat intake paragraph (stat-gated cache) and the web-status probe cadence.

## Discovered Work
