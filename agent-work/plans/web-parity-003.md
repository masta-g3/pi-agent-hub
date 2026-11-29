**Feature:** web-parity-003 → Dashboard list rows
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-003`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Dashboard list rows

Give the web list the dashboard's row: title line with group, model, step and age, then one labelled status line. Fold subagents under their parent. Keep one question card open. Make the meter row honest under a filter. Parity map rows A11, A14, A15 and the "Tree" group. Mockup section 2; design spec section 3.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Context files

**Core:** `src/web/inbox.ts` (`inboxSession`, `InboxSession`, `InboxChild`, `buildInboxSnapshot`), `web/app.js` (`listRow`, `fleetMeter`, `searchRow`, `renderList`, the list stepper, the subagents panel), `web/app.css`, `test/web-inbox.test.ts`, `scripts/web-check.mjs`, `docs/FEATURES.md`, `docs/STRUCTURE.md`, `AGENTS.md`.

**Reference:** `src/tui/layout.ts` about lines 2505 to 2532 (the roster's status-line precedence and labels), `src/tui/model-badge.ts` `modelTag`, `agent-work/tickets/web-parity/dashboard-150x44.txt` (a real dashboard capture).

## Reuse

- `buildDashboardProjection` and the session tree already used by `src/web/inbox.ts`; `inboxChildRow` for children.
- The child-only GET and the read-only child view from web-011: a micro row opens it.
- `meter()`, tier headings, stripes, the existing fold memory for tiers.

## Behaviour

### Server: one labelled status line per row
- `InboxSession` gains `line?: { label: string; text: string; tone?: "request" | "fault" | "live" }`.
- **Share the choice, not the formatting.** `rosterLines` in `src/tui/layout.ts` (about 2488 to 2534) picks which fact a row leads with (request, error, DOING, live or recent tool call, running child, DONE, read handoff, task) and then formats it for the terminal: request title or full text by wrap mode, recommendation fitting, the child suppressed when the tree is open, meters and receipts. Extract only the pick: one pure function that returns the semantic case and its raw value(s) from a session. The dashboard keeps all of its formatting and fallbacks and must produce identical output; the web formats the same case its own way (label, bounded plain text, tone). If the pick cannot be extracted without changing any dashboard output, stop and report.
- Web labels per case: the request's kind label as the dashboard words it, `ERR`, `DOING`, `NOW`, `SUB`, `DONE`, `SAID`, `TASK`.
- `statusLine` is replaced by `line`; update every reader, including the detail view's fault block (`web/app.js` about 754), and the tests.
- `InboxSession` gains `modelTag?` (short tag, live sessions only) and `children?: { id, name, status, step?, text? }[]` with `moreChildren?: number`: the first eight direct children, running first, where `text` is the child's DOING, else its task, bounded. No age and nothing else that changes by the clock, so an idle fleet still sends no new snapshot. Children ride only on rows already in the snapshot.

### Row anatomy
- Title line: disclosure gutter, glyph, bold title, group (muted; today's "more than one group" rule stays), then right-aligned: `↳N` (live tone, running children), model tag (mono, muted), step short (mono), age (tabular).
- Fitting order as width shrinks: drop the model tag, then the step, then the group, then the age. The title keeps at least 12 characters.
- Status line: label in the fixed label column, value on one line (two for a request with a recommendation). Request text in the warning tone, `ERR` in the error tone, `NOW` in the live tone and mono.
- The task meter sits at the end of the status line when it fits, else it is dropped (its own row is removed).
- Plate and stripe only on request rows, fault rows and the open row, as today.

### Subagent micro rows
- A parent with children shows a 44px-tall disclosure control (`▸`/`▾`) in the gutter; rows without children keep a blank gutter so titles align.
- Folded by default. Fold state is page memory per parent, not stored. A search matches the children the snapshot publishes (name and text) and reveals a matching child without changing the fold state.
- A micro row is one line: branch mark, status glyph, name, the child's step short when it has one, then its DOING, else its task, truncated. 44px hit height. No plate, even when the child waits.
- A tap opens the child's read-only view. `moreChildren` shows as "+ N more" and opens the subagents panel.
- One state word per state everywhere a child shows: use the runtime status word (Working, Waiting, Stopped…); the panel's groups become RUNNING and OTHER, not DONE.
- A child never changes its parent's tier, glyph or stripe. Children of an archived parent are not listed.
- This reverses the earlier rule "subagents are not list rows": children are micro rows under their parent, never rows of their own, never targets of a write.

### Question cards
- Today the page loads the questionnaire for up to eight request rows (`INLINE_CARD_LIMIT`) and shows a stepper on each row whose session has exactly one answerable questionnaire, except a questionnaire the open chat already shows (`chatForms()`).
- New rule: among those eligible rows, in list order after filtering and after the chat's own form is excluded, **only the first shows its stepper**. Recompute whenever the eligible set changes: an answer was sent, the open chat changed, a filter changed, a request arrived.
- Every other question row is a normal row: its status line carries the ask, clamped to two lines, with an **Answer** key at its right. The page does not know whether such a row can be answered inline: it may be beyond the eight it loads, hold several questionnaires, or not be answerable from Hub at all. So **Answer always opens that session's conversation**, which shows the form, or says why Hub cannot answer (in the split layout the list stays beside it). The key is never dead and never claims more than "go there". Ready and blocked requests have no such key; the row opens the session.
- The open stepper is compact (mockup section 2): a header line with position, header text and the dots; the ask; options as single-line keys (label, then muted description); the typed answer as a borderless line until focused; Send only on the last question; Next only for a multi-select.
- The chat form is unchanged.

### Meter row
- Unfiltered: the tier groups as today, and "N sessions" at the right.
- While search text hides rows: "N/M · K hidden" at the right, and the tier groups count only what is listed. (web-parity-004 adds filter chips to this row.)

## Implementation Phases

### Phase 1: Projection
- [ ] Unit tests first (`test/web-inbox.test.ts`): `line` for each case with its label and tone; bounds; `modelTag` only for live sessions; `children` running first, capped at 8 with `moreChildren`, carrying no age; none for archived parents; a child never appears as a tier row; changing only a child's `lastActivityAt` leaves the snapshot unchanged (children add nothing that moves with the clock; the parent's own age still does, as today).
- [ ] Dashboard guard: run the layout tests before and after the extraction; they must pass unchanged.
- [ ] Implement the shared precedence function and the projection fields; remove `statusLine`.
- [ ] Verify: `npm test`.

### Phase 2: Rows and tree
- [ ] Browser checks first: a row shows label and value in two columns at 390 and 1180; the model tag shows at 1180 and drops before the step at a narrow list; the task meter shares the status line; a parent's gutter control unfolds its children; a micro row opens the child view; search reveals a matching child; a waiting child says Waiting in the row and in the panel; a child row has no stripe and no plate; 44px hit boxes for the gutter control and micro rows.
- [ ] Implement; remove the meter row under rows and the unlabelled sub line.
- [ ] Verify: `npm run test:web`.

### Phase 3: Question cards and meter row
- [ ] Checks first: with three pending questions only the first shows options; the others show the ask and Answer; Answer opens that session's conversation with its form; answering the open card opens the next eligible one; in the split layout a questionnaire shown by the open chat is not also the open list card, and the next eligible row is; a question row the page did not load, and one Hub cannot answer, both show Answer and open their conversation; a ready request shows no Answer key; at 390 the open card is at most 45 percent of the viewport height for a three-option question; the answer keys from web-parity-001 still work in the open card; with search text the meter row reads "N/M · K hidden".
- [ ] Implement.
- [ ] Screenshots of the list at 390 and 1180, light and dark, into `agent-work/tickets/web-parity-003/` with `notes.md` (at most 6).
- [ ] Docs: `docs/FEATURES.md` (rows, subagent rows, question cards), `docs/STRUCTURE.md` (the shared status-line function; children in the snapshot; the revised subagent rule), `AGENTS.md` only where a line now contradicts the code.
- [ ] Verify: `npm test`, then `npm run test:web`, no skip warning.

## Acceptance Criteria

- [ ] Each list row shows title, group, model, step and age, and one status line with the dashboard's label for it. (Phase 1 tests, Phase 2 checks.)
- [ ] Which fact a row leads with is decided by one function for both front ends, and the dashboard's own output is unchanged. (Phase 1 tests.)
- [ ] A parent's subagents unfold under it and one tap opens a subagent. (Phase 2 checks.)
- [ ] A subagent has one state word wherever it shows. (Phase 2 check.)
- [ ] Only one question card is open in the list, and it takes less than half a phone screen. (Phase 3 checks.)
- [ ] Under a search the meter row says how many sessions are hidden. (Phase 3 check.)
- [ ] No write route accepts a subagent. (Existing tests still pass.)
- [ ] `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `AGENTS.md`: the line saying the web shows no subagent rows.
- `docs/STRUCTURE.md`: status-line precedence has one owner.

## Discovered Work
