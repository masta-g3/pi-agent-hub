**Feature:** feedback-003 → Reply history
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Branch:** `feedback-003`, for `feedback-integration`

## Outcome
- Web reply box (conversation and overview) and the dashboard's Reply: Up at the start brings back earlier messages of this session, Down goes to newer ones and then to the exact unsent draft. Without a mouse and keyboard nothing changes on the web.
- A recalled message is what the user typed: a skill as its command, a message with files or pictures as its words. Shortened messages, and those where Pi's additions cannot be told from the words, are left out. At most 100; repeats in a row count once.
- A recalled message is never stored as the draft before the user edits it. Sending it unedited keeps the draft. Attached images stay through a recall and go with whatever is sent.
- Skill list, step chips, delivery focus and normal caret movement keep their arrows. On the dashboard Up away from the start first moves to the start, as in Pi, and a recalled message shows on one line.

## Decisions
- `recallText()`, `promptHistory()` and `readBack()` in `src/core/prompt.ts` serve both surfaces. Each browse reads the newest page of the live branch and older pages only when needed; nothing is kept between browses.
- A late or failed read changes nothing; typing, a caret move, a session switch or a send lets go of it.
- The web conversation returns the draft as soon as its transcript shows another branch. The overview and dashboard notice a branch change only at the next page read.
- The dashboard's suggested reply still follows its request behind a recalled message.

## Validation
- `npm test`: 2667 passed, 1 skipped. `package:check` and all 644 web checks passed. `EXTENSION_PROTOCOL` stays 3.

## Discovered Work
- `test/fork-compact-startup.test.ts`: "compact fork refuses … reset evidence" waits a fixed 30 ms before it moves the fake clock, so it can fail under load. Failed once in review, then passed 10 of 10 alone and in two full runs. Not fixed, no ticket.
