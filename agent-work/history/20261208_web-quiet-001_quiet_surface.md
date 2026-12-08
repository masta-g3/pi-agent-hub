**Feature:** web-quiet-001 → Quiet surface
**Branch:** `web-quiet-001`, merged by the parent into `web-quiet-integration`
**Epic:** `agent-work/plans/web-quiet-000.md` (Decisions → Look). Mockups: `agent-work/decks/web-quiet-instrument.html`.

# Quiet surface

The web page changed look only: no route, behaviour, row structure or DOM order changed, except text glyphs replaced by icons and caps labels made sentence case. Row status labels (`RDY`, `ASK`…) and the fleet meter stay for ticket 002.

## What was built

- **Tokens** (`web/app.css` `:root`): the epic doc's surfaces for both schemes; new `--edge` (control border), `--code` (code and path tint, the plate's value, the page's on a plate), `--hover`/`--press` (text-colour tints); light `--success #2f6a1e`, `--warning #7d4f00`. Type scale 12/13/15/17/20 plus `--t-input` and `--t-prose`; `--t-label`, `--label-track` and `--key` removed. `--lcd` is used only by `.readout`.
- **Controls:** flat (1px `--edge`, no fill, no skirt, no press translate); only `kbd` keeps `--key-skirt`. `.primary` marks fill candidates; CSS precedence fills one per screen (open dialog or popover, then a session's first enabled answer submit, then Send; the list's inline submit only when no session shows beside it) by switching `--fill-*` variables. Chosen options get an accent edge; `.chip.primary` is accent-outlined; Delete and Stop are error-outlined; Usage period keys read as tabs.
- **Labels:** sentence case with no transform; `TIER_HEADINGS` in `web/app.js` (`Working` for ACTIVE); lane titles keep the producer's spelling (`src/web/inbox.ts`), first letter raised on the page, `Other active` from the lane key.
- **Amber budget:** request rows keep amber on the stripe, glyph and label only; the request block on its head and stripe. The open row has no second-colour outline.
- **Icons:** one `icon(name)` SVG stroke set (20px, stroke 1.6, `currentColor`) replaces `⌕ + ‹ ✕ ×` and the chevrons.
- **Dialogs:** New session options do not shrink; Help breaks between words only. Palette selection uses the page fill and an accent stripe.
- **Checks** (`scripts/web-check.mjs`): no skirt on controls, one filled control per screen, contrast pairs (success and warning on band and lcd at 4.5:1, edge on page, band and plate at 3:1), neutral request text, code tint, band SVG icons, no CSS capitals; plus `session screenshots` and Help and New session screenshot rows. Existing checks asserting old caps or glyphs were updated, none deleted.
- **Docs:** `docs/STRUCTURE.md` **Web page look** split into per-topic sub-bullets; `docs/WEB.md`, `docs/DEVELOPMENT.md` and `AGENTS.md` (line 37) corrected.

## Decisions and deviations (accepted by the parent)

- `--edge` set as quiet as 3:1 allows: dark `#76777f`, light `#878780`. The epic doc's and the mockup's edge values fail 3:1.
- One filled control is pure CSS over `.primary` candidates, not a page-set class.
- Forced colors and reduced motion were checked by hand: stripes stay, controls take a `ButtonText` edge, only the winning control takes `Highlight`, and no animation runs.

## Verification

`npm test` (2141) and `npm run test:web` (195) pass, run one after the other. Code review: two code-critic runs (job b533db01 in execute, five findings; job 93f1a99b in review, three passes with five findings), all fixed. Evidence: 8 screenshots in `agent-work/tickets/web-quiet-001/shots/`.

## Follow-ups (owned by the parent)

- A CSS parse check that fails when the browser drops a rule from `web/app.css` (a stray line after a comment dropped the fill rule during review).
- An `--edge` note in the epic doc so later tickets use the token, not the mockup's value.
