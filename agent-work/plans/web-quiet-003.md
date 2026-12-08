**Feature:** web-quiet-003 → Compact requests
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-003-93246dff38f5/pi-agent-hub`, branch `web-quiet-003`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Compact requests

Epic doc: `agent-work/plans/web-quiet-000.md` (its Decisions are binding; read them first). Mockups: `agent-work/decks/web-quiet-instrument.html`. Approved by the parent orchestrator for the maintainer, who is away.

## Outcome

Mockup: proposal sections 1, 2 and the "answering" phone frame in section 4.

```text
list row (question)                         right pane, split layout, nothing open
Logistics Prospect Search        ● 4m       Logistics Prospect Search  plaza
Asks  11 of 13 tickets are merged in…       [readout: Asks you · CTX 38% · model]
[ Answer ]  3 questions                     Question 1 of 3 · 004 Policy
                                            <full question>
                                            ( ) Stop, keep the measurement  Recommended
                                            ( ) Build for Shopify, VTEX and Magento only
                                            ( ) Build for all platforms
                                            [ Type an answer ]
                                            [Next question]  Add a note
```

## Context files

Core:
- `web/app.js`: inline card selection (~291–323), `inlineActions()` (~834–1032, the list stepper to remove), `formFor()`/`answersFor()` (~1346–1372), `questionForm()` (~1374–1440), `requestBlock()` (~1442–1482), `write()`/receipts/`undoable()` (~454–534), `markRead`, `openNextRequest()` (~2637), `openSession()`/`stampOpen()` (~1198–1214), the empty right pane (~3207), `openFromList()` (~3263), `INLINE_CARD_LIMIT`.
- `src/tui/render-model.ts`: cockpit projection (`cockpitPlacementFor` ~535, tier assembly, `needsYouOwners` ~456); `src/core/session-order.ts`; `src/web/inbox.ts` `buildInboxSnapshot()` (~194).
- Tests: `test/cockpit.test.ts`, `test/render-model.test.ts`, `test/session-order.test.ts`, `test/web-inbox.test.ts`, `test/fixtures/cockpit-frames.ts`; `scripts/web-check.mjs` checks for the list card, Answer key, next request, mark read, receipts.
- Docs: `docs/STRUCTURE.md` (cockpit order sentence; Web page look), `docs/WEB.md`, `docs/FEATURES.md`, `AGENTS.md` Dashboard Behavior (order rule).

Reference: `agent-work/web-ux-research/scout-list.md`, `04-fleet-navigation.md` (opportunities 1, 4, 5, 9), `03-session-screen.md` (O4).

## Reuse

- `formFor()` / `answersFor()` state and the existing answer route and receipts: one form state, one writer.
- `questionForm()` becomes the only form renderer; delete `inlineActions()` (the list's renderer) and its CSS once nothing uses them. **Keep the read seam** it used: `loadInlineQuestions()`'s bounded `GET /api/sessions/:id?conversation=0` reads (`web/app.js:~309–330`, `INLINE_CARD_LIMIT`) still supply the question count for compact rows and the questionnaire for the right-pane request, because `loadDetail()` does nothing at `#/` and the snapshot carries no questionnaire. Match each result to the displayed session, conversation, bridge and request before use.
- `openNextRequest()` for act-and-advance; `openSession()` for stamping; `write()`'s `onAccepted` hook; the existing Undo receipt.
- The dashboard projection stays the web's only source of order (`buildDashboardProjection().visible`): the order change is made once there.

## Approach

1. **Order (both surfaces).** Inside the NEEDS YOU tier, owners with a `question` or `blocked` request come before owners with a `ready` request; inside each class the current order is kept (stable). Implement it once in `orderCockpitRows()` (`src/tui/render-model.ts:~586–590`, called at ~419–431): add a ready-last tie-break between the tier rank and the stable index, keyed on the **owner's** inherited placement attention kind (`cockpitPlacementById`), so every row of an owner tree moves with its owner and a child's request never changes its owner's place. This reaches rendering and movement, the dashboard's `]`, the tier-chip jump, managed-Pi next request through `needsYouOwners()`, repo rows, and the web snapshot. `otherRequestCounts()` only counts; the board, the source order and the web's separate Backlog/Archived lists stay unchanged. Do not change `orderedSessions()`' status rule, other tiers, repo grouping's inner order beyond what the shared projection gives, or Backlog/Archived. Update tests and the order sentences in `AGENTS.md`, `docs/STRUCTURE.md`, `docs/FEATURES.md`.
2. **Faint ready stripe.** A list row or board card whose request is `ready` draws its stripe at 40% (`color-mix` with the `--warning` token, defined once as a token); questions and blockers keep the full stripe. Terminal drawing is unchanged.
3. **Compact ask.** Remove the inline card from the list. A question row is the normal row (state word `Asks`, two lines) plus an `Answer` key and, with more than one question, a muted `N questions`. `Answer` opens the session (a user open: it stamps) with the form focused. The row beside its own open chat shows no key (as today).
4. **One form, paged.** `requestBlock()` renders one form and submit per pending questionnaire today (`web/app.js:~1464–1477`). Keep every pending questionnaire reachable in the chat: one pager per questionnaire, the first actionable one active and expanded, later ones collapsed to a one-line `Another questionnaire · N questions` key that makes it the active one. The right-pane request (step 5) offers a writable form only in the existing unambiguous case (exactly one pending questionnaire that the request names, `canAnswer`); otherwise it shows the ask, the reason when direct answering is unavailable, and `Open`. Migrate the multi-pending and held-Enter checks. `questionForm()` shows one question at a time at every width: `Question 1 of 3 · <header>` with progress marks (answered ones ticked), the full question, options as full-width radio rows with complete labels, descriptions and the `Recommended` badge, previews as today, the catch-all typed answer, `Add a note`. Controls: `Back` (flat, from question 2), `Next question` (filled) and on the last question `Send answers` (filled). Keys on a fine pointer: `1`–`9` choose, `Enter` next/send, as the dashboard's. Choosing an option does not advance by itself. A single-question request shows no pager, only `Send answer`. Answer semantics, payload and receipts do not change.
5. **Right-pane request.** In the split layout with no session open, the right pane shows the first request in list order: its title and group, the request text, Recommends, and for a question the same `questionForm()`; a ready or blocker shows `Open` (filled) and, for a ready, `Mark read`. Rendering it sends no open stamp and no read; `Open`, `Answer`/`Send answers` and `Mark read` act on the exact session as the same controls elsewhere do, and stamp as a user open where they open. It follows the list live (when that request leaves, the next shows). With no request: one muted line such as `Nothing needs you · 1 working · 2 quiet` and the `]`/`n` hints. Keep it out of the URL: the route stays `#/`.
6. **Act and advance.** `write()` calls `onAccepted` before it stores the receipt, the dock shows receipts only for the open session, and the palette's `runAction()` bypasses the dock's Mark read wrapper (`web/app.js:~456–470`, `~2023–2026`, `~2653–2667`): put the advance in one place that all three paths reach, after the accepted receipt is stored and the draft or form is cleared. Advance only if the reader is still on the view where the write began. Choose the destination with the Next request selection taken from the origin's position before the write. Show the origin's receipt and its existing Undo on the destination (or in the idle pane) without retargeting either: Undo still acts on the origin session. After an accepted Mark read, Send answers, or reply to a session that had a visible request when the write began: if another request exists, open it as `]` does (stamps); else stay. The receipt and Undo of the action stay visible on the new screen for their normal time. From the right-pane request (route `#/`) the pane simply shows the next request without opening it. Undo of a mark-read does not navigate back.
7. **Checks and docs.** Replace list-card checks with compact-ask and form checks; keep every behaviour assertion that still applies (answer payloads, notes, catch-all, recommended badge, refusal reasons). Update `docs/WEB.md` and the Web page look entry; remove the "one open question card in the list" rule there.

Scope limits: no change to tier membership, to what counts as attention or unread, to the answer route, to notifications, or to how the terminal draws rows.

## Implementation Phases

### Phase 1: Order

- [x] Failing tests: in the projection, with requests ready(newest), question, blocked(oldest), ready: NEEDS YOU order is question, blocked, then the two readies in their old relative order; keyboard navigation and the web snapshot give the same order; other tiers unchanged.
- [x] Implement in the projection; update fixtures; `npm test`.

### Phase 2: Form

- [x] Failing web checks: (a) the list contains no form controls and a question row shows `Answer` and `3 questions`; (b) the session form shows one question with complete option labels, `Next question` advances, `Back` returns with the choice kept, the last step sends the same payload as before (compare with the existing check's expected body), a note and a typed catch-all survive paging; (c) single question: `Send answer`, no pager; (d) ready stripe is fainter than a question's.
- [x] Remove `inlineActions()`; build the paged `questionForm()`; compact ask rows; stripe. Checks pass.

### Phase 3: Flow

- [x] Use the checks' state-changing fixture (`world.undoable`, `scripts/web-check.mjs:~117–152`: by default `submitAnswer()` clears only bridge state and `acknowledge()` leaves the fleet request visible) and wait for rendered state, never a sleep. Include one case with a delayed snapshot to catch a lost receipt or the spent request reopening.
- [x] Failing web checks: (e) at 1200 with nothing open the right pane shows the first request and its form, the route stays `#/`, and no `/open` or read request was sent; answering from it sends the answer and the pane then shows the next request; (f) with no requests the pane shows the digest line; (g) at 390 after Mark read on a session with another request waiting, the route is the next request's and the Undo receipt is visible; with none waiting the route does not change; (h) the same after Send answers and after an accepted reply.
- [x] Implement 5 and 6. `npm run test:web` whole.

### Phase 4: Look

- [x] Screenshots, both schemes, 390 and 1440: list with requests, right-pane request, paged form (first and last question), ready request pane. Compare with the proposal; fix. Save at most 8 at 1x in `agent-work/tickets/web-quiet-003/shots/`.
- [x] Docs (7 and the order sentences). `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [x] In NEEDS YOU, questions and blockers come before ready handoffs in the terminal list, its `]` order, and the web list. (Phase 1 tests)
- [x] The web list holds no answer form; a question row shows a two-line ask, `Answer`, and the question count. (a)
- [x] The session's form shows one question at a time with full option text and sends the same answers as before. (b, c)
- [x] In the split layout with nothing open, the right pane shows the first request without marking the session opened or read. (e, f)
- [x] After Mark read, Send answers or a reply to a request, the next request opens when one exists, with the receipt and Undo still shown. (g, h)
- [x] `npm test` and `npm run test:web` pass.

## Discovered Work

None.

## Deviations (execute)

- The right pane offers `Open` only without a form (plan step 5 lists Open for ready/blocked); with a form the row still opens the session, and the form's key holds the one fill.
- A reply does not mark its origin request spent (code-critic suggested it): a reply does not dismiss a request on the server, so hiding it locally would hide a request that is still open. Advance still uses the Next request order taken before the write.
- Enter on a choice moves on (and sends from the last page), matching the mockup's `Enter next` hint; a choice never advances by itself.
- One assertion in `test/render-model.test.ts` loosened (`{2}`/`{3}` spacing to ` +`): the question row now leads NEEDS YOU, which moved the selection and its padding.

## Reflection Candidates

- `AGENTS.md` Dashboard Behavior order sentence; `docs/STRUCTURE.md` cockpit order and Web page look; `docs/WEB.md`; `docs/FEATURES.md`.
