**Feature:** web-quiet-005 → Phone flow
**Branch:** `web-quiet-005`, merged by the parent into `web-quiet-integration`
**Epic:** `agent-work/plans/web-quiet-000.md` (Decisions → Phone). Mockups: `agent-work/decks/web-quiet-instrument.html`, section 4.

# Phone flow

Below 760 the thumb keys sit in bottom docks, a question's key docks with a count, Back closes sheets, sheets with a grab handle drag closed, chrome gives way while typing, failed or slow reads show a reason and Retry, and type follows the reader's text size. From 760 up nothing moves.

## What was built

- **List dock** (`listDock()`): Search, `Next request · N` (a `--warning` outline, only while requests exist), New, sticky at the list's foot; the band keeps `Hub`, the tabs and the bell (`.wide-only` hides its Search and New below 760).
- **Session dock** (`syncDockBar()`): one 44px bar above the composer or docked form, `Reply instead` / `Answer instead` at the left, `Next · N` at the right, absent when neither applies; the band's `?N ›` hides below 760. The form's Back, `N of M answered` and key are one group (`.q-send`) that moves between the form's foot and `.dock-form`; the composer hides while it is docked. `state.replyInstead` is page memory per questionnaire; answers, notes and the draft are kept. The one-filled rule keys on `.form-key`.
- **Sheet history:** `openSheet()` pushes one `sheet`-marked entry (a replacing sheet reuses it); `leaveSheet(then)` is the one dismiss path (Close, Esc, outside tap, drag all reach it via the dialog's `close` event) and steps back once. Every in-app navigation from or just after a sheet waits through `afterSheet()` / `leaveSheet(then)` (sessions, children, views, tabs, the back link, Delete's return, New session's success, a notification tap) until `popstate` or `BACK_WAIT_MS` (600 ms); on timeout `backLanded()` clears the mark and runs the queued navigation. `popstate` off the entry closes the sheet; `onRoute()` closes without stepping back; a reload on a sheet entry makes the same bounded step back; a page that is unloading never steps back.
- **Drag:** `grabber()` on every bottom sheet but the full-screen palette; `touch-action: none` on it only; closes past min(120px, a quarter of the sheet), springs back below; `pointercancel` settles. The model sheet's swipe code and the card sheet's `::before` handle went.
- **Chrome gives way:** CSS `:has(.dock textarea:focus)` hides the readout and the dock bar below 760; `visualViewport` sets `--kb` (0 without the API or under 100px) and the dock's sticky `bottom` uses it.
- **Honest loading:** `state.readFail` + `readState()`: `Could not load · <error>`, `Conversation unavailable · <reason>`, `Still loading…` after 8 s, each with Retry, under what is shown. Retry aborts the stuck read (`AbortController` through `getJson()`) and reads again. A parent's one-off bridge failure keeps the last interaction only for the same `instanceId`; a subagent keeps its last good transcript. `loadEarlier()` and Usage do the same. `Reconnecting` is `--warning`.
- **Text size and defects:** type tokens in rem over `html { font-size: 100% }`; no tap highlight, `:active` plate on rows, micro rows, tier heads, palette items; the split list is a named `section` (one `main`); one fixed `.sr` `aria-live="polite"` node announces receipts and new agent replies. Help's touch list says `Next request at the bottom` below 760.
- **Checks** (`scripts/web-check.mjs`): phone dock (list, session, form), sheets and Back (summary/palette/Help, navigation from a sheet, cold deep link incl. history length 1, swallowed back, drag), chrome gives way, honest loading (failure, unavailable, slow), text size 200%, landmarks, every action reachable with a docked form at 360x740 and 200%, Delete with a sheet opened meanwhile; `phone screenshots` (SHOTS only). Eight older checks now look in the dock; their assertions are unchanged.
- **Docs:** `docs/WEB.md` (On a phone, list, chat), `docs/STRUCTURE.md` (Web page look: Phone, type scale, controls, summary, answer forms), `docs/DEVELOPMENT.md` (sheet-history testing caution).

## Decisions and deviations (accepted by the parent)

- Session dock layout as above (parent decision). A single-question form docks its `Send answer` too. On a phone with a form docked nothing is filled until the form can send.
- The optional ID-less spent fix was tried and reverted after review (identical text from a new publication would stay hidden from Next).
- Accepted edge case: a back that is only slow and lands after the 600 ms bound moves the reader one screen back inside Hub; recoverable with Forward, never out of the app. A `history.forward()` heuristic was tried and removed because it could reverse the reader's own next Back. No ticket.

**Pending a real iPhone check (not verified here; Chrome touch emulation only):**
- Safari's visual viewport and on-screen keyboard: whether `--kb` lifts the dock correctly, or double-counts with Safari's own scroll-into-view. Tested only with a faked `visualViewport.height`. Without the API, or under 100px, nothing moves, so the fallback is the old behaviour.
- Safe areas on a device: the list dock and the session dock use `--safe-b`; not seen on a notched phone.
- The Home Screen app's Back gesture (standalone mode): the sheet entry is a normal `pushState`, so it should behave as browser Back, but iOS standalone history was not exercised.
- Touch drag on the grabber in Safari (pointer events with `touch-action: none`), tested with CDP touch input in Chrome only.

## Verification

`npm test` (2151) and `npm run test:web` (230 checks) pass, run one after the other. code-critic: one run in execute (job a6ed6147, seven findings, six fixed, the seventh reverted the optional fix), three passes in review (job 5d6a86e2; the swallowed-back wait, Delete's return and the forward heuristic fixed or removed; last pass clean). docs-critic: one pass in reflect, three fixes. Evidence: 8 screenshots in `agent-work/tickets/web-quiet-005/shots/`.

## Follow-ups (decided by the parent)

- The parent logs one ticket for the four real-iPhone checks above.
- No ticket for the slow-back edge case or for the size of `scripts/web-check.mjs`.
