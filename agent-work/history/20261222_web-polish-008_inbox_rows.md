# Inbox rows · web-polish-008

Implemented the approved Bolder list in `web/app.css` and `web/app.js`. Requests lead with a two-line outcome above muted identity. Status words are inline on phones and use an eight-character column in the sidebar. Asks, Blocked and Error stand out by weight as well as colour. Ready stays quiet. A fault without text keeps its Error label without replacing the server's lead.

The displayed session has a tinted surface. Only an explicit preview or conversation adds a short left edge. Headings have plain counts and no rule. The first or last visible disclosure refits the whole list without rebuilding unchanged links. At large text sizes, child counts can wrap after optional facts drop to preserve the title's 12-character floor.

Compared the list with the Recommended pictures in Latte and Mocha at 390 and 1440. Supporting text uses the theme's contrast-checked `--muted`. On phones Answer and the rows below it sit 8px lower than in the picture to keep its 44px tap target separate from the preview link. Checked tablet, short phone, grey palette, greyscale, forced colours and 200% text. Updated `docs/WEB.md` and `docs/STRUCTURE.md`.

Verification: `npm test` (2,287 passed), `npm run test:web` (329 passed) and `git diff --check`. No follow-up tickets.
