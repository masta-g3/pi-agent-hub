# Inbox rows

**Feature:** web-polish-008 → Inbox rows
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-008`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

Inbox rows are easy to scan: the status in its own column on desktop, outcomes on up to two lines, quiet identity under them and one selection mark. Mockup group B (Bolder).

## Sources of truth

- Look: "Recommended" in `agent-work/decks/web-polish-mockups.html`; exact values in `agent-work/tickets/web-polish-001/findings.md`; working CSS in `mock.css` and element moves in `arrange.js` beside it, selectors `body[data-b]` and `body[data-b=b]`. The deck wins on visual values.
- Behaviour: today's page and `docs/WEB.md`, except the changes listed here.
- `mock.css` is study material. Fold its values into the existing rules and tokens in `web/app.css`, replace the old rules, and delete what becomes unused. Do not add a second layer of overrides, `body[data-…]` switches or `!important`.

## Reuse

- `fitRows()`, `rowParts()`, `statusRow()`, tier headings and micro rows in `web/app.js`. The server keeps choosing the lead line with `rowLead()`.

## Changes

- Status column of 8ch from 900; inline status word on a phone.
- Asks and Blocked in the request tone and bold; Ready muted. Outcome in `--ink`, two lines at most; ready outcomes in the text tone.
- No urgency stripes, heading rules or selected underline. Selection is a `--chosen` surface; an open or previewed row also has the short left edge; the passive default has only the surface.
- Tier headings bold with a plain count. Row spacing as drawn: closer inside a row, wider between rows.
- An error row must still stand out without its stripe: its word in the error tone, bold. A fault without its own text has no lead line today, so it would have no mark at all: show the word Error there, and keep any other lead the producer chose.
- The disclosure gutter appears only when some row can unfold, as drawn. It changes the width of every row, so refit the whole list when the first one appears or the last one goes.
- Apply the same rules to micro rows, Backlog, Archived, repo grouping and stepper lines, which the mockup does not show.

## Must not break

- Order, folding, counts, `?N child`, unread cues, the disclosure gutter, the 12-character title floor and the drop order in `fitRows()`.
- `aria-current` for an opened session and `aria-details` for a preview stay distinct. Live updates never rebuild a row under a finger.
- 44px targets, visible focus, forced colours, reduced motion, 200% text size, no sideways scroll at 340 to 430.
- One filled control per screen. Producer text only through text nodes. CSP stays `default-src 'self'`.
- Updates patch only what changed: no rebuild of the reply box, transcript or a row under a finger.

## Implementation Phases

### Phase 1: Checks

- [ ] Update the browser checks that state the old look, and add failing ones for the new
  Two-line outcomes with an ellipsis, the status column's shared edge, no stripe or underline, one selection mark in the same place for preview and open session, an error row told apart in greyscale by its word.

### Phase 2: Build

- [ ] Row anatomy and status column
- [ ] Headings, selection and spacing
- [ ] The other row kinds
- [ ] Remove unused stripe and underline rules

### Phase 3: Compare

- [ ] Put the built screens beside the deck's Recommended pictures and look at them
  Scenes Crowded Inbox; also a list with subagents, steppers, errors, Backlog and repo grouping, 390 and 1440 wide, latte and mocha. `study.mjs` with `VERSION=before` captures the built page over the same fixture. List every visible difference, then fix it or give the reason.
- [ ] Look at 820 and 1180, a short phone (390 × 667) and the page's own grey palette
- [ ] Update `docs/WEB.md` (The list) and `docs/STRUCTURE.md` "List rows"
- [ ] Pass `npm test` and `npm run test:web`

## Acceptance Criteria

- [ ] Asks and Blocked stand out from Ready at a glance, also in greyscale. (Phase 1 and 3)
- [ ] Rows keep today's facts, order, folding and title fitting. (existing checks)
- [ ] The built screens match the Recommended pictures at both sizes and both themes, or each difference has a reason. (Phase 3)
- [ ] Contrast, target size, overflow and all other browser checks pass. (Phase 3)

## Out of scope

Board cards (010), header and footer (006).

## Discovered Work
