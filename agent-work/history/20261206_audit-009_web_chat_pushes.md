**Feature:** audit-009 → Web chat pushes
**Branch:** `audit-009` → `audit-integration`

# Web chat pushes

Epic: `agent-work/plans/audit-000.md`. Evidence: `agent-work/quality-audit/lenses/web.md` findings 2 and 3.

## Problem

- An open chat polled `GET /api/sessions/:id` every 1.5 s and the extension returned the newest page in full (11–27 KB) even when nothing changed; `revision` was sent but unused.
- A push notification stayed on the device after its request was answered or marked read elsewhere.

## Implemented

- **Unchanged read.** The page sends `since=<branchId>:<revision>` for the newest page its transcript holds (`Transcript.revision` in `src/core/transcript.ts`, set only when `acceptPage()` took that page whole, cleared on a skipped gap). `src/web/server.ts` forwards it on the detail and child views; the bridge read (`src/extension/session-interaction.ts`) answers `{ branchId, revision, unchanged: true }` without items when the token still names the newest page. `src/core/session-interaction.ts` refuses `since` with `before` and accepts `unchanged` only as the answer to the exact token sent. An extension that predates `since` returns the page, handled as before. State, pending questions and delivery still refresh every poll.
- **Notifications.** `closeSpentNotifications()` in `web/app.js` runs on every snapshot and on `visibilitychange`: it closes each service-worker notification whose tag (`<sessionId>:<requestId>`) is not an open request in the live snapshot (tiers, backlog, archived), read after the registration awaits. `web/sw.js` is unchanged; no withdrawal push.
- Docs: `docs/WEB.md` (notifications line), `docs/STRUCTURE.md` web entry (`since`, `unchanged`, notification cleanup).

## Outcome

- Network: the unchanged poll's conversation part is about 70 bytes instead of the full page.
- Accepted deviation, cost inside the agent's process per poll and open chat: the bridge still projects the whole branch and hashes every item to get `revision` (about 10–17 ms on an 8,676-entry branch), then drops the items. The `state` call also still runs. Event-loop cost is about the same as before; the saving is bandwidth.
- `revision` hashes the whole branch, so `since` assumes a constant `limit`; the web always reads 20 (code-critic finding not acted on).

## Verification

Tests: bridge (`test/session-interaction.test.ts`), response validation (`test/interaction-response.test.ts`), server (`test/web-server.test.ts`), transcript (`test/transcript.test.ts`); web-check checks for the unchanged poll and both notification paths, each failing without the page change. `npm test` 2101 pass; `npm run test:web` all pass.

## Discovered Work

- A cache keyed by the branch's leaf entry would remove the per-poll branch rebuild and hash in the extension. Ticket logged by the orchestrator.
