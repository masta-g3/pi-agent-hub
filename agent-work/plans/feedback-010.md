**Feature:** feedback-010 → Sidebar wording
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-010-37d0bafd82fa/hub, branch `feedback-010`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: list rows say "waiting for subagents" one way, and an orchestrator's row and card show its whole run from the first moment.

**Looks like**

```text
BEFORE                                        AFTER
  PLAN     Waiting for 2 subagents              WAITING  for 2 subagents
  ORCH     001 EX  002 RV  +5                   WAITING  for 3 subagents · 2 of 7 done
  ORCH     ✓✓ ◉ write · ◇                       ORCH     Planning · 2 of 7 done
  PLAN     ✓✓✓ ◉ audit · ◇                      (unchanged)
```

**Adds**: nothing.
**Removes**: the run's ticket marks and the planning symbols on an orchestrator's list row. The card keeps the ticket table.
**Not included**: other workflow rows, tiers, notifications, the row count beside the title.

## Acceptance Criteria

- [ ] On the dashboard and web lists, a session whose turn ended while direct subagents run reads `WAITING  for 3 subagents` with or without a workflow step or run; one subagent is named as today.
- [ ] An orchestrator adds ` · 2 of 7 done` to that line, counted from committed tickets.
- [ ] A working orchestrator reads `ORCH  <what it does> · 2 of 7 done`, never step symbols: its `doing` text, else `Planning` while it plans, else its live call as other rows. When space is short the count stays and the text is cut.
- [ ] A request, fault, stale or compacting row reads as before. Ordinary workflow rows keep their symbols.
- [ ] The count beside the title stays; the card tells direct from nested subagents when both exist.
- [ ] Rules: from the first `set_orchestration`, also with one ticket and during an unfinished `plan-md`, the card shows the ticket list. The orchestrator's own planning questions and critic passes are still tracked but do not change that card.
- [ ] A Hub with this change and an older Rules still reads `ORCH  Planning` without symbols, and the reverse shows no error.

## Reuse

- `rowLead()`, `waitingForHelpers()`, `waitedFor()` and `declaredRun()` in `src/core/row-lead.ts`; `rosterLines()`, `waitText()`, `runRosterLine()` and `rosterProgress()` in `src/tui/layout.ts`; `statusLine()` and `stepperOf()` in `src/web/inbox.ts`; `statusRow()` and `leadValue()` in `web/app.js`.
- Rules: `orchestrationLens()`, `epicLens()`, `ticketLens()` and `withWorkflowDefinition()` in `extensions/workflow-runtime/core.ts`.

## Approach

- **One source for the words.** Put the words and the committed count in `src/core/row-lead.ts`, so both surfaces take them from there. A wait outranks a declared run and a step name on list rows; change the comment and contract that said otherwise. Both renderers put the step's name before a wait today, so each needs its own change.
- **The count never gives way.** Reserve it apart from the text that is cut and from the ordinary task meter, which the web can drop.
- **Board.** The web takes `boardStepper` only when the list row has a stepper. Make the two independent, so the board's run recap on both surfaces stays as it is. A waiting card uses the same words. Then remove the list-row run fitting that nothing draws any more.
- **What an orchestrator does.** Know it by its declared ticket ids. While its own `plan-md` is unfinished it reads `Planning`, whatever the planning lens says (`Inspecting code`, `Writing plan`); an older Rules sends that lens, so the existing old-entry fixture must pass on both lists. A run's own `doing` replaces `Planning`.
- **One ticket.** `ticketLens()` sends no list. Publish a one-item list with `ticketItem()`; no run nodes and no count on the row.
- **Rules: publish against track.** The run's lens wins whenever a run is declared, with `Planning` as `doing` when none is set. The hooks that track the parent's planning question and count its critic passes also ask `orchestrationLens()`; gate them on the parent's own unfinished `plan-md` instead, so they keep working and only the card changes.
- **What moves with it.** A planning orchestrator leaves the Plan column for Other active on the board, and loses the planning reply chips, as every orchestrator already does after planning. Accept and test that; no second board model, and the parent's local step stays.
- **Direct and nested.** Count running direct and nested subagents from the full tree, before any display cap. Show the split on the dashboard's card, its pin and follow strip, and the web card, also beside a run table. The count beside the title does not change.
- **Rules branch.** Local branch `feedback-010`, made from local branch `feedback-002`, in a separate worktree, because the Rules checkout is shared. Never push, sync or deploy it.

- **Another session changes the run card and ticket map** (`Orchestration Ticket Map`, uncommitted in the main checkout, 2026-12-26): `src/core/run-view.ts`, `runCardLines()`, `syncTickets()`, the ticket map and any board layout are theirs. Do not edit them here; the parent merges their work when it lands. Agreed with them: they change no list row, board card or board recap and use neither `fitRun()` nor `runRosterLine()`, so those may go. Keep what `runView()` reads (`run.nodes`, `run.tickets`, `stepOrder`, the parent's `orchestration.ticketIds`), full ticket ids and the matched direct runner's session id. `declaredRun()` leaves out a parent with a positioned workflow, so it misses a planning orchestrator on an older Rules; handle that without changing what their map gets.

## Implementation Phases

### Phase 1: Words
- [ ] Test and add the wait and run wording to the shared row lead
- [ ] Use it on the dashboard rows and the web list, at narrow and wide widths and with `NO_COLOR`; prove the board recaps unchanged

### Phase 2: Card
- [ ] Test and show direct and nested subagents on both cards

### Phase 3: Rules
- [ ] Test and publish the run during planning on the local Rules branch, with the planning hooks still tracking
- [ ] Try a planning orchestrator end to end with an isolated Pi, Hub directory and tmux socket

### Phase 4: Close
- [ ] Update CHANGELOG, `docs/FEATURES.md`, `docs/WEB.md`; `AGENTS.md` where it states the old row
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time; the Rules tests as its README says
