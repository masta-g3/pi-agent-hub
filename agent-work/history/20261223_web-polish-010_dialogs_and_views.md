# Dialogs and views

**Feature:** web-polish-010 · Web polish, group F

New session, search, Help, notifications, model and effort, subagents, session actions, Board and Usage now follow the approved design. Phone sheets keep drag dismissal. Centred dialogs have no handle. The brand and tabs stay fixed between views. Palette labels truncate; disabled reasons wrap in full.

## Final sweep

- Integrated 009 and the preview model picker (`c002b5b`). Kept the darker built-in light palette, the shared reply box and the split between request navigation and answer controls.
- Removed `--skirt`, `--d-press`, `--you-wash`, `--lcd` and `--lcd-text`, stale pressed and option rules, request and fault stripes and receipt offsets. Kept the fourth contrast reference inside `webTheme()`; every surviving colour matched across 25 installed themes.
- Selection edges identify the explicitly opened sidebar row and the keyboard choice in search and skill suggestions. Markdown keeps its quote rule. Hints have no borders or shadows. Flat outlines still identify inputs, standalone actions, Delete and floating controls; keyboard focus and the selected workflow step stay distinct. The summary uses a plate with Close on the page colour. The spacing below repository choices and above Close matches the deck without a raised edge.

## Verification

`npm test` passed 2,287 tests. `npm run test:web` passed 342 checks. Compared Inbox, Ready, Question, Run, Summary and New at 390 and 1440 in Latte and Mocha. The preview model also gives the desktop Inbox question a 44px reading row. The accepted Answer target and title spacing account for the other visible list differences, including the background behind New. Checked intermediate widths, short phones, enlarged text, forced colours and the built-in schemes. No new tickets.
