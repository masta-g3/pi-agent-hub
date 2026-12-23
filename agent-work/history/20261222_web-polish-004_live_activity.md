# web-polish-004 Live activity

While an agent works, new notes and tool calls stay in view without jumps in the web conversation, and the overview shows the live tool call beside "Doing". Fixes known friction 3 and the first cause of 2 in `agent-work/plans/web-polish-000.md`.

## Delivered

- Opening the tool list of a running turn keeps following. The list starts at its newest 12 lines, has `N earlier ›` above and no cap below.
- The newest note replaces the last one in place. Its slot keeps the tallest height the run has needed, up to the screen.
- A note taller than the screen is read from its start, and the next one still shows. The reply box can grow without moving it.
- Calls that arrive without a note, several notes at once and a branch change are handled the same way.
- A reader who scrolled up is not moved and gets "New messages".
- The overview shows the live call with a "Doing" label. Orchestrators and pending requests keep it in Details.

## Decisions

- Room held for notes goes when the turn ends, so a short answer after a long note still moves the page once.
- The last prompt on the overview, skipped quick calls and live thoughts stay with web-polish-002, as does the bridge's limit of 30 named calls after each note.

## Validation

- `npm test`: 2285 passed. `npm run test:web`: 326 passed, 9 of them new, at phone and desktop sizes.
- Review: three code-critic passes. Four edge cases fixed, each with a check that failed first.
- Checked read-only against one live session. Not tried on a real phone.
