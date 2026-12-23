# Decisions and replies

**Feature:** web-polish-009 → Decisions and replies
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-009`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

A question or handoff shows its progress once and one clear action. The reply box is one solid object with its tools under the text. Mockup groups D and E (Bolder).

## Sources of truth

- Look: "Recommended" in `agent-work/decks/web-polish-mockups.html`; exact values in `agent-work/tickets/web-polish-001/findings.md`; working CSS in `mock.css` and element moves in `arrange.js` beside it, selectors `body[data-d]`, `body[data-d=b]`, `body[data-e]`, `body[data-e=b]` and the shared phone rule for `.next-key`. The deck wins on visual values.
- Behaviour: today's page and `docs/WEB.md`, except the changes listed here.
- `mock.css` is study material. Fold its values into the existing rules and tokens in `web/app.css`, replace the old rules, and delete what becomes unused. Do not add a second layer of overrides, `body[data-…]` switches or `!important`.

## Reuse

- The one form renderer, `syncSessionDock()`, `syncDockBar()`, `composer()`, `chipStrip()` and the primary-control rule in `web/app.css`.

## Changes

- Question: one line with Question N of M, topic and the answered count. No dots, no "Asks you" above a form, no state word in the header while the form shows. Unboxed options with hairlines; the larger ask; key hints as 006 left them.
- Actions: note at the left, Next question or Send answers at the right as the one filled control; Mark read and Later under them. On a phone the action is wide in the bottom bar beside Reply instead.
- Next request moves to the header's second row on a phone, for sessions and questions alike. It never sits beside Next question. Render it through the keyed header before `fitReadout()` and the `--band-h` measurement, on one line and inside the drop order; do not copy the study's wrapping. Remove the dock's copy.
- Handoff: evidence above its actions on one soft plate.
- Reply box: no outline at rest, visible focus, text over a toolbar; shortcuts, Next step and Image at the left; Send, Steer and Queue, or Stop at the right, inset evenly.

## Must not break

- Answer keys, drafts, notes, several questionnaires, act and advance, receipts with Undo, held requests and Later in the split.
- Steer, Queue, Stop and Send rules; skill completion; step chips; image strip and its errors; `Ctrl+U` and the clear key; the keyboard inset on a phone.
- Tab order follows the visual order.
- 44px targets, visible focus, forced colours, reduced motion, 200% text size, no sideways scroll at 340 to 430.
- One filled control per screen. Producer text only through text nodes. CSP stays `default-src 'self'`.
- Updates patch only what changed: no rebuild of the reply box, transcript or a row under a finger.

## Implementation Phases

### Phase 1: Checks

- [ ] Update the browser checks that state the old look, and add failing ones for the new
  One progress line; options without borders but with a visible chosen and focused state; Next request never in the same bar as Next question; the reply box in idle, working, typing, blocked, image, skill-list and stopped states.

### Phase 2: Build

- [ ] Question form and its phone bar
- [ ] Handoff and request block
- [ ] Reply box and toolbar in every state
- [ ] Remove unused form, dock and hint rules

### Phase 3: Compare

- [ ] Put the built screens beside the deck's Recommended pictures and look at them
  Scenes Opened question, Passive preview, Running conversation; also last question, images, skill list, stopped session, 390 and 1440 wide, latte and mocha. `study.mjs` with `VERSION=before` captures the built page over the same fixture. List every visible difference, then fix it or give the reason.
- [ ] Look at 820 and 1180, a short phone (390 × 667) and the page's own grey palette
- [ ] Update `docs/WEB.md` (Answer a question, Reply box, On a phone) and `docs/STRUCTURE.md` "Answer forms and key hints", "Phone"
- [ ] Pass `npm test` and `npm run test:web`

## Acceptance Criteria

- [ ] Progress and state are said once on a question. (Phase 1)
- [ ] Next question and the next session cannot be confused: different places, different weight. (Phase 1 and 3)
- [ ] Every reply box state in the list above is drawn and checked. (Phase 1 and 3)
- [ ] The built screens match the Recommended pictures at both sizes and both themes, or each difference has a reason. (Phase 3)
- [ ] Contrast, target size, overflow and all other browser checks pass. (Phase 3)

## Out of scope

Rows, dialogs, new reply features.

## Discovered Work
