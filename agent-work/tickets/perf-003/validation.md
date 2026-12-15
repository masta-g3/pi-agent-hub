# perf-003 validation

All numbers come from throwaway scripts in `mktemp -d` (removed after use) against built `dist/` copies: `before` = perf-integration `2d77c53`, `after` = this branch. State was a **copy** of live Hub state (`registry.json`, 65 heartbeats, usage; 64 rows after the first tick) or a synthetic 200-row fleet (120 parents + 80 subagents, real heartbeat bodies). tmux presence was faked as all present; no live tmux session or live state was touched. fs calls were counted by wrapping `fs.promises` (`syncBuiltinESMExports`). Machine: macOS, Node 26.7.

## Tick (`controller.refresh()`, 300–600 ticks after 5 warm-up ticks)

| Measure | Before | After |
|---|---|---|
| CPU per tick, real copy (64 rows) | 8.6–9.2 ms | 2.5–3.2 ms (**−65 to −70%**) |
| CPU per tick, 200 rows | 24.2–25.4 ms | 7.5–9.4 ms (**−63 to −69%**) |
| Wall median, real copy | 4.8 ms (quiet runs) | 2.0–2.2 ms |
| `readFile` per tick, real copy | 66 (64 heartbeats + registry + usage dir walk) | **2** (registry before and under the lock) |
| `readFile` per tick, 200 rows | 202 | **2** |
| `stat` per tick | 2 | 66 / 200 (one per heartbeat) |
| Lock cycle (`mkdir`, owner `writeFile`, `unlink`, `rmdir`) | 1 per tick | 1 per tick (unchanged; amendment kept the locked re-read) |
| Registry writes on an unchanged tick | 0 | 0 |

Item 2 alone (byte-equal locked re-read reuses the pre-lock parse), measured by building `after` without the basis argument, alternating 6×600 ticks on the real copy: 3.01 → 2.72 ms CPU per tick (−10%); 200 rows ≈ 8.3 → 7.9 ms. `JSON.parse` of the 114 KB registry is 0.15 ms, a string compare 0.007 ms. Small but measured better, so kept.

## Equivalence

`controller.refresh()` at three clocks (newest heartbeat + 1 s, + 2 s, then past `HEARTBEAT_STALE_MS`) on two fresh copies of the state: the `before` and `after` builds produced **byte-identical** `snapshot().sessions` JSON (522 KB, covering `heartbeat-active`, `-error`, `-read`, `-unread`, `-stale` reasons and fresh→stale evidence) and byte-identical resulting `registry.json`.

## Post-action refresh

| Measure | Before | After |
|---|---|---|
| Refreshes per successful mutation (real loop + real mutator) | 2 (mutator refresh + resumed loop's immediate tick) | **1** |
| Refreshes when the action throws | 1 (loop tick) | 1 (unchanged) |
| Refreshes when the post-action refresh throws | 2 | 2 (unchanged) |

From `test/refresh-loop.test.ts`; forcing the immediate tick back makes both new tests fail.

## Startup (process start → `tui.start()`, no tmux, fixed `Date.now`, 15 alternating runs each)

| Measure | Before | After |
|---|---|---|
| Median | 466 ms | **434 ms** (−32 ms, −7%) |
| Min | 431 ms | 411 ms |
| p80 | 521 ms | 531 ms (noise; one slow run) |
| First frame (120 cols) | — | **byte-identical** to before in all 46 runs (one md5) |

Breakdown (after): import `run-tui.js` 79–81 ms, first `controller.refresh()` 28–29 ms, appearance 6 ms, theme catalog 283–287 ms. The catalog import dominates; running the refresh, config reads and web-status probe beside it removes them from the critical path. Painting before the catalog loads is excluded by the epic.

### After review (web probe and `ui-state.json` read restored to their original late positions)

12 alternating runs each, before = `2d77c53` built from `git archive`, each run on a fresh state copy whose registry paths under the live state dir were rewritten to the copy: median **448 → 434 ms**, min 431 → 413 ms; first frame byte-identical in all 24 runs.

## Tests

- `npm run typecheck`: pass.
- `npm test`: 2236 pass, 0 fail (baseline 2227; +9 tests); rerun after review fixes: same.
- Mutation checks: an unconditional basis in `updateStore` fails 7 lost-update tests; the original resume tick fails both new refresh-loop tests; dropping the controller's cache makes the read-once test count 4 reads.
