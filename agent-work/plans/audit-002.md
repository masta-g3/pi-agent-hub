**Feature:** audit-002 → Registry write safety
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-002`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Registry write safety

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/lifecycle.md` findings 1–3.

## Problem

- Hub locks `registry.json.lock` (`src/core/atomic-json.ts`, `${path}.lock`). `pi-tmux-subagents` locks `<state>/registry.lock` with a bare `mkdir` and removes it with `rm -r` (`~/Code/agents/pi-tmux-subagents/src/pi-agent-hub-adapter.ts:113-131`, read-only reference). The two do not exclude each other; a race test kept 33 of 200 Hub rows.
- A lock directory left by a dead process blocks every write for 5 s each, for good. `startRefreshLoop` swallows the error, so the dashboard freezes on old data silently.
- `writeJsonAtomic` does not fsync. An empty `registry.json` makes every command fail with "Unexpected end of JSON input", naming no file.

## Approach

```text
JsonStore { path, lockPath? }        registry: lockPath = dirname(path)/registry.lock
withFileLock(lockDir)
  mkdir lockDir            -> write owner file  <pid>.<uuid>.owner  inside
  EEXIST                   -> every owner file names a dead pid
                              => unlink those exact owner files, rmdir (non-recursive), retry
                           -> no owner file (the sibling's lock, or one mid-publish): wait, never take over
  finally                  -> unlink own owner file, rmdir
registry write (opt-in)    -> under the lock: copy the current valid file to registry.json.prev,
                              write tmp, fsync tmp, rename, fsync the directory
load failure               -> Error names the file and, for the registry, the .prev copy
```

- The sibling's lock is an ownerless `mkdir` removed with `rm -r`. Age does not prove such a lock is abandoned, so Hub never removes an ownerless lock; it times out and shows the failure (below), naming the lock path. Unique owner tokens and non-recursive removal keep two Hub processes from removing each other's fresh lock. Hub's own release must tolerate the sibling never seeing owner files (the sibling only does `mkdir` and `rm -r`).
- fsync and `.prev` are opt-in for the registry store only. Heartbeat and other `writeJsonAtomic` callers keep today's cost. `.prev` is written only when Hub replaces an existing valid registry; the sibling writes no backup.
- Discovered work to log, not do: `pi-tmux-subagents` should publish an owner in its registry lock.
- No automatic restore from `.prev`: the error tells the user the two paths. (`AGENTS.md`: no silent fallbacks.)
- Refresh failures surface: the TUI shows `Refresh failed: <message>` while refreshes fail and clears it on the next success; `pi-hub web` logs it once per distinct message.
- Other `withFileLock`/`updateStore` users keep `${path}.lock` and gain dead-owner takeover.

## Context files

- **Core:** `src/core/atomic-json.ts`, `src/core/registry.ts`, `src/app/refresh-loop.ts`, `src/app/run-tui.ts`, `src/web/run-web.ts`, `src/tui/sessions-view.ts` (message surface only).
- **Reference:** `test/json-store.test.ts`, `test/registry.test.ts`, `test/refresh-loop.test.ts`, `recoverAbandonedLock` in `pi-tmux-subagents/src/state.ts` (pattern only).

## Reuse

`JsonStore`, `withFileLock`, `isErrno`; the dashboard's existing status-message surface. No new module.

## Implementation Phases

### Phase 1: Lock
- [ ] Failing test: 200 `updateRegistry` calls race 200 writers that follow the sibling's protocol (`mkdir <dir>/registry.lock`, read-modify-write `registry.json`, `rm -r`) in a temp dir → all 400 rows present.
- [ ] Failing tests: a lock whose owner pid is dead is taken over; an ownerless lock is never taken over, however old, and times out with the lock path in the message; a lock with a live owner times out; two processes recovering the same dead lock do not both enter the critical section.
- [ ] Add `lockPath`, the owner file and takeover. `npm test`.

### Phase 2: Durable write
- [ ] Failing tests: after two registry writes `registry.json.prev` holds the first content; an empty and a truncated `registry.json` produce an error that names the file and the `.prev` copy, from `loadRegistry` and from `pi-hub list`.
- [ ] Registry store only: fsync the file and its directory, keep `.prev`. Path-naming parse error for every store.

### Phase 3: Visible failure
- [ ] Failing test: a refresh that throws puts `Refresh failed: …` on the dashboard and the next good refresh clears it.
- [ ] Implement in the refresh loop and the TUI; log in `pi-hub web`. `npm test`.
- [ ] `docs/STRUCTURE.md`: record the lock name as a cross-package contract and the mixed-version note (restart dashboards and `pi-hub web` after upgrading).

## Acceptance Criteria

- [ ] Hub and a writer using the `pi-tmux-subagents` lock protocol lose no registry rows under concurrent writes. (Phase 1 test)
- [ ] A lock left by a dead Hub process no longer blocks writes; a lock held by a live process, or one without an owner, is still respected, and the failure names the lock path. (Phase 1 tests)
- [ ] An unreadable registry produces a message that names the file and the previous copy; nothing is restored automatically. (Phase 2 tests)
- [ ] A previous copy of the registry exists after any Hub write that replaced an existing registry. (Phase 2 test)
- [ ] A failing refresh is visible in the dashboard and clears when refresh recovers. (Phase 3 test)

## Reflection Candidates

`docs/STRUCTURE.md` Runtime state (lock name, `.prev`), `AGENTS.md` Persistence, `docs/CONFIG.md` troubleshooting.
