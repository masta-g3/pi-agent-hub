# Quiet navigation · web-polish-006

Implemented group A of the [approved web design](../decks/web-polish-mockups.html). The Inbox uses two rows separated by a hairline. Bold accent text marks the active view. Counts keep their tier links without meter ticks; the quota highlights only the low reading. Header actions share one icon size. The phone list has an unboxed Next request action, and desktop footer labels precede their shortcuts. Keyboard hints use one flat tint throughout the app.

`web/app.css` derives ink, paper, rail, soft and chosen surfaces from the active palette. Supporting text uses the theme’s contrast-checked `--muted` without further mixing. Browser checks handle sRGB mixes and measure conversation positions under the chat header, independently of sidebar wrapping.

## Verification

- The list header and footer matched the Recommended captures pixel-for-pixel in Latte and Mocha at 390 and 1440px. The phone conversation has no list bars; its sheet and composer belong to 007 and 009.
- Checked tablet and short-phone layouts, both grey palettes, keyboard focus, forced colours, reduced motion, 44px targets and 200% type.
- `npm test` passed 2,287 tests and `npm run test:web` passed 327 checks. After the final muted-tone decision, 13 theme tests and nine affected browser checks passed. The 25 installed palettes and a custom dark palette passed the ink and muted contrast probe; the custom reading reached 4.56:1 on the rail.
