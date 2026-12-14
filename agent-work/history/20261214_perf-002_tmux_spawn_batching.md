**Feature:** perf-002 → Tmux spawns
**Epic doc:** agent-work/plans/perf-000.md
**Branch:** perf-002 (target perf-integration)
**Evidence:** `agent-work/tickets/perf-002/validation.md`

# perf-002: batch tmux calls on startup, idle, pin and Enter paths

## Implemented

- **Startup status-bar sync** (`src/app/session-commands.ts`): one `listSessions()` replaces per-row `has-session`. Up to 8 concurrent `configureManagedSessionStatusBar` workers target exact `=<name>:`; all workers drain before the sync returns or throws its first failure. 70 rows: 720 ms → 69 ms.
- **Attention counts** (`src/core/tmux.ts`, `src/app/run-tui.ts`, `src/app/controller.ts`, `src/app/session-observation.ts`, `src/core/types.ts`): `list-sessions` also reads `@pi_hub_needs`, with any non-digit value rendered as `x`. The value travels as `attentionOption` on presence results; it is not status evidence and is not persisted. `SessionsController.observedAttentionOptions` is `undefined` after a tick with unknown presence. `syncAttentionCounts` writes only where the desired count differs from the observed option or the last confirmed value. It keeps `confirmed: Map<name, value | undefined>` and holds a positive value across a failed write. `setSessionAttentionCounts` sends one tick's writes as one chained process and retries per session on failure. The 15 s blind resync is removed. Idle writes at 55 parents over 60 ticks: 275 → 0.
- **Border chrome** (`setWindowPaneBorderStatus`): one chained process. The first failing option stops the rest, the same as the old sequential awaits, which matters for tmux 3.1 `pane-border-lines`. The unbind loops are unchanged.
- **Enter** (`switchClientWithReturn`): `currentTmuxContext()` reads `#{client_name}\t#{client_width} #{client_height}\t#{session_name}` in one call, session last so a tab stays in the name. It replaces `currentTmuxClient()` and `clientSize()`.
- Spawns before → after: pin first 26→18, close last 21→17, follow 29→21, unfollow 23→19, Enter 10→8. Command sequences are identical to `edff299`, except Enter's merged read.

## Decisions

- Item 5 (fold the acknowledgement into the handoff touch) was skipped, as approved. The view's "marking read..." busy path depends on the separate acknowledgement.
- "Same commands" for Enter means the same commands apart from the merged `display-message` (confirmed by the parent).

## Review fixes

code-critic found 4 issues, all fixed: a stale observation across queued syncs could skip a clear; a failed clear could drop the confirmed badge; a tab in the `@pi_hub_needs` value could shift fields; a tab in the session name could shift the merged read.

## Reflection

`docs/STRUCTURE.md` was updated in place: the `list-sessions` fields, diff-only attention writes, and the status-bar sync draining. One full `npm test` run had a single failure that did not reproduce in later runs and was not captured; no action.

## Discovered Work

None.
