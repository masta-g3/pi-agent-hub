**Feature:** web-parity-010 → Web open stamp
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40 (orchestrator)
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-parity-010-8e202ca98e1d/pi-agent-hub (branch `web-parity-010`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Web open stamp

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Evidence: `agent-work/parity-audit/fleet.md` item 1.

## Problem

The dashboard stamps a session when the user opens it (`touchSession` in `src/app/run-tui.ts:553-587` → `controller.touchSession()` → `markInteracted()` in `src/core/status.ts`): `unopened` clears (NEW tier, ` new` badge) and `lastActivityAt` moves (recency order). The web stamps only on writes (`deps.touch` after reply, answer, next, shortcut, stop, model, resume, restart, rename in `src/web/server.ts`). The session GET is side-effect free, so reading a NEW session on the phone leaves it NEW on both front ends and does not move it in recency order.

## Decision (user, 2026-12-06)

Only the user's own navigation stamps: a tap on a list row, board card, micro row's parent, palette session entry, next-request, or a fork the page opens. A page reload, a restored URL, Back/Forward to an already-open session, or a background detail refresh does not stamp.

## Approach

Server — one new write, same guards as every POST (JSON body, exact Origin, `127.0.0.1`/`.ts.net` Host):

```text
POST /api/sessions/:id/open   { piSessionId }   → 200 { ok: true }
```

- Parent rows only (`findSession()` stays parent-only; a subagent id is 404 as today).
- Compares the displayed `piSessionId` with the row; a mismatch is Rejected ("Session changed; reload the page"), as the other exact-target routes do. Absent on both sides matches.
- Stamps inside the registry lock with the displayed target: extend `controller.touchSession(id, now, expected?)` so that with `expected` it checks `parentTargetFailure()` (strict, as `moveSessionToGroup` does) inside its `mutateRegistry` update and refuses a replaced conversation there; the route passes `{ piSessionId }` through a web dep (e.g. `deps.open(id, expected)` → `mutate(() => controller.touchSession(id, Date.now(), expected))`). The route's early comparison stays for a fast refusal. Callers without `expected` (dashboard, other web writes) keep today's behavior. No bridge call, no catalog guard (open has no catalog availability). Archived rows are allowed: the dashboard touches on open regardless of lifecycle.
- No undo token (the dashboard does not offer undo for an open either).

Page (`web/app.js`):

- Route every user-authorized parent open through one navigation function that takes the displayed row (id + `piSessionId`) and stamps once: `openSession()`, `openFromList()` (phone rows navigate through the anchor and bypass `openSession()` today), board cards, palette session entries, next request, the subagent view's **Open parent** button, and `forked()` (the fork's id may not be in the snapshot yet: stamp with the `piSessionId` the fork route returned, or skip the stamp when none is known). The stamp is fire-and-forget: failures are ignored silently (no receipt), because an open is not a user-visible write. `onRoute()`/`loadDetail()` never stamp, so reload, Back and refresh stay side-effect free.
- One in-flight stamp per session; a second tap while it runs does nothing extra.
- Opening a subagent from a micro row stamps nothing (subagents stay out of writes).

## Context files

- **Core:** `src/web/server.ts`, `web/app.js`, `docs/STRUCTURE.md` (web entry: route list, "the page never writes on a read").
- **Reference:** `deps.touch` users in `src/web/server.ts`; `touch` in `src/web/run-web.ts`; `markInteracted()` in `src/core/status.ts`; `test/web-server.test.ts`; `scripts/web-check.mjs`.

## Reuse

Existing POST guard path and `write()` helper (or the same guard sequence for a quiet write), `deps.touch`, `findSession()`, exact-target comparison used by Mark read/rename. No new dependency.

## Implementation Phases

### Phase 1: Route
- [ ] Failing `test/web-server.test.ts` cases: POST open with matching `piSessionId` stamps once for that id; mismatched `piSessionId` is rejected and does not stamp; subagent id → 404; missing Origin/JSON → refused as other POSTs; GET detail still never touches.
- [ ] Failing controller test: `touchSession(id, now, expected)` refuses when the row's Pi id changed between route validation and the locked update (replace the row, then call), and leaves `unopened` set.
- [ ] Implement the route. `npm test`.

### Phase 2: Page
- [ ] Failing `scripts/web-check.mjs` checks (record POSTs in the fixture server): tapping a row at phone width and at split width each send exactly one open POST with the displayed `piSessionId`; reload of `#/s/<id>` and Back/Forward send none; a background detail refresh sends none; opening a micro-row subagent sends none, but its **Open parent** sends one for the parent; palette session entry, next request and board card each send one; a fork opened before the snapshot lists it does not send a wrong target.
- [ ] Implement `stampOpen()` and call sites. `npm run test:web`.

### Phase 3: Docs
- [ ] `docs/STRUCTURE.md` web entry: the open route, when the page calls it, and that reads stay side-effect free. `docs/WEB.md` if it lists routes or NEW behavior.
- [ ] `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] Opening a NEW session from the web list, board, palette or next request clears its `unopened` flag and updates `lastActivityAt` in the registry, so it leaves NEW on both the web and the dashboard. (web-server test through the route + web-check POST count)
- [ ] A reload, restored URL, Back/Forward, or background refresh does not stamp. (web-check)
- [ ] A replaced conversation (different `piSessionId`) is refused and not stamped; subagents are never stamped. (web-server test)
- [ ] `npm test` and `npm run test:web` pass.

## Reflection Candidates

- `docs/STRUCTURE.md` web entry and AGENTS.md "user's own open … stamp that interaction through `touchSession`" (now includes the web open).
