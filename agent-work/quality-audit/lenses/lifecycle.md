# Lifecycle audit: session lifecycle, state safety and recoverability

Auditor: lifecycle. Read-only work. The only scripts were throwaway repros under `mktemp -d`, run against temp state dirs and since deleted.

Live state counts (`~/.pi/agent/pi-agent-hub`, 29 registry rows: 16 parents, 13 subagents):

| Path | Files | No matching registry row | Created by | Cleaned by |
|---|---|---|---|---|
| heartbeats/*.json | 245 | 220 (177 `waiting` from May 2026, 37 `shutdown` Jun–Nov, 4 parent) | Hub extension, pi-tmux-subagents child bootstrap | per-id unlink on delete, prune and finish only; no sweep |
| heartbeats/*.tmp | 4 (2 are 0 bytes) | n/a | `writeJsonAtomic` interrupted mid-write | nothing |
| heartbeats/700ba1f9….json | 1, 0 bytes (May 3) | yes | interrupted write | nothing (`readHeartbeat` treats it as missing) |
| interactions/*.sock | 88 | 59 (5–83 days old) | `startSessionInteraction` | `close()` on clean shutdown only; no sweep |
| registry.json.68410….tmp | 1, 0 bytes (May 12) | n/a | interrupted `writeJsonAtomic` | nothing |
| registry.json.corrupt.* / .test-polluted.* / .bak-* | 3 | n/a | no current code path (grep finds none); old manual or test-run artifacts | manual |
| backups/ (58 MB), cleanup-backups/ | 2 + 2 | n/a | manual agent-work install/cleanup backups, not Hub code | manual |
| session-summary/*.json | 382 | 382 (all) | not Hub; an external summary extension | not Hub |
| workspaces/ | 6 | 0 | `ensureMultiRepoWorkspace` | delete, prune, finish |
| worktrees/wf/ | empty dir | – | `createOwnedWorktrees` | parent dir is never removed (harmless) |
| return-key/ | 0; sidebar-return/ 2 (`active.json`, `previous.tmux`) | singletons, not per session | tmux.ts | tmux.ts restore |

The orphans do not slow refresh: `observeSessions` reads only registry ids. Their cost is clutter and confusion.

---

## 1. Hub and pi-tmux-subagents use different registry lock names, so concurrent writes overwrite each other
- **Story:** 1, 2, 5. A new session, rename, archive or delete can disappear, or a running subagent row can vanish. If a new session's row is lost, its tmux session keeps running with no row.
- **Evidence:**
  - Hub locks `${path}.lock` = `registry.json.lock` (`src/core/atomic-json.ts:44`).
  - pi-tmux-subagents 0.2.0, the checkout loaded via settings.json, locks `registry.lock` (`~/Code/agents/pi-tmux-subagents/src/pi-agent-hub-adapter.ts:114`). It does read-modify-write on `registry.json` on every spawn, status change and removal (`run.ts:134,155,266,334,420,447`).
  - Hub's lock was `registry.lock` until commit `a48c116` (2026-07-03, "Consolidate JSON state persistence"). That commit changed the name and left the sibling package behind.
  - Repro: 200 Hub `updateRegistry` calls raced 200 `mirrorJobToAgentHub` calls on a temp dir. Hub kept 33/200 rows; subagents kept 174/200.
- **Status:** CONFIRMED (repro).
- **Ticketed:** no.
- **Fix sketch:** Give the registry store an explicit lock path of `dirname(path)/registry.lock` again, so the installed sibling works with no change. Use either an optional `lockPath` on `JsonStore`, or a `withFileLock` argument (`src/core/atomic-json.ts`, `src/core/registry.ts`). Add one concurrency test against the sibling's lock name, and record the cross-package contract in docs/STRUCTURE.md.
- **Effort:** S
- **Impact:** Every user who runs subagents, which is this user's daily flow. The refresh loop writes the registry whenever status changes (about every second while sessions work), so the race window is open often. The result is silent data loss in the source of truth.

## 2. A lock dir left by a crashed process blocks every registry write until someone deletes it by hand
- **Story:** 5, 6. After a crash (kill -9, OOM, power loss) inside `updateStore`, `registry.json.lock` remains. Every create, archive, rename or refresh write then fails after 5 s with "Timed out waiting for file lock". The TUI hides the refresh failure.
- **Evidence:**
  - `withFileLock` (`src/core/atomic-json.ts:42-60`) has no owner pid, no age check and no recovery.
  - `startRefreshLoop` swallows the error with `.catch(() => tui.requestRender())` (`src/app/refresh-loop.ts:26`), so the dashboard freezes on its last snapshot with no message.
  - Repro: a pre-created `registry.json.lock` made `updateRegistry` throw after 5005 ms, every time.
  - The sibling package already has `recoverAbandonedLock` (`pi-tmux-subagents/src/state.ts:56`).
  - The live dir proves that crash-mid-write happens: 0-byte `.tmp` files and a 0-byte heartbeat.
- **Status:** CONFIRMED (repro).
- **Ticketed:** no.
- **Fix sketch:** Write `{pid, startedAt}` inside the lock dir. On EEXIST, take over when the owner pid is dead or the lock is older than about 30 s. Show refresh errors as a dashboard message (`refresh-loop.ts`, `run-tui.ts`). `doctor` should report a lock dir that exists (see 8).
- **Effort:** S
- **Impact:** Rare, but severe when it happens. The dashboard looks alive while no change persists, and nothing tells the user why.

## 3. An empty or corrupt registry.json stops the dashboard with "Unexpected end of JSON input" and no recovery path
- **Story:** 4, 5. After a power loss the dashboard does not open and `pi-hub list` fails. The message names no file and gives no next step.
- **Evidence:**
  - `writeJsonAtomic` (`src/core/atomic-json.ts:30-35`) does `writeFile` and then `rename` with no fsync of the file or the directory. On APFS power loss, the rename can persist before the data, which leaves a 0-byte target. The live dir holds a 0-byte heartbeat and two 0-byte `.tmp` files from such events.
  - `loadStore` throws the raw `SyntaxError` (`readJson`, line 17-20). `run-tui.ts:356` (`await controller.refresh()`) and every CLI command fail.
  - Repro: an empty `registry.json` in a temp dir made `pi-hub list` print `Unexpected end of JSON input` (exit 1), while `pi-hub doctor` printed `writable: ok` (exit 0).
- **Status:** CONFIRMED (repro). The fsync part is SUSPECTED as the live mechanism; the 0-byte files are consistent with it.
- **Ticketed:** no.
- **Fix sketch:**
  - Fsync the tmp file before the rename (`FileHandle.sync()`), and keep one `registry.json.prev` copy on each write.
  - Make the parse error name the path and point to the `.prev` copy.
  - Have doctor parse the registry.
  - Files: `src/core/atomic-json.ts`, `src/core/registry.ts`, `src/cli.ts`.
- **Effort:** S–M
- **Impact:** Low frequency, but the whole dashboard is down when it happens, and the user must find and edit JSON by hand.

## 4. A session whose Pi exits at launch reads only "tmux session is missing", with no output and no cause
- **Story:** 1, 4. If `session.prelude` fails (for example a locked keychain), Pi crashes at start, or the extension fails to load, the new row turns red with "tmux session is missing". The card says "Check Details before restarting." Details shows the same reason. The pane output is lost, so the user cannot learn why it failed.
- **Evidence:**
  - `newSession` (`src/core/tmux.ts:86-95`) is fire-and-forget `new-session -d`.
  - `remain-on-exit` is off globally, and Hub never sets it (grep: none).
  - The prelude script exits with the prelude's status (`managedPiCommand`, session-lifecycle.ts:612-624). When it fails, the tmux session dies at once.
  - `addManagedSessionImpl` returns success after `startManagedSessionImpl`, so the dashboard shows the new row as created.
  - The next refresh maps the dead row to `error` / `tmux-missing` (`src/core/status.ts:26-30`), and the dashboard shows the guidance at `src/tui/dashboard-commands.ts:265-268`.
- **Status:** CONFIRMED by code trace. A repro would need a live tmux server, which the brief forbids: set prelude to `exit 3`, then create a session.
- **Ticketed:** no. `session-prelude-001` is done and does not cover failure visibility.
- **Fix sketch:** Set `remain-on-exit on` per managed session, either as a `set-option -t` after `new-session` or as part of the command. Treat a `pane_dead` pane as the error and show its exit status plus the last few lines (bounded, live-only, never persisted) in Details. Kill the dead session on restart. A cheaper alternative: wait about 1 s after launch, check `has-session`, and fail the create with "Pi exited during launch; check session.prelude (`pi-hub config get`)".
- **Effort:** M
- **Impact:** Anyone with a prelude, plus every broken Pi or extension upgrade. Today it is a dead end that needs manual tmux debugging.

## 5. After a reboot or tmux server loss, every parent shows a red error under HEALTH, not as stopped and ready to resume
- **Story:** 4. After a reboot all 16 parents read `error · tmux session is missing` in HEALTH, and each card says "Check Details before restarting." Recovery itself works: Enter resumes with `--session <sessionFile>`, and `r` then `a` restarts all Active parents. But the screen reads as a fault, not a normal reboot. Backlog parents are skipped by `r a`, and subagent rows are pruned at once.
- **Evidence:**
  - `computeStatus` returns `stopped` only when the registry already says `stopped`. Otherwise a missing tmux session is an `error` (`src/core/status.ts:26-30`).
  - `sessionPresenceSnapshot` maps "no server running" to `missing` (`src/core/tmux.ts:67`), so a reboot equals per-row loss.
  - `restartAllTargets` covers Active only (`src/app/run-tui.ts:254-256`).
  - Subagent prune on missing: `src/app/controller.ts:73`.
  - Resume uses the persisted `sessionFile`, which the heartbeat keeps current (`status.ts:105`, `session-lifecycle.ts:143`). That part is correct.
- **Status:** CONFIRMED by code trace. Not reproduced, because that needs a tmux kill-server.
- **Ticketed:** no. `lifecycle-001` concerns stale shutdown heartbeats after a restart, not this.
- **Fix sketch:** When the latest heartbeat is older than tmux server start, or when *all* managed rows are missing together, show them as `stopped` with "Restart to continue" rather than error. The smallest version reuses the `heartbeat-shutdown` path: treat a stale heartbeat plus missing tmux as stopped. Also offer `r a` from the HEALTH header. Files: `src/core/status.ts`, `src/tui/dashboard-commands.ts`.
- **Effort:** S–M
- **Impact:** Every reboot or tmux crash, for every user. Nothing is lost, but the first screen is alarming and gives the wrong advice.

## 6. Nothing sweeps orphaned heartbeats, sockets or tmp files; delete and stop can recreate a heartbeat after removing it
- **Story:** 5. The state dir grows without bound: 220 of 245 heartbeats and 59 of 88 sockets have no row, plus 5 interrupted `.tmp` files.
- **Evidence:**
  - Hub has no `readdir` over `heartbeats/` or `interactions/` (grep: only `usage.ts`, `web-status.ts`, `catalog.ts` and the repo picker). Cleanup is per id only (`session-lifecycle.ts:451,597`, `controller.ts:484`).
  - Suspected recreate path: `removeSessions` kills tmux and then unlinks the heartbeat. Pi's `session_shutdown` handler writes a final `shutdown` heartbeat asynchronously on SIGHUP (`src/extension/index.ts:462-482`). The child bootstrap does the same (`pi-tmux-subagents/src/child-bootstrap.ts:473-483`), and pi-tmux-subagents removes the heartbeat right after `killSession` (`run.ts:412-420`). A write that lands after the unlink leaves an orphan.
  - All 37 recent orphans are in `shutdown` state with `updatedAt` equal to mtime, which fits this path.
  - Sockets are removed only by a clean `close()` (`src/extension/session-interaction.ts:381`). A SIGHUP kill skips it.
- **Status:** Counts CONFIRMED. The recreate mechanism is SUSPECTED. To prove it: in a temp `PI_AGENT_HUB_DIR`, create and delete a managed session, then list `heartbeats/` after 2 s.
- **Ticketed:** no.
- **Fix sketch:** Add a sweep to the dashboard-process archive pruning (`controller.ts`), throttled to about once an hour. It would remove `heartbeats/*.json` and `interactions/*.sock` whose id has no registry row and whose mtime is older than 1 day, and `*.tmp` files older than 1 day in the state dir and `heartbeats/`. The age gate avoids racing a subagent that writes its heartbeat before its row is mirrored.
- **Effort:** S
- **Impact:** Disk clutter (about 1 MB today) and confusion while debugging. No hot-path cost.

## 7. A failed fork launch leaves a "Fork · X" row that later restarts as a blank conversation
- **Story:** 2. If `newSession` fails after the fork row is registered, the user gets an error toast and a red `Fork · X` row. Restarting that row starts a fresh, empty conversation, not the fork. Its multi-repo workspace stays on disk.
- **Evidence:**
  - `forkManagedSessionImpl` (`src/app/session-lifecycle.ts:197-258`) adds the row (inside `updateRegistry`) and then calls `newSession` with no try/rollback. Only `SessionTargetChanged` before registration removes the workspace.
  - `addManagedSessionImpl` does roll back (`rollbackStartedRecord`, line 103-108), so the two paths are inconsistent.
  - The fork row never carries `sessionFile`; `forkFrom` is only in the launch args. So `startManagedSessionImpl` builds args with `sessionFile: undefined`, which means a new conversation (line 143).
- **Status:** CONFIRMED by code trace.
- **Ticketed:** no. `fork-compact-004` covers the compaction timeout, and `web-025` duplicate requests; neither covers this.
- **Fix sketch:** Wrap the `newSession` in fork with the same `rollbackStartedRecord(record)` that add uses (`session-lifecycle.ts`). Keep the fork-compact timeout path as is (ticketed).
- **Effort:** S
- **Impact:** Rare, because `newSession` fails only if tmux is missing or broken. But when it happens, the user's work context is silently replaced.

## 8. `pi-hub doctor` checks paths and PATH, not the state failures above
- **Story:** 6. On this machine doctor prints `cli package: pi-package-missing … pi package: … missing` for a working install, where settings.json loads `/opt/homebrew/lib/node_modules/pi-agent-hub` directly. It gives no fix line and no explanation. It stays silent about a corrupt registry, a stale lock dir, rows whose tmux session is missing, orphans and leftover tmp files.
- **Evidence:**
  - `doctor()` (`src/cli.ts:218-243`) checks dir writability, tmux presence, CLI install, return keys and the extension path. It never calls `loadRegistry`.
  - `formatCliInstallDoctor` (`src/core/install-diagnostics.ts:70-82`) prints the raw `pi-package-missing` state with no warning or fix. Only `version-mismatch` and `path-not-pi-bin` get advice.
  - Repro: with an empty `registry.json`, doctor exits 0 and prints `writable: ok`.
- **Status:** CONFIRMED (repro and live run).
- **Ticketed:** no.
- **Fix sketch:** Add read-only lines to `doctor()`:
  - `registry: ok (N rows) | unreadable: <error>`
  - `lock: none | present <age>`
  - `tmux missing: N non-stopped rows`
  - `orphans: N heartbeats, N sockets, N tmp`
  - For `pi-package-missing`, say "running from <root>; fine if Pi settings load this path".
  - Files: `src/cli.ts`, `src/core/install-diagnostics.ts`.
- **Effort:** S
- **Impact:** This is the first place a user looks when something goes wrong. Today it reports "ok" in exactly the failure cases.

---

## Checked and found solid
- **Create rollback:** `addManagedSessionImpl` kills tmux, removes the row and workspace, and removes owned worktrees on any failure. `createOwnedWorktrees` checks every repo before creating any, and rolls back the ones it created in reverse order. Missing directories are refused up front (`081d718`).
- **Web `expected` guards:** start, stop, restart, restart-fresh, fork and delete check the exact id, the Pi id and `starting` again inside the final registry update, and guarded calls use `=name` tmux targets. A refused guarded fork removes its workspace. The TUI and web refresh loops share the same lock, so they do not race each other (unlike the sibling in #1).
- **Registry mutations:** the TUI and the web serialize them through `createRegistryMutator`, which pauses the refresh loop. Observations apply only when `updatedAt` and the tmux target are unchanged.
- **Archive pruning:** runs after 7 days, only when every row in the cascade is confirmed `missing`. `unknown` keeps the rows. Prune also removes the heartbeat, the name file and the workspace.
- **Delete:** never removes Pi conversation files or Hub-owned worktrees. The `d`/`D`/`w` dialog re-checks the reviewed target before acting.
- **Worktree finish/discard:**
  - The clean preflight runs before killing the cascade.
  - Additional repos are processed before the primary.
  - Merge failure aborts the merge and restores the original branch.
  - Partial failure keeps evidence and the remaining mappings.
  - Archival re-checks cascade identity and restarts twice.
  - Risk worth knowing: finish does `git checkout <base>` and merges *in the user's source checkout*. Any live session working in that checkout sees its files change, and only a clean tree is required.
  - Conflict detection after tmux is stopped is already ticketed as `worktree-finish-001` (pending, priority 2). That ticket deserves its priority.
- **Multi-repo workspaces:** contain symlinks plus a generated `AGENTS.md`. They are rebuilt on each start, and the path is checked as owned before `rm`. All 6 live workspaces match registry rows.
- **Resume after reboot:** uses the persisted `sessionFile` that the heartbeat keeps updated. Pi conversations are never lost (only the presentation is wrong, #5).
- **Restart race on the stale shutdown heartbeat:** already ticketed as `lifecycle-001` (priority 3). It is worth raising to 2, because a double restart can kill the new Pi.
