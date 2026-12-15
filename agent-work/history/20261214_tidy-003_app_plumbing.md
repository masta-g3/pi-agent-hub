**Feature:** tidy-003 → App plumbing
**Branch:** `tidy-003` → `tidy-integration` (epic `tidy-000`; the epic PR targets `main`)

# App plumbing

This was a behavior-frozen refactor of `src/app/*`, `src/core/tmux.ts` and the related helpers, working from the scout report `agent-work/tidy/scout/app.md`.

## Result

- `src/` went from 29190 to 29110 lines (−80). `test/`, `web/` and `scripts/` are unchanged, and no test changed.
- Typecheck passes and `npm test` passes 2207/2207 (before the post-commit merge of `tidy-integration`).
- The scout's "at least 200 lines" was an estimate, not a gate (epic decision 2026-12-14). The gate is a net reduction, with each kept candidate leaving its call sites shorter or clearly simpler.

## Kept

1. **Side-pane lifecycle:**
   - `intent()` holds the stopped check, `trackIntent` and `withPausedPresence` for user intents.
   - `revealThenFocus()`, `selectPaneFor()` and `closePin()` replace repeated tails.
   - `focusPinnedSession` and `focusFollow` keep `stopped || !insideTmux()`.
   - In `side-pane.ts`, `focusPin()`, `pinsOverflow(count, capacity, own)`, `killPresentPanes()` and `windowPaneIds()` replace duplicates.
2. **tmux return bindings:**
   - `inspectSavedBinding()` serves both inspects.
   - Both release functions keep their own loops and share `readOwnedBinding()`, `unbindRootKey()` and `restoreSavedKeys()`, so unbind-then-source order and error texts are unchanged.
   - `isProcessAlive` was replaced by `pidAlive` (which gained a `pid <= 0` guard).
   - There is one `errorMessage`, in `core/atomic-json.ts`; `tui/dialog.ts` re-exports it.
3. **Session file removal:** `removeSessionFiles()` serves `removeSessions`, `archiveClosedWorktreeSession` and `controller.removeDashboardState`.
4. **Chrome and forwarders:**
   - `configureSessionChrome()` serves 5 call sites.
   - `submitAnswer` and `sendMessage` pass functions directly.
   - The one-line `mutateRegistry` methods use arrow form.

## Reverted in review (behavior drift, or no real saving)

- **Worktree closeout/evidence merge:** it changed result/archive and timestamp order. Once corrected it was 9 lines longer.
- **`startPollLoop` / `createRefreshingMutator`:** `skip` changed the predicate's receiver, and the wrapper was longer than what it replaced.
- **`reloadDashboardTheme()`:** overlapping reloads could mix one reload's theme with another's `syncPi`.
- **`lifecycle()` export factory:** it kept the Impl layer, and a target-selection error became a synchronous throw.
- **`guardedMutate`:** it added lookups to unguarded acknowledge and touch, and saved no lines without them.

## Skipped

- **`processIsAlive` (lock-safe, alive unless ESRCH) stays separate from `pidAlive`:** they disagree on which errors mean alive.
- **Favorites lambdas in run-tui:** each store function takes an optional trailing `path`, so passing it directly could let an extra argument choose the file.
- **Pass-through safety modules:** kept by the epic rule.

## Review

- `code-critic` made 3 passes; the last found no issues.
- One finding was rejected: `paneMissing` vs `String(error)` match the same values for the `Error` that `realTmuxExec` throws.

## Follow-ups (decided by parent)

- tidy-006 retargets the six `errorMessage` imports from `tui/dialog.js` and drops the re-export.
- tidy-005 removes the unused `branchMissing` (`core/worktree.ts`) and `positiveInt` (`core/heartbeat.ts`).
- For the user: turn on `noUnusedLocals` in `tsconfig.json`. This is not done in this epic.
