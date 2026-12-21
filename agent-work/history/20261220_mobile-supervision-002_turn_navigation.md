**Feature:** mobile-supervision-002 → Turn navigation
**Branch:** mobile-supervision-002 → mobile-supervision-integration

Web conversation navigation by user prompt, without a transcript index, new API or writes.

## Implemented
- **Go → Jump to turn…** in All actions, on an open conversation or subagent chat (not preview, board or usage): a palette step with **Earlier prompts** (one page per press through `loadEarlier`; Loading…, or **Retry earlier prompts** with the reason), loaded prompts oldest first with a muted time, then **Latest**. The prompt being read (or last jumped to) is picked; typing picks the first match; the pick follows its prompt as earlier pages arrive.
- `promptLabel()` in `web/chat.js`: typed words, else folded `/skill` / `@file` names. Recorded user items only.
- Binding: transcript object, view key, conversation and branch plus item id; a replaced conversation drops the step; a missing view offers none.
- `chat.hold` keeps the reader out of follow after a jump, even inside the follow margin, until they scroll; cleared on branch change, refused cursor, and any return to follow. **Latest ↓** shares the New messages pill slot; both use `goToEnd`.
- Shift+`J`/`K` on fine pointers (free in web and dashboard maps): step from the held prompt, else the reading line; `K` from the end starts at the newest, `J` past the newest goes to Latest and waits at the live end. Help lists them; touch Help points to Jump to turn.
- Earlier slow/failure/apply share one transcript-and-cursor guard; a branch change drops its pending/error.
- Docs: `docs/WEB.md` (Chat, Palette, Keys), `docs/STRUCTURE.md` (Transcript contract).

## Validation
- `npm test` 2244 pass; `npm run test:web` 278 ok (sequential, no skip). New named checks: `turns (phone|desktop): Jump to turn lists loaded prompts…`, `turns: a live arrival while reading…`, `turns: an empty or failed earlier page offers Retry…`, `turns: a subagent's read-only chat jumps too…`, `turns: J and K step through prompts…`; unit test for `promptLabel`.
- Review: code-critic 4 passes (11 findings fixed, final LGTM); docs-critic 2 wording fixes.

## Acceptance Criteria
- [x] A phone or desktop reader finds the right user turn, including an earlier page, jumps to it and returns to latest without losing the draft, context or reading position to a live arrival.
- [x] Desktop previous/next keys work outside inputs; stale targets, empty history, unavailable earlier pages and subagent views remain safe. No new history storage, search or mutations.

## Discovered Work
None.
