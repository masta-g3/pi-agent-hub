**Feature:** orch-view-001 → Orchestrator run display
**Session:** 01a24ef5-fbfe-7701-a771-0b8cd33e4de1
**Worktree:** /Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9 (hub and rules, branch `orch-view-001`)
**PRs:** masta-g3/pi-agent-hub#39, masta-g3/rules#12 → `main`

Design deck: `agent-work/decks/orchestration-display.html`.

## Outcome

Orchestrator rows show how far a run is and which ticket is stuck, instead of a green row with an age that never changed.

- **Row:** an accent `⊛done/total` badge after the title marks an orchestrator in every state (it replaces the muted marker and, on rows, `↳N`). A red `×N` counts failed descendant subagents without promoting the owner. The age is the last ticket move.
- **RUN line:** a gauge with one cell per ticket (committed, active by step, `▲` over its step limit, `×` failed or parked, `□` queued), then one named ticket: parked > failed runner > longest past its limit > slowest open > all committed (`◆ #N merged` only for a merged PR). Narrow panes give each kind a share of the cells, at least one each, or drop the gauge; the named ticket goes last.
- **Card:** RUN (gauge, count, PR and state), STEPS, DOING, BLOCKED, then TICKETS (step, time in step, runner DOING), with committed and queued tickets folded. No run stepper, TIX, NOW or SUB for orchestrators. The board recap and the board and pin workspace use the same RUN line.
- **Stall limits:** `dashboard.stallMinutes`, any 1–16 character step short, defaults PL 30, EX 45, RV 45, RF 30, CM 15 (from one observed hour: review 19–48m, reflect 3–28m). A stall is a warning tone only: never attention, placement, ordering or a notification.
- **Producer-owned steps:** Hub keeps no list of step names. The run's `stepOrder` comes from the producer entry's `steps`; unknown steps sort last, and a live runner counts as ahead only under a known order.
- **Rules:** `set_orchestration` stamps each ticket's `since` when its state or step changes, and accepts `blocker` and `prState`; the run lens carries `tickets` and `pr`. Sub-steps never repeat a step name: Plan `inspect · scope · draft · audit · revise · ◇ confirm`, Execute phases only, Review `audit · fix · ◇ accept`, Reflect `audit · update`, Commit `archive · record · push`. Every critic launch moves its step to `audit`, and the critic pass shows once, as the stepper's `pass`.

## Code

- `src/core/run-view.ts` `runView()`: producer tickets (or older nodes plus ticket ids) overlaid with live runner facts → counts, gauge order, named ticket, last move.
- `src/core/heartbeat.ts`: parses run `tickets`, `pr`, `stepOrder`; `RUN_STEP_MAX` bounds step shorts and stall keys.
- `src/tui/render-model.ts` `orchestratorRun()`, `failedSubagentCount`; `src/tui/layout.ts` `orchestratorBadge`, `runGauge`, `runException`, `runRosterLine`, `runCardLines`, `boardRunRecap`.
- `src/core/config.ts` `effectiveStallMinutes()` and validation.
- Rules `extensions/workflow-runtime/core.ts` and `index.ts`; skill `pi/skills/workflow-orchestrator/SKILL.md` documents `blocker` and `prState`.

## Validation

- Hub `npm test` 2141 pass; `npm run package:check` passes. Rules node tests 54 pass; `uv run pytest -q` 76 pass.
- The live fleet renders through the branch build at 50, 80, 100 and 131 columns and on the board at 140, with every line inside the pane.
- Code critic: seven findings on the first build, one on the step order, eight in review; all fixed. The final pass was LGTM.

## Acceptance Criteria

- [x] Both branches contain the latest `main` and merge without conflicts.
- [x] Hub has no built-in list of step names; `stallMinutes` accepts any 1–16 character step short and rejects non-whole or non-positive minutes.
- [x] Hub and Rules test suites and the package check pass.
- [x] The live fleet renders inside the pane at 50, 80 and 131 columns and on the board at 140.
- [x] One PR per repository targets `main`.

## Follow-up

- Workflow sessions: badge, gauge, time in step and stall for every workflow step; Rules stamps `stepSince`.
- Web parity for the orchestrator display.
- Declined: a ticket for the flaky `test/repo-picker.test.ts` browse test (failed once under a full run, passed 5 times alone).
