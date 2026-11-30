# web-parity-003 screenshots: differences from the mockups

Four screens, light and dark: `list-390` (the list alone) and `list-1180` (the list beside Project Notes). Taken from the in-memory browser harness (`SHOTS=<dir> node scripts/web-check.mjs "list screenshots"`), no real Pi.

1. **No model tag at 390.** The mockup's 390 list has none (`tag: false`); the phone leaves the model to the readout. From 760 the tag shows, as in the 1440 frame.
2. **The open card keeps "Add a note".** The mockup's card has no note line; the note is web-parity-001's per-question note and stays one 44px line under the typed answer.
3. **The typed answer has no Send on the first question.** The mockup shows a disabled `Send 2 answers` on question 1 of 2; the plan says Send only on the last question, so question 1 has the typed line alone.
4. **The group shows on every row** (`beta`, `alpha`) because the fleet has two groups, the existing rule; the mockup's 1440 frame shows `beta` on rows too.
5. **The Answer key sits at the right of the title line's row block**, vertically on the status line, with a full-height hit box; the mockup draws it at the right of the ASK line.
