**Feature:** orch-view-001 → Orchestrator run display
**Session:** 01a24ef5-fbfe-7701-a771-0b8cd33e4de1
**Worktree:** /Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/hub (branch `orch-view-001`) and …/rules (branch `orch-view-001`); record `/Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/worktree.json`
**Start branch:** hub `main`, rules `main`
**PR target:** hub `main`, rules `main`

Design: `agent-work/decks/orchestration-display.html`.

## Status

The display, the producer fields, the stall config and the sub-step renames are built, committed and installed on both branches (hub 11 commits ahead of main, rules 3). This plan finishes the ticket for merge: remove Hub's hard-coded step names, catch up with main, verify, and open the PRs.

## Decisions

- Badge `⊛done/total` (accent) after the title marks an orchestrator in every state. It replaces the muted orchestration glyph and, on title rows, `↳N`.
- Row line 2 (RUN): a gauge plus one named ticket: parked > runner failed > the stalled ticket longest over its limit > slowest open > all committed (`◆ #N merged` only when the producer reports the PR merged).
- Gauge: squares, one cell per ticket: committed (text), active by step (accent), over limit (warning `▲`), failed or parked (error `×`), queued (dim `□`). Too narrow for a cell each: each kind takes its share, at least one cell when present.
- `×N` counts errored descendant subagents on fleet and board rows. It is a count only and never promotes the owner.
- An orchestrator row's age is the last ticket move, not the agent's own activity.
- Stall limits per step short, overridable in `config.json` `dashboard.stallMinutes`. Defaults PL 30, EX 45, RV 45, RF 30, CM 15 (one observed hour: review 19–48m, reflect 3–28m). A stall is a warning tone only: never a request, never NEEDS YOU, never a notification.
- Card: RUN (gauge, count, PR), STEPS, DOING, BLOCKED, then TICKETS (step, time in step, runner DOING), with committed and queued tickets folded. No run stepper, TIX, NOW or SUB for orchestrators.
- Producer (Rules `set_orchestration`): stamps each ticket's `since` when its state or step changes; optional `blocker` (≤60) and `prState` (`open` | `checks-failed` | `merged`). The run lens carries `tickets` and `pr`.
- A live runner whose heartbeat is newer than the ticket's `since` and reports a later step names the step; its time in that step stays blank.
- Sub-steps (Rules): Plan `inspect · scope · draft · audit · revise · ◇ confirm`; Execute phases only (no accept gate); Review `audit · fix · ◇ accept`; Reflect `audit · update`; Commit `archive · record · push`. Every critic launch moves its step to `audit`; the critic pass shows once, as the stepper's `pass`.
- **New in this plan:** step names are producer-owned in Hub. The step order comes from the orchestrator's own entry: Rules already publishes `steps` (ordered, with shorts) beside the lens-only orchestration entry, and Hub keeps it as the run's step order. Without that order Hub keeps ticket call order and never infers that a runner is ahead. `dashboard.stallMinutes` keys are any step short that a run step can carry (1–16 characters, the same bound as the parsed run `step` and `stepOrder`); a key no producer sends never matches. Values must be whole minutes above 0. The five defaults stay for the shorts Rules uses today.
- Web parity is out of scope.

## Approach: producer-owned step order

Today `src/core/run-view.ts` has `STEP_ORDER = ["PL","EX","RV","RF","CM"]`, used to (1) decide whether a runner is ahead of the producer, (2) sort STEPS counts and (3) order the gauge's active cells (`gaugeOrder()`, called by `runGauge()` in `src/tui/layout.ts`). Config validation rejects any key outside the five defaults.

Rules' `withWorkflowDefinition()` already writes `steps` (the workflow definition, in order) on every entry, including the lens-only orchestration entry. `parseWorkflowEntry()` drops them for a lens-only entry. Keep them as the run's order:

```ts
// heartbeat.ts parseWorkflowEntry(), lens-only branch
const steps = parseWorkflowSteps(value.steps);
return lens ? { lens: steps && lens.run ? { ...lens, run: { ...lens.run, stepOrder: steps.map(s => s.short) } } : lens } : undefined;

// run-view.ts
const rank = (step?: string) => { const i = step ? order.indexOf(step) : -1; return i < 0 ? order.length : i; };
// runner ahead: only when order is known and both steps are in it and rank(runner) > rank(ticket)
// RunView.steps: sorted by rank, unknown last, stable
// gaugeOrder(tickets, order): active cells by rank; runGauge passes run.stepOrder
// config: keys 1–16 chars (same bound as parsed run steps and step order), whole minutes > 0
```

`stepOrder` rides the existing lens `run` object, so the registry, heartbeat and render model carry it without new plumbing. Older heartbeats without it keep ticket order and the producer's step.

## Reuse

- `src/core/run-view.ts` `runView()`, `gaugeOrder()`: read `run.stepOrder`; no new module.
- `src/core/heartbeat.ts` `parseWorkflowEntry()` / `parseWorkflowSteps()`: already parse the producer's ordered steps; keep them for the lens-only entry.
- `src/tui/layout.ts` `runGauge()`: the only caller of `gaugeOrder()`.
- `src/core/config.ts` `validateConfig()` / `effectiveStallMinutes()`: relax the key check only.
- Worktree helper `$SKILLS_ROOT/_lib/worktrees.sh` for state and closeout; `gh pr create` per repo.

## Context files

- **Core:** `src/core/run-view.ts`, `src/core/heartbeat.ts`, `src/core/types.ts`, `src/tui/layout.ts`, `src/core/config.ts`, `test/run-view.test.ts`, `test/config.test.ts`, `docs/CONFIG.md`, `docs/STRUCTURE.md`.
- **Reference:** `AGENTS.md` (producer-owned workflow vocabulary), `docs/DEVELOPMENT.md` (validation; no concurrent `npm test` and `package:check`), `../rules/README.md` (`set_orchestration`).

## Implementation Phases

### Phase 1: Step order

- [x] Test first in `test/run-view.test.ts`: with `stepOrder` `["A","B","C"]` and tickets in steps `C`, `A`, STEPS lists `A` before `C` and the gauge's active cells follow the same order; a live runner reporting `B` over a ticket at `A` is ahead; without `stepOrder` the runner is not ahead and the ticket keeps its step; an unknown step sorts last. Update the existing runner-ahead case to pass the order.
- [x] Test first in `test/run-view.test.ts` (heartbeat parse): a lens-only entry with `steps` gives `lens.run.stepOrder`; without `steps` the run has none.
- [x] Add `stepOrder?: string[]` to `WorkflowLensRun`; set it in `parseWorkflowEntry()`; accept it in `parseLensRun()` for registry and heartbeat round trips.
- [x] Use it in `runView()`, `gaugeOrder()` and `runGauge()`; remove `STEP_ORDER`.
- [x] Test first in `test/config.test.ts`: `stallMinutes: { XX: 5 }` loads and a run ticket in step `XX` past 5 minutes is stalled; `{ RV: 0 }`, `{ RF: 2.5 }`, a blank key and a key over 16 characters fail with an error naming `dashboard.stallMinutes`.
- [x] Relax the key check in `validateConfig()` to 1–16 characters; update its error text.
- [x] Update `docs/CONFIG.md` (`stallMinutes` keys, `run.stepOrder`) and `docs/STRUCTURE.md` (`runView()` order source).
- [x] `npm run typecheck`; focused tests pass.

### Phase 2: Catch up

- [x] Merge `main` into hub `orch-view-001` (1 new commit, f3600ba) and resolve any conflict keeping both sides.
- [x] Confirm rules `orch-view-001` is current with `main`.

### Phase 3: Verify

- [x] Hub `npm test`, then `npm run package:check` (not concurrently).
- [x] Rules: `node --experimental-strip-types --test tests/workflow_runtime.test.mjs` and `uv run pytest -q` (with `PI_AGENT_HUB_PRIMARY_CWD` and `PI_AGENT_HUB_FORK_COMPACT` unset).
- [x] Render the live fleet through the branch build at 50, 80 and 131 columns and the board at 140; check every line fits the pane and no frame exceeds its height.
- [x] Pack the branch to a tarball in the worktree's parent directory. Reinstall globally only with your approval.

### Phase 4: Pull requests

- [x] Code critic pass on the final diff; fix clear, high-impact findings.
- [x] Remove `agent-work/workflow-display-install.md` from the branch (install notes are not durable docs) and confirm no stray artifacts.
- [x] Record `awaiting-merge` on the worktree record.
- [x] Push both branches; open one PR each with `gh pr create --base main` (use `write-pr`). The Hub PR links the Rules PR: Hub reads the new fields but works without them.

## Acceptance Criteria

- [x] Both branches contain the latest `main` and merge without conflicts. *(Phase 2; `git merge-tree` / PR mergeable state.)*
- [x] Hub has no built-in list of step names: step order comes from the producer's `steps`, unknown steps sort last, a runner is ahead only under a known order, and `stallMinutes` accepts any 1–16 character step short (a custom key stalls a matching ticket) while rejecting non-whole or non-positive minutes. *(Phase 1 tests; `rg 'STEP_ORDER' src` finds nothing.)*
- [x] Hub `npm test` and `npm run package:check` pass; Rules node tests and pytest pass. *(Phase 3.)*
- [x] Rendering the live fleet with the branch build at 50, 80 and 131 columns and the board at 140 keeps every line inside the pane. *(Phase 3 width check.)*
- [x] One PR per repository targets `main`. *(Phase 4; `gh pr view`.)*

## Review

- After review: merged the latest `main` again (README and assets only, no conflicts); `npm test` 2141 pass, `npm run package:check` passes, Rules 54 node and 76 pytest pass, live fleet fits at 50, 80, 131 and the board at 140.

- Code critic, four passes. Fixed: TICKETS id column squeezing step and time; board and pin workspace still drawing the old run stepper; stalled ranking by ratio instead of time past the limit; gauge capped at 12 cells; share gauge hiding a kind or overflowing its room; BLOCKED id hiding the blocker; step labels cut to 3 cells; card PR tag cut mid-word. Final pass: LGTM.

## Discovered Work

- Workflow sessions: badge, gauge, time in step and stall for every workflow step; Rules stamps `stepSince` (next ticket).
- Web parity for the orchestrator display and the workflow-session version (separate ticket).

## Reflection Candidates

- Flaky `test/repo-picker.test.ts` browse test (failed once under a full run, passed 5 times alone): no ticket, declined by the user.
- `AGENTS.md`: added that a run's stall is a warning tone only, never attention, placement, ordering or a notification. Done.
- `docs/FEATURES.md`: orchestrator section rechecked; the board and pin workspace and the producer step order are now described. Done.
- Rules `workflow-orchestrator` skill: documented `blocker` and `prState` so orchestrators actually send them. Done.
