**Feature:** audit-003 → Truthful row states
**Branch:** `audit-003` → `audit-integration` (epic `audit-000`)
**Evidence:** `agent-work/quality-audit/lenses/daily-loop.md` findings 3–4, `lenses/lifecycle.md` findings 4–5; `agent-work/tickets/audit-003/validation.md`

# Truthful row states

## Problem

`computeStatus` reported `error` "tmux session is missing" whenever the tmux session was gone, and invented `waiting` when a heartbeat went stale. A quit Pi, and every row after a reboot, sat red at the top; a hung Pi read "waiting for you"; one failed tmux query turned every row red; a failed launch lost its pane.

## What changed

| Situation | Row now |
|---|---|
| tmux session gone (quit, reboot, kill, no server or socket file) | `stopped`, "Restart to continue", outside HEALTH |
| tmux query fails | row, evidence and live metadata unchanged; error shown in the refresh-failure footer/log until a good tick |
| pane alive, heartbeat stale or missing | last state kept (a row last `stopped` reads `starting`); muted `STALE not reporting <age>`; never `waiting` from staleness |
| Pi or prelude exits non-zero | pane kept with output and "Press Enter to close"; row `error` "Pi exited with status N"; Enter opens the pane, `r` replaces it |

- **Reducer** (`src/core/status.ts`): reasons `tmux-missing`, `tmux-unknown`, `pi-exited`, `heartbeat-missing`, `heartbeat-stale` plus the heartbeat reasons. A stale `error` heartbeat no longer fails a restarted Pi. Removed `recentActivityMs`, `TMUX_ACTIVE_MS`, `tmux-stopped` and the `fallback-*` reasons (supersedes `dashboard-visibility-003`).
- **Presence** (`src/core/tmux.ts`): still one `list-sessions` per tick, now `#{session_name}\t#{@pi_hub_exit}` (parsed on the last tab). `TmuxPresenceResult` (with `exitStatus`) lives in `src/core/types.ts` and is the reducer input; `SessionObservation` extends it, so `pi-hub explain` shares it.
- **Launch** (`managedPiCommand`): `/bin/sh -c '"$@"; status=$?; …' pi-agent-hub <pi | $SHELL -lc prelude-script>`. A non-zero status sets `@pi_hub_exit` on `$TMUX_PANE`, runs `stty sane`, prints the prompt and waits for a key. No tmux option, so tmux 3.1+ works. Pi stays in the pane's foreground group, and `kill-session` ends it with SIGHUP.
- **Controller**: unknown presence returns the row untouched, prunes nothing, and exposes `observationFailure`, which `startRefreshLoop()` reports. Live metadata is labelled with its tmux target and Pi conversation (`metadataSources`), shown only while both match, and cleared through `clearLiveMetadata()`.
- **Actions**: `hasKeptPane()`/`restartsOnOpen()` in `dashboard-commands.ts` drive the catalog label ("Open" vs "Restart") and both Enter paths in `SessionsView`. A kept-pane card leads with Open: "Open to read Pi's output; r restarts." Web Resume restarts, like `r`.
- **Row lead**: `stale` in `rowLead()` after request and error; dashboard `rosterLines()` and web `statusLine()` format it.
- **Docs**: `docs/FEATURES.md` status vocabulary and Enter, `docs/STRUCTURE.md` launch, presence/reducer, follow view and roster precedence, `docs/CONFIG.md` prelude failure.

## Verification

- Reducer, controller (failed query changes nothing; replaced conversation drops old metadata), tmux parse and missing socket, launch wrapper under `sh` with stub `pi`/`tmux` (waits for a key, records status, prelude gating), Enter on a kept pane, Restart kills before launch, kept pane blocks archive pruning, refresh-failure footer, STALE on dashboard and web, web Resume on a stopped row. New tests fail without their fixes.
- Real tmux (temp state, private server): prelude `exit 3` kept the pane and read "Pi exited with status 3"; restart replaced it; `kill-server` and a removed socket read `stopped`; a Pi leaving the tty raw still closes on Enter.
- Installed Pi 1.8.0 exits 0 for `/quit`, Ctrl+D and Ctrl+C twice (source and live run), so ordinary quits close the session; only crashes (1), a lost terminal (129) and startup errors (1) keep the pane.
- `npm test` 2116 pass, `npm run test:web` pass, after merging the `audit-integration` tip with audit-006 and audit-009.

## Discovered work

- Fish prelude (bug from before this ticket): the prelude script uses POSIX `$?`/`if … fi` inside `$SHELL -lc`, so a prelude under fish fails. Separate ticket, logged by the orchestrator.
- First-tick unknown (risk accepted): if the first tmux query fails, a saved "Pi exited" row has no evidence, so Enter offers Restart until the next good tick.
