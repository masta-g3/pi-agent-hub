**Feature:** web-010 → Web look refresh
**Branch:** `web-010` (from and into `web-integration`; epic `web-000`)
**Visual reference:** `agent-work/decks/web-refresh-mockups.html` ("Panel and readout", approved by the maintainer)
**Evidence:** `agent-work/tickets/web-010/` (notes with mockup differences and contrast table, 8 screenshots)

# Web look refresh

Restyled the web page to the approved look. No new functions, no new server routes, no change under `src/tui/`.

## What was built

- **Tokens** (`web/app.css` `:root` + dark twin): aluminium light / anthracite dark palette with petrol accent, `--lcd` recessed display, keycap `--key`/`--key-skirt`, type scale 11–20 (16px prose from 820), radii `--r-cap/key/plate/input/sheet/bubble/tail`, motion `--ease` and `--d-*` durations (0 under reduced motion). Removed `--r-field`, `--r-btn`, `--t-xl`, `--rule-w`, `--meter-h`. `theme-color` and manifest colours follow the band/page tokens.
- **Keycaps:** buttons, send keys (Send/Steer primary, Queue ghost, Stop error outline without skirt), chips, options, quota chip, rail steps, `kbd`.
- **List:** ruled tier headings with NEEDS YOU count in warning and HEALTH in error; request rows plated with amber stripe, fault rows red stripe, the open split-view row petrol (when no other stripe). Shared `meter()` in `web/app.js` (8 `<i>` cells by class, with `n/m`) replaced the hairline meter.
- **Fleet meter:** own row under the list title; one mark per session in tier order (`● × ◉ ◐ ·`), `mark+N` over 10; a tap unfolds and scrolls to the tier and moves focus there; does nothing while a search hides the tier.
- **Readout:** one `--lcd` line under the chat title replacing the old status line and `ctx N%`: state, step and position, task meter, `↳N`; from 820 CTX meter (warning at 80%) and model. Container query drops task cells, then position, then `↳N`. Part of the header's keyed part only. Tap opens the session card.
- **Card:** LCD instrument grid (STEP, TASKS, CTX, SUB; wrapping pairs), rail as keycaps, uppercase label style; field set and actions unchanged.
- **Accessibility:** 44px hit boxes in both directions; `forced-colors` stripes/outline/meter fills; readout readings exposed via `aria-describedby`.

## Deviations accepted by the parent

1. Readout 44px tall (mockup 40px) for the hit-box rule.
2. Fleet meter on its own row (no room in the 390 band).
3. Band "N requests" count removed (fleet group, tier count and page title carry it).
4. `theme-color` and manifest colours updated.
5. No token changed: contrast light 4.99 / 4.89 / 7.34, dark 7.05 / 6.58 / 7.18 (muted on lcd, warning on wash, on-accent on accent).

## Verification

- New browser checks: palette per scheme and key skirt, tier tones, fleet meter and focus, accent stripe at 1180, readout at 390/820, narrow drop order, no sideways scroll and 44×44 hit boxes at 340/390/430 (with dots, preview link, attachment chip, card grid), contrast pairs. Existing checks changed only where elements moved.
- `npm test` 1938/1938; `npm run test:web` all pass, no skip warning.
- Review: code-critic 3 passes, 7 findings fixed (card overflow, hit boxes, forced-colors ×2, readout a11y, fleet focus ×2).

## Docs

- `docs/STRUCTURE.md`: new **Web page look** entry. `docs/FEATURES.md`: phone inbox readout, fleet meter, list meter, look, card. `AGENTS.md`: one pointer line to the web rules.

## Discovered work

None.
