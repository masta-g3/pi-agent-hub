# Core / extension / mcp / skills tidy scout (read-only)

Bottom line: this area is already fairly tight. All JSON stores already share `atomic-json.ts` (`loadStore`/`updateStore`), so there is no parallel store mechanism to remove. The large wins are limited to the items below. Only #1 and #2 come near the 60-line bar; the others are medium or small.

## 1. Worktree finish/remove: duplicated loops, steps and test-only wrappers
- Files: `src/core/worktree.ts`
  - `finishOwnedWorktrees` (~l.150-168) and `removeOwnedWorktreesWithEvidence` (~l.174-191) have identical ordered-loop, evidence-collection and `PartialWorktreeFailure` bodies. Only the operation and the message prefix differ.
  - `finishOne` (~l.251-282) and `removeOne` (~l.284-302) both contain the same "worktree remove → prune → assertWorktreeRemoved → evidence.removed" block and the same "branchDeleted / failedOperation=branch-delete / issue" block.
  - Test-only wrappers: `createOwnedWorktree` + `CreateWorktreeInput`, and `finishOwnedWorktree` + `FinishedWorktree` (`FinishedWorktree` is used only as a base type in `app/session-lifecycle.ts:399`). `removeOwnedWorktrees` is a 3-line `.removed` wrapper with one caller (`app/session-lifecycle.ts:326`).
  - Dead code: `branchMissing` (l.384, no callers).
  - `CreatedWorktree` repeats `ManagedWorktree` under `worktree*` names, and `toManagedWorktree` converts between them.
- Proposed simplification:
  - Add one `runOrdered(ordered, op, failurePrefix)` and one `removeAndDeleteBranch(worktree, evidence, flag)` helper. Keep `-d` for finish and `-D` for remove, and keep the exact messages.
  - Delete `branchMissing`, `removeOwnedWorktrees` (the caller uses `.removed`), and `createOwnedWorktree`. Point tests at `createOwnedWorktrees(...).primary`.
  - `finishOwnedWorktree` skips `assertWorktreesReady`. Either keep it, or move its 2 tests to `finishOwnedWorktrees`.
- Estimate: src −55 to −65; test ±0 (about 17 call-site edits in `test/worktree.test.ts`).
- Risk: medium. Git ordering and rollback are subtle. Covered by `test/worktree.test.ts` (421 lines, real git) and the delete/finish tests in `test/controller.test.ts`.
- Cross-area: `src/app/session-lifecycle.ts` imports (`FinishedWorktree`, `removeOwnedWorktrees`).

## 2. One shared set of JSON validation helpers (removes about 11 copies)
- Files:
  - `isObject`/`isPlainObject`/`record`/`object`/`isRecord` copies: `heartbeat.ts:402`, `session-context.ts:147`, `session-interaction.ts:97` (exported), `conversation.ts:63`, `config.ts:206`, `dashboard-shortcuts.ts:71`, `theme-command.ts:69`, `tailscale-serve.ts:58`, `usage.ts` (`record`), `extension/fork-compact.ts:7`, `mcp/direct-client.ts:56` (also `tui/cockpit-onboarding.ts:61` outside this area).
  - Number guards: `finiteNumber` (session-context) is the same as heartbeat's inline `typeof x === "number" && Number.isFinite`; `nonnegativeFinite` (heartbeat) is the same as usage `number`; `nonnegativeInteger` (session-context) is close to heartbeat `nonnegativeInt` but has a different cap, so keep both.
  - Dead code: `positiveInt` in heartbeat.ts:394 (unused).
- Proposed simplification: export `isObject`, `finiteNumber` and `nonnegativeFinite` from one existing low-level module and import them everywhere. Candidates: `atomic-json.ts`, which already hosts `isErrno`, or keep the `isObject` export in `session-interaction.ts`. Do NOT merge the bounded-text helpers. They differ on purpose:
  - `actionText` strips terminal codes and rejects text over the cap;
  - `boundedText` collapses whitespace and rejects;
  - `boundedRawText` rejects CR/LF/NUL;
  - usage `text` truncates;
  - web `boundedText` adds an ellipsis.
- Estimate: src −40 to −50 (each copy is 3-4 lines, minus 1 added import line each); test 0.
- Risk: low; the logic is identical. Covered by the heartbeat, session-context, usage, config, theme-command and conversation tests.
- Cross-area: `tui/cockpit-onboarding.ts` (optional).

## 3. Heartbeat/context parsers: optional-field spread boilerplate
- Files:
  - `heartbeat.ts`: `parseHeartbeat` (l.40-83, about 25 lines of `...(x ? { x } : {})`), `workflowSnapshot`, `parseWorkflowLens`, `parseLensRun`, `parseRunTickets`.
  - `session-context.ts`: `parseAttention`, `parseWorktreeRepository`, `parseProgress`.
  - `parseWorkflowSteps` and `parseWorkflowMode` repeat the same id/short/optional-label trim validation.
- Proposed simplification: add a local `defined(obj)` that drops `undefined` keys. Every parser already returns `undefined` for invalid or empty values, so this is the same as the truthy spreads. `optionalStringField` then folds into it. Add one `idShortLabel(item)` helper for steps and modes.
- Estimate: src −30 to −40; test 0.
- Risk: medium. Each site must be checked for falsy-but-defined values (`0`, `""`, `false`). `currentStepComplete: false` and `cleared` are kept on purpose. `deepStrictEqual` in `test/heartbeat.test.ts` (486 lines) and `test/session-context.test.ts` will catch key drift.
- Cross-area: none.

## 4. Config boolean flags: 5 getters, 4 setters and 7 validator lines with the same shape
- Files: `src/core/config.ts`:
  - getters `effectiveDashboardAttentionBell`/`AttentionNotify`/`SiteLinks`/`FollowDefault`/`WebAutostart`, plus `effectiveWorktreeDefault`;
  - setters `setDashboardAttentionBell`/`WebAutostart`/`FollowDefault`, plus `setWorktreeDefault`;
  - `validateConfig` boolean lines (l.189-198).
- Proposed simplification: use one `BOOLEAN_KEYS` table to drive validation. The message is `Invalid ${section}.${key} in pi-agent-hub config`, which keeps the bytes identical. Add a generic `dashboardFlag(key)` / `setDashboardFlag(key, v)`.
- Estimate: src −30 to −35; test small edits.
- Risk: low. Covered by `test/config.test.ts`. Callers in `app/run-tui.ts` (l.397-421, 720-751) and `cli` change.
- Cross-area: app/cli callers.

## 5. Extension: two identical "latest custom entry" scans
- Files: `src/extension/index.ts` `workflowEntryData` (~l.553-565) and `sessionContextSnapshot` (~l.567-579). They are the same backward loop with a different `customType`.
- Proposed simplification: use one `latestCustomData(ctx, type)`, and have `sessionContextSnapshot` call `parseSessionContext(latestCustomData(...))`.
- Estimate: src −11; test 0.
- Risk: low. Covered by `test/extension*.test.ts`.

## Not worth it / verified non-issues
- `src/index.ts` is the package `main`/`types` barrel. It is public API, so keep it.
- About 30 exported interfaces are used only in their own file. Removing `export` saves no lines.
- Theme-command and name-command are similar publish/poll files but validate differently. Merging them saves about 15 lines; marginal.
- `usage.ts` repeats the token sum expression 6 times. A helper shortens lines but removes few.

Total estimated lines removable in this area: about 165-200 src lines (test roughly neutral).
