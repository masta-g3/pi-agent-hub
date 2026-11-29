**Feature:** web-parity-003 → Dashboard list rows
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-003`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Dashboard list rows

**Status:** done. Verified with `npm test` (1963 pass) and `npm run test:web` (all checks, no skip warning). Evidence: `agent-work/tickets/web-parity-003/` (notes and 4 screenshots).

Give the web list the dashboard's row: title line with group, model, step and age, then one labelled status line. Fold subagents under their parent. Keep one question card open. Make the meter row honest under a filter. Parity map rows A11, A14, A15 and the "Tree" group. Mockup section 2; design spec section 3.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Outcome

All acceptance criteria met; no new dependency. The only `src/tui/` change is `rosterLines()` calling the shared pick; the dashboard tests passed unchanged before and after.

- **Shared pick:** `rowLead()` in `src/core/row-lead.ts` decides which fact a row leads with (request, ERR, DOING, NOW, SUB, DONE, SAID, TASK) for the dashboard's `rosterLines()` and the web snapshot; each front end keeps its own labels and formatting.
- **Snapshot:** `statusLine` replaced by `line` (`label`, bounded `text`, `tone`); live `modelTag`; `children` (first eight direct children, running first, then by creation time and id, no clock values, none for archived parents) and `moreChildren`. TASK uses ticket copy only for the workflow's own ticket.
- **Rows:** the dashboard's module: a title line (glyph, title, group, `↳N`, model tag from 760, step, age) with `fitRows()` dropping model, step, group, age so the title keeps 12 characters, and one labelled status line with the task meter at its end when it fits.
- **Subagent micro rows:** folded under the parent behind an accent `▸`/`▾` key (44px); one line each (state, name, step, DOING or task); a tap opens the read-only child view; outside the parent's plate and stripe; a search reveals matches and folds for that search only. One state word everywhere; the panel's groups are RUNNING and OTHER.
- **Question cards:** only the first eligible question row shows the compact stepper (recommendation kept); other question rows show the ask and an **Answer** key that opens the conversation (none beside its own open chat). Sending opens the next card at once; a displaced card's focus moves to its row. web-parity-001's key rules hold.
- **Meter row:** "N sessions", or "N/M · K hidden" while a search hides rows.
- **Docs:** `AGENTS.md` (one-line `rowLead()` owner pointer), `docs/FEATURES.md`, `docs/STRUCTURE.md`, `docs/DEVELOPMENT.md` (the `SHOTS` screenshot mode).

## Decisions accepted by the parent

The pick in `src/core/`; no model tag below 760 (mockup); DOING, DONE and SUB values in the text colour; `NOW Thinking` for a working row with nothing else; SUB in the summary counts other children by state word; the `SHOTS` screenshot mode; the Answer key at the right of the row block.

## Review

- Parent: the disclosure key drew 6px wide in the system sans; it now uses the mono face at 15px in accent, with a colour-role check.
- code-critic (4 passes, job 61782448): batched `fitRows()` reads and writes; children ordered by creation so a child's clock never changes the snapshot; recommendation kept in the stepper; micro rows outside the parent's plate; fold state and `aria-expanded` follow what shows, with search-only folds; focus falls back to the row; stale ticket copy hidden. Each has a check; no dashboard output drift and no reader left for `statusLine`.
- docs-critic (job bf65e103): Answer-key exception, children/SUB and gutter wording accepted.

## Reflection Candidates

- `AGENTS.md` "web shows no subagent rows": no such line existed; no action.
- Status-line precedence owner, `SHOTS` mode, review fixes: resolved in the docs above.

## Discovered Work

- **SUB status line beside an unfolded tree (not fixed; for the parent to log).** The dashboard leads a row with its running subagent (`SUB`) only while that row's tree is folded: `rosterLines()` passes `child: session.boardExpanded ? undefined : session.runningSubagent`, so an open tree never names the child twice. On the web the server picks the lead (`statusLine()` in `src/web/inbox.ts` always passes the first running descendant) and cannot know the page's fold, which is page memory. So a web parent whose only fact is a running subagent reads `SUB helper-notes …` and, unfolded, lists the same child again as a micro row. Impact: low, a repeated name. Not fixed here because the fix needs either the fold in the snapshot (ruled out: no snapshot widening) or the page re-picking the lead, which would copy the precedence into the page. Evidence: parent's review instruction; `src/tui/layout.ts` `rosterLines()`.
- **`←`/`→` to fold subagents in the web list (not in this ticket).** The dashboard folds the selected tree with `←`/`→` and every tree with `Shift+←`/`Shift+→`; the web list folds only by tapping the `▸` key. The plan did not ask for keys.
