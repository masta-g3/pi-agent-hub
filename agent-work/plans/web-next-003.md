# Richer conversation

**Feature:** web-next-003 → Richer conversation
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-003`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

**1. A question and its answer are one block.** Today the chat prints the question with every option and description, then **Your answer** with the question again and the answer.

```text
Today                                   Then
Question                                Question
Which layout?                           Which layout?
1. Transcript — Full width              ✓ Bubbles
2. Bubbles — Messenger style              Messenger style
Your answer                             Note: only on phones
Which layout?                           1 other option ›
Bubbles
Notes: only on phones
```

- Several questions of one request share one block, each with its own answer.
- The other options are folded. Opening them shows label and description, with the chosen one marked.
- A typed answer shows as your words. Several choices show as a list. A declined or cancelled question says so when Pi recorded it.
- A question answered in the terminal looks the same. A question still open shows its form, as today, and never twice.
- The terminal's read-only Conversation uses the same structure in its own look, without repeating the question.

**2. Your pictures show (B).** A picture you sent shows as a small thumbnail in your message, also before Pi records it. A tap opens it large, with Close and Esc. A picture that is too large or no longer readable says `Picture` with its size and never breaks the message. The terminal says `1 picture`.

**3. A long answer opens at its first line (E).** Opening a conversation whose last answer is taller than the reading space puts that answer's first line under the header. A working session, an open question, an unread request below the answer, a return to a place the reader left, and Latest keep today's rule.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **The answer item carries the whole exchange:** question, options, choice and note, with its `toolCallId`. The question item hides when its answer is loaded. The two can sit on different pages.
- **Pictures:** one `picture` request whose response alone may use the existing `IMAGE_FRAME_CAP`, in `requestSessionInteraction()` and in the bridge's `send()`. No parts. Add it to `READ_KINDS`, else its receipts keep picture data in memory. Leave it out of `READ_ONLY_KINDS`.
- **Only your own pictures:** the bridge requires a `user` message on the live branch and an accepted type. Tool results can hold pictures too; those are never served.
- **Opening at the first line:** set `following = false` and use `chat.hold = { y, id }`, once, when `state.chat` is created. Otherwise the 120 px follow margin jumps to the end when a thumbnail loads, and Latest after many new items would land at the first line.
- The picture read is its own branch in `handle()`; 007 owns stop and send there.

## Decisions

- The reader in `src/core/conversation.ts` adds structure to the items it already makes (`questions` on a question, `answers` on an answer); `text` stays, so an older page or bridge still works. Bounded like the text.
- Pictures: the conversation read carries only a reference (entry, index, type, size in pixels and bytes). The bytes come from a separate read for one picture, by exact session, conversation, bridge and entry, when the picture is near the screen. Size cap per picture and count cap per page. `no-store`. Nothing in the heartbeat, registry or browser storage. If a picture does not fit one bridge frame, find the simplest safe way (for example parts) or show the size label; do not raise the frame limit for all reads.
- Only picture types the send path accepts. The server sets the type; the page never inlines SVG.
- Helper conversations keep to text, except the count of pictures.
- For the first frame of a sent message the page uses the bytes it already holds.

## Context files

**Core:** `src/core/conversation.ts`, `src/core/transcript.ts`, `src/core/session-interaction.ts`, `src/extension/session-interaction.ts`, `src/web/server.ts`, `src/app/session-interaction.ts`, `web/app.js` (`turn`, `renderDetail`, `localTurn`, `followTranscript`, `onRoute` scroll), `web/chat.js`, `web/screenshots.js`, `web/app.css`, `src/tui/conversation.ts`, tests and `scripts/web-check.mjs`.
**Reference:** `src/core/image-header.ts`; proposals B and E in `agent-work/decks/web-polish-gaps.html`; the ordering rules for live following in `agent-work/history/20261222_web-polish-004_live_activity.md`.

## Implementation Phases

### Phase 1: Questions
- [ ] Add failing tests for structured questions and answers: one, several, multi, typed, notes, declined, long.
- [ ] Add the structure to the reader and pass it through the bridge and server.
- [ ] Draw one block on the web and in the terminal's Conversation.

### Phase 2: Pictures
- [ ] Add failing tests for the reference, the picture read, its limits and its refusals.
- [ ] Add the picture read to the bridge and server.
- [ ] Show thumbnails, the large view and the fallback; count them in the terminal.

### Phase 3: Opening
- [ ] Add failing checks for opening a long answer and for every exception.
- [ ] Place the first line of a long last answer under the header on open.

### Phase 4: Finish
- [ ] Check 390, 820 and 1440, both themes, enlarged text, touch, and an older bridge.
- [ ] Update `docs/WEB.md`, `docs/STRUCTURE.md`, `docs/CONFIG.md` and the picture rule in `AGENTS.md`.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] An answered question shows once: question, your choice, note; the other options are one tap away. Same facts in the terminal.
- [ ] A sent picture shows in your message before and after Pi records it, and opens large.
- [ ] Reading a conversation costs no more than today when it has no pictures; with pictures the text never waits for them.
- [ ] A long last answer opens at its first line; every exception keeps today's position.
- [ ] A session with an older bridge shows its conversation as today.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- `AGENTS.md`: Hub may read one sent picture on demand.
