# Dialogs and views

**Feature:** web-polish-010 → Dialogs and views
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-010`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

Dialogs match mockup group F (Rework), and Board, Usage, Help, the bell, the model panel and every other sheet use the new look, so no screen keeps the old one.

## Sources of truth

- Look: "Recommended" in `agent-work/decks/web-polish-mockups.html`; exact values in `agent-work/tickets/web-polish-001/findings.md`; working CSS in `mock.css` and element moves in `arrange.js` beside it, selectors `body[data-f]` and `body[data-f=r]`. The deck wins on visual values.
- Behaviour: today's page and `docs/WEB.md`, except the changes listed here.
- `mock.css` is study material. Fold its values into the existing rules and tokens in `web/app.css`, replace the old rules, and delete what becomes unused. Do not add a second layer of overrides, `body[data-…]` switches or `!important`.

## Reuse

- The one `<dialog>` and its sheets, the palette, `popPanel()`; board cards use the row code from 008.

## Changes

- New session: plain rows with the path at the right, `--soft` selection, Cancel and Start session together at the right.
- Palette: compact rows, one selection surface, flat key hints.
- No drag handle from 700 (`.grabber` cascade defect). The phone gesture stays.
- Same rules for Help, the bell, model and effort, subagents, rename, group, restart, fork, archive, delete and Later.
- Board: lanes and cards on the new surfaces, using 008's row anatomy. Usage: tones, headings and period keys. Neither changes its layout or facts.
- Sweep: list every remaining use of the old skirt, stripes, `--lcd` and boxed keys, and remove or justify it.
- `webTheme()` uses the recessed surface to calibrate every text and state colour. Stop emitting `--lcd` tokens if nothing uses them, but keep that surface as the internal contrast reference, so no theme's colours change. Update the token assertions in `test/web-theme.test.ts` and `scripts/web-check.mjs`.

## Must not break

- Sheet history, Back, focus return, drag to close, Delete's red text and outline, the palette's keyboard model.
- Board stays read only; Usage numbers and the chart's range control.
- 44px targets, visible focus, forced colours, reduced motion, 200% text size, no sideways scroll at 340 to 430.
- One filled control per screen. Producer text only through text nodes. CSP stays `default-src 'self'`.
- Updates patch only what changed: no rebuild of the reply box, transcript or a row under a finger.

## Implementation Phases

### Phase 1: Checks

- [ ] Update the browser checks that state the old look, and add failing ones for the new
  No handle on a desktop dialog and a working one on the phone; long repo paths; one filled control per dialog; Board and Usage on the new surfaces in both schemes.

### Phase 2: Build

- [ ] New session and palette
- [ ] The other sheets and panels
- [ ] Board and Usage
- [ ] Sweep and remove old tokens and rules

### Phase 3: Compare

- [ ] Put the built screens beside the deck's Recommended pictures and look at them
  Scenes New session and the palette; for the rest there is no mockup: judge them against the approved scenes, 390 and 1440 wide, latte and mocha. `study.mjs` with `VERSION=before` captures the built page over the same fixture. List every visible difference, then fix it or give the reason.
- [ ] Look at 820 and 1180, a short phone (390 × 667) and the page's own grey palette
- [ ] Update `docs/WEB.md` (Palette, Model, Usage, Look) and `docs/STRUCTURE.md` "Web page look"
- [ ] Pass `npm test` and `npm run test:web`

## Acceptance Criteria

- [ ] No screen or dialog keeps the old look. (Phase 2 sweep, Phase 3 screenshots of every screen)
- [ ] Desktop dialogs show no drag handle; the phone's still closes the sheet. (Phase 1)
- [ ] The built screens match the Recommended pictures at both sizes and both themes, or each difference has a reason. (Phase 3)
- [ ] Contrast, target size, overflow and all other browser checks pass. (Phase 3)

## Out of scope

The theme picker (web-038). README images: the parent refreshes them once at the end.

## Discovered Work
