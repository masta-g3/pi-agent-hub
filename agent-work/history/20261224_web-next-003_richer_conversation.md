# Richer conversation

**Feature:** web-next-003 → Richer conversation
**Branch:** `web-next-003`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- An answered question is one tinted block: the question, your choice or typed words, and your note. The other options are one tap away on the web and listed by name in the terminal's Conversation. A cancelled question says so.
- Pictures you sent show as thumbnails from the moment you send them, and open large. The terminal shows their count.
- A conversation whose last answer is taller than the screen opens at that answer's first line. A working session, an open question, an unread request and a kept place behave as before.

## Decisions

- The answer item carries the whole questionnaire (`exchange`), because question and answer can sit on different pages. `shownItems()` hides the question once its answer is loaded. `text` stays, so older pages and bridges work.
- A conversation page only names pictures: four per message, the rest counted. One `picture` read returns one of them, up to 4 MiB and 16 megapixels, and only its answer may use the image frame. The bridge serves accepted types from `user` messages on the live branch, never to or from a helper's view.
- The page reads pictures one at a time near the screen, into page memory. A sent picture's bytes are let go once Pi records it.
- Opening at the first line uses the hold that prompt jumps use, once per opened conversation. A reply, Next or shortcut sent from there follows the end again.
- A pending call whose answer is already loaded shows no form, because state and conversation are two reads.
- Typed words beside multi-select choices now show; the reader dropped that answer before.
- The flow simulator records sent pictures, as Pi does.

## Verification

- `npm test`: 2,417 tests, 2,416 passed, one skipped, none failed.
- Full web checks: all 467 passed.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha. Picture and question flows walked in the simulator by the author; no independent tester.
- Not tried with a real Pi session: bridge tests use a real socket with a fake Pi, and the older bridge is simulated.
- Code-critic ran twice and docs-critic once; every accepted finding is fixed.

No discovered work and no open reflection candidate.
