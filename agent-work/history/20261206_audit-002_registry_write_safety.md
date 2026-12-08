**Feature:** audit-002 → Registry write safety
**Branch:** `audit-002` → `audit-integration` (epic `audit-000`)

# Registry write safety

Evidence: `agent-work/quality-audit/lenses/lifecycle.md` findings 1–3.

## Problem

- Hub locked `registry.json.lock`; `pi-tmux-subagents` locks `<state>/registry.lock` (bare `mkdir`, `rm -r`). The two did not exclude each other, so concurrent writes lost rows.
- A lock left by a dead process blocked every write for good, and the refresh loop swallowed the error.
- `writeJsonAtomic` did not fsync; an empty `registry.json` failed every command with "Unexpected end of JSON input", naming no file.

## What shipped

- `JsonStore.lockPath`; the registry store locks `dirname(path)/registry.lock` again. Other stores keep `${path}.lock` (`withFileLock(path)` → `withLockDir(lockDir)`).
- Each Hub lock holds a `<pid>.<uuid>.owner` file. Hub takes over a lock only when every owner file names a dead pid, using `unlink` + non-recursive `rmdir`, so only one recoverer wins. An ownerless lock (the sibling's) is never removed; the timeout names the lock path and the holder. Release removes the directory only if unlinking its own token succeeded.
- `JsonStore.durable` (registry only): fsync file and directory; before replacing a valid registry, write the parsed text durably to `registry.json.prev`.
- Parse and shape errors name the file; for the registry also `.prev`, with no automatic restore.
- `startRefreshLoop` takes a failure reporter: the TUI footer shows `Refresh failed: <message>` until a good refresh; `pi-hub web` logs a failure once until it changes or clears.
- Docs: `docs/STRUCTURE.md` (store lock/durable notes, cross-package `registry.lock` contract, restart after upgrade), `docs/CONFIG.md` Runtime state, `CHANGELOG.md`.

## Tests

`test/json-store.test.ts` (dead-owner takeover, ownerless and live locks respected, in-process and multi-process recovery races, release after foreign removal), `test/registry.test.ts` (Hub vs sibling-protocol race, 200 + 200 writes via 4 workers per side; `.prev`; empty/truncated/null registry errors from `loadRegistry`, `updateRegistry`, `pi-hub list`), `test/refresh-loop.test.ts` (footer notice set and cleared).

## Notes

- Launching 400 concurrent writers starves the 5 s lock timeout (~20 ms per durable write), hence the worker pool in the race test.
- A crash between `mkdir` and the owner write leaves an ownerless Hub lock that needs manual removal; `docs/CONFIG.md` says when to remove it.
- Kept: an older dashboard message outranks the refresh notice.

## Discovered work

- `pi-tmux-subagents` should publish an owner file in `registry.lock` so Hub can recover its abandoned locks (recorded for that repo by the orchestrator; no Hub ticket).
