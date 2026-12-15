# Layout-area tidy scout (read-only)

Area: src/tui/layout.ts, render-model.ts, theme.ts, usage-view.ts, glyphs.ts, model-badge.ts, age.ts, src/core/row-lead.ts, stepper.ts, run-view.ts.

## 1. Remove the write-only parts of the render model
- **Files and functions:** `src/tui/render-model.ts`:
  - `StatusCounts` (122-128), plus `statusCounts` on `RenderGroup`, `RenderSection` and `RenderSummary`.
  - `RenderSummary.total` and `visibleTotal` (165-171).
  - `CockpitNavigationEntry.label` (173-178) and `COCKPIT_TIER_LABELS` (576-583).
  - `RenderModel.compactFooter`, and `RenderWorkspace.descendants` (215-222, built at 765-769).
  - `RenderSession` fields `cwd`, `additionalCwds`, `workspaceCwd`, `bucketChangedAt`, `archiveRetentionIn`, `lastActivityAt`, `sessionFile`, `enabledMcpServers`, `resultSummary`, `worktreePath`, `worktreeBaseBranch`, `worktreeOwnedByHub` and `worktreeCount` (34-121), and their assignments in `toRenderSession` (1134-1217), including the `sessionWorktrees` call and the retention math in `archiveTimingFor`.
  - `emptyStatusCounts` and `countRenderSessions` (1292-1300).
  - `attentionCount` on fleet and repo groups (1033, 1062). Only board groups read it (layout.ts:1123).
  - Dead exports `retainSelectionAfterRefresh` (964-980, which also uses the `orderedSessions` import) and `boardLaneRows` (839-850). Only tests call them.
- **Evidence:** I ran `rg` over src/, web/ and scripts/. No reader exists outside render-model.ts. The only readers are in test/render-model.test.ts, test/cockpit.test.ts and test/unopened-sessions.test.ts. `explain-session.ts` and `status-evidence.ts` read only `id`, `title`, `cockpitTier`, `cockpitPlacement`, `displayStatus` and `statusEvidence`. `section.title` for a cockpit tier is always overridden by `COCKPIT_ROW_LABELS` (layout.ts:1079).
- **Proposed change:** Delete the fields, their computations and the dead exports. Set cockpit `section.title` from `COCKPIT_ROW_LABELS` once (move that map into render-model). This lets the override at layout.ts:1079 go. Replace `needsAttention` with `Boolean(session.attention)` in the board-only `countAttentionSessions`, or keep it. Tests that use `boardLaneRows` can assert through `buildRenderModel`, as the next assertion in the same test already does (test:959-963).
- **Estimated net lines removed:** src about 95–110. Tests about 20–25: drop the statusCounts, visibleTotal and archiveRetentionIn asserts and the retainSelection test, and rewrite the "NEEDS YOU" title assert.
- **Risk:** Low. No rendered byte changes. Covered by render-model, cockpit, unopened-sessions, status-evidence and explain-session tests.
- **Cross-area:** test/ files. `src/web/inbox.ts` uses `RuntimeSession`, not `RenderSession`, so the web is unaffected.

## 2. Use Pi's resource loader for the managed-session theme
- **Files and functions:** `src/tui/theme.ts` `loadSessionsTheme`, `loadNamedTheme`, `loadThemeScopes`, `readSettings`, `themeCandidates`, `resolveSettingsPath`, `candidateFromPath`, `packageThemeCandidates`, `packageManifestThemeEntries`, `packageRootFromSpec`, `gitParts`, `normalizedGitParts`, `readCandidateTheme`, `isPlainPath` and `hasGlob` (225-230, 399-580). The `PiSettings`, `ThemeScope`, `ThemeCandidate` and `GitParts` types go with them.
- **What is duplicated:** `loadGlobalThemeCatalog` (138-170) already resolves themes through Pi's `DefaultResourceLoader` and `SettingsManager`. The block above is a hand-written copy of Pi's settings, package and git-path theme resolution. It serves only `loadActiveTheme` and `loadManagedSessionTheme` (tmux chrome for managed sessions).
- **Proposed change:** Build a project-scoped loader (`cwd` = the session cwd, `projectTrusted: true`). Pick the theme named by `settings.getThemeSetting()` from `loader.getThemes()` and convert it with the existing `sessionsThemeFromRuntime`.
- **Estimated net lines removed:** src about 150–170; tests about 0 to −20 (fixtures may need adjusting).
- **Risk:** High.
  1. Precedence and git-path semantics must match Pi exactly. test/theme.test.ts:42-222 covers about 12 cases.
  2. `piPackage()` is a deliberately lazy cold-start cost (theme.ts:130). Adding it to `session-lifecycle` and `session-commands` puts it on CLI paths. This conflicts with the performance work; coordinate first.
- **Cross-area:** src/app/session-lifecycle.ts, src/app/session-commands.ts, src/app/run-tui.ts.

## 3. Share one dialog frame, `pad` and `truncate`
- **Files and functions:**
  - Five copies of box drawing: layout.ts `frame` (3061-3066), two-column-picker.ts `frame` (203-208), repo-picker.ts (145-148, inline), sessions-view.ts help (3179-3181) and usage-view.ts:210 (inline).
  - Private `pad`/`truncate` copies: repo-picker.ts:200-208, command-palette-dialog.ts:331 (it already imports `truncate` from layout), two-column-picker.ts:309 and usage-view.ts:11-13.
  - Local `createStyles` subsets in two-column-picker.ts:268 and repo-picker.ts:192 that only wrap `styleToken`.
- **Proposed change:** Export `frame(width, body, border)`, `pad` and `twoColumn` from one place (layout.ts, or form.ts / dialog.ts if dialog primitives move there), and delete the copies.
- **Estimated net lines removed:** src about 35–45; tests 0.
- **Risk:** Low to medium. two-column-picker's `pad` uses `truncateToWidth(..., true)`, and layout's `truncate` returns "" at width ≤ 1. Check output at width 1–2. Covered by repo-picker, two-column-picker, usage-view, dialog-polish and command-palette tests.
- **Cross-area:** the dialogs/pickers owner and sessions-view.

## 4. Remove duplicated layout-result assembly in `renderSessions`
- **Files and functions:** layout.ts `renderSessions`:
  - The `emptyLayout` object (147-158).
  - `renderWorkspaceScreen`'s hand-built `SessionsLayout` (546-565).
  - The usage and web header hits, written three times (172-173, 183-184, 318-319).
  - The announcement-target loop, written twice (182, 298).
  - `footerLayout` called twice for the same footer (176/295 vs 329). `footerLines` (87) is a one-line wrapper.
- **Proposed change:** Reuse `emptyLayout` in `renderWorkspaceScreen`. Add one `headerHits(summary, lines)` spread. Compute the footer layout once and use both `.line` and `.items`. Inline `footerLines` and `detailFieldLines` (2596), which are one-line pass-throughs.
- **Estimated net lines removed:** src about 25–30; tests 0.
- **Risk:** Low. Pure assembly; covered by the hit-map asserts in render-model, cockpit, phone-layout and usage-header tests.

## Considered and rejected
- **Merging the board/pin workspace renderer with the fleet card renderer:** the workspace path is `actionWorkspaceBlocks`, `compactActionWorkspace` and `renderActionWorkspace`; the card path is `selectedCard`, `detailFieldSections` and `cardKeyRows`. They produce different bytes, so merging them changes output.
- **The many `[...].map(join).find(fits)` fitting ladders** (`rowRightAdornment`, `fleetOneLineTail`, `renderTopSummary`, `whereLine`): each has a distinct order. A shared helper saves under 15 lines.
- **row-lead.ts, stepper.ts, run-view.ts, glyphs.ts, model-badge.ts and age.ts:** already minimal and shared with the web. stepper.ts repeats the gate glyph and tone mapping once (`glyphOf`/`glyphTone` vs `runMark`/`gateTone`), about 6 lines.
- **usage-view.ts:** dense but self-contained. Only its helper copies are covered in #3.

**Total estimated lines removable in this area:** about 155–185 net at low risk (#1, #3, #4), or about 310–350 if the high-risk theme-loader change (#2) is approved.
