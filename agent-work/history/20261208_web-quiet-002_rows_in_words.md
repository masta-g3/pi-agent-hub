**Feature:** web-quiet-002 → Rows in words
**Branch:** `web-quiet-002`, merged by the parent into `web-quiet-integration` (includes a merge of web-quiet-004)
**Epic:** `agent-work/plans/web-quiet-000.md` (Decisions → Words and glyphs). Mockups: `agent-work/decks/web-quiet-instrument.html`, sections 1 and 4.

# Rows in words

List rows and board cards state their lead as a plain word; the band has labelled fleet counts and Inbox / Board / Usage tabs. `rowLead()`, tier membership and the terminal are unchanged.

## What was built

- **Server** (`src/web/inbox.ts`): `line` is `{ kind, text, tone? }` (`request-ready|question|blocked`, `error`, `stale`, `doing`, `next`, `done`, `now`, `sub`, `said`, `task`); `label` is gone. A row's `step` is the producer's label (the id only without a short). Step steppers carry the producer's spelling (`Execute`), not `workflowStepper()`'s terminal capitals.
- **Rows** (`web/app.js` `statusRow()`, `LINE_WORDS`, `titleFacts()`, `stepWord()`): the status line starts with its word (`Ready`/`Asks`/`Blocked` in `--warning`, `Error` in `--error`, `Working` in `--success`, then muted `Stale`, `Doing`, `Next`, `Done`, `Subagent`, `Said`, `Task`), value in `--text` on the same line, no label column; requests clamp at two lines with a muted `Recommends:`. Title line: title, `new`, group, then `↳N`, `?N child` (muted on a request row), step word, state dot (live pulse / unread, none on request rows), age. Inbox parent rows lose the glyph, model tag, `⧉N`, worktree mark and `⊛`; Where shows `⊛ orchestrator`. `fitRows()` drops step, group, age, `new`. The row gutter is the disclosure key's 44px; board cards keep their glyph, no gutter, no dot.
- **Glyph:** `KIND_GLYPHS.ready` is `⚑` (micro rows, readout, request card footer, board cards); `✓` only for completed steps and items.
- **Band:** `fleetMeter()` shows labelled counts in tier order (`3 need you · 1 fault · 3 working · 2 quiet`), each a key to its tier, then the quota as a muted reading (`Codex 91% left`, the name shortens first). `viewTabs()`/`showView()`: Inbox, Board (from 760), Usage on the list, Board and Usage bands; the current tab is inert; a tab between views replaces the entry; Inbox steps back only when the list's own URL opened the view (`fromInbox`). Tabs take their own row below 360 and in the split sidebar.
- **Checks** (`scripts/web-check.mjs`): six `rows in words` checks (words and tones, amber budget, no parent markers and a wider title, the dot, `⚑`, tabs and history) plus fleet, gutter, board-glyph and quota assertions folded into existing checks; old checks updated to the new words, none deleted in intent. Open-row locators use `.row-main[aria-current="page"]`.
- **Docs:** `docs/STRUCTURE.md` (Type and labels, List rows, `line.kind`), `docs/WEB.md` (The list, Usage, Board, summary Where), `docs/DEVELOPMENT.md` (open-row locator), `AGENTS.md` (the web shares the dashboard's facts, precedence and color roles and words them in plain language).

## Decisions and deviations (accepted by the parent)

- `line.label` dropped; `step` holds the producer label; board cards keep their glyph; 44px disclosure gutter; no unread dot on a request row; the quota wraps under the counts at 320 and in the 340 sidebar; `Hub` is the Board and Usage heading; one duplicate fleet check merged; `stepSession()` scrolls to `.row-main[aria-current]`.
- Left as is: `orchestrator` read from the row, not the card data; unused `modelTag`/`worktree`/`repoCount` row fields.
- Search no longer matches a short-only step by its raw id (it matches the short); no ticket.

## Verification

After merging web-quiet-004: `npm test` (2147) and `npm run test:web` (206) pass, run one after the other. code-critic: one run in execute (job aeac9156), two passes in review (job e73cc3d5); all findings fixed or accepted by the parent. Evidence: 8 screenshots in `agent-work/tickets/web-quiet-002/shots/`.

## Follow-ups (owned by the parent)

- Low priority: `workflowStepper()` returns a label uppercased for the terminal; return the raw label and uppercase in `src/tui`.
