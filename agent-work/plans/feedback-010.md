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
- [ ] Rules: from the first `set_orchestration`, also during an unfinished `plan-md`, Hub gets the ticket list. The orchestrator's own planning question and critic calls no longer change its card's step.
- [ ] A Hub with this change and an older Rules still reads `ORCH  Planning` without symbols, and the reverse shows no error.

## Reuse

- `rowLead()`, `waitingForHelpers()`, `waitedFor()` and `declaredRun()` in `src/core/row-lead.ts`; `rosterLines()`, `waitText()`, `runRosterLine()` and `rosterProgress()` in `src/tui/layout.ts`; `statusLine()` and `stepperOf()` in `src/web/inbox.ts`; `statusRow()` and `leadValue()` in `web/app.js`.
- Rules: `orchestrationLens()`, `epicLens()`, `ticketLens()` and `withWorkflowDefinition()` in `extensions/workflow-runtime/core.ts`.

## Approach

- Put the words and the count in `src/core/row-lead.ts`, so both surfaces take them from one place. The wait outranks a declared run on list rows; the comment and contract that said otherwise change with it.
- Board cards: apply the same wording where they use the list's line; the board's run recap stays.
- A run of one ticket has no run nodes: it shows the text without a count.
- Remove list-row run fitting (`fitRun()` and its web cells) only if nothing else draws it.
- Rules: the orchestration lens wins whenever a run is declared. While `plan-md` is unfinished and no `doing` is set, `doing` reads `Planning`. Check the callers of `orchestrationLens()` and the test that expects the old planning card.
- Rules change on its own local branch `feedback-010`, made from local branch `feedback-002` so both reach `main` together. Use a separate worktree, because the Rules checkout is shared. Never push, sync or deploy it.

## Implementation Phases

### Phase 1: Words
- [ ] Test and add the wait and run wording to the shared row lead
- [ ] Use it on the dashboard rows and the web list, at narrow and wide widths and with `NO_COLOR`

### Phase 2: Card
- [ ] Test and show direct and nested subagents on both cards

### Phase 3: Rules
- [ ] Test and publish the run during planning on the local Rules branch
- [ ] Try a planning orchestrator end to end with an isolated Pi, Hub directory and tmux socket

### Phase 4: Close
- [ ] Update CHANGELOG, `docs/FEATURES.md`, `docs/WEB.md`; `AGENTS.md` where it states the old row
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time; the Rules tests as its README says
