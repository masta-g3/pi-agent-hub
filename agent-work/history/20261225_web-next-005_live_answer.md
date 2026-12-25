# Live answer

**Feature:** web-next-005 → Live answer
**Branch:** `web-next-005`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- The agent's message shows while it is written, with a cursor after the last word: in the web conversation, a helper's page, the overview and the terminal card's SAID. It grows every 1.5 seconds on the web and about once a second on the card.
- The recorded message takes the place of the live text without moving the words, showing twice or losing text. Text before a tool call becomes a note, as before.
- A follower stays at the end until the message's first line reaches the header; then the page stops and New messages leads on. A reader who scrolled away is not moved.
- The running line, the overview and the card say Writing instead of Thinking meanwhile.

## Decisions

- The extension keeps only a reference to Pi's message; its text is taken when a read asks with `live: true`. Nothing goes into the heartbeat, registry or a file, and thoughts, tool arguments and tool output never travel.
- Pi names an entry only when it records it, so the message's own timestamp links the live text to its recorded items.
- The page draws it as the running turn's newest note and patches its Markdown block by block. A recorded message that replaces it is not revealed again.
- When more than a page arrives at once, a reader inside the live text keeps it until New messages.
- A helper can close before a read holds its last message: its final saved answer takes the live text's place.
- Session reads of 2 KB or more are compressed, because each carries the whole text so far.
- The terminal's Conversation (`c`) shows finished messages only.
- Also fixed: a race from web-next-007. The timer that ends one compaction let go of a manual one that started in the same moment, so messages were no longer refused. It showed as a flaky test.

## Known limit

- A message that writes again after a tool call shows only its newest part in the conversation until Pi records it.

## Verification

- `npm test`: 2,514 passed, one skipped, none failed. Full web checks: all 550 passed.
- Every frame recorded on phone and desktop, for short, long and very long messages that become the answer or a note.
- Real Pi 1.11 with Haiku 4.5 in disposable Hubs: an answer, a note before a tool call, a stopped message, the terminal card, and a helper that closed right after its answer.
- Builds from before and after this ticket work together both ways; live text needs both new.
- 20,000 updates of a 100 KB message showed no measurable delay in the handler. On a slowed CPU, a growing 60 KB message cost about 12 ms of layout per read.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha.
- Code-critic ran four times, the last without findings, and docs-critic once. The flow simulator's self-check passed; no simulated testers.

## Not built

- Smaller steps, by asking more often only while a message is written. Not measured.
