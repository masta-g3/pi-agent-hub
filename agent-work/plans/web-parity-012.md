**Feature:** web-parity-012 → Board and summary
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40 (orchestrator)
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-parity-012-71c6383c885e/pi-agent-hub (branch `web-parity-012`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Board and summary

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/workflow.md` A6, A8–A11; `card.md` items 4, 6, 7, 12; `fleet.md` items 7, 12, 13.

Depends on 009 (activity/unit fields) and 011 (markers); run after them on the integration tip.

## Problem and fixes

Board (`boardView()`, `listRow(…, board)` in `web/app.js`; terminal `adaptiveCardLines(board)` in `src/tui/layout.ts:1585-1602`):

This ticket owns board card composition. Order on a board card: title row; ticket line; request/fault line (always wins over the recap, as today); else recap = full stepper, else 009's activity text; meter + count. The ticket copy shows once: when the ticket line shows, a `TASK` status line with the same text is not repeated.

1. **Ticket line.** Terminal board card shows `ticketId · subtitle` muted. Web has none. Fix: a muted one-line ticket line on board cards (fields already in the row).
2. **Full stepper.** Terminal board uses the full form; web reuses the 28-cell compact row stepper. Fix: the server adds `boardStepper` from the existing `stepperOf(row, cells, "full")` (fitted to a board width, e.g. 44 cells) only for rows in `board` lanes; board cards draw it wrapped.
3. **Progress count beside the stepper.** Terminal keeps `▪▪▪▫ 3/8 unit` beside the stepper; web drops progress when a stepper shows. Fix: keep the meter + count (with unit from 009) on the board card.
4. **Lane names.** Web lane heads show `EX`; terminal shows `EXECUTE`. Fix: columns (1200+) show `lane.title`; stacked lanes keep the short with the title as `title`/`aria-label`.
5. **Run label in a step lane.** A lens run on a card in a canonical lane loses its label. Fix: send `stepper.kind: "run" | "step"`; always label runs.

Summary (`cardBody()`, `requestBlock`):

6. **DONE/NEXT under a request.** Terminal hides DONE under a ready handoff and NEXT under any request (`layout.ts:2697-2703`). Fix: same two conditions on the web summary, using the effective request kind (row attention, or a pending bridge questionnaire counts as a question); `syncCard()` keys the body on that kind so an open summary hides and restores the notes as the request changes.
7. **Thinking.** Terminal NOW says `Thinking…` for a running parent with no tool call. Fix: same in the summary NOW (the documented NOW exception covers it).
8. **Whole fault.** Web fault block uses the 240-char row line. Fix: detail carries `error` bounded at the larger existing `TEXT_CHARS` (list rows stay at 240); the fault block uses it.
9. **Quiet card age.** Web: "No live detail from this session yet." Terminal: "Idle 3h · nothing reported yet". Fix: include the age.

List headings and rows:

10. **Hidden child request cue.** Terminal tier headings show `?N child`. Web headings show label + count only. Fix: tier and repo headings show `?N child` (sum of the rows' hidden child requests, after 011's subtraction of shown ones); repo headings use the dashboard's words instead of `?asks ×faults`. The folded-tier `◐N unread` cue is NOT in this ticket: it needs the shared unread rule from `audit-001` (`isUnread`), which is not on this branch yet; log it as discovered work for after `audit-001` lands.
11. **Archived age.** Terminal archived rows show time since archive; web shows last activity. Fix: archived rows carry `age` from the archive time (`archiveTimingFor()` rule).
12. **SUB while unfolded.** The web repeats SUB above visible micro rows. Fix: page hides a SUB line when the tree is unfolded (client knows the fold).
13. **Task meter on error rows.** Terminal hides it on error. Fix: hide it on the web too.
14. Remove the unused `count` in `listView` and its stale comment.

Out of scope here (other tickets): Mark read chip rule (`audit-001`), catalog Stop turn/Compact (`web-032`), extra palette actions (needs a product decision).

## Context files

- **Core:** `web/app.js`, `web/app.css`, `src/web/inbox.ts`, `docs/STRUCTURE.md`.
- **Reference:** `adaptiveCardLines()`, `boardProgressBar()`, `detailFieldSections()` in `src/tui/layout.ts`; `archiveTimingFor()` in `src/tui/render-model.ts`; tier heading code in `src/tui/layout.ts:2284-2296`; `test/web-inbox.test.ts`; `scripts/web-check.mjs`.

## Reuse

`fitStepper()`/`runParts()`, `meter()`, `visibleAttention()`, existing heading markup and tokens. No new dependency.

## Implementation Phases

### Phase 1: Snapshot
- [ ] Failing `test/web-inbox.test.ts`: `boardStepper` only for board rows, full form; `stepper.kind`; detail `error` beyond 240 chars; archived `age` from archive time.
- [ ] Implement. `npm test`.

### Phase 2: Board
- [ ] Failing web-check: board card shows ticket line, full stepper, meter + count with unit; column lane heads read the step name at 1440; a run in a step lane keeps its label.
- [ ] Implement. `npm run test:web`.

### Phase 3: Summary
- [ ] Failing web-check: DONE hidden under a ready request, NEXT hidden under any request (also a pending questionnaire without row attention), and both return when the request clears with the summary open; NOW Thinking… while running without a tool; fault shows the whole error; quiet card names the age.
- [ ] Implement. `npm run test:web`.

### Phase 4: Headings
- [ ] Failing web-check: `?N child` on tier and repo headings; SUB hidden when unfolded; no task meter on an error row.
- [ ] Log the folded-heading unread cue (after `audit-001`) under Discovered Work.
- [ ] Implement; remove dead `count`. `npm run test:web`.

### Phase 5: Docs
- [ ] `docs/STRUCTURE.md` web entry and Web page look for the board card, headings and summary rules.
- [ ] `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] A web board card shows the ticket line, the full-form stepper (runs labelled), and the progress meter with count and unit; column lane heads name the step. (web-inbox + web-check)
- [ ] The web summary follows the dashboard's DONE/NEXT hiding, says Thinking… while running without a tool, shows the whole fault, and names the idle age. (web-check)
- [ ] Tier and repo headings show hidden child requests; archived rows show time since archive; SUB is not repeated over open micro rows; error rows have no task meter. (web-inbox + web-check)
- [ ] No sideways scroll at 340–430, 44px targets hold; `npm test` and `npm run test:web` pass.

## Reflection Candidates

- `docs/STRUCTURE.md` Web page look (board card anatomy, headings) and web entry.
