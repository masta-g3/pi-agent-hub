# perf-002 validation

All tmux numbers come from a recording fake `TmuxExec` or a private tmux server (`TMUX_TMPDIR` in `mktemp -d`, `-L` socket). No live Hub state or live tmux sessions were touched.

## Method

- Spawn counts: a temporary test in `test/side-pane-lifecycle.test.ts` drove `createSidePaneLifecycle` with the existing `NamedPaneTmux` fake (no pins, 160 columns) and counted `invocations` (tmux processes) and `commands` (`;`-separated commands). Removed after measuring.
- Startup sync: `syncManagedSessionStatusBars()` against a private tmux server with 70 managed sessions and a 70-row temp registry; 5 runs, median.
- Idle attention writes: `syncAttentionCounts()` over 60 one-second ticks for 55 present parents with unchanged counts.

## Before (commit edff299)

| Measure | Processes | Commands |
|---|---|---|
| pin first | 26 | 35 |
| close last | 21 | 24 |
| follow | 29 | 39 |
| unfollow | 23 | 26 |
| Enter (handoff, no pins) | 10 | 14 |

- Startup status-bar sync, 70 rows: median **720 ms** (712–735).
- Idle attention `set-option` writes, 55 parents × 60 ticks: **275** (55 at start, then 55 every 15 s).

## After

| Measure | Processes | Commands | Command sequence vs before |
|---|---|---|---|
| pin first | **18** (−8) | 35 | identical, same order |
| close last | **17** (−4) | 24 | identical, same order |
| follow | **21** (−8) | 39 | identical, same order |
| unfollow | **19** (−4) | 26 | identical, same order |
| Enter (handoff, no pins) | **8** (−2) | 12 | identical except the three `display-message` reads, now one read of `#{session_name}\t#{client_name}\t#{client_width} #{client_height}` in the same position |

Sequences were compared by running the same temporary test against a `git archive` build of `edff299` in `mktemp -d`.

- Startup status-bar sync, 70 rows: median **69 ms** (66–79), **−90%**. One `list-sessions`, no `has-session`; `status-right-length 100` confirmed on a sample session.
- Idle attention writes, 55 parents × 60 ticks with unchanged counts: **0** writes, 0 spawns.
- Lost-option repair: a session whose `@pi_hub_needs` is missing while its count is 1 gets exactly one write, on the next tick, in one tmux process.
- Private tmux server check: `list-sessions` (attention field rendered as `#{?#{m:*[!0-9]*,#{@pi_hub_needs}},x,#{@pi_hub_needs}}`) parses exit and attention fields, and a value holding a tab reads as `x`; a chained write that hits a vanished `=gone:` session falls back to per-session writes and reports `[false, true]`.
- tmux check: a failing command in a `;` chain stops the rest (`invalid option` → later options not set), the same as the sequential calls stopping at the first throw. The border chain keeps that order; a unit test covers `pane-border-lines` failing on tmux 3.1.

## Checks

- `npm run typecheck`: pass.
- `npm test`: 2212 tests, 2212 pass.
- After review fixes: `npm run typecheck` pass; `npm test` 2214 tests, 2214 pass on three runs (one earlier run had a single failure that did not reproduce).
