**Feature:** audit-010 → State cleanup
**Branch:** `audit-010` → `audit-integration` (epic `audit-000`)

# State cleanup

## Problem

- Failed subagents kept their tmux session and Pi process (seven on the audited machine, about 2.3 GB); archive did not close them, so their archived parent was never pruned.
- Nothing swept state files without a registry row (220 of 245 heartbeats, 59 of 88 sockets, interrupted `.tmp` files, 382 files in the retired `session-summary/`).
- A fork whose tmux launch failed left a `Fork · X` row; create rolled back, fork did not.
- `pi-hub doctor` said nothing about the registry, a lock, missing tmux sessions or orphans, and explained no `pi-package-missing`.

## What shipped

- **Archive** (`SessionsController.moveSessionToBucket`/`closeSession`, every path: TUI `A`, web): after the registry change, best-effort close of the parent's `error`/`stopped` subagents' tmux sessions. Each child is rechecked under the registry lock (row status, fresh non-error heartbeat means skip) and killed by exact `=name`. Cleanup failure never fails the saved archive. Children confirmed gone are left out of the returned `RegistryChange`, so undo never refuses on their pruned rows; strict undo checks stay. Wording in the TUI chooser, the web palette's Archive step and docs.
- **Sweep** (`src/app/state-sweep.ts`, from `afterRefresh` in the TUI and `pi-hub web`, at start then at most hourly, off the refresh path): removes `heartbeats/*.json` and `interactions/*.sock` older than a day with no registry row, and `*.tmp` older than a day in the state dir or `heartbeats/` unless the PID in the name is alive (Hub, mirror and subagent-bootstrap formats).
  - Heartbeat only when an answered `list-sessions` shows neither `pi-agent-hub-<id12>` nor `pi-tmux-subagents-<id12>` (a resumed child keeps its first name); a failed query, including no server, keeps it.
  - Socket only on `ECONNREFUSED` (shared `probeSocket()` in `src/core/session-interaction.ts`, also used by the bridge).
  - Never lists or unlinks through a symlinked directory; right before unlink rechecks registry membership under the lock, then device/inode and age.
  - `cleanupRetiredSessionMetadata()` also removes `session-summary/`; `pi-hub web` runs it at start too.
- **Fork rollback** (`forkManagedSession`): preparation, registration and launch failures roll back row and workspace through `rollbackStartedRecord` without touching tmux (a failed `new-session` owns no session). A failure after launch keeps the fork. Create's rollback kills by exact `=name`.
- **Doctor** (`src/app/state-doctor.ts`, read-only): `registry: ok (N rows)` or `unreadable: …` (exit 1), `lock` with age and owner alive/dead, `tmux missing` with unknown counted separately, `orphans` using the sweep's own rules. The path line is now `registry file:`. Install note explains a direct-path setup.
- Helpers: `withRegistryLock`/`registryLockPath` in `src/core/registry.ts`; `processIsAlive` and `OWNER` exported from `atomic-json.ts`.

## Deferred

- Unlink re-resolves the path after the final `lstat` (Node has no `unlinkat`; only a same-user writer of the state dir could race it).
- No deadline on tmux/heartbeat calls made while holding the registry lock during archive cleanup.

## Validation

- `npm test` (after merging audit-integration `e8ffc2e`): 2132 pass; one load-sensitive timing test failed per run and passed alone. `npm run test:web`: all pass.
- New tests fail without their fixes (sweep directory/name/PID guards, the heartbeat recheck, fork rollback).
- Hand check on a temp tmux server and temp state dir: the sweep kept a live child's unregistered heartbeat and removed a dead orphan's.

## Discovered Work

- `pi-tmux-subagents` should exit Pi after a terminal error, so failed children stop holding memory without an archive (out of scope; not changed).

## Reflection

Docs (`AGENTS.md`, `docs/CONFIG.md`, `STRUCTURE.md`, `FEATURES.md`, `WEB.md`) updated to match; AGENTS.md keeps a short pointer. Load-flaky timing tests: no action.
