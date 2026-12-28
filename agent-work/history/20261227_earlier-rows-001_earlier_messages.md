**Feature:** earlier-rows-001 → Earlier messages
**Session:** 01a2bb18-5c1b-74e8-bae9-7195b174d83a
**Worktree:** none (`main`, user-approved)

## What was built

The agent's messages before its latest one, since yours, are one-line rows on the web overview, on a subagent's page and on the terminal card. One opens in place; opening another closes it.

- **Shared core:** `src/core/earlier.ts`, served compiled at `/earlier.js`. `messageTitle()` takes a message's own first line as plain text, never a summary. The newest six show first; **Show older** adds up to ten that are read, then reads pages.
- **Web:** `loadEarlierRows()`, `earlierRow()` and `keepRow()` in `web/app.js`. The four-line previews are gone.
- **Terminal:** the card shows `15 earlier · E`. `E` opens `src/tui/earlier-panel.ts` in the card panel slot: ↑↓ choose, Enter reads or folds, PgUp/PgDn scroll, Esc or `E` closes. It reads on demand and keeps text in memory only.

## Decisions

- `E` is not reserved, like `h`/`l`: a configured shortcut keeps it and the action stays in `:`.
- The count is the bridge's `turn.messages`; `EXTENSION_PROTOCOL` did not change. An older session says to run `/reload`.
- Rows show only once what is read is proven to be this turn's (`proven()`): it holds your message, the latest one, or a row proven before. Cost: a list first opened while the agent writes a not yet recorded message reads back to your message.
- `keepRow()` only scrolls. At the page's top the pressed row moves up; adding space for it grew with each press and could stay for good, so it was removed. On a subagent's page it also stops the open conversation from following its end.
- Terminal rows are not clickable, as in Changed files.

## Outcome

- Page with 15 messages and the list open: 2430 to 908 px at 1440 wide, 2414 to 1180 at 820, 2900 to 955 at 390.
- `npm test` 2854 pass, `npm run package:check` passes, `npm run test:web` 727 pass.
- A live run with real Pi on a private tmux server, over a prepared conversation, passed at 120 and 45 columns.
- Not proven live: an agent writing while the list is open, a real subagent's card, a real phone.
