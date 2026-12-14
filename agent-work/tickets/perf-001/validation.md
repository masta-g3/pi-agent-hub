# perf-001 validation

Throwaway benchmark: `mktemp -d` dir with a copy of `registry.json`, `config.json`, `ui-state.json` (65 rows: 55 parents, 10 subagents) and a synthetic 200-row fleet; `PI_AGENT_HUB_DIR` points at the copy. It imports the built `dist`, fixes `now`, uses `darkTheme`. Machine: Apple Silicon, Node 26. Script removed after the run.

Golden set: 588 frames = {color, `NO_COLOR`} × {real, synthetic 200} × 7 sizes (30x10 … 300x90) × 21 states (initial, 6× `j`, `k`, details, board, board `j`, back, repo grouping, palette, palette search, palette closed, filter typing, filtered, filtered `j`, filter cleared, help).

## Before (base `edff299`)

| measure | value |
|---|---|
| golden sha256 | `ee30751f…cc28f` (588 frames, deterministic over two runs) |
| render real 80x24 / 200x60 / 300x90 (median) | 2.02 / 2.18 / 2.56 ms |
| render syn200 80x24 / 200x60 / 300x90 | 4.75 / 6.38 / 6.34 ms |
| key+render real 200x60 / syn200 200x60 | 2.38 / 7.18 ms |
| renders per idle tick (loop render + poll) | 2 |
| renders per `j` (input render + poll) | 2 |
| B load delay after leaving hung A (1 s tick) | 5002 ms |

## After (all perf-001 changes)

| measure | value |
|---|---|
| golden sha256 | `ee30751f…cc28f`, `cmp` byte-identical to before (588 frames) |
| render real 80x24 / 200x60 / 300x90 (median, 3 runs) | 0.81–0.92 / 0.82–0.85 / 0.84–0.85 ms |
| render syn200 80x24 / 200x60 / 300x90 | 1.60–1.73 / 1.74–1.79 / 1.67–1.69 ms |
| key+render real 200x60 / syn200 200x60 | 0.91–0.93 / 1.91–2.00 ms |
| renders per idle tick (loop render + poll) | 1 |
| renders per `j` (input render + poll) | 1 |
| B load delay after leaving hung A | 1.6 ms |

Real fleet at 200 columns: 2.18 → 0.83 ms median (−62 %). Synthetic 200 rows: 6.38 → 1.77 ms (−72 %).

Per-item ablation (each item removed from the final build, 200x60, two alternating runs):

| removed item | real render | syn200 render | syn200 key+render |
|---|---|---|---|
| none (final) | 0.87–0.99 ms | 1.73–1.83 ms | 1.80–2.09 ms |
| `NO_COLOR` once per styles | 1.00–1.02 ms | 2.08–2.43 ms | 2.31–2.72 ms |
| unfiltered projection slot | 1.02–1.10 ms | 2.36–2.56 ms | 3.15–3.33 ms |

The `pad()` fast path accounts for the rest (phase-2 build without it is the "before" row minus the other two).

Checks: `npm run typecheck` and `npm test` (2213 tests) pass.

## After review fixes

The grapheme-safe fast path (`CLUSTER_SAFE` allowlist) costs a little: real 200x60 0.92–0.98 ms against a base of 2.12–2.49 ms in the same session (−56 to −61 %); syn200 2.0 ms against 5.4–5.8 ms. The golden hash matched across both builds. Renders per tick and per key stayed at 1, and B loaded 1.3 ms after leaving the hung A.
