**Feature:** mobile-supervision-005 → Request snoozing
**Worktree:** mobile-supervision-005 (target mobile-supervision-integration → main)

Defer one exact producer request on a parent. The session keeps its normal runtime tier and stays unread; the request leaves For you, request counts and Next request on both surfaces. Expiry or wake restores it only if still current; a replacement shows at once. 006 owns user controls and delivery.

## Shared API for 006
- Persisted `ManagedSession.snooze` `{ piSessionId, requestId, revision (UUID per snooze), until }` on the parent row.
- `SessionsController.snoozeRequest(id, until, { piSessionId, requestId, revision? }, now)` → new snooze. `revision` is the stored snooze the caller saw (none for a first snooze), compared exactly inside the registry lock. Needs a fresh heartbeat naming the same conversation and request. Rejects "Request changed; reload the page" on a subagent, closed, replaced, read or non-waiting/idle row; rejects a non-future `until`.
- `SessionsController.wakeRequest(id, { piSessionId, requestId, revision }, now)` ends only that exact revision.
- `src/core/unread.ts`: `outstandingAttention()` (reads, answers, `isUnread`, web read route, `readPlan`); `visibleAttention()` = due (placement, counts, Next request, tmux badges); `effectiveSnooze()` = snooze still bound to the outstanding request, before or after `until`; `validSnooze()`.
- Transient `RuntimeSession.deferred` from the last refresh's clock. 006 can detect observed expiry by comparing `deferred` across refreshes with the same `effectiveSnooze().revision`.
- Web snapshot: `InboxSession.snooze { requestId, revision, until, deferred? }` before and after expiry; `web/app.js` `shownRequestId()` binds Mark read and questionnaire answers to a deferred request.
- Clearing: refresh drops malformed, subagent, closed, other-conversation, read, or fresh-heartbeat-replaced/cleared snoozes. Read, Close and restart-new clear it. Missing/stale/foreign heartbeats and passed deadlines keep it. No per-tick writes, no scheduler. Delivery (`attention-delivery.ts`, push) unchanged.
- Guarded reads and opens refuse a plan that saw an older `dismissedRequestId`, so a stale reader cannot undo a newer read.

## Verification
`test/request-snooze.test.ts` (11 tests: two readers, expiry/restart, revisioned wake, same-ID re-snooze, refusals, replacement, read/closure, invalid values, stale readers, web snapshot, TUI `]`), `test/web-server.test.ts` deferred read. `npm run typecheck`, `npm test` (2266 pass), `npm run test:web` (all passed, none skipped). Docs: request snooze bullet in `docs/STRUCTURE.md`, pointer in `AGENTS.md`.

## Discovered Work (for parent triage; no tickets created)
- Undo of a read that cleared a snooze does not restore the snooze (`session-undo.ts` read fields). Low impact; 006 may add `snooze` to undo fields.
- Pre-existing: a stale Mark read with an unchanged dismissal can still advance `acknowledgedAt` and hide a newer request without a producer ID (`controller.ts` `acknowledgeSession`). Needs a read-path guard decision.
