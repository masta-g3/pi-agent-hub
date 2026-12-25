# Live answer

**Feature:** web-next-005 → Live answer
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-005`
**Start branch:** web-next-integration
**PR target:** web-next-integration

Starts after web-next-003 is merged: both change the conversation read and the transcript.

## Behaviour

- While the agent writes a message, the open web conversation shows the text so far, in the place where the finished message will be, with a quiet cursor mark. When Pi records the message, it takes that place without a jump, a flash or a second copy.
- The overview's latest message shows the text so far in the same way. The terminal card's SAID does too.
- Text before a tool call becomes a note, exactly as today, once Pi records it.
- A reader at the end stays at the end as text grows, until the message's first line would leave the screen: then the page stops moving and New messages leads on. A reader who scrolled away is never moved.
- The agent's thoughts never show. A stopped or failed message leaves no half text behind that Pi did not keep.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **Starts after 003, 004, 006 and 007 are merged.**
- **Ask for it:** the bridge sends live text only when the read has `live: true`, as `tools: true` works today. An older Hub process accepts an unchanged answer only with exactly three keys. Handle the field before the early returns for `unchanged` in `conversationPage()`, `applyDetail()` and `refreshInteraction()`.
- **Fit it** into what is left of the frame with `boundedPreview()`, as `lastMessage` does.
- **Identity:** Pi makes the entry ID after `message_end`. Use the assistant message's own `timestamp` on the live field and on its recorded items. Stop sending live text once the branch holds that timestamp; clear it at `agent_end`, a branch change or shutdown, not at `message_end`.
- In `message_update` keep only the message reference; extract the `text` blocks on read.
- The conversation uses live text only from the conversation read, the overview and card only from the state read.
- **Draw it as the running turn's newest note** (`interim`, in the existing `liveNote` slot) until Pi records it. This reuses `holdRoom()` and `chat.pin`, which already stop at a tall note's first line, and keeps the run live.
- **Do not set `reveal`** when a recorded item replaces the live one on screen: the page would jump back to its first line.

## Decisions

- The Hub extension keeps only the text blocks of the assistant message being written, from Pi's `message_update`, in memory, and drops them at `message_end`, a branch change or shutdown. Bounded: the last known text up to the same limit as a message; a longer one keeps its start and says it continues.
- The text travels with the existing reads (conversation and state), as one optional field with the message's identity, also when the rest of the page is unchanged. Never in the heartbeat or registry.
- No faster refresh: it comes in steps of 1.5 seconds. Say so in the docs. If a cheap change makes steps smaller only for the conversation in view, measure it first and propose it in the report; do not build it.
- The finished item replaces the live one by identity, not by comparing text.
- Unfinished Markdown (an open code fence, half a table) must not break the page: draw it with the same renderer, closing open blocks.
- Screen readers hear the finished message once, not each step.
- An older bridge shows Working, as today.

## Context files

**Core:** `src/extension/index.ts`, `src/extension/session-interaction.ts`, `src/core/session-interaction.ts`, `src/core/conversation.ts`, `src/core/transcript.ts`, `src/web/server.ts`, `web/app.js` (`renderDetail`, `followTranscript`, `syncPreview`), `web/markdown.js`, `src/tui/sessions-view.ts`, `src/tui/layout.ts`, tests, `scripts/web-check.mjs`.
**Reference:** `agent-work/history/20261222_web-polish-004_live_activity.md`; Pi's `docs/extensions.md` on `message_update`; proposal G in `agent-work/decks/web-polish-gaps.html`.

## Implementation Phases

### Phase 1: Source
- [ ] Add failing tests for the live text: grows, ends, tool call, thinking only, abort, error, branch change.
- [ ] Keep the text in the extension and send it with both reads.
- [ ] Measure its cost in the agent process for a long message with many updates.

### Phase 2: Page
- [ ] Add failing checks that record every frame from the first word to the recorded message.
- [ ] Draw the live message and replace it in place.
- [ ] Keep the following rules with short, long and very long messages, on phone and desktop.

### Phase 3: Terminal
- [ ] Show the live text in SAID within its rows.

### Phase 4: Finish
- [ ] Prove it once with a real Pi session in a disposable Hub, if a model answers without cost to the maintainer's quota beyond a short prompt.
- [ ] Update the docs. Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] Text appears while the agent writes, on the web conversation, the overview and the terminal card.
- [ ] No frame shows the message twice, empties it, or moves a reader who scrolled away.
- [ ] Thoughts and tool output never appear; nothing is written to disk.
- [ ] No more requests than today, and the extension adds no measurable delay to the agent.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
