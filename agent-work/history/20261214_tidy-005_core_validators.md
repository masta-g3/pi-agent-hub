**Feature:** tidy-005 → Core validators
**Branch:** `tidy-005` → `tidy-integration` (epic `tidy-000`)

# Core validators

Scope: scout report `agent-work/tidy/scout/core.md`. Behavior frozen per the epic rules.

## Result

- Tests: 2206 before and after; none removed. `test/heartbeat.test.ts` and `test/session-context.test.ts` unchanged.
- Lines: src 28970 → 28860 (−110), test 35623 (±0), web 7563, scripts 8387.
- `git diff --shortstat tidy-integration -- src test web scripts`: 21 files changed, 191 insertions(+), 301 deletions(-).

## Accepted

1. **Shared validators.** `isObject`, `finiteNumber` and `nonnegativeFinite` live in `src/core/atomic-json.ts`. They replace 10 local copies, the exported copy in `session-interaction.ts`, and inline finite-number checks. Removed the unused `positiveInt`.
2. **Extension latest-entry scan.** One `latestCustomData(ctx, type)` in `src/extension/index.ts`. `sessionContextSnapshot` keeps its own `try`, because in-memory entry data can make `parseSessionContext` throw.
3. **Config on/off table.** `DASHBOARD_FLAGS` drives validation with byte-identical text. `dashboardFlag(key)` / `setDashboardFlag(key, enabled)` replace 5 getters and 3 setters.
4. **Worktree finish/remove.** One `runInFinishOrder` loop and one `removeWorktreeAndBranch(worktree, evidence, "-d" | "-D")` step. Order, rollback, evidence and messages unchanged. Removed `branchMissing`, `requireWorktreeMetadata`, the test-only `createOwnedWorktree` and `finishOwnedWorktree`, and `FinishedWorktree`. `removeOwnedWorktreesWithEvidence` became `removeOwnedWorktrees`, returning `{ finished, evidence }`.
5. **Step/mode shape.** `parseWorkflowMode` reuses `parseWorkflowStep`. `parseWorkflowSteps` keeps a single loop, so sparse arrays and duplicate ids are still rejected.

## Skipped

- Drop-undefined helper for the parsers: sites differ on `0`, `""` and `false`, and it adds work on the heartbeat path.
- `tailscale-serve.ts` `record()`: returns the value for chained lookups; it is not a guard.
- `nonnegativeInt` vs `nonnegativeInteger`: different caps on purpose.
- Folding `CreatedWorktree` into `ManagedWorktree`: callers read the `worktree*` names; small gain.
- Bounded-text helpers: they differ on purpose.
- `name-command.ts` object check: accepts arrays; not the same check.

## Review and reflection

- code-critic pass 1 found two regressions, both fixed: sparse step arrays were accepted, and `parseSessionContext` could throw outside a `try`. Pass 2: LGTM.
- `AGENTS.md:42` now names the shared validators (parent-approved; docs-critic LGTM). No durable doc named a removed symbol.
