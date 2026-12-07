**Feature:** audit-010 → State cleanup
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-010`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# State cleanup

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/tmux-panes.md` finding 4, `lenses/lifecycle.md` findings 6–8, `lenses/perf.md` finding 8.

Blocked by `audit-002` and `audit-003` (shared files: `src/app/controller.ts`, `src/core/atomic-json.ts`, `src/app/session-lifecycle.ts`, `src/cli.ts`).

## Problem

- Subagents that failed keep their tmux session and Pi process (seven on the audited machine, about 2.3 GB). Archive does not close them, and archive pruning waits until every row in the cascade is missing from tmux, so their archived parent is never pruned.
- Nothing sweeps state files without a registry row: 220 of 245 heartbeats, 59 of 88 interaction sockets, interrupted `.tmp` files, and 382 files of the retired `session-summary/` directory.
- A fork whose tmux launch fails leaves a `Fork · X` row that later restarts as an empty conversation; create rolls back, fork does not.
- `pi-hub doctor` exits 0 with "writable: ok" on an empty registry, says nothing about a lock, missing tmux sessions or orphans, and prints `pi-package-missing` for a working direct-path install with no explanation.

## Approach (maintainer decisions in the epic doc)

- **Archive:** every archive path (the `A` chooser's three choices, the web) ends the tmux sessions of the parent's subagents whose status is `error` or `stopped`, after the registry change succeeds, rechecking the exact child and its latest status just before the kill. Running and starting subagents are untouched. Their rows then prune through the existing missing-from-tmux rule at the next refresh. Undo must still work: today `applySessionUndo()` rejects the whole change when a row is gone, so the children this archive closed are left out of its undo record; strict checks stay for every other row. Undo does not restart them. The web's Archive wording says failed and stopped subagents are closed.
- **Sweep:** in a dashboard process (TUI or `pi-hub web`), beside archive pruning, at most once an hour and once at start: remove `heartbeats/*.json` and `interactions/*.sock` whose ID has no registry row and whose mtime is older than 24 h, and `*.tmp` older than 24 h in the state directory and `heartbeats/`. Remove `session-summary/` once, in `cleanupRetiredSessionMetadata`. Never touch `registry.json*` backups other than `.tmp`, `backups/`, `cleanup-backups/`, `workspaces/`, `worktrees/`, `usage/`, `web/`, or anything outside the state directory.
  - Age and a registry snapshot do not prove a file is orphaned: a live child can publish its heartbeat before its row exists, and a socket can be replaced between listing and unlink. So at unlink time, recheck registry membership under the registry lock and the file's identity (device, inode) and age.
  - Skip a heartbeat whose matching tmux session is present or unknown.
  - Skip a `.tmp` whose name carries a live writer PID.
  - A socket is a candidate only when a connect gives `ECONNREFUSED` (reuse the bridge's stale-socket probe); a successful connect, a timeout, or a changed inode means keep it.
- **Fork rollback:** failures in preparation, registration and the tmux launch roll back through the same `rollbackStartedRecord` that create uses, including the workspace. Rollback ends at a successful launch: a later failure, such as the compaction wait, keeps the fork, as `docs/WEB.md` promises.
- **Doctor:** read-only lines: `registry: ok (N rows)` or `unreadable: <error>`; `lock: none` or `present, <age>, owner <pid> alive|dead`; `tmux missing: N rows`, with unknown tmux presence reported separately; `orphans: N heartbeats, N sockets, N tmp`. A non-zero exit when the registry is unreadable. A missing registry file is a valid empty registry; a zero-byte file is unreadable. For `pi-package-missing`, explain that a direct path in Pi settings is fine.

Out of scope: changing `pi-tmux-subagents` (log a discovered-work note that it should exit Pi after a terminal error); `lifecycle-001`.

## Context files

- **Core:** `src/app/controller.ts` (archive, pruning), `src/app/run-tui.ts` and `src/web/run-web.ts` (archive entry points), `src/app/session-lifecycle.ts` (fork), `src/core/state-migration.ts`, `src/cli.ts` (`doctor`), `src/core/install-diagnostics.ts`, `src/core/paths.ts`.
- **Reference:** `test/archive-section.test.ts`, `test/controller.test.ts`, `test/fork-compact.test.ts`, `test/install-diagnostics.test.ts`, `test/delete-session.test.ts`, `AGENTS.md` Lifecycle Safety, the lock owner format from `audit-002`.

## Reuse

Archive pruning's dashboard-process hook; `rollbackStartedRecord`; `killSession`; `cleanupRetiredSessionMetadata`; `isErrno`.

## Implementation Phases

### Phase 1: Archive
- [ ] Failing controller tests with fake tmux: archiving a parent with children in `error`, `stopped` and `running` kills exactly the first two; a failed registry change kills nothing; a child whose status changed to running before the kill is left alone; Archive → refresh → Undo restores the parent through the real shared mutation; the web archive route behaves the same.
- [ ] Implement. `npm test`.

### Phase 2: Sweep
- [ ] Failing tests in a temp state dir: orphans older than 24 h are removed; younger orphans, files with a registry row, a heartbeat of a live child with no row yet, a socket that still answers, a socket replaced after listing, a `.tmp` with a live writer PID, and every excluded path stay; `session-summary/` is removed once; the sweep runs at most once an hour.
- [ ] Implement. `npm test`.

### Phase 3: Fork and doctor
- [ ] Failing tests: fork with a failing `newSession` leaves no row and no workspace; a fork whose compaction wait fails after launch keeps its row.
- [ ] Failing doctor tests: zero-byte registry → `unreadable` and non-zero exit; missing registry → ok with 0 rows; a lock directory → reported with age and owner; orphan counts; the direct-path install note.
- [ ] Implement. `npm test`.
- [ ] `docs/FEATURES.md` Session closure, `docs/CONFIG.md` runtime state, `AGENTS.md` Lifecycle Safety line for archive and sweep.

## Acceptance Criteria

- [ ] Archiving a session ends its failed and stopped subagents' tmux sessions and leaves running ones alone; the archived tree can then be pruned after seven days; Undo of that archive still restores the parent. (Phase 1 tests)
- [ ] State files with no registry row and older than a day are removed within an hour of dashboard uptime; nothing younger, live, or outside the listed kinds is removed; no Pi conversation file is touched. (Phase 2 tests)
- [ ] A fork whose launch fails leaves no row and no workspace; a fork that launched is kept even if a later step fails. (Phase 3 tests)
- [ ] `pi-hub doctor` reports an unreadable registry (with a failing exit code), a present lock, rows missing from tmux and orphan counts. (Phase 3 tests)

## Reflection Candidates

`AGENTS.md` Lifecycle Safety, `docs/STRUCTURE.md` runtime state, `docs/FEATURES.md` Session closure, `docs/CONFIG.md`.
