# web-polish-005 Theme colours

The web app keeps the Pi theme’s hues when it adjusts contrast. Mixing weak colours with the text used to turn Catppuccin Latte’s green and amber almost grey.

## Delivered

- `webTheme()` changes only the lightness of weak accent, success, warning and error colours until they read at 4.5:1 on all four surfaces. Pi’s OKLCH conversion reduces chroma only as needed to fit sRGB.
- Already readable colours stay unchanged. Neutral text, edges, surfaces and final contrast checks keep their existing rules. The dashboard and the web app’s own grey palette are unchanged.
- Updated the web and structure docs and the Unreleased fix in `CHANGELOG.md`.

## Validation

- Regression tests for Catppuccin Latte and Solarized Dark failed before the fix and passed after. `npm test`: 2,287 passed. `npm run test:web`: 326 passed.
- All 25 installed palettes still worked. All 725 contrast pairs passed and 46 already readable colours stayed unchanged. Minimum chroma retained rose from 10.66% to 53.05%; maximum hue shift after rounding was under 1.2°.
- [Before and after screenshots](../tickets/web-polish-005/) show the phone Inbox and desktop session in Catppuccin Latte, including an error row so all four colours are visible.
