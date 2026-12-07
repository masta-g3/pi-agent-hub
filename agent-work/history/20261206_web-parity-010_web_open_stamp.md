**Feature:** web-parity-010 → Web open stamp
**Branch:** `web-parity-010` → `web-parity-integration`

# Web open stamp

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/fleet.md` item 1.

## Problem

The dashboard stamps a session when the user opens it (`touchSession` → `markInteracted()`): `unopened` clears and `lastActivityAt` moves. The web stamped only on writes, so reading a NEW session on the phone left it NEW on both front ends.

## Decision (user, 2026-12-06)

Only the user's own navigation stamps. A reload, restored URL, Back/Forward, background refresh, or a subagent view does not.

## Implemented

- `POST /api/sessions/:id/open { piSessionId }`: usual Origin/JSON/Host guards, parents only (subagent → 404), displayed `piSessionId` compared with the row (absent matches only absent; mismatch 409). Answers `{ status: "accepted" }` through the shared `write()` helper, definite; no undo, no catalog check.
- `controller.touchSession(id, now, expected?)`: with `expected` it checks `parentTargetFailure()` inside its `mutateRegistry` update and refuses a replaced conversation ("session conversation changed; open cancelled"). Callers without `expected` are unchanged.
- `webWrites().open` (`src/web/run-web.ts`) runs it through the web's serialized `mutate` with `strict: true`.
- Page: `stampOpen()` in `web/app.js` posts once per session at a time, quietly, only for a row the snapshot lists, with that row's `piSessionId`. Called from `openSession()` (split rows, board cards, palette sessions, next request, `j`/`k`, Answer, a fork that opens) and directly from phone `openFromList()` and the subagent view's **Open parent** button. `onRoute()`/`loadDetail()` never call it; a fork not yet in the snapshot is skipped.
- Docs: `docs/STRUCTURE.md` web entry, `docs/WEB.md` list section.

## Verification

- Tests: `test/controller.test.ts` (locked refusal), `test/web-server.test.ts` (route), `test/web-writes.test.ts` (real registry: refusal after replacement, then stamp clears `unopened`), three `scripts/web-check.mjs` checks (phone/split rows, reload/Back/Forward/poll, micro row vs Open parent, palette/next/board, unlisted fork). All failed before the change.
- `npm run test:web` passes. `npm test` passes except `hostile long input parses in linear time`, which fails only under heavy machine load (also at baseline) and passes alone.

## Review and reflection

- code-critic: removed a dead subagent check in `stampOpen()` and redundant guard/mock lines in the route test; kept the planned controller test.
- Reflection: no durable updates; the AGENTS.md `touchSession` sentence is front-end neutral.
