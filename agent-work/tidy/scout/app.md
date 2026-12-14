# Scout: src/app/* + src/core/tmux.ts + src/cli.ts

Overall: this area is already fairly tight. I found no dead exports. Every exported tmux helper has a caller or a test. Only two candidates clear the 60-line bar on their own (#1 and #2). The rest are medium-sized and worth doing only as a batch. Ranked by impact:

## 1. Side-pane lifecycle: intent boilerplate and duplicate pane primitives
- **Files:** `src/app/side-pane-lifecycle.ts`, the returned object (`focus`, `focusPinnedSession`, `follow`, `unfollow`, `focusFollow`, `close`, `resize`, `focusDirection`, `returnToCockpit`, `detach`; about lines 470–640). Also `src/app/side-pane.ts`: `pinSidePane`/`assignSidePaneSlot`, `focusSidePane`/`focusSidePaneSlot`, `removeDuplicates`, `closeSidePanes`, and the kill loops in `rebuildSidePanes`.
- **Evidence:**
  - About 11 methods repeat `if (stopped) return Promise.resolve(X); return trackIntent(withPausedPresence(async () => { const ownPane = ownPaneOrThrow(); const status = await sidePaneStatus(...)`.
  - `focus`, `focusPinnedSession` and `focusFollow` share the same tail: `revealAndAcknowledge`, then `focusSidePane*`, then `if (focused) afterMutation(undefined)`.
  - In side-pane.ts, `focusSidePane` and `focusSidePaneSlot` are identical except for the pin predicate.
  - `pinSidePane` is `assignSidePaneSlot` with "first free slot".
  - The `count > capacity || !pinsFit(count, own)` check appears 5 times.
  - "Kill pane, ignore missing" is written 4 ways, with 3 different missing tests: `paneMissing`, `String(error).includes("can't find pane")`, and `.catch(() => {})`.
- **Proposal:**
  - Add a local `intent(fallback, op)` helper that does the stopped check, `trackIntent`, `withPausedPresence` and `ownPane`.
  - Add a `focusTail(session, focusCall)` helper.
  - In side-pane.ts, merge the two focus functions behind a pin predicate.
  - Add one `overCapacity(count, own)` helper.
  - Add one `killPaneIfPresent` helper. Keep the exact current missing test at each call site.
- **Net lines:** about 70 src, 0 test.
- **Risk:** Med. The order of stopped checks and of reveal/touch must stay exact. Covered by `test/side-pane-lifecycle.test.ts` and `test/side-pane.test.ts` (350 lines).
- **Cross-area:** none. Only run-tui consumes these through the lifecycle interface.

## 2. tmux.ts: two parallel return-binding mechanisms
- **Files:** `src/core/tmux.ts`:
  - `inspectSwitchReturnBinding` / `inspectSidebarReturnBinding`
  - `restoreSwitchReturnBinding` / `removeSidebarReturnBindingUnlocked`
  - plus `isProcessAlive` and `errorMessage` at the bottom.
- **Evidence:**
  - Both the remove and the restore function do the same steps: read `active.json`, check `onlyOwnerPid`, refuse a live foreign owner, run an `unbind-key -T root` loop that ignores "unknown key", read the restore file (ENOENT means ""), run `source-file` if the file is non-empty, then `rm`.
  - The only difference: the switch binding has one restore file per key; the sidebar has one shared file.
  - Both inspect functions are `readJsonOr` plus `stale: !isProcessAlive`.
  - `isProcessAlive` is a byte-for-byte copy of `pidAlive` in `src/core/web-status.ts:83` (same EPERM semantics).
  - `errorMessage` is defined 5 times across src: `tmux.ts`, `session-lifecycle.ts`, `run-tui.ts`, `core/worktree.ts`, and the exported one in `tui/dialog.ts`. `side-pane.ts` has the same function as `errorText`.
- **Proposal:**
  - Extract `releaseSavedBinding(activePath, options, keys, restorePaths)` and `inspectBinding<T>(path)`, and use them for both kinds of binding.
  - Import `pidAlive` instead of `isProcessAlive`.
  - Export one `errorMessage` from a core module (for example `atomic-json.ts` beside `isErrno`). Drop the local copies.
- **Net lines:** about 45 src (binding) plus about 20 (dedupe helpers), 0 test.
- **Risk:** Low–med. Unbind-then-source order and the persisted `active.json` shape must stay the same. Covered by `test/tmux.test.ts` (1019 lines) and the doctor output in `cli.ts`.
- **Cross-area:** the `errorMessage` dedupe touches `src/tui/dialog.ts` and `src/core/worktree.ts`.

## 3. Worktree finish/discard and cascade teardown duplication
- **Files:** `src/app/session-lifecycle.ts`:
  - `finishWorktreeSessionImpl` (476–500) / `discardWorktreeSessionImpl` (502–527)
  - `retainCompletedWorktreeEvidence` / `retainPartialWorktreeEvidence` (529–546)
  - the heartbeat/name unlink loops in `removeSessions` (466–471) and `archiveClosedWorktreeSession` (611–614)
  - plus `src/app/controller.ts` `removeDashboardState` (592–599).
- **Evidence:** The finish and discard functions match line for line in env/path/resolve, the subagent and hub-owned guards, the cascade kill loop, and the try/catch evidence retention. They differ only in the preflight, the git call and the result shape. The two "retain" updaters share the same identity guard and snapshot build. The unlink of `[heartbeatPath, nameCommandPath]` with ENOENT ignored appears 3 times.
- **Proposal:**
  - Add one `closeWorktreeSession(id, env, outcome, verb, preflight, run)`. Finish and discard each pass only their preflight, git step and result mapper.
  - Merge the retain functions into one updater with a `(current) => base` transform.
  - Add `removeSessionFiles(id, env)` and use it at all 3 sites.
- **Net lines:** about 40 src, 0 test.
- **Risk:** Med. Error texts ("Cannot finish/discard subagent row") and the step order are safety contracts (AGENTS.md "Lifecycle Safety"). Covered by `test/worktree.test.ts`, `test/worktree-lifecycle.test.ts` and `test/delete-session.test.ts`.
- **Cross-area:** `controller.ts`, which is in this area.

## 4. Hand-rolled poll loops and the duplicate mutator wiring
- **Files:**
  - `run-tui.ts` `startThemeRefreshLoop` (279–305) and `startDashboardActionLoop` (891–905)
  - `side-pane-lifecycle.ts` `startPresenceRefreshLoop` (684–695)
  - `refresh-loop.ts` `startRefreshLoop`
  - the `createRegistryMutator({pause, resume, refresh, render})` blocks in `run-tui.ts` (≈470–481) and `src/web/run-web.ts` (109–118)
- **Evidence:**
  - All 4 loops are `setInterval` + `inFlight` + `stopped` + run-now, with stop being "clear and await".
  - The pause/resume bodies in the TUI and the web are identical: take `stopLoop`, clear it, await stop, then restart unless stopped.
- **Proposal:**
  - Add one `startPollLoop(run, intervalMs, {immediate})` in `refresh-loop.ts`. The loops keep only their tick bodies. The theme loop keeps its no-immediate-run behavior.
  - Add `refreshingMutator(controller, render, after, report)`. It owns `stopLoop` and returns `{ mutate, start, stop, refresh }`, used by both TUI and web.
- **Net lines:** about 45 src, about 0–10 test (only if loop tests are simplified).
- **Risk:** Med. Timing semantics differ slightly per loop: whether a tick runs immediately, error swallowing, and whether stop awaits. Covered by `test/refresh-loop.test.ts`, `test/theme-refresh-loop.test.ts` and `test/run-tui.test.ts` (`startDashboardActionLoop`).
- **Cross-area:** `src/web/run-web.ts` (web area).

## 5. Managed status-bar config written 6 times; run-tui forwarders
- **Files:**
  - `configureManagedSessionStatusBar({name: s.tmuxSession, title: s.title, cwd: s.cwd, theme, visible})` at `session-lifecycle.ts` 131, 172 and 284, `session-commands.ts` 48, and `run-tui.ts` 386 (`applyManagedSessionTheme`) and 558 (`applyThemeToLiveManagedChrome`)
  - plus trivial forwarders in the run-tui `SessionsView` deps:
    - `async submitAnswer(...) { await submitSessionAnswer(...) }`, and the same shape for `sendMessage`
    - the `favorites` lambdas
    - `restart`/`restartNew`/`closeSubagents`/`discardWorktree`/`finishWorktree` as `mutateRegistry(async () => { await x(id); })`
  - plus the 3-line appearance/preference/theme reload repeated in `themeSettings` and the theme loop `load`.
- **Proposal:**
  - Add one `configureSessionChrome(session, {theme?, visible?})` helper next to `loadManagedSessionTheme`. It loads the theme when none is passed.
  - Pass the functions directly where the arities match (verify each signature).
  - Add a local `reloadTheme()` and call it from both theme paths.
- **Net lines:** about 40 src.
- **Risk:** Low. Covered by `test/run-tui.test.ts` and `test/session-commands.test.ts`.
- **Cross-area:** `src/tui/theme.ts` if the helper lives there.

## 6. Lifecycle `*Impl` / public wrapper pairs
- **Files:** `session-lifecycle.ts` 681–741. There are 11 three-line public wrappers over `*Impl`.
- **Proposal:** Define each export as `lifecycle("delete managed session", (id, o = {}) => …)`. Use a target selector for `addManagedSession` (cwd) and `closeSubagentRows` (`ids.join`). This removes the Impl indirection.
- **Net lines:** about 30 src.
- **Risk:** Low. Covered by `test/session-target.test.ts` and `test/delete-session.test.ts`.
- **Blocked part:** `delete-session.ts`, `worktree-session.ts` and the re-exports in `session-commands.ts` are pure pass-throughs. AGENTS.md and docs/STRUCTURE.md:83 require them as "explicit safety entry modules", so deleting them is a scope decision for the parent or the user.

## 7. Controller `let failure` guard pattern
- **Files:** `controller.ts`: `acknowledgeSession`, `touchSession`, `moveSessionToGroup`, `moveSessionToBucket`, `closeSession`, `restoreSessionBucket`.
- **Evidence:** Six methods repeat `let failure; mutateRegistry(latest => { failure = …; if (failure) return latest; … }); if (failure) throw new Error(failure)`.
- **Proposal:** Add a `guardedMutate(check, mutate)` that runs the guard first and throws after the registry write.
- **Net lines:** about 20 src.
- **Risk:** Med. It must keep "returns latest, then throws" (no write); do not turn it into a throw inside `updateRegistry`. Covered by `test/web-writes.test.ts` and `test/action-undo.test.ts`.

**Total estimated lines removable in this area:** about 310 src (about 280 without the blocked pass-through modules), and about 0–10 test.
