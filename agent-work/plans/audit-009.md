**Feature:** audit-009 → Web chat pushes
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-009`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Web chat pushes

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/web.md` findings 2 and 3.

Blocked by `audit-008` (both edit `web/app.js`).

## Problem

- An open chat calls `GET /api/sessions/:id` every 1.5 s. The server makes two bridge calls and the extension rebuilds and returns the newest page in full (18–27 KB, about 9 ms inside the agent's process) even when nothing changed. `revision` is computed and sent, and nothing reads it.
- A push notification stays on the device after its request was answered or marked read anywhere. `web/sw.js` only shows notifications and closes one on click.

## Approach

```text
page:   GET /api/sessions/:id?since=<branchId>:<revision>
server: bridge read { since }                        (src/web/server.ts)
bridge: same branch and revision -> { branchId, revision, unchanged: true }   (no items)
page:   unchanged -> keep the transcript, still apply state (pending question, delivery)
```

- The extension must decide "unchanged" before building the page where it can; at least it must not serialise the items. An old extension that ignores `since` returns a full page, which the page handles as today.
- The unchanged result is a distinct, validated shape carried through `src/app/session-interaction.ts` (which returns only `ConversationPage` today), the bridge validators and the server. The page tracks the token only for the accepted newest page of the current bridge instance and branch.
- The rest of the detail response (cards, skills, questionnaires) is unchanged by this ticket and can exceed 1 KB by itself.
- Notifications: on every snapshot, and on `visibilitychange`, the page asks the service worker registration for its notifications and closes each whose tag (`<sessionId>:<requestId>`, from `src/web/push.ts`) is not a request that is still open in the snapshot. Use only a fresh, unfiltered snapshot. `web/sw.js` is not changed: the worker has no request snapshot of its own. No withdrawal push (iOS requires each push to show a notification).

Out of scope: push de-duplication (found solid), the tailnet allowlist (`web-033`), the fleet freezing during long writes.

## Context files

- **Core:** `src/extension/session-interaction.ts` (`read`), `src/core/conversation.ts`, `src/core/session-interaction.ts`, `src/web/server.ts`, `web/app.js` (`applyDetail`, detail poll, snapshot handler), `src/app/session-interaction.ts`.
- **Reference:** `test/session-interaction.test.ts` (through `requestSessionInteraction`), `test/web-server.test.ts`, `test/conversation.test.ts`, `scripts/web-check.mjs`, `docs/WEB.md`, the bridge protocol in `docs/STRUCTURE.md`.

## Reuse

The existing `revision` and `branchId`; the notification tag format; the page's snapshot handler. No new route.

## Implementation Phases

### Phase 1: Unchanged read
- [ ] Failing bridge test: `read` with the current `since` returns `unchanged: true` and no items; after a new message it returns the page; a `since` from another branch returns the page.
- [ ] Failing server test: `?since=` is forwarded and an unchanged reply has no `items`; its conversation part is under 1 KB.
- [ ] Implement in the extension and the server. `npm test`.

### Phase 2: Page
- [ ] Extend the harness's `loadConversation` fake to honour `since`. Failing `web-check` check: with an unchanged conversation the request carries `since` and the response carries no items (assert the request and the response; node identity alone already passes today), the scroll position holds, and a new message appears on the next poll.
- [ ] Implement. `npm run test:web`.

### Phase 3: Notifications
- [ ] Failing `web-check` checks with `page.addInitScript()` stubbing the registration's `getNotifications()`: a snapshot in which request R is no longer open closes the notification tagged for R and keeps the one for a still-open request; the same on `visibilitychange`.
- [ ] Implement in `web/app.js`. `npm run test:web`, `npm test`.
- [ ] `docs/WEB.md` and the bridge protocol entry in `docs/STRUCTURE.md`.

## Acceptance Criteria

- [ ] While a conversation does not change, an open chat's poll response carries no messages and its conversation part is under 1 KB; the transcript and scroll position stay put. (Phase 1, 2)
- [ ] A new message still appears within one poll. (Phase 2 check)
- [ ] A page talking to a session whose extension predates this change still shows the conversation. (Phase 1 test: full page when `unchanged` is absent)
- [ ] Once a request is answered or marked read anywhere, its notification is closed the next time the page receives a snapshot or becomes visible; notifications for open requests stay. (Phase 3 check)

## Reflection Candidates

`docs/WEB.md`, `docs/STRUCTURE.md` bridge protocol (`since`, `unchanged`).
