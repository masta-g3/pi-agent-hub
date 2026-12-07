**Feature:** audit-003 → Truthful row states
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-003`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Truthful row states

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/daily-loop.md` findings 3–4, `lenses/lifecycle.md` findings 4–5.

## Problem

`computeStatus` (`src/core/status.ts`) reports an error whenever the tmux session is gone, and invents `waiting` when a heartbeat goes stale. So a Pi the user quit, and every row after a reboot, is a red error at the top of the list; a hung Pi reads "waiting for you"; and a launch that fails loses its pane, leaving only "tmux session is missing".

## Target behaviour (maintainer decisions, see epic doc)

| Situation | Row today | Row after |
|---|---|---|
| tmux session gone (quit, reboot, kill) | `error` "tmux session is missing", HEALTH | `stopped`, "Restart to continue" |
| one tmux query fails | every row `error` for a tick | previous state kept |
| pane alive, heartbeat stale | `waiting` (or `idle`) | last known state + muted "not reporting 3m" |
| Pi or prelude exits non-zero | session gone, `error` "tmux session is missing" | pane kept with the output and "Press Enter to close", row `error` "Pi exited with status N", Enter opens it |
| Pi exits zero | session gone, `error` | `stopped` |

## Approach

- **Launch:** the docs promise tmux 3.1+, and `remain-on-exit failed-key` is newer than that, so no tmux option is used. The managed launch command wraps Pi in the shell: run the prelude and Pi without `exec`; on a non-zero status set the session user option `@pi_hub_exit` to the status (`tmux set-option -t "$name" @pi_hub_exit N`), print `Pi exited with status N. Press Enter to close.`, wait for a key, then exit. A zero status exits at once, as today. A failing prelude takes the same path. The wrapper logic must be POSIX `sh` text run by `/bin/sh`, with the prelude still run by the user's login shell as today, so a non-POSIX login shell (fish) does not break it. Without `exec`, Pi is a child of the wrapper: check that `kill-session` still ends Pi and that Pi still receives the terminal normally.
- **Presence:** keep the one `list-sessions` per tick and add `#{@pi_hub_exit}` to its format. `TmuxPresenceResult` gains `exitStatus?`. Session names and the format separator must stay unambiguous. A tmux socket that does not exist (`error connecting to … (No such file or directory)`, the state after a reboot) is confirmed `missing`, like "no server running"; today it is classified `unknown`.
- **Unknown presence:** returning the old status from the reducer is not enough: `applyComputedStatus()` would still clear the old error and `SessionsController.refresh()` would clear live bridge metadata. On `unknown`, keep the last applied row and its live metadata untouched, and prune nothing.
- **One observation shape:** `src/app/explain-session.ts` builds its own tmux evidence; it must carry the same typed observation, including the exit status.
- **Reducer:** tmux missing → `stopped` (reason `tmux-missing`); `unknown` → keep `session.status`; a session with an exit status → `error` with "Pi exited with status N"; stale heartbeat with a live pane → keep `session.status` and mark evidence stale. Remove the never-wired `recentActivityMs` rule and its docs (this supersedes `dashboard-visibility-003`).
- **Marker:** a `stale` row lead in `rowLead()` (`src/core/row-lead.ts`), after request and error, so the dashboard and the web show the same "not reporting <age>" line. Each front end formats it.
- **Actions:** today `SessionsView.attachSelected()` and `acknowledgeAndAttach()` restart every errored parent on Enter, and the catalog labels that action "Restart". For a session with an exit status, Enter must attach to the kept pane without restarting, and the catalog label is "Open"; share one retained-pane check between the catalog and both Enter paths. Restart (`r`) reuses the existing kill-before-restart path in `stopManagedSessionImpl()`. Stopped guidance reads "Restart to continue". The wrapper applies only to managed Pi start and fork.
- **Downstream, verify by extending existing tests:** subagent pruning and seven-day archive pruning use confirmed-missing presence, so a kept pane blocks pruning; `restartAllTargets()` includes stopped Active parents; the web's Resume accepts stopped and error rows; `cockpitPlacementFor()` keeps stopped owners out of HEALTH.
- Subagent rows keep today's prune-on-missing.

Out of scope: `lifecycle-001` (stale shutdown heartbeat after restart).

## Context files

- **Core:** `src/core/status.ts`, `src/core/tmux.ts` (`sessionPresenceSnapshot`, `newSession`), `src/core/session-observation.ts`, `src/app/controller.ts`, `src/core/row-lead.ts`, `src/tui/render-model.ts`, `src/tui/layout.ts`, `src/tui/dashboard-commands.ts` (guidance text), `src/web/inbox.ts`, `src/app/session-lifecycle.ts` (`managedPiCommand`, restart), `src/app/explain-session.ts`, `src/tui/sessions-view.ts` (Enter paths).
- **Reference:** `test/status.test.ts`, `test/session-observation.test.ts`, `test/controller.test.ts`, the disposable Hub recipe in `docs/DEVELOPMENT.md`, `docs/FEATURES.md` Status vocabulary.

## Reuse

`rowLead()` precedence; `statusEvidenceFacts()` for Details; the existing `stopped` rendering and restart paths.

## Implementation Phases

### Phase 1: Reducer
- [ ] Failing reducer tests for each row of the table above, including: shutdown heartbeat plus missing tmux → `stopped`; a `running` session with a 120 s old heartbeat and a live pane stays `running`; `unknown` presence keeps the prior status.
- [ ] Failing `test/controller.test.ts` case: a failed tmux query changes no row field, keeps live metadata and prunes nothing.
- [ ] Implement; remove `recentActivityMs`. `npm test`.

### Phase 2: Presence and launch
- [ ] Failing tests with fake exec: still one `list-sessions` per tick; a session with `@pi_hub_exit` yields `exitStatus`; `managedPiCommand` output, with and without a prelude, keeps the shell alive on a non-zero status and exits on zero (run the generated command under `sh` with a stub `pi` and a stub `tmux` on `PATH`); an absent tmux socket is `missing`; Enter on an exited session attaches without restarting; Restart kills an exited session before launching.
- [ ] Implement. `npm test`.

### Phase 3: Marker and copy
- [ ] Failing tests: `rowLead` returns `stale` after request and error; dashboard row and web row show "not reporting"; the stopped card says "Restart to continue".
- [ ] Implement in layout and `src/web/inbox.ts`/`web/app.js`. `npm test`, `npm run test:web`.

### Phase 4: Real tmux check
- [ ] With a temp `PI_AGENT_HUB_DIR` and temp `TMUX_TMPDIR`: launch a session whose prelude is `exit 3` → the tmux session stays, the row reads "Pi exited with status 3"; kill the temp tmux server → rows read `stopped`. Record the commands and output in `agent-work/tickets/audit-003/validation.md`.
- [ ] Update `docs/FEATURES.md` Status vocabulary and Help text.

## Acceptance Criteria

- [ ] Quitting Pi, or losing the tmux server, shows parents as `stopped` with "Restart to continue", outside HEALTH; Enter resumes the same conversation. (Phase 1, 4)
- [ ] A single failed tmux query does not change any row. (Phase 1 test)
- [ ] A Pi that stops reporting while its pane lives keeps its last state, shows "not reporting <age>" on the dashboard and the web, and never turns `waiting` from staleness. (Phase 1, 3)
- [ ] A launch that exits non-zero keeps its pane; the row reads "Pi exited with status N"; Enter opens the pane; Restart replaces it. (Phase 2, 4)
- [ ] The refresh tick still spawns one tmux process. (Phase 2 test)

## Reflection Candidates

`docs/FEATURES.md` Status vocabulary, `docs/STRUCTURE.md` status reducer and tmux launch, `AGENTS.md` status-line precedence, `docs/CONFIG.md` `session.prelude`.
