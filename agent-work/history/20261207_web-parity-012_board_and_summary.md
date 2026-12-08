**Feature:** web-parity-012 → Board and summary
**Branch:** `web-parity-012` → `web-parity-integration` (epic: `agent-work/plans/web-parity-000.md`, second wave)

# Board and summary

Brought the web board cards, summary and list headings to parity with the terminal dashboard. Evidence: `agent-work/parity-audit/workflow.md` A6, A8–A11; `card.md` 4, 6, 7, 12; `fleet.md` 7, 12, 13.

## Implemented

- **Snapshot (`src/web/inbox.ts`):** `boardStepper` (full form, 44 cells; `stepperOf()` gained a `"board"` form so a run is fitted with `fitRun()`) only for rows in board lanes; `stepper.kind: "step" | "run"`; card `error` bounded at `TEXT_CHARS` (row line stays 240); archived rows' `age` from the archive time (`archiveTimingFor()` rule).
- **Board (`web/app.js`, `web/app.css`):** card order: title, muted `ticketId · subtitle` line (no repeated `TASK`), request/fault, else full stepper, else producer recap (which beats every other roster line), with the meter, count and unit. Runs always labelled. Column lane heads show the step title; stacked lanes keep the short with the title as `title`/`aria-label`. At 1200+ occupied lanes keep 180px and empty lanes 90px, and the columns wrap; under 180px the meter drops its cells and keeps the count; `fitRows()` skips board lines.
- **Summary:** DONE hidden under a ready request and NEXT under any request; the effective request is a pending questionnaire first, then the row's request; `syncCard()` keys the body on it. NOW says `Thinking…` for a running parent with no tool call. Fault block shows the whole error. Quiet card: `Idle 3h · nothing reported yet`.
- **List:** `?N child` on tier and repo headings (a folded tier counts every child request); repo headings read `name N · K needs you · ?N child` (the `×N` fault count was removed, as the dashboard has none). SUB hidden while micro rows show; no task meter on error rows; the dead `count` was removed. `childFold()` and `hiddenRequests()` are shared by rows and headings.
- **Docs:** `docs/STRUCTURE.md` web entry and Web page look.

## Verification

`npm test` (2077 tests) and `npm run test:web` pass. New inbox tests (board stepper, whole fault, archived age) and web checks (board card, summary rules, headings, narrow and many-lane layouts at 340 and 1200). code-critic: 4 passes; all findings fixed.

## Follow-ups

- `web-parity-013`: folded-tier `◐N unread` cue, after `audit-001`.
- `web-parity-014`: flaky `hostile long input parses in linear time` test, which blocks the pre-push hook.
