# Orchestrator Step Nodes

**Feature:** card-lens-007 → Orchestrator Step Nodes
**Session:** 01a22841-04a7-7405-8743-5a0f9da2c6c8 (orchestrator)
**Worktree:** `/Users/manager/.local/share/agent-worktrees/card-lens-007-f364b72ae09f/` (`pi-agent-hub/` primary, `rules/` additional), branch `card-lens-007` in both. Record: `/Users/manager/.local/share/agent-worktrees/card-lens-007-f364b72ae09f/worktree.json`
**Start branch:** pi-agent-hub `main`; rules `lens-followups-integration`
**PR target:** pi-agent-hub `main` (its own draft PR); rules `lens-followups-integration`, whose draft PR targets `main`

## Outcome

An orchestrator that runs several tickets shows them as stepper nodes, with the pull request as the gate. Before this ticket, its row was a sentence and a meter, and its card stated the mix as text.

```
List row (50 cells, 37 for the value)
⊛ Web parity epic   web                          3m
  RUN      ✓✓ ◉ 003 EX ◉ 004 RV ! 005 · ◇ PR #41

Card beside the list (every ticket, wrapped between nodes)
WHERE    ▰▰▰▱▱▱▱▱ 2/6 committed
RUN      ✓ 001  ✓ 002  ◉ 003 EX  ◉ 004 RV  ! 005
         · 006  ◇ PR #41
DOING    Waiting on the web-parity-003 execute gate
TIX      PR #41
         ✓ web-parity-001  Inbox route · committed  9f3e21a
         ◉ web-parity-003  Readout card · EX
```

## Confirmed Decisions

1. One node per ticket: `✓` committed, `◉` running or gated with its step short, `!` parked, `·` queued. The pull request is the gate.
2. The list row leads with that line under the label `RUN`; the card shows it with every ticket id.
3. The row and the card fit 50 cells for 24 tickets.
4. `WHERE` keeps the committed meter and count and no longer shows the `2 running · 1 parked` text.
5. A one-ticket orchestrator and every other session look as they do now.
6. The web row and summary show the same line.

Decided by the orchestrator for the user (reversible; the alternative is noted):
- The `!` of a parked node reads in `text`, not `warning`. `AGENTS.md` reserves `warning` for a request, and a ticket parked without a note raises none. Alternative: `warning` on every parked node.
- "Fits for 24 tickets" means: the list row is one fitted line, and the selected card, beside the list or docked under it, wraps the nodes over several lines so every id shows. Alternative: one fitted line on the card too, which cannot show 24 ids.
- Two long ticket ids whose shortened labels would be equal show as their position in the run (`#7`). The `TIX` list still names them in full. Alternative: a longer label budget.

## Exclusions

- The `TIX` list, the `⊛` marker, parked-ticket requests and `set_orchestration` are unchanged.
- The positioned-workflow stepper (`fitStepper`) keeps its output byte for byte.
- No new dependency, no install, no sync to live harness configuration.

## Design

### Contract: one optional lens field

```diff
 lens
   { doing?, stages?, progress?, pass?, summary?, list?
+  , run?: { label: string                       // names the line, such as RUN
+          , nodes: [{ label: string             // at most 24 characters
+                    , state: "done" | "active" | "pending" | "attention"
+                    , gate?: true }] } }        // 1 to 32 nodes
```

`stages` and `summary` are untouched, so every older reader keeps today's card:
- An older Hub ignores `run`.
- A new dashboard with an older Hub extension in the Pi process (the heartbeat writer re-validates the lens and drops unknown fields) shows today's card until that session reloads.
- `registry.json` keeps `run` with the rest of the lens, like every lens field.

### Producer (rules)

`extensions/workflow-runtime/core.ts`, `epicLens` only:
- `run.label`: `RUN`.
- `run.nodes`: one per ticket in call order. State from `ORCHESTRATION_ITEM` (`committed` done, `running`/`gated` active, `parked` attention, `queued` pending).
- Node label, bounded as a whole at 24 characters:
  - the short id: the numeric suffix (`003`) when every ticket shares one prefix (the id up to its last `-`); else the whole id when it has at most 21 characters; else `…` and its last 20 characters;
  - short ids must be unique in a run: every ticket whose short id equals another's uses `#` and its 1-based position in the call instead (`#7`);
  - a running or gated ticket with a step adds a space and the step short (`003 EX`).
- Gate, only when `orchestration.pr` is set: label `PR #41` for a GitHub pull URL, else `PR`; `gate: true`; state `active` once every ticket is committed, else `pending`.
- `progress`, `summary`, `stages` (absent for an epic) and the `TIX` list stay as they are. `ticketLens` (one ticket) is untouched.

### Renderer (pi-agent-hub)

`src/core/types.ts`, `src/core/heartbeat.ts`
- `WorkflowLens.run`. `parseWorkflowLens` validates it on its own like every lens field: a plain label of at most 16 characters, 1 to 32 nodes, each with a plain label of at most 24 characters and one of the four states; any malformed node drops the whole `run` and nothing else.

`src/core/stepper.ts` (owner of both steppers; `fitStepper` unchanged)
- `runParts(run, marks)`: the card form. Every node as glyph and label, two cells apart, each node starting at a `start` part.
- `fitRun(run, room, marks)`: the one-line form, nodes one cell apart. Done and queued nodes are bare glyphs joined in runs; a run longer than three is a glyph and a number. Running and parked nodes are kept: each shows its own mark and label. The ladder is cumulative and takes the first rung that fits:
  1. every kept label whole, gate with its label;
  2. the gate loses its label;
  3. kept labels lose their last word (the step short);
  4. kept labels go. Each running and parked node keeps its own mark, never a count; neighbouring bare marks of one state join without a gap (`◉◉◉ !!`), and each joined group is one part with `start`, so the web page adds no gap inside it;
  5. done nodes become one count before the kept marks and queued nodes one count after them, wherever they sat; the kept marks stay in call order and join with no gap at all (`✓6 ◉!◉!◉! ·6 ◇`);
  6. every state is one count, in the order done, running, parked, queued (`✓6 ◉6 !6 ·6 ◇`). This always fits 25 cells; a narrower room gets this rung cut by the caller.
- Marks: `✓` done, `◉` active, `·` pending, `!` attention (`glyphs.blocked`), and the existing gate glyphs. Tones: done `text`, active `accent`, pending `dim`, attention `text` in bold weight where the renderer has one, else `text`.

Exact one-line outputs the tests pin (Unicode set):

| Run | Room | Line |
|---|---|---|
| 6 tickets: 2 done, `003 EX`, `004 RV`, parked `005`, 1 queued, PR #41 | 37 | `✓✓ ◉ 003 EX ◉ 004 RV ! 005 · ◇ PR #41` |
| same | 35 | `✓✓ ◉ 003 EX ◉ 004 RV ! 005 · ◇` |
| same | 28, 25 | `✓✓ ◉ 003 ◉ 004 ! 005 · ◇` |
| 24 tickets: 10 done, `011 EX`, `012 RV`, `013 EX`, parked `014` `015`, 9 queued, PR #41 | 47 | `✓10 ◉ 011 EX ◉ 012 RV ◉ 013 EX ! 014 ! 015 ·9 ◇` |
| same | 40 | `✓10 ◉ 011 ◉ 012 ◉ 013 ! 014 ! 015 ·9 ◇` |
| same | 37, 35, 28, 25 | `✓10 ◉◉◉ !! ·9 ◇` |
| 24 tickets, six times done, running, queued, parked in turn, PR | 49 | `✓ ◉ · ! ✓ ◉ · ! ✓ ◉ · ! ✓ ◉ · ! ✓ ◉ · ! ✓ ◉ · ! ◇` |
| same | 37, 35, 28, 25 | `✓6 ◉!◉!◉!◉!◉!◉! ·6 ◇` |
| 24 tickets, all running without a step, PR | 28 | `◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉◉ ◇` |
| same | 25 | `◉24 ◇` |

`src/tui/layout.ts`
- `stepperLine` serves a run too: label from `run.label`, in `accent`, cut to the label column. In the list row and the board card it is the one fitted line. In the selected card, beside the list or docked under it, it is `runParts` wrapped at node starts over as many lines as needed, continuation lines hanging at the value column; the docked card's body already scrolls.
- The list row leads with it through `rowLead()`'s existing `stepper` pick (`stepper` is true for a positioned stepper or a run). A request or fault still wins.
- `whereLine`: with a run, no stages, pass or summary; the meter and the count with its unit stay.
- Scope the positioned-only behaviour to positioned steppers: the docked card's `WHERE`-after-`NOW` order, the title row's step short handling (`stepNamed`, `titleWithStep`, `restoreStepShorts`). A run session has no step short and no rail.
- Board recap and board workspace: a lens-only session sits in `OTHER ACTIVE`, whose lane names no step, so its run keeps the `RUN` label there. The workspace's `DOING` line reads `lensOf(session)?.doing`, so a run session shows it.

`src/web/inbox.ts`, `web/app.js`, `web/app.css`
- `stepperOf` returns the run's fitted parts for the row (25 cells after review) and `runParts` for the summary, which the page already wraps between nodes. The row-lead `stepper` fact covers a run.
- The summary's `WHERE` drops stages, pass and summary when a run shows.
- No new tone class is needed while attention reads in `text`.

## Verification

Rules pytest (89), Hub `npm run typecheck`, `npm test` (2062), `npm run test:web` and `npm run package:check` passed after review. A cross-repo check fed Rules' six-ticket lens through Hub's parser and the terminal row.

## Acceptance Criteria

- [x] An epic orchestrator's list row reads `RUN ✓✓ ◉ 003 EX ◉ 004 RV ! 005 · ◇ PR #41`: one node per ticket (`✓` committed, `◉` running with its step, `!` parked, `·` queued) and the pull request as the gate. (Rules lens tests; Hub layout test.)
- [x] Its card shows the same line with every ticket id. (Hub card test.)
- [x] The row and the card fit 50 cells for 24 tickets: the row as one fitted line, the card wrapped with every id. (Hub stepper and layout tests.)
- [x] `WHERE` keeps the committed meter (`2/6 committed`) and drops the `2 running · 1 parked` text. (Hub card test.)
- [x] A one-ticket orchestrator and all other sessions look as they do now. (Existing Hub and Rules tests pass unchanged.)
- [x] The web row and summary show the same line. (Web payload tests; browser check.)

## Execution Notes

Implementation choices made during execute (reversible):
- Rules `card-lens-007` merged `lens-followups-integration` (tip `4eeb614`, with workflow-002) before Phase 1.
- `StepperTone` gains `strong` (bold text). The parked `!` mark uses it in the terminal (`styles.strong`) and on the web (`.sp-strong`, sharing `.sp-text`'s color plus weight 700). The plan's "no new tone class" assumed plain `text`. Bold needed one selector on the web.
- The existing epic WHERE assertion in `test/instrument-panel.test.ts` changed from `… 2/24 committed · 2 running · 1 parked · 19 queued` to `… 2/24 committed`, per Decision 4. A new test pins that a lens without `run` (an older producer) still shows the summary.
- Web WHERE showed a stray `0` when a session had no rail text (`rail.length && …` in `cardBody`). A run session has no rail, which exposed it. It is now `rail.length ? … : undefined`.
- Only the epic and ticket fixtures were regenerated, as the plan says. `ORCHESTRATION_PLANNING_ENTRY` already differs from today's Rules output: Rules now publishes Plan's last stage as `confirm` with `gate: true`, not `ready`. It was left as is (see Discovered Work).
- The board recap and workspace draw a run with its `RUN` label before the nodes, because no lane names it. The workspace `DOING` line now reads `lensOf(session)` for a run session.

## Review Changes

`code-critic` made two passes, and three findings were fixed:
- Details (`i`) no longer repeats the run. The workflow block sets `stepLines`, which is 0 only when the block starts with a run.
- `parseLensRun` drops `run` when it has more than one gate or the gate is not the last node. Several gates could push the last rung past 25 cells.
- The web row fits a run to 25 cells (`ROW_RUN_CELLS`), down from 28. A dense 24-ticket run clipped its gate at 340px and in the 900px sidebar once a classic scrollbar took width. Positioned steppers keep 28. The pinned six-ticket row output is unchanged.

## Discovered Work

- `test/fixtures/orchestration.ts` `ORCHESTRATION_PLANNING_ENTRY` has drifted from Rules: Plan's last stage is now `confirm` (a gate), not `ready`. This is non-blocking, because no test reads that stage. Regenerate it when a ticket next touches Plan stages.

## Reflection Candidates

Outcomes (reflect):
- `docs/STRUCTURE.md` and `AGENTS.md` stepper text: **resolved**. Factual corrections: AGENTS.md names `fitRun()` and `runParts()` beside `fitStepper()` in `src/core/stepper.ts`. STRUCTURE.md's roster status line, no-`summary` rule, board recap and web row now cover a lens run.
- No script generates `test/fixtures/orchestration.ts`, and the planning entry has drifted: **proposed, awaiting the user**. Proposal: a follow-up ticket for a small generator (for example `scripts/gen-orchestration-fixtures.mjs`) that rebuilds the fixtures from Rules' `core.ts`, or a test that checks them against it. The parent already logs the drifted entry.
- `scripts/web-check.mjs` and ad hoc renders inherit `PI_AGENT_HUB_GLYPHS` from a managed session: **proposed, awaiting the user**. Proposal: have `scripts/web-check.mjs` clear `PI_AGENT_HUB_*` the way `test/setup-env.ts` does (a code change, so a follow-up ticket, not a written rule).
- The 31-phase stepper row clips by about one cell at 340px and 900px: **no action here**. It predates this ticket, and the parent logs it.
