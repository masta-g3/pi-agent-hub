**Feature:** web-parity-011 → Answers and markers
**Worktree:** web-parity-011 (branch `web-parity-011`), PR target `web-parity-integration`
**Epic doc:** `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/card.md` items 1, 5, 11; `fleet.md` items 2, 3, 5, 8.

# Answers and markers

## Problem

The web printed raw `(Recommended)` labels and kept a trailing catch-all ("Other", "Tell me what to change") apart from its typed answer, where the dashboard shows a `[Recommended]` badge and folds the catch-all onto the typed row. Web rows lacked the dashboard's title markers (worktree `⎇`/`⇡`/`⚠`, orchestrator `⊛`, `⧉N`, `new`), runner micro rows were not named `⊛ <ticket>`, child request glyphs were missing, and the summary WHERE showed only `⎇ <branch>`.

## Implemented

- **Shared question text.** `src/core/question-text.ts` owns `formatQuestionText()`, `displayOption()` and `coLocateCatchAll()`; `src/tui/question-dialog.ts` and `src/web/server.ts` both import it. The `pending` projection gives each option its marker-free `label`/`description` with `recommended: true`, and each question `catchAll: true` when the dashboard folds it. Option indexes and the answer format are unchanged.
- **Answer forms (`web/app.js`).** Chat form and list card show an accent `.badge` "Recommended"; with `catchAll` the typed field sits on the catch-all option's row (`.catch-row`), which stays a choice that submits its original index.
- **Row facts (`src/web/inbox.ts`).** `InboxSession` adds `worktree` (`active`|`merge`|`check`, from `worktreeMarker()`), `orchestrator`, `repoCount` (only > 1), `unopened` (dashboard `isUnopened()`, now exported). `InboxListChild` adds `ticket` (new shared `runnerTicket()` in `src/tui/render-model.ts`, which the dashboard's `orchestratedTicket()` now calls) and `attention` (`visibleAttention()`). `InboxCard` adds `worktree` and `repoCount`.
- **Page markers.** Title markers follow the title with accessible names; `new` shows only outside the NEW heading (repo grouping, board, Backlog). `fitRows()` drops `new`, then the other markers, only after age. Micro rows read `⊛ <ticket>` and show the child's request glyph; `?N child` subtracts the requests of shown micro rows. Child search also matches the ticket. WHERE reads `repo ⧉N · ⇡ merge <branch>`.
- **Docs.** `docs/STRUCTURE.md` web entry (pending option fields, row/child/card fields) and Web page look (markers, drop order, badge, catch-all row).

## Deviations and review

- The existing web check for a waiting subagent now expects its request glyph (`?`, "Question,") in the micro row, matching the dashboard; the panel still says Waiting.
- Review (code-critic, 2 passes) fixed a list-card badge clipped by a long label at 340px (label and description shrink first) and added ticket matching to child search; each has a regression check.

## Verification

`npm test` 2074/2074; `npm run test:web` all checks passed, including no sideways scroll at 340–430 and 44px targets.

## Reflection

AGENTS.md title-marker rule names the dashboard only: no action, since AGENTS.md routes web styling to `docs/STRUCTURE.md`, which was updated.
