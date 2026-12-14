**Feature:** perf-003 → Refresh tick
**Branch:** perf-003 (based on and merged back into `perf-integration`)
**Epic doc:** agent-work/plans/perf-000.md
**Evidence:** `agent-work/tickets/perf-assessment/refresh-io.md` findings 2–5; numbers in `agent-work/tickets/perf-003/validation.md`

# perf-003: cheaper one-second refresh and faster first paint

## Shipped

1. **Heartbeat cache** (`src/app/session-observation.ts`, `src/app/controller.ts`): the controller owns a `HeartbeatCache`. Each tick stats every heartbeat inside the existing single-flight/abort guard and re-reads only when mtime, ctime, size or inode changed. Only completed, non-aborted reads are cached; ids not observed are dropped. Freshness is still judged per tick from `updatedAt`. `pi-hub explain` and tests stay uncached.
2. **Registry parse skip** (`src/core/atomic-json.ts`, `src/core/registry.ts`): `updateStore(store, mutate, basis)` always re-reads under the lock and reuses the pre-lock `readRegistry()` parse only when the bytes are identical. `observedUpdatedAt` guard unchanged. A basis caller must return a new value.
3. **One post-action refresh** (`src/app/refresh-loop.ts`, `run-tui.ts`, `src/web/run-web.ts`): `resume(refreshed)` skips the loop's immediate tick only after the mutator's refresh completed; both mutators' refresh reports `observationFailure` as the skipped tick would. On a thrown action or refresh the loop ticks at once. Web preflight refreshes unchanged.
4. **Startup** (`src/app/run-tui.ts`): independent config reads, skill pool, MCP catalog, repo history, tmux ownership, appearance, theme catalog and the first refresh run in one `Promise.all`. The web-status probe (feeds web autostart) and the `ui-state.json` read (onboarding write) stay at their original late positions.
5. Dropped per plan review: throttling the web status HTTP probe.

## Results

- Tick CPU: real copy 8.6–9.2 → 2.5–3.2 ms (−65%); 200 rows 24–25 → 7.5–9.4 ms. Heartbeat `readFile` per unchanged tick 64 → 0.
- Item 2 alone: −10% tick CPU.
- Refreshes per successful mutation 2 → 1.
- Startup median 448–466 → 434 ms; first frame byte-identical. The theme catalog import (~285 ms) is the floor.
- Before/after controller output and `registry.json` byte-identical across fresh, active, error, unread and stale states.

## Acceptance

All criteria met: zero heartbeat reads per unchanged tick and ≥40% tick CPU drop; identical status results; no lost update (external rename and in-place edit tests); one post-action refresh with failure path tested; measurable startup drop with byte-identical first frame; `npm test` and `npm run typecheck` pass.

## Review and reflection

- code-critic: restored the web probe and `ui-state.json` read positions, documented the basis contract, removed needless test sleeps.
- Docs: `docs/STRUCTURE.md` (heartbeat cache, parse skip, post-action refresh), `docs/DEVELOPMENT.md` (rewrite copied rows' `workspaceCwd` under the temporary Hub directory before refreshing a copy of real state).
