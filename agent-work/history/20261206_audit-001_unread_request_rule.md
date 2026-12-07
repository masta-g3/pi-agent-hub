**Feature:** audit-001 → Unread request rule
**Branch:** `audit-001` → `audit-integration` (epic `audit-000`)

# Unread request rule

## Problem

Five places decided "is this request unread" and disagreed (`visibleAttention()` in the render model, `markReadAvailability()`, `sessionPriorityRank()`, announcements, and the web's `canRead`). Results: `a` was refused on any session opened once before; a read `ready` handoff came back to NEEDS YOU when its producer republished it; returning sessions did not sort first; the web chip and palette disagreed.

## What was built

- `src/core/unread.ts` (new): `visibleAttention()` (moved from `src/tui/render-model.ts`), `isUnread()`, and `readRequestId()`.
  - A request with an ID is hidden only by its exact `dismissedRequestId`, for every kind. A request without an ID keeps the `acknowledgedAt >= context.updatedAt` rule.
  - `isUnread` = visible request, or `status === "waiting"`.
  - `readRequestId`: Mark read records the ID it was given; opening and pin focus record a handoff's ID, never a question's or blocker's.
- `SessionsController.acknowledgeSession()` resolves the ID to record. It allows a read on an idle row that shows a request, with or without an ID. When the caller passes `expected` and showed no request, a request that has arrived since is refused as stale.
- Mark read availability uses `isUnread`. `sessionPriorityRank` ranks every `waiting` row as unread; the reducer already folds acknowledgement into `waiting`.
- Enter (`acknowledgeAndAttach`) and both pin-focus paths read when `isUnread(row)` or an announcement is active. `run-tui` gives the side-pane lifecycle runtime rows.
- Web: rows carry `unread: isUnread(row)`; `web/app.js` uses it for the chat chip. `POST …/read` refuses through `registryActionRefusal(…, "mark-read")` and always sends an explicit read (`dismiss=true`).
- Late parent items: a fresh restart clears `dismissedRequestId`. Attention delivery marks an already-dismissed request ID as seen but never announces it; expiry and de-duplication are unchanged.
- Kept as is: announcement freshness (`acknowledgedAt < announcedAt`), and the reducer's read evidence in `src/core/status.ts`.

## Verification

- New tests:
  - catalog: Mark read on a previously read session.
  - controller and view: a republished handoff stays read, a new ID shows; an ID-less idle request; Enter on an idle handoff; Undo after a republish; a stale web read is refused; opening a question or blocker does not dismiss it.
  - pin focus after the announcement expires.
  - delivery: a dismissed ID is never announced.
  - fresh restart clears the dismissal.
  - web inbox and server unread value; the read route refuses a read row.
  - `scripts/web-check.mjs`: the chip and the palette agree.
- Each new behaviour test failed without its fix.
- Ordering fixtures were updated for the new rule.
- Final run: `npm test` 2077/2077; `node scripts/web-check.mjs` all checks passed.
- Review: code-critic found a web race (a later request was dismissed) and an unread idle handoff left unread on pin focus and Enter. Both are fixed; the second pass was LGTM.

## Docs

- `docs/FEATURES.md` and `docs/WEB.md`: Mark read and request wording.
- Reflect: `AGENTS.md` (request ID read rule, ordering) and `docs/STRUCTURE.md` (ordering, unread acknowledgement on open and pin focus, read route guard).
- docs-critic was skipped: usage limit reached. The edits were checked by hand against the code.

## Acceptance criteria

All six passed: Mark read on previously opened sessions from every path; a republished handoff stays read; a just-ended turn sorts first; the web chip and palette match the dashboard; one unread function; opening a question or blocker does not dismiss it.
