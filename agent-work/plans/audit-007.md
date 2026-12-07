**Feature:** audit-007 → Idle cost
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-007`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Idle cost

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/perf.md` findings 1–7 (measurements and a method to repeat them).

Blocked by `audit-002`, `audit-003`, `audit-005`, `audit-006` and `audit-010`; it runs last (shared files: `src/tui/sessions-view.ts`, `src/app/controller.ts`, `src/core/tmux.ts`, `src/app/run-tui.ts`, `src/app/side-pane-lifecycle.ts`).

## Problem (measured at `3dd614e`)

| Area | Today |
|---|---|
| Registry | Rewritten about once a second with only `updatedAt` changed, when a heartbeat carries a different Pi conversation ID: `controller.ts` reverts the ID but keeps the bumped `updatedAt`. |
| Theme loop | `/usr/bin/defaults export` spawned every 1 s, plus config and settings reads. |
| Pins / follow | 3–4 tmux processes every 500 ms (`list-panes`, `list-clients`, `show-options`). |
| Enter | About 20 sequential tmux commands (12 in `switchClientWithReturn`), the touch recorded twice, 2–3 full refreshes. |
| Startup | About 330 of 415 ms loading `@earendil-works/pi-coding-agent` through `src/tui/theme.ts`; every CLI subcommand pays it. |
| Render | `renderSessionList` runs up to 5 times per frame over every row; 6.4 ms at 50 rows, 18.4 ms at 200. |
| Tick | A full frame is rendered each tick even when nothing changed. |

## Approach, in order of value

1. **Registry:** when a heartbeat is rejected or mismatched, compute the update without any of that conversation's identity fields (`piSessionId`, `sessionFile`, title and worktree fields together), so `updateSession` sees no change and does not bump `updatedAt`. Valid status changes from the same tick still apply.
2. **Theme loop:** poll appearance every 5 s and skip while the dashboard is unfocused, using the existing timer and focus signal. No mtime cache unless the after-numbers show the reads still matter.
3. **Presence loop:** one tmux invocation for a settled inspection tick with pins or follow view (`list-panes … \; list-clients …`, follow flag as a format field). Ticks that repair, zoom, retarget or rebind may spawn more. Keep every topology and safety rule of the side-pane queue.
4. **Enter:** drop the duplicate touch (one mutation for touch and acknowledge); read the root key table once (one `list-keys -T root`, parsed) instead of one lookup per key, which also avoids a chained lookup failing on an unbound key; batch the `bind-key` writes into one invocation. The target is a settled handoff with no pins; measure a pinned handoff separately and report it.
5. **Startup:** load `@earendil-works/pi-coding-agent` with a dynamic import inside the theme functions; lazy-import `runTui`/`runWeb` in `src/cli.ts`.
6. **Render:** within one `renderSessions` call, compute rung-independent row work (title fitting, badges, width measurement) once per row and reuse it across ladder rungs; cache the session list and projection per controller revision.

Not planned: skipping the render on an unchanged tick. It needs a new invalidation path for ages, attention expiry and bridge state, and costs about 0.5% of a core. Log it as discovered work with the after-numbers if it still matters.

Baseline first: before changing anything, record the "before" numbers with a script under `mktemp -d` (frame time at 20/50/200 synthetic rows at 160×50; registry writes over 6 refreshes with a mismatched heartbeat; spawn counts per tick and per Enter with a counting fake exec; `node dist/src/cli.js --help` wall time). Repeat after. Keep the numbers, not the script, in `agent-work/tickets/audit-007/validation.md`.

Rendering output must not change: existing layout and snapshot tests are the guard.

## Context files

- **Core:** `src/app/controller.ts`, `src/core/status.ts`, `src/app/run-tui.ts`, `src/tui/theme.ts`, `src/app/side-pane.ts`, `src/app/side-pane-lifecycle.ts`, `src/core/tmux.ts`, `src/cli.ts`, `src/tui/layout.ts`, `src/tui/sessions-view.ts`, `src/app/refresh-loop.ts`.
- **Reference:** ticket `cleanup-009` (the registry write guard), `test/controller.test.ts`, `test/refresh-loop.test.ts`, `test/side-pane-lifecycle.test.ts`, the tmux return tests, `docs/STRUCTURE.md` presence loop and root-binding rules.

## Reuse

The registry write guard (`snapshot` compare in `updateStore`), `dashboardUnfocused()`, tmux `\;` command chaining already used in `src/core/tmux.ts`, the usage reader's mtime cache as the caching pattern.

## Implementation Phases

### Phase 1: Baseline
- [ ] Record the "before" numbers.

### Phase 2: Idle
- [ ] Failing test: once settled, two refreshes with a mismatched-ID heartbeat leave `registry.json` byte-identical and write nothing, while a real status change in the same state still writes.
- [ ] Failing tests with counting fakes: the theme loop spawns at most once per 5 s and not while unfocused; a settled presence tick with one pin, and with follow view, spawns one tmux process.
- [ ] Implement items 1–3. `npm test`.

### Phase 3: Enter and startup
- [ ] Failing tests: a settled inside-tmux open with no pins performs one touch mutation and at most 12 tmux invocations in total, counted through the real queue and refresh path (today about 20); importing `src/cli.ts` for `--help` does not load `@earendil-works/pi-coding-agent` (move the static `DEFAULT_WEB_PORT` import out of the `run-web.ts` graph if needed).
- [ ] Implement items 4–5. `npm test`.

### Phase 4: Render
- [ ] Failing test: one frame at 50 rows on a fixture that walks the whole ladder makes fewer title-fit and width-measure calls than rows × rungs (instrumented counter), with byte-identical output to before on the existing layout fixtures.
- [ ] Implement item 6. `npm test`.
- [ ] Record the "after" numbers.

## Acceptance Criteria

- [ ] An idle dashboard with a mismatched-conversation heartbeat does not write `registry.json`. (Phase 2 test)
- [ ] Idle subprocess spawns: appearance at most once per 5 s; one tmux process per settled presence tick with pins or follow view. (Phase 2 tests)
- [ ] Opening a session inside tmux with no pins takes one registry touch and at most 12 tmux invocations; the pinned-handoff count is recorded before and after. (Phase 3 test)
- [ ] `pi-hub --help` and other non-dashboard subcommands no longer load the Pi package; measured wall time is recorded before and after. (Phase 3)
- [ ] A frame does less formatting work than before (the Phase 4 counter test) with identical rendered output on existing fixtures, and the measured frame time at 50 and 200 rows is lower than the recorded baseline. The target is 2× at 200 rows; the measured figure is reported either way. (Phase 4)
- [ ] All existing tests pass unchanged, apart from tests that asserted the old call counts. (all phases)

## Reflection Candidates

`docs/STRUCTURE.md` (presence loop rate, theme sync), `docs/CONFIG.md` `dashboard.themeSync` timing if stated, `docs/DEVELOPMENT.md` (how to measure).
