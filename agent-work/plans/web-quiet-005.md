**Feature:** web-quiet-005 → Phone flow
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-005-ca6346ed1570/pi-agent-hub`, branch `web-quiet-005`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Phone flow

Epic doc: `agent-work/plans/web-quiet-000.md` (its Decisions are binding; read them first). Mockups: `agent-work/decks/web-quiet-instrument.html`. Approved by the parent orchestrator for the maintainer, who is away.

## Outcome

Mockup: proposal section 4 (both proposed phone frames).

```text
list, below 760                       session with a question, below 760
┌ Hub  Inbox Usage          [bell] ┐  ┌ ‹ Logistics Prospect Search      ┐
│ 6 need you · 1 working · 2 quiet │  │ Asks you  CTX 38%       fable5.2 │
│ rows…                            │  │ ● ○ ○  004 Policy                │
│                                  │  │ <question, options>              │
├──────────────────────────────────┤  ├──────────────────────────────────┤
│ [search] [ Next request · 6 ] [+]│  │ 1 of 3 answered  [Next question] │
└──────────────────────────────────┘  └──────────────────────────────────┘
```

This ticket runs last: tickets 003 (paged form, compact asks, act and advance) and 004 (composer row, request footer) are merged. Read the code as it is then, not as the line numbers below remember it.

## Context files

Core:
- `web/app.js`: the list band (~1255–1270) and chat band (~1880–1905, the `?N ›` key), `openSheet()` (~3367) and the dialog `close` handling just above it, every sheet opener (palette, summary card, model panel, New session, Help, bell, subagents), the model sheet's drag-to-dismiss code, `hashchange` (~3590) and history use (`pushState` at ~1212, ~2339, ~2353, ~3040, ~3271), `loadDetail()` (~331–361) and the `"Loading…"` states (~1893, ~2230, ~3153), `questionForm()` and its submit row, the composer, `fitReadout()`.
- `web/app.css`: type tokens in `:root`, the phone rules (below the 760 step), sheet and grabber rules, safe-area variables.
- `web/index.html`, `web/manifest.webmanifest`.
- `scripts/web-check.mjs`: phone checks at `VIEWPORT` 390, the 44px and sideways-scroll checks, `press()`.
- Docs: `docs/WEB.md`, `docs/STRUCTURE.md` Web page look.

Reference: `agent-work/web-ux-research/05-phone-feel.md` (findings 2–7, opportunities 2–4, 6–8, 10), `docs/DEVELOPMENT.md` (the shared `<dialog>` close-event caution).

## Reuse

- One `<dialog>` and `openSheet()` for every sheet: add history handling there once, not per sheet.
- The model sheet's existing drag-to-dismiss: lift it into one helper used by every sheet that shows a grabber.
- `openNextRequest()`, `openPalette()`, `openNewSession()` for the dock keys; the band keeps the same functions from 760.
- The tokens and `icon()` helper from ticket 001; the form and its state from ticket 003.

## Approach

1. **List dock (below 760).** A bottom bar on the list, above the safe area: Search (icon), `Next request · N` (warning outline; hidden when no request exists, the bar then holds Search and New only), New (icon). These leave the top band below 760; the band keeps `Hub`, the tabs and the bell. From 760 nothing moves. The list's bottom padding grows by the dock's height so the last row is reachable.
2. **Session dock.** Below 760 the band's `?N ›` key moves into the session's bottom dock as one keyed `Next · N` control that the dock itself owns, outside the composer (the composer is absent when the bridge is unavailable and hidden while a form is docked, and the key must survive both). The band keeps back, title and search. From 760 the band key stays.
3. **Form dock.** Below 760 the form's `Back` / `Next question` / `Send answers` row is docked at the bottom with `N of M answered`; while a form is docked the composer is hidden and comes back when the request is answered or the reader taps a `Reply instead` text key in the dock; the composer then shows an `Answer instead` text key that returns to the same question page with the choices, notes and the reply draft kept. From 760 the row stays inline.
4. **Back closes sheets.** One owner for sheet history: `openSheet()` pushes one marked entry (`history.state.sheet`) when a sheet or the palette opens, and one shared dismiss function consumes it exactly once. `popstate` onto a non-sheet entry with a sheet open closes the sheet; a same-hash Back fires no `hashchange`, so handle `popstate` and keep the chat (transcript, scroll, draft) untouched when the route did not change; deduplicate the route handling so one navigation is not processed twice. Closing a sheet another way (Close, Escape, outside tap, drag) consumes the entry with `history.back()`. Anything that navigates from inside a sheet (a palette choice, New session success, a notification tap) first consumes the sheet entry through the same function and only then navigates, so a pending `history.back()` can never undo the navigation. Replacing one sheet by another reuses the entry. Guard the dialog's late `close` event as `docs/DEVELOPMENT.md` describes. A reload with a sheet entry in history lands on the same route with no sheet.
5. **Drag to dismiss.** Every sheet that draws a grabber closes on a downward drag past a threshold and springs back below it; a sheet without drag draws no grabber. Scope `touch-action: none` to the grabber so native scrolling of the sheet body cannot cancel the drag, and handle pointer cancel. Respect reduced motion.
6. **Chrome gives way.** Below 760, while the composer textarea has focus: the readout line hides and any chip row that is not the send row hides; they return on blur. Use `visualViewport` (when present) to keep the dock above the on-screen keyboard: set a CSS variable from its height and offset; without the API nothing changes.
7. **Honest loading.** Three cases share one small state per view or cursor (`web/app.js:~335–429`): a fetch failure (`loadDetail()` drops non-404 errors today), a `200` whose conversation is `unavailable` (bridge failure; the child view can hide it behind its last good transcript), and a read still pending after 8 seconds. Each shows the reason (`Could not load · <error>`, `Conversation unavailable · <reason>`, `Still loading…`) and a `Retry` key. Good data and drafts already on screen stay; a timed-out read is released or cancelled so Retry can run and a late result for an older attempt is ignored; `loadEarlier()` gets the same treatment beyond its 409 case. Success clears the state. The same for the subagent view and Usage where they share the pattern. "Reconnecting" uses `--muted`/`--warning`, not `--error`; `--error` stays for Offline.
8. **Text size.** Type tokens in `:root` become `rem` (15px → 0.9375rem and so on) with `html { font-size: 100% }`; spacing, hit boxes and meter cells stay px. At a 200% root font size on a 390 viewport the list has no sideways scroll and the session title stays visible (it may truncate, and the next key drops its label before the title disappears).
9. **Small defects.** Row, micro row, tier head and palette item: `-webkit-tap-highlight-color: transparent` with an `:active` `--plate` fill. Help sheet labels do not break mid-word on touch. Split view exposes one `main` landmark (the list becomes `nav`/`region` with a name). The newest agent turn and receipts are announced politely (`aria-live="polite"` on one status node, not on the whole transcript).
10. **Docs.** `docs/WEB.md` phone sections and the Web page look entry.

Cannot be verified here: Safari's real visual viewport and on-screen keyboard, safe areas on a device, and the Home Screen app's Back gesture. Test the viewport-offset handling with controlled geometry, and record those three in the plan's Execution Notes as **pending a real iPhone check**, not as passed.

Scope limits: no offline cache or service-worker change, no swipe actions on rows, no bottom tab bar, no change from 760 upward except where a shared helper changes.

## Implementation Phases

### Phase 1: Docks

- [x] Failing web checks at 390 with touch: (a) the list shows a bottom dock with Search, `Next request · 2` and New, each with a 44px box, and the top band has no search or new key; at 760 the dock is absent and the band has them; with no requests the dock has no Next key; the last row is not covered; (b) on a session the Next key is in the dock, not the band, and opens the next request; (c) with a 3-question form the `Next question` key is docked with `0 of 3 answered`, the composer is hidden, `Reply instead` shows it.
- [x] Implement 1–3.

### Phase 2: Sheets

- [x] Failing web checks: (d) open the summary sheet, `page.goBack()`: the sheet closes and the route is unchanged; the same for the palette and Help; close by the Close key then go back: the route goes to the list (no stale entry); open palette then a sheet from it, one Back closes it; repeat the open/close/open sequence 5 times to catch the late `close` event; (e) a touch drag down on the summary sheet's grabber (CDP touch input) closes it, a short drag does not, and a drag that starts in the sheet's scrolling body scrolls and does not close; navigate from the palette to a session and from New session success: the destination route stays (a pending back never undoes it), and one Back from there does not reopen the sheet; reload with a sheet open: same route, no sheet; (f) focusing the composer at 390 hides the readout, blur restores it.
- [x] Implement 4–6.

### Phase 3: States

- [x] Failing web checks: (g) with Playwright's clock: an HTTP failure shows `Could not load` with the reason and `Retry`, and Retry with the stub healthy shows the session; a `200` with the conversation unavailable shows its reason and Retry while the card and draft stay; a read held past the wait shows `Still loading…`, Retry runs a new read, and the late first result is ignored; (h) with `html` font-size 200% at 390: no sideways scroll on the list and a session, the band title is visible; (i) one `main` landmark in split view; a status node with `aria-live="polite"` receives the receipt text.
- [x] Implement 7–9. `npm run test:web` whole.

### Phase 4: Look

- [x] Screenshots, both schemes, at 360x740 and 390x844 with touch: list with dock, session with composer, session with composer focused (viewport height 480), docked form first and last question, summary sheet, failed read. Compare with the proposal section 4; fix. Save at most 8 at 1x in `agent-work/tickets/web-quiet-005/shots/`.
- [x] Docs (10). `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [x] On a phone the next-request, search and new keys are in a bottom dock on the list, and the next-request key is in the session's dock. (a, b)
- [x] A multi-question form on a phone has its Next / Send key docked with a count of answered questions. (c)
- [x] The system Back gesture closes an open sheet or the palette and leaves the route; closing a sheet leaves no stale history entry. (d)
- [x] Every sheet with a grabber closes on a downward drag. (e)
- [x] A failed or slow read shows a reason and a working Retry. (g)
- [x] At 200% text size the list and session do not scroll sideways and the session title stays visible. (h)
- [x] `npm test` and `npm run test:web` pass.

## Execution Notes

- Session dock (parent decision): one 44px bar above the composer or docked form; `Reply instead` / `Answer instead` at the left, `Next · N` at the right; no bar when neither applies.
- The form's Back, `N of M answered` and its key are one group (`.q-send`) that `syncDockBar()` moves between the form's foot and the dock; one form renderer, no copy. A single-question form docks its `Send answer` too (plainest: one rule for every form).
- `Reply instead` is page memory per questionnaire (`state.replyInstead`); the form state and the draft were already kept.
- On a phone with a form docked, nothing is filled until the form can send (Send is hidden with the composer); the one-filled check was updated to say so.
- Sheet history: `openSheet()` pushes one `sheet`-marked entry on the same URL; `leaveSheet(then)` is the one dismiss path (Close, Esc, outside tap, drag all reach it through the dialog's `close` event); `popstate` closes the sheet when Back leaves its entry; `openSession()`, `openView()`, `openChild()`, New session's success and a notification tap wait for the step back before navigating. `onRoute()` (a real route change) closes the dialog without stepping back. A reload strips the mark from the current entry.
- A page being unloaded (`pagehide`) never steps back, so a link or reload with a sheet open is not undone. The checks' `open()` waits for a pending step back before navigating (only checks, not the page).
- Drag: one `grabber()` element per sheet (not on the full-screen palette, not on centred dialogs from 700), `touch-action: none` on it only, threshold min(120px, a quarter of the sheet), springs back below it, `pointercancel` settles. The model sheet's own swipe code and the card sheet's `::before` handle are gone. Reduced motion already zeroes `--d-sheet`.
- Chrome gives way: CSS only (`:has(.dock textarea:focus)`) hides the readout and the dock's bar below 760. `visualViewport` sets `--kb` (keyboard height) and the dock's sticky `bottom` uses it; without the API it is 0. Verified only with a faked `visualViewport.height` in Chrome.
- Old checks that click the readout right after typing now blur the reply box first (the readout hides while it has focus).
- Honest loading: one `state.readFail` per view (`{ id, text, retry? }`) drawn by `readState()` as a line with Retry under what is shown. `loadDetail()` reports non-404 failures, says `Still loading…` after 8 s, and Retry aborts the stuck read (an `AbortController` passed to `getJson()`) and reads again; a stale answer was already dropped by `detailToken`. A parent whose bridge fails once on the shown conversation keeps its last interaction, transcript, composer and draft and shows `Conversation unavailable · <reason>`; a subagent does the same over its last good transcript. `loadEarlier()` shows its failure with a Retry that calls it again (409 unchanged). Usage shows `Could not load · <reason>` with Retry. Used Chrome's real timers with an 8 s wait, not Playwright's clock (a held server request is simpler and tests the same path).
- `Reconnecting` is now `--warning` (`.stale`); Offline keeps `--error` on the connection dot.
- Type tokens are rem over `html { font-size: 100% }`; `conn-dot` keeps its 10px glyph size (a dot, not text).
- Small defects: tap highlight off with a `--plate` `:active` on rows, micro rows, tier heads and palette items. Help already broke between words only (ticket 001). Beside a session the list is a `section` named "Session list" in the `#side` aside, so the split view has one `main`. One fixed `.sr` `aria-live="polite"` node announces each receipt (`Receipt: …`) and each new agent reply; the transcript is not live.
- `--kb` ignores less than 100px of covered height (toolbars and rounding), so the dock never lifts by a pixel without a keyboard.
- Optional ID-less spent fix: tried (kind+text key) and reverted after code review: identical text from a new publication would stay hidden from Next until a snapshot dropped the old one. Left as the 003 summary describes; the server's `acknowledgedAt` still hides it.
- Screenshots: a `phone screenshots` check (SHOTS only) renders list, session, focused composer (height 480), docked form first and last question, summary sheet and failed read at 360x740 and 390x844 in both schemes; 8 kept in `agent-work/tickets/web-quiet-005/shots/`. Compared with proposal section 4: list dock and docked form match. Fixed from the shots: a cold failed read still read `Loading…` and its Retry sat at the page foot; now the reason and Retry replace the loading line.
- Help's touch list says `Next request at the bottom` below 760 and no longer says one choice opens the next question (it never did after 003).
- code-critic (job a6ed6147, one run): 7 findings. Fixed: the bridge fallback keeps the last interaction only for the same `instanceId` (a replaced bridge waits for a good read); every route writer (`openFromList` via `openListHref`, `openChildFromList`, `showView`, `closeView`, `openParent`, the band's back link) waits for a pending sheet step back (`afterSheet()`); Retry aborts the old read before reading again and the controller is cleared when its read settles; the Reply/Answer instead key is keyed on the form and page; a first bridge failure with nothing to keep also shows Retry; a reload on a sheet entry steps back off it (no dead Back). Rejected: none. Reverted my optional ID-less spent fix (finding 7). Checks added for the reload dead entry, a row tapped as a sheet closes, and Retry while the server still fails; the two history asserts fail on the code before the fix.
- Verification: `npm test` 2151 pass; `npm run test:web` all checks pass, run one after the other (after the review fixes).

**Review (code-critic job 5d6a86e2, three passes):**
- Risk 1, no trap or eject: confirmed in code (every close reaches `leaveSheet()`, which steps back only off a marked entry and never while unloading) and by the check "from a cold deep link": Close, Escape, outside tap, drag and Back each leave the reader on `#/s/a`, in Hub, with no sheet entry left; Close and Escape also at history length 1 (`Page.resetNavigationHistory`), where the session stays the first, current entry.
- Risk 2, a swallowed `history.back()`: it waited forever (`backPending` never cleared, so every later navigation queued and no new sheet got an entry). Fixed: `BACK_WAIT_MS` (600 ms) ends the wait through `backLanded()`, which runs the queued navigation and drops the leftover entry's mark. Check "a step back the browser swallows" fails without the bound. A back that is only slow and lands after the bound steps back one in-app entry (recoverable with Forward); a `history.forward()` heuristic was tried and removed after review because it could reverse the reader's own next Back.
- Risk 3, reach with a docked form: check "every action stays reachable" at 360x740 and at 200% text: the options, typed answer, Add a note, Mark read, the last message, the docked key, Reply instead, Next, Back to the list and the summary are each scrolled to and hit-tested on top (nothing under the dock), with no sideways scroll; Summary and Back then work.
- Delete returning to the list now waits for a sheet's step back, and only while the deleted session is still shown (`route() === shown.id` before `afterSheet()`), so it never closes an unrelated sheet. Check added; it fails on the code before.
- Verification after review: `npm test` 2151 pass; `npm run test:web` 230 checks pass, run one after the other. No screen changed, so the 8 screenshots stand.
- The four iPhone items above stay pending.

**Pending a real iPhone check (not verified here; Chrome touch emulation only):**
- Safari's visual viewport and on-screen keyboard: whether `--kb` lifts the dock correctly, or double-counts with Safari's own scroll-into-view. Tested only with a faked `visualViewport.height`. Without the API, or under 100px, nothing moves, so the fallback is the old behaviour.
- Safe areas on a device: the list dock and the session dock use `--safe-b`; not seen on a notched phone.
- The Home Screen app's Back gesture (standalone mode): the sheet entry is a normal `pushState`, so it should behave as browser Back, but iOS standalone history was not exercised.
- Touch drag on the grabber in Safari (pointer events with `touch-action: none`), tested with CDP touch input in Chrome only.
- Old checks that found the form keys inside `.qform` at 390, or the band's Search and `?N ›` at 390, now look in the dock; their assertions are unchanged.

## Discovered Work

## Reflection Candidates

- `docs/WEB.md` phone sections; `docs/STRUCTURE.md` Web page look; `docs/DEVELOPMENT.md` if the sheet history adds a testing caution.
