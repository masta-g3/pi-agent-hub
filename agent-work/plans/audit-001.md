**Feature:** audit-001 → Unread request rule
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-001`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Unread request rule

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/daily-loop.md` findings 1–2, `lenses/ux-consistency.md` findings 1 and 8.

## Problem

Five places decide "is this request unread", and they disagree:

| Place | Rule today |
|---|---|
| `visibleAttention()` in `src/tui/render-model.ts` | `dismissedRequestId` for question/blocked; else `acknowledgedAt >= context.updatedAt` |
| `markReadAvailability()` in `src/tui/dashboard-commands.ts` | `acknowledgedAt === undefined` |
| `sessionPriorityRank()` in `src/core/session-order.ts` | `acknowledgedAt === undefined` |
| announcements in `src/tui/sessions-view.ts` and `src/app/attention-delivery.ts` | `acknowledgedAt < announcedAt` |
| `canRead` in `web/app.js` | `attention || waiting` |

Results: `a` is refused on any session opened once before; a read `ready` handoff returns to NEEDS YOU when the producer republishes the same request with a newer `updatedAt`; returning sessions do not sort first; the web palette and web chat chip disagree.

## Approach

```text
src/core/unread.ts (new, moved from render-model)
  visibleAttention(session)   request shown on the row, or undefined
  isUnread(session)           visibleAttention(session) !== undefined || session.status === "waiting"
```

- A request with a `requestId` is hidden only by that exact ID, for every kind. Reading (open, pin focus, mark read) a `ready` or other non-question, non-blocked request records its ID in `dismissedRequestId`; opening a question or blocker still does not dismiss it. No production reader treats `dismissedRequestId` as question-only, and undo already restores it.
- What to acknowledge is resolved at the shared controller boundary (`SessionsController.acknowledgeSession()`), not only in `markAcknowledged()`: an ordinary open passes `dismiss=false` today, and pin focus supplies a request ID only during the six-second announcement. The controller also refuses a visible ID-less request on an idle row today; Mark read must work there.
- A request without an ID keeps the `acknowledgedAt >= context.updatedAt` rule.
- Mark read is available when `isUnread(session)`.
- Ordering is a separate contract from request visibility and keeps its shape: `sessionPriorityRank` ranks a `waiting` row as unread whether or not the session was acknowledged before (the reducer already folds acknowledgement into `waiting`). A visible request on an `idle` row does not change its rank.
- The web: `POST …/read` in `src/web/server.ts` checks displayed identities but never calls the catalog guard; add `registryActionRefusal(…, "mark-read")` beside the existing exact-target checks. `inboxSession()` projects the shared `isUnread` value for list and detail rows, and `web/app.js` uses it and stops deriving `canRead`. Do not build the command catalog per row.
- Announcement freshness (`acknowledgedAt < announcedAt`) is a different question (is this delivery new) and stays, unless it can call the shared rule without behaviour change.

Out of scope: `Alt+W` and `]` choosing different next targets; the "Delivery unknown" form (`inbox-010`).

## Context files

- **Core:** `src/app/controller.ts` (`acknowledgeSession`), `src/core/status.ts` (`markAcknowledged`), `src/web/server.ts` (read route), `src/tui/render-model.ts`, `src/tui/dashboard-commands.ts`, `src/core/session-order.ts`, `src/core/session-undo.ts`, `src/web/inbox.ts`, `src/web/commands.ts`, `web/app.js`.
- **Reference:** `test/dashboard-commands.test.ts`, `test/session-order.test.ts`, `test/attention-delivery.test.ts`, `test/web-inbox.test.ts`, commit `afa0fa7`.

## Reuse

`dismissedRequestId` and its undo handling; the catalog guard already shared by the web palette and routes; `visibleAttention()` as the base of the shared rule. New: one small core module, because `src/core/session-order.ts` and `src/web` must not import the TUI render model for a rule.

## Implementation Phases

### Phase 1: Shared rule
- [ ] Add failing tests: acknowledged session plus new question or blocker → Mark read enabled in `buildDashboardCommands`; executing it removes the request from the projection's NEEDS YOU.
- [ ] Add failing tests: `ready` request read, then republished with the same `requestId` and a newer `updatedAt` (with and without a `progress` note) → stays hidden; a new `requestId` → visible.
- [ ] Failing tests in `test/sessions-view.test.ts` and `test/action-undo.test.ts`: Enter on a `ready` handoff records its ID; Mark read works on a visible ID-less request on an idle row; Mark read → republish with the same ID → Undo restores the request.
- [ ] Move `visibleAttention` to `src/core/unread.ts`, add `isUnread`, resolve the acknowledged request ID in the controller, keep undo exact.
- [ ] Point `markReadAvailability` at the shared rule; fix `sessionPriorityRank` and update the ordering fixture (acknowledged an hour ago, turn just ended → sorts before idle rows).
- [ ] `npm test`.

### Phase 2: Web
- [ ] Failing `test/web-inbox.test.ts` / `test/web-server.test.ts`: list and detail rows carry the shared unread value; the read route refuses an already-read row with no displayed request ID (it passes today) and accepts a previously read session with a new blocker.
- [ ] `web/app.js` chat chip uses the server's value; add or extend a `scripts/web-check.mjs` check that the chip and palette entry agree on a previously read session with a new blocker.
- [ ] `npm test`, `npm run test:web`.

### Phase 3: Cleanup
- [ ] `grep -n "acknowledgedAt === undefined" src web` shows no remaining unread decision outside `src/core/unread.ts` and the reducer.
- [ ] Update `docs/FEATURES.md` request wording if it changed.

## Acceptance Criteria

- [ ] On a session that was opened before, `a` marks a new question, blocker or handoff read, from the key, the palette, the card action and the web palette, and the row leaves NEEDS YOU. (Phase 1, 2 tests)
- [ ] A `ready` handoff that was read stays read when its producer republishes the same request ID; a new request ID shows again. (Phase 1 test)
- [ ] A session whose turn just ended sorts among unread rows even if it was opened earlier. (Phase 1 test)
- [ ] The web chat chip and the web palette offer Mark read for exactly the same sessions as the dashboard. (Phase 2 check)
- [ ] One function decides whether a request is unread; visibility, Mark read and the web use it, and ordering uses the reducer's `waiting`. (Phase 3 grep)
- [ ] Opening a question or blocker with Enter still does not dismiss it. (existing tests stay green)

## Reflection Candidates

`AGENTS.md` Compatibility Metadata (request ID read rule), `docs/STRUCTURE.md` attention contracts, `docs/FEATURES.md` Requests and notifications.
