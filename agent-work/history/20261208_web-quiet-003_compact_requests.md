**Feature:** web-quiet-003 → Compact requests
**Branch:** `web-quiet-003`, to be merged by the parent into `web-quiet-integration` (includes a merge of web-quiet-006)
**Epic:** `agent-work/plans/web-quiet-000.md` (Decisions → Requests). Mockups: `agent-work/decks/web-quiet-instrument.html`, sections 1, 2 and the "answering" phone frame in 4.

# Compact requests

Questions and blockers sort above ready handoffs on both surfaces; the web list holds no form; the session and the split layout's right pane hold one paged answer form; an accepted Mark read, answer or reply opens the next request.

## What was built

- **Order** (`orderCockpitRows()` in `src/tui/render-model.ts`): inside NEEDS YOU, owners whose request is `question` or `blocked` come before owners with `ready`, each kind in source order, keyed on the owner's placement (a tree moves whole; a child's request never moves its owner). Rendering, `]`, the tier-chip jump, `needsYouOwners()`, repo rows and the web snapshot all read it. Tests in `test/render-model.test.ts`, `test/sessions-view.test.ts`, `test/web-inbox.test.ts`.
- **List** (`web/app.js` `rowParts()`): `inlineActions()` and its CSS are gone. A question row shows the two-line ask, an `Answer` key (`answerSession()`: a user open with the form focused) and `N questions` above one. `loadAsks()` keeps the bounded `?conversation=0` read (at most eight, the pane's request first), matched to the row's conversation, bridge and request. A ready row's stripe uses `--warning-faint` (`--warning` at 40%).
- **Form** (`questionForm()`): one question per page at every width; `Question N of M · header` with marks; full option rows; typed answer; `Add a note`; `Back`, `Next question`, `Send answers` (`Send answer`, no marks, for one question). Page and answers live in the form state; rebuilt only on a page change (`formStateKey()`), patched in place (`hubPatch()`). Keys: `1`–`9` choose, Enter moves on or sends from the last page, `←`/`→`, `t`, `n`. `requestBlock()` opens one pending questionnaire at a time; others show `Another questionnaire · N questions`.
- **Right pane** (`syncPane()`): with nothing open in the split, the first unhandled request (title, group, a reading-only readout, the request, Recommends, the form only when `canAnswer` with exactly one questionnaire, else the reason; `Open`, filled only without a form; `Mark read` for a ready). It sends no open or read, stays `#/`, and once the reader focuses or fills it (`state.paneHeld`) keeps that request until sent, left or gone. With no request: a digest line and `]`/`n` hints.
- **Act and advance** (`write()` `advance`/`spend`, `advanceFrom()`, `advanceAfter()`): the destination is the Next request order taken before the write, for the request in view only; it fires after an accepted receipt only while `viewGeneration` and `location.hash` are unchanged. `state.spent` hides a handled request until the snapshot drops it (Undo restores it); `state.carried` shows the origin's receipt and Undo, still bound to the origin, on the destination.
- **One filled button:** the list holds no candidate; the form's key wins over Send; the pane's Open only without a form.
- **Checks** (`scripts/web-check.mjs`): list-card checks replaced by compact-ask, paged-form, single-question, several-questionnaire, key, held-Enter, touch, stripe, pane, digest, pane-hold, passive-pane (no POST, also after reload), act-and-advance and no-advance checks; every still-valid behaviour assertion kept (payloads, notes, catch-all, Recommended, refusal reasons, reload persistence). `request screenshots` renders the proposal's fleet.
- **Docs:** `docs/WEB.md`, `docs/STRUCTURE.md` (web entry, Web page look: Requests in the list, Controls, Answer forms), `docs/FEATURES.md`, `AGENTS.md` (NEEDS YOU order).

## Deviations (accepted by the parent)

- The right pane offers `Open` only without a form.
- A reply does not mark its request spent (a reply does not dismiss it on the server).
- Enter on a choice moves on and sends only from the last page; a choice never advances by itself.
- One spacing assertion in `test/render-model.test.ts` loosened (`/⚑ ready +agents/` after merging web-quiet-006's glyph).

## Verification

After merging web-quiet-006: `npm test` (2151) and `npm run test:web` (all) pass, run one after the other. code-critic: one run in execute (four of five findings fixed), two passes in review (three of four fixed, second pass clean). Evidence: 8 screenshots in `agent-work/tickets/web-quiet-003/shots/`.

## Follow-ups (decided by the parent)

- A request without a producer `requestId` is not marked spent after Mark read, so one late snapshot can show it again until the server's `acknowledgedAt` hides it. No ticket of its own: passed to web-quiet-005 as an optional ~3-line fix in `write()`/`spentRequest()` (a kind+text key for ID-less requests) plus one check, if that ticket touches `write()`.
- The oversized web paragraph in `docs/STRUCTURE.md` grew; its existing docs ticket covers it.
