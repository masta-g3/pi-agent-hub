**Feature:** perf-002 → Tmux spawns
**Session:** 01a27572-50e7-7064-86b5-6925e4818d43
**Worktree:** set by the orchestrator per ticket (branch `perf-002`, based on `perf-integration`)
**Start branch:** perf-integration
**PR target:** perf-integration (integration PR targets `main`)
**Epic doc:** agent-work/plans/perf-000.md (read it first; its limits bind this plan)

# perf-002: batch tmux calls on startup, idle, pin and Enter paths

Evidence: `agent-work/tickets/perf-assessment/tmux-extension.md` findings 1, 3, 5, 6 and `refresh-io.md` finding 1. One tmux spawn costs 7–10 ms; a chain of commands in one invocation costs the same as one.

## Approach

1. **Startup status-bar sync** (`src/app/session-commands.ts` `syncManagedSessionStatusBars`): replace the per-row sequential `has-session` with one `listSessions()` snapshot; configure the present sessions in parallel (each configure is already one chained process) with bounded concurrency. Same sessions, same values. Measured 670 ms → ~60 ms; this sync blocks Enter/pin/follow in the serialized queue and repeats on each theme change.
2. **Attention counts** (`src/app/run-tui.ts` `syncAttentionCounts`, `ATTENTION_COUNT_RESYNC_MS`): add `#{@pi_hub_needs}` to the `list-sessions` format the refresh already runs (`src/core/tmux.ts`), expose the observed value on the presence result, and write only where the observed value differs from the desired one. This keeps the repair the 15 s blind resync exists for (a restarted tmux session that lost its option) with no periodic burst; remove the 15 s clear. Send the needed writes of one tick as one chained tmux invocation; on chain failure fall back to the existing per-session calls (a session can vanish mid-chain). The presence parser must stay tolerant of an unset option and of tab characters as today.
3. **Border status and unbinds** (`src/core/tmux.ts` `setWindowPaneBorderStatus`, the two per-key unbind loops near the sidebar/return binding removal): one chained invocation each. Use `unbind-key -q` only if the minimum supported tmux (3.1) has it; otherwise keep ignoring per-key errors another way without extra spawns. Semantics must match what the current loops ignore or require.
4. **Enter path** (`switchClientWithReturn` in `src/core/tmux.ts`): merge the three `display-message` reads into one call when they target the same client context. Keep the resulting values identical.
5. **Ack + touch** (optional): fold the view's separate `acknowledgeSession` before handoff into the `touchSession(id, now, read)` write only if the busy/"marking read" UI and undo behavior stay identical; otherwise skip and log.

Not in scope: presence-loop interval, reordering Enter around the registry write, passing inspected windows through side-pane primitives unless trivially safe.

## Plan review amendments (binding; they override the Approach where they differ)

- Item 3: tmux 3.1 has no `unbind-key -q`, and a failing command aborts a chain. **Keep both unbind loops as they are.** Batch only the border-status commands, and only if a chain keeps the current per-command error handling (`pane-border-lines` is unsupported on 3.1, so a chain must not make that failure skip later options). If that cannot be shown safe, drop item 3 entirely.
- Item 1: parallel status-bar sync must drain **all** started workers before it returns or reports a failure, so the serialized side-pane queue is never released while a worker still writes options. Target exact listed session names so a vanished session cannot match another by prefix.
- Item 2: keep the bookkeeping that clears positive badges at shutdown: track confirmed positive values whether they were observed or written (a badge inherited from an earlier dashboard that already matches must still be cleared on shutdown). Treat "option missing" with a desired count of zero as unchanged. Never compare against an unknown presence result; skip that tick.

## Reuse

- `chainCommands` and `listSessions` in `src/core/tmux.ts`; the recording fake `TmuxExec` used by `test/tmux.test.ts`, `test/side-pane*.test.ts`, `test/session-commands.test.ts`, `test/run-tui.test.ts`.

## Context Files

- Core: `src/core/tmux.ts`, `src/app/session-commands.ts`, `src/app/run-tui.ts` (attention-count part only), `src/app/session-observation.ts` (presence fields only), `src/app/side-pane.ts`, `src/app/side-pane-lifecycle.ts`
- Reference: `docs/STRUCTURE.md` (tmux, side-pane, attention delivery paragraphs), `docs/CONFIG.md`

## Implementation Phases

### Phase 1: Baseline
- [ ] With the recording fake exec, count spawns for: startup sync at 70 rows, 60 idle ticks, pin first, close last, follow, unfollow, Enter. Record in `agent-work/tickets/perf-002/validation.md`.

### Phase 2: Startup sync
- [ ] Failing test: sync over N rows uses one `list-sessions` and no `has-session`, and configures exactly the present sessions with the same commands as before.
- [ ] Implement; verify the measured proxy time.

### Phase 3: Attention counts
- [ ] Failing tests: unchanged counts over many ticks issue zero `set-option`; a session whose observed option is missing or differs gets exactly one write; a changed count gets one write; chain failure falls back per session.
- [ ] Implement the format field, the presence value and diff-only writes; remove the blind resync.

### Phase 4: Chains
- [ ] Failing tests for spawn counts of border status, unbind sets and the merged `display-message`, asserting the same tmux commands and arguments are issued (order preserved).
- [ ] Implement; optional ack/touch merge only under the stated condition.
- [ ] Verify: `npm test`; record after-counts.

## Acceptance Criteria

- [ ] Startup status-bar sync issues one presence query and no sequential `has-session`; proxy time at 70 rows drops by at least 80%.
- [ ] An idle dashboard with unchanged attention counts issues zero attention `set-option` spawns across 60 ticks, and a session whose tmux option was lost is repaired within one tick.
- [ ] Pin-first, close-last, unfollow and Enter each use fewer spawns than baseline, with the same set of tmux commands and arguments in the same order.
- [ ] `npm test` and `npm run typecheck` pass.

## Reflection Candidates

- `docs/STRUCTURE.md`: the `list-sessions` format string and the attention-count resync description.

## Discovered Work
