# Work details

**Feature:** web-next-009 → Work details
**Branch:** `web-next-009`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- An opened turn is a timeline: the agent's notes with their times, and under each its tool calls with result and time. A failure has a sign, a word and the fault tone. A closed turn stays one quiet line.
- A call opens in place: a command with its output, an edit as a diff, the lines a read returned, the text a write saved, or another tool's arguments and result. Several can be open; `Open all` and `Close all` do the whole turn at every width.
- Opening, closing, live updates and earlier pages keep the reader's place, an open box's scroll and a text selection.
- The terminal's Conversation folds a turn's work to one line. `←`/`→` choose a turn or call, `Enter` or a click opens it, `↑`/`↓` scroll.

## Decisions

- This reverses the rule that Hub never sends tool output. Limits: one call, when the reader opens it, by exact session, conversation, bridge, branch and call; 64 KB per text with the middle cut and counted; page or view memory only. The agent's thoughts and picture bytes never travel. A helper's read-only bridge answers the same read.
- A call is named by its place, `<entryId>:<block>`: Pi's own call IDs can be hundreds of characters and can repeat.
- Pi stores the results of calls that ran together at once, so the extension measures each call. Without its measure, only a message's single call has a time. Times under one second are not shown.
- Pi does not record a file's text before a write, so a write shows the text written, not a diff.
- Past 30 calls the bridge continues a run in a text-less item, so every call has its own line.
- The `tool` read has its own reply cap of 272 KB, because JSON can double two texts of 64 KB.
- The shared text filter dropped everything between two terminal links; fixed, and character set codes are stripped too.

## Verification

- `npm test`: 2,491 passed, none failed. Full web checks: all 498 passed.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha, and enlarged text at 390.
- Real Pi 1.11 in a disposable Hub with Haiku 4.5, before web-next-008 was merged in: a failed command, an edit and a read opened on the web, and the failed command in the terminal. Calls still opened after a reload and a compaction, and no output was in Hub's state files. A branch change was tested only with fixtures.
- Code-critic ran three times and docs-critic once; every accepted finding is fixed. The last code fix, the place kept at the blank row under a turn, has a test but no further critic pass.
- One simulator flow walked by the author; no independent tester.

## Left alone

- `src/core/terminal-text.ts` has the same greedy filter for terminal links. It only cleans short labels.
