**Feature:** web-parity-009 → Web step detail
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40 (orchestrator)
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-parity-009-0156c9ffdbe0/pi-agent-hub (branch `web-parity-009`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Web step detail

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/workflow.md` A1–A4, A7; `fleet.md` items 4, 9, 11.

## Problem

The terminal says more about each workflow step than the web:

| Fact | Terminal | Web today |
|---|---|---|
| Activity (`workflow.activity`: "Writing plan", pass N) | board card recap falls back to it (`activityLabel()`, `src/tui/layout.ts:1599,1637`); filter searches it (`src/core/dashboard-filter.ts:107`) | never exported |
| Active mode (`workflow.activeMode.short`) | replaces the step short in accent on roster title, rails, board, micro rows (`rosterStep()`, `activeStepShort()`, `layout.ts:2553,1882-1893`); kept on the title even when the stepper names the step | only `card.mode` text in summary WHERE |
| Step complete ✓ (`currentStepComplete`) | appended to the step short (`rosterStep()`) | data in `steps[].state`, not drawn on title, readout or micro rows |
| Lens progress unit | `2/6 committed` (WHERE, board bar) | `unit` dropped (`inbox.ts` `progress`) |
| Search | `searchableValues()`: repo basenames, agent/task, ticket description, activity, lens DOING, stage labels | `matches()` in `web/app.js`: title, group, ticket, subtitle, step, request |

## Approach

Server (`src/web/inbox.ts`), plain and bounded as every other row field:

- `InboxSession.activity?: string` — `activityLabel()` text (`label` plus ` (pass N)` when pass > 1). Move `activityLabel()` from `src/tui/layout.ts` to `src/core/stepper.ts` (or a sibling core module) and import it from both, so the wording never drifts.
- `InboxSession.mode?: string` — `workflow.activeMode.short`, live only: absent when the row is stopped (same rule as `activeWorkflowMode()`).
- `InboxSession.stepDone?: true` — when `workflow.currentStepComplete === true`.
- `InboxSession.stepAt?: number` — the producer's `activeIndex + 1`, so the readout keeps `n/m` when the current step is complete (today `stepPosition()` looks for the `active` entry, which completion turns into `done`).
- `InboxSession.progress.unit?: string` — bounded.
- `InboxSession.search?: string[]` — the `searchableValues()` field list (shared, from `src/core/dashboard-filter.ts`), each value bounded on its own (e.g. 120 chars) and empties dropped, so one long field cannot crowd out repo or stage terms. The page matches each value separately. Child matching stays name/text (the web's documented child coverage).
- `InboxListChild`: `mode`, `stepDone` with the same rules.
- `InboxCard.doing` falls back to the activity text when the lens publishes no DOING (decision: "match terminal + summary").

Page (`web/app.js`, `web/app.css`):

- One helper `stepLabel(session)` → `mode ?? stepShort`, plus `✓` when `stepDone`; mode in `--accent`. Used by `titleFacts()`, the readout `stepPosition()`, and `microRow()`.
- `titleFacts()`: when a stepper leads the row, still show a mode short (the terminal keeps it); a bare step short stays hidden as today.
- Board card (`statusRow(…, board)`): when the row has no stepper and no `line` at all, show the activity text as the status value (terminal: `stepperLine() || activityLabel()`); a request or fault line always wins.
- Readout and row meter count: append the unit when present and there is no workflow rail (`2/6 committed`), keeping `fitReadout()` drop order.
- `matches()`: add `session.search` and `session.activity`.
- Each fact once: the readout owns the mode (short, with the full label as its accessible name/`title`); remove `card.mode` from summary WHERE and update the existing one-owner check in `scripts/web-check.mjs`.
- Board composition belongs to 012. Here the board card change is only: when the row has no stepper and no `line`, show the activity text. Request/fault lines keep precedence.

Example list row (positioned workflow, auto mode, step complete):

```text
● Terminal Parity Audit   pi-agent-hub      AUTO✓  2m
  PLAN  ✓inspect ✓scope ●write ·critic ◇confirm
```

Board card without stages:

```text
● Hub Quality Audit
  Reviewing changes (pass 2)
```

## Context files

- **Core:** `src/web/inbox.ts`, `web/app.js`, `web/app.css`, `src/tui/layout.ts` (move `activityLabel`), `src/core/stepper.ts` (new home), `docs/STRUCTURE.md` (web entry + Web page look).
- **Reference:** `rosterStep()`, `activeWorkflowMode()` in `src/tui/layout.ts`; `searchableValues()` in `src/core/dashboard-filter.ts`; `test/web-inbox.test.ts`; `scripts/web-check.mjs`.

## Reuse

`boundedText()`/`plainTerminalText()`, `searchableValues()`, existing `steps[].state` positional rule, `meter()`/`taskCount()`, `sync()` keyed readout parts. No new dependency or pattern; `activityLabel()` moves to core so both front ends share it.

## Implementation Phases

### Phase 1: Snapshot
- [ ] Failing `test/web-inbox.test.ts` cases: row carries `activity` with pass suffix only for pass > 1; `mode` present while running and absent when stopped; `stepDone` from `currentStepComplete`; `progress.unit`; `search` contains repo basename, lens DOING, stage label, activity; child carries `mode`/`stepDone`; card `doing` falls back to activity.
- [ ] Move `activityLabel()` to core; dashboard behavior unchanged (existing layout tests pass).
- [ ] Implement the fields. `npm test`.

### Phase 2: Page
- [ ] Failing `scripts/web-check.mjs` checks: a row with mode shows the mode short in accent and ✓ when complete, also with a stepper; readout step segment shows mode + ✓; micro row shows child mode; board card without stepper shows activity; readout count shows unit; search for a stage label and for a repo name finds the row.
- [ ] Implement `stepLabel()`, title/readout/micro/board/unit/search changes. Keep 44px targets and `fitRows()`/`fitReadout()` drop orders.
- [ ] `npm run test:web`.

### Phase 3: Docs
- [ ] Update `docs/STRUCTURE.md` web entry (new row fields) and Web page look (mode/✓ on the title, board activity fallback).
- [ ] `npm test` and `npm run test:web` (not concurrently).

## Acceptance Criteria

- [ ] A web row, readout and micro row name the active mode short (accent) in place of the step short, with ✓ when the producer marks the step complete, and the readout keeps the step's `n/m` place when complete; a stopped row shows no mode; the summary no longer repeats the mode. (web-inbox test + web-check)
- [ ] A board card with no step nodes shows the producer's activity, with `(pass N)` when N > 1, worded identically to the terminal board (shared function). (web-inbox test + web-check)
- [ ] The summary shows the activity as DOING when the producer publishes no lens DOING. (web-inbox test)
- [ ] The readout and row task count name the lens progress unit. (web-check)
- [ ] Web search finds a row by repo name, lens DOING, a stage label, or the activity, as the terminal filter does. (web-check)
- [ ] Existing dashboard rendering is unchanged; `npm test` and `npm run test:web` pass.

## Reflection Candidates

- `docs/STRUCTURE.md` web entry row-field list and Web page look title anatomy.
