**Feature:** card-lens-006 → Step Nodes
**Session:** 01a22841-04a7-7405-8743-5a0f9da2c6c8
**Worktree:** Rules-owned record `card-lens-006-e30fd5520884` (`pi-agent-hub/` primary, `rules/` additional), branch `card-lens-006` in both
**Start branch:** `main` · **PR target:** `main` in both repositories

# Step Nodes

**Status:** done. Rules pytest 89 passed. Hub typecheck clean, `npm test` 2054 passed, `npm run test:web` all checks passed, `npm run package:check` passed.

Each session shows the real steps inside its current workflow step as one stepper line named after that step. It replaces the guessed `implement · verify · done` and `explore · change · verify` tracks and the `phase 3/4 · title` text.

```
● Step nodes on card   hub                       1m
  EXECUTE  ✓✓ ◉ Render 3/7 · ◇ 0/5

WHERE    PL✓ EX◉ RV· RF· CM·  ▰▰▰▰▰▱▱▱ 13/21
EXECUTE  ✓ Types  ✓ Producer  ◉ Render 3/7  · Docs  ◇ accept 0/5
DOING    Fit the stepper into the 50-cell roster row
TASKS    ▰▰▰▰▱▱▱ 3/7
```

Mockup, one session across all steps: `agent-work/decks/step-nodes-before-after.html`.

## Decisions (confirmed with the user)

- The list row shows the stepper in place of `DOING` plus the right-edge meter; the title row drops the step short while the stepper line is drawn.
- The stepper is labelled with the workflow step's name; the label column is 7 cells in the terminal and 8ch on the web.
- Card lists: `TASKS` in Execute, `DRAFT` in Plan; a countable list's head is a meter and count; `TASKS` does not repeat the phase name.
- Execute ends in an `accept` gate for the plan's acceptance criteria; Review checks the same criteria again (`checking-acceptance`).
- `LOG` leaves the default card: under `i` Details in the terminal, behind a folded key on the web.
- A session without a workflow gets no stepper and no guessed track; it shows `GOAL`, `DONE`, `NEXT`.
- Terminal and web change together. The web page takes the Step Nodes design, which overrides three points of the web-parity mockups.
- Counts show on the active node and the gate only, as in the mockup.

## Design

- Contract: `lens.stages[]` gains optional `progress` and `gate`; `lens.list` gains optional `progress`. Hub accepts 32 stages. Hub no longer reads the entry's `plan` field.
- Rules: Execute publishes plan phases as nodes (one `tasks` node without phase headings or above 31 phases) plus the gate; acceptance criteria never count as tasks; activity stages carry gates and settled counts; `open-session.ts` and the Execute tool-call activity are deleted; a retired open-session lens is cleared on session start. The execute and review skills tick and re-check criteria.
- Hub: `src/core/stepper.ts` owns the stepper (`workflowStepper`, `fitStepper`) for the terminal and the web server; `src/core/row-lead.ts` owns the status order, now request, fault, stepper, `DOING`, `NEXT` while the agent rests, `DONE`, `NOW`, `SUB`, `SAID`, `TASK`. The plan parser, `SessionPlanSummary` and the board's second plan renderer are removed. Board cards draw the nodes without the step name, except in `OTHER ACTIVE`.

## Adjustments during execution

- Docked card below 100 columns: `WHERE` moves after `NOW` when a stepper exists.
- A session with a stepper shows no lens `summary`.
- A working agent's `NEXT` is treated as stale, so the row shows `DONE` or its tool call.
- The Plan gate reads `confirm` with no count, because nothing ticks criteria while planning.
- A web list row is fitted to 28 cells; the summary to 72 and wraps between nodes.

## Review

Plan: two `plan-critic` passes, 12 findings applied. Code: three `code-critic` passes, nine findings fixed (web board cards clipped behind an empty label column; `TASKS` count wrong above the node cap; Details repeated the card; stale lens summary beside the stepper; long step name overflow; ladder cut labels by code point and rendered every rung; Review gate and DOING without criteria; a duplicate test asserting prompt wording; `OTHER ACTIVE` cards without a step name). A cross-repo run fed Rules' lens through Hub's parser into both renderers.

One full `npm test` run failed once in `web-inbox-lifecycle` ("start launches pi-hub web in its own tmux session"), untouched code; it passed 3 of 3 alone and on later full runs.

## Install note

On 2026-11-29 the user asked for an install before review. A packed build of the then-current worktree (terminal part only) was installed globally and Rules was synced from the worktree. That install predates the web phase and the review fixes; reinstall from the merged `main` to get them.

## Reflection

Docs updated: Hub `AGENTS.md`, `docs/STRUCTURE.md`, `docs/FEATURES.md`, `docs/CONFIG.md`; Rules `README.md` and the `plan-md`, `execute` and `review` skills. `docs-critic` ran once on the Hub docs; its five findings are applied. The flaky tmux start test got no ticket (one occurrence, declined).

## Discovered Work

- `card-lens-007` (pi-agent-hub): orchestrator tickets as stepper nodes, with the pull request as the gate.
- `workflow-002` (rules): stop publishing the `plan` field that Hub no longer reads.
