**Feature:** mobile-supervision-006 → Snooze controls
**Branch:** mobile-supervision-006 (target mobile-supervision-integration → main)

Later… (30 minutes, 2 hours, Tomorrow at 9 AM), Later · N filter, early Wake and expiry reminders across terminal and web, on 005's exact-request snooze. No new tier, scheduler, notification log or lifecycle.

## Implemented
- `src/core/snooze.ts`: presets, `snoozeUntil()` on the host calendar (next local 09:00, DST-safe), `wakeTime()`.
- Catalog: keyless `later` and `wake`, with the command ID bound to `piSessionId:requestId:revision`. They are unavailable for subagents, closed rows and requests without an ID. The `is:later` filter token is listed as `Later · N` only while something is deferred. TUI `LaterDialog` (keys 1–3, Esc). A row shows `Later 14:30` in the age slot. The card's key row drops `Later…` before shortening other labels.
- Web: `POST /api/sessions/:id/later` takes the preset name, which the server turns into a deadline; `POST /api/sessions/:id/wake` takes the revision. Both check the shown request and revision, use `lifecycle()`, and are added to `WEB_ACTIONS`. Page: a palette Later step showing Hub's clock, request-block `Later…`/`Wake`, a filter chip, and a split pane that keeps the outstanding request (focus, caret and note survive another surface's snooze). Later releases only its own exact hold. An alert tap on a still-deferred exact request says it is deferred, never "answered".
- Reminders: `AttentionDeliveryState` tracks the revisions each observer saw deferred, plus `failures`. A reminder needs that revision to end by its deadline, status evidence applied by the observed refresh itself (`observedAt === SessionsController.lastRefresh.at >= until`) still naming the request, and no thrown refresh since the observer's last look. Startup, Wake, read, replacement, re-snooze, a failed or thrown refresh, and kept evidence are all silent. A request first seen already deferred is not news. Push prefixes `Reminder ·` and keeps the request's tag and alert link.
- Docs: FEATURES, WEB, CONFIG and STRUCTURE describe the controls, host versus display time, reminder and downtime boundaries, and notification clearing.

## Verification
typecheck; `npm test` 2285 pass, 0 fail, 0 skipped; `npm run test:web` 314 ok, all passed. `test/snooze-controls.test.ts` covers presets, catalog, filter, TUI chooser, routes, the two-surface race, reminder gating and the controller failure count. Named browser checks: Later from the session card; Later · N finds and Wake; stale Later/Wake refused; narrow phone request block; split preview keeps a held note (focus and caret) and moves on after Later; deferring closes its notification; alert tap on a deferred request. code-critic and docs-critic findings were all applied.

## Discovered work (parent triage; no tickets created)
- Intermittent timing flakes in unrelated web checks (handoff diff hold, theme contrast); each passes alone.
- Out of scope: 005 Undo snooze restore and the legacy no-ID read guard.
