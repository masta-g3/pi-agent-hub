# Find your way

**Feature:** web-polish-013 → Find your way
**Branch:** `web-polish-013` → `web-polish-integration`
**Completed:** 2026-12-23

Groups B, D, E and F of the web flow study, approved by the maintainer on 2026-12-23. Evidence: `agent-work/tickets/web-polish-002/findings.md` ("Search scope", "Rotation", "Unlabelled access", "Board") and the mock frames in `agent-work/decks/web-polish-flows.html`.

## What shipped

**B. Search finds your prompt.** In an open conversation (a helper's read-only one too), typed palette text lists the matching loaded prompts under `Your prompts in <title>`, directly above Filter. A tap reveals the prompt as Jump to turn does (`turnItems()`, `revealTurn()`, bound at palette opening and dropped when `turnsCurrent()` fails). No history loads, replies are not searched, previews and the list have none. Enter keeps the first matching session, action or Go entry; prompts list only once the open session's actions have loaded (or failed), so a loading action never loses Enter. The filter entry reads `Filter sessions by "…"`.

**D. Rotation keeps your place.** The stage ResizeObserver keeps the first block below the header at its offset; when its first line would fall behind the reply box, that line goes just under the header (frame C32). When that block starts in the lower half of the reading space, the reader is inside a tall note: the anchor is the block the header cuts through, and the same part of it stays under the header. Followers keep following.

**E. Names.** The phone chat header shows `Actions` (hidden below 22.5rem of stage width, so from 125% text). The readout's helper count is `Helpers 2`; visible web text, screen-reader names and Help say Helpers (code, routes and the dashboard keep "subagent"). A preview shows `2 helpers active` as text. Finished helpers open from the summary's `Helpers ›`. `READOUT_DROPS`: next, tasks, ctx-cells, ctx-word, pos, sub-word, sub — readings give way before the Helpers control (mock E).

**F. Board.** Phones show Inbox, Board and Usage tabs. Below 760 `#/board` shows one centred sentence, "The board needs more width. Rotate or use a wider screen.", keyed apart from the board so rotation swaps them without a new snapshot; `S` and the palette open it. Stacked lanes show the full step name, with the short code only when the name overflows (`fitLanes()`). Phone tabs use 8px inline padding, and Board/Usage bands move their tabs under the keys below 24rem so Close stays on the row.

## Verification

- `npm test`: 2314 pass, 1 skipped. Web checks: 353 pass, including the new `find:`, `place:`, `names:` and phone Board checks.
- Readout at 100% text, busy fixture: 430/414 `Helpers 2` with step place; 390 `Helpers 2`, place dropped (as mock E); 375 compact `↳2`; 360 count dropped, model and `Next · 1` keep their text.
- Simulator replay of goals 13–15, 17–19, 23 and 24 at 390, 820 and 1440 in latte and mocha matched frames B, E and F.

## Known limit

A rotation round trip can switch between the two anchor rules if the reading space shrinks more than the note grows; not seen at phone rotation ratios.

## Reflection outcomes

- Phone band width is a shared budget: recorded in `docs/STRUCTURE.md` Phone. No ticket.
- Readout drop order (readings before controls) recorded in `docs/STRUCTURE.md` Readout. No ticket.
