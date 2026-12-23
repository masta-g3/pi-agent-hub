# Quiet navigation

**Feature:** web-polish-006 → Quiet navigation
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-006`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

Main and secondary text look different in every theme, and the list's header, phone bar and key footer read as one quiet system. Mockup group A (Rework) plus the shared tokens every later ticket uses.

## Sources of truth

- Look: "Recommended" in `agent-work/decks/web-polish-mockups.html`; exact values in `agent-work/tickets/web-polish-001/findings.md`; working CSS in `mock.css` and element moves in `arrange.js` beside it, selectors `body[data-scene]` and `body[data-a=r]`. The deck wins on visual values.
- Behaviour: today's page and `docs/WEB.md`, except the changes listed here.
- `mock.css` is study material. Fold its values into the existing rules and tokens in `web/app.css`, replace the old rules, and delete what becomes unused. Do not add a second layer of overrides, `body[data-…]` switches or `!important`.

## Reuse

- The `:root` token block in `web/app.css`; `webTheme()` in `src/web/theme.ts` sets `color-scheme` per theme, so `light-dark()` works for themed and grey palettes.
- `contrast()` in `scripts/web-check.mjs` misreads `color(srgb …)` values, whose channels run from 0 to 1. Fix it first, as `agent-work/tickets/web-polish-001/measure.js` does.
- Contrast helpers and theme checks in `scripts/web-check.mjs` and `test/web-theme.test.ts`.

## Changes

- Tokens `--ink`, `--secondary`, `--paper`, `--rail`, `--soft`, `--chosen`, `--small`, `--headline`, `--inset`, with the formulas in findings.md "Tokens for the build", defined once in `:root`.
- List header: smaller same-size icons, tabs with one accent mark, counts with a normal space and no ticks, quota with only its number toned, one hairline.
- Phone bottom bar without the outlined request key. Key footer with flat tinted hints.
- Flatten the shared `kbd` rule here, once, for the whole page, and update the check that requires raised hints. Later tickets only place hints.
- All header icons, also in the session header, share one optical size.
- Set the page background and list surface to `--rail` where the mockup does. The session's own surfaces change in 007.

## Must not break

- Counts jump to their tier and unfold it; filters turn the line into N/M · K hidden with chips; the quota opens Usage.
- Tabs, `aria-current`, the list toggle, and the row the tabs take under 360 points.
- 44px targets, visible focus, forced colours, reduced motion, 200% text size, no sideways scroll at 340 to 430.
- One filled control per screen. Producer text only through text nodes. CSP stays `default-src 'self'`.
- Updates patch only what changed: no rebuild of the reply box, transcript or a row under a finger.

## Implementation Phases

### Phase 1: Checks

- [ ] Update the browser checks that state the old look, and add failing ones for the new
  Token contrast in all four built-in fixtures: ink and secondary at 4.5:1 on every surface that carries them, and ink clearly apart from secondary. One mark on the current tab. No ticks. Same icon size.

### Phase 2: Build

- [ ] Add the tokens
- [ ] Restyle the header, phone bar and footer
- [ ] Remove the ticks, raised hints and rules that nothing uses any more

### Phase 3: Compare

- [ ] Put the built screens beside the deck's Recommended pictures and look at them
  Scenes Crowded Inbox and Running conversation (header and footer only), 390 and 1440 wide, latte and mocha. `study.mjs` with `VERSION=before` captures the built page over the same fixture. List every visible difference, then fix it or give the reason.
- [ ] Look at 820 and 1180, a short phone (390 × 667) and the page's own grey palette
- [ ] Update `docs/STRUCTURE.md` "Web page look" (tokens, controls, type, icons) and `docs/WEB.md` (The list, Look)
- [ ] Pass `npm test` and `npm run test:web`

## Acceptance Criteria

- [ ] In catppuccin-latte, secondary text is clearly lighter than main text; every pair passes 4.5:1 in every installed theme. (Phase 1, plus a temporary run over the theme folder)
- [ ] The navigation keeps every action and count it has today. (existing checks)
- [ ] The built screens match the Recommended pictures at both sizes and both themes, or each difference has a reason. (Phase 3)
- [ ] Contrast, target size, overflow and all other browser checks pass. (Phase 3)

## Out of scope

Rows, session header, forms, reply box, dialogs.

## Discovered Work
