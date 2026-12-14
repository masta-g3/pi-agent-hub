**Feature:** tidy-002 → Render model trim
**Branch:** `tidy-002` → `tidy-integration` (epic `tidy-000`; scout report `agent-work/tidy/scout/layout.md`, items 1 and 4)

# Render model trim

Behavior-frozen refactor of `src/tui/render-model.ts` and `src/tui/layout.ts`.

## Done

- **Layout result assembly:** `emptyLayout` is module-level and reused by `renderWorkspaceScreen`. `headerHits(summary, lines)` builds the usage, web and tier-chip hits for the empty, no-board and main paths. `renderSessions` and `renderWorkspaceScreen` call `footerLayout` once and use both `.line` and `.items`. The pass-throughs `footerLines` and `detailFieldLines` are gone (callers use `detailFieldSections().lines`).
- **Write-only render-model data removed:** `StatusCounts` and every `statusCounts`; `RenderSummary.total`/`visibleTotal`; `CockpitNavigationEntry.label`; `RenderModel.compactFooter`; `RenderWorkspace.descendants`; the `RenderSession` fields `cwd`, `additionalCwds`, `workspaceCwd`, `bucketChangedAt`, `archiveRetentionIn`, `lastActivityAt`, `sessionFile`, `enabledMcpServers`, `resultSummary`, `worktreePath`, `worktreeBaseBranch`, `worktreeOwnedByHub`, `worktreeCount`, `needsAttention`; their computations and count helpers; the dead exports `retainSelectionAfterRefresh` and `boardLaneRows`; the unused parameters `toRenderSession(board)` and `repoSectionsForSessions(allSessions)`. `RenderGroup.attentionCount` is optional and set only on board groups.
- **Tier labels:** `COCKPIT_ROW_LABELS` moved to `render-model.ts` and replaced `COCKPIT_TIER_LABELS`; cockpit `section.title` is the shown label, so `renderSessionList` no longer overrides it.
- **Docs:** `docs/STRUCTURE.md` now names `detailFieldSections()`.

Skipped: `compactActionWorkspace`'s unused `workspace` parameter (workspace renderer, out of scope).

## Decisions

- 2026-12-14 (parent, for the user): the epic's "keep `src/index.ts` exports" rule means do not prune `index.ts` itself; internal render-model symbols that reach the package only through `export *` and have no production reader may go.

## Tests

Changed only where they asserted on removed fields or exports: `test/render-model.test.ts` (removed the `retainSelectionAfterRefresh` test and the `boardLaneRows`, `archiveRetentionIn`, `statusCounts`, `summary.total`/`visibleTotal` asserts; `needsAttention` → `attention`; coaching titles now read `FOR YOU`, `HEALTH`, `NEW`, `WORKING`, `RESTING`), `test/cockpit.test.ts` and `test/unopened-sessions.test.ts` (`needsAttention` → `attention`).

## Verification

- `npm run typecheck` and `npm test` pass: 2206 (baseline 2207 minus the one dead-export test).
- Byte identity: a temporary 1408-case render matrix (themes, widths 30–160, heights, all fleet/board/pin/panel/filter variants) compared base and head; every `SessionsLayout` field was deep-equal.
- code-critic: no findings.
- Lines: src 29190 → 29050 (−140), test 36348 → 36325 (−23); web and scripts unchanged.

## Notes

- A one-time `forkManagedSession … compact failure` test flake ("Rules reset receipt missing") did not recur; unrelated to this ticket.
