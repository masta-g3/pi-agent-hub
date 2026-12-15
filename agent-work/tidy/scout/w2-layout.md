# Wave 2 scout: layout system (layout.ts, render-model.ts, row-lead.ts, stepper.ts, run-view.ts)

**Answer: no candidate in this area reaches 100 net lines without changing bytes.** The best is about 50 lines (candidate 1). Below I give the reasons, then the candidates ranked, then what I checked and rejected.

## Why nothing reaches the bar (5 lines)
1. These are not one algorithm with different constants. The fleet module row, outcome row, one-line lifecycle row, subagent micro row, board card, selected-card identity, `titleStatusRow` and the pin/board workspace each fit **different parts in different orders**. Examples: the board ladder puts age before `workflow` and has `[hidden, running, workflow]` after `[hidden, compact]`; repo `hierarchy()` puts `...tail` before age; the module tail joins with `"  "`; the lifecycle tail joins with a bordered ` · `.
2. The ladders already share their mechanics (`[...].map(join).find(fits)`). Each one is now only its priority list, and that list *is* the spec. A table-driven "ladder engine" would only rename the lists, and it would need a flag for `withModel`, which uses a title-dependent guard that differs per surface.
3. stepper.ts, row-lead.ts and run-view.ts are already the shared deep modules: the web server (`src/web/inbox.ts`) and the TUI both call them. They are small (217/123/148 lines) and have no internal duplication beyond about 6 lines (`glyphOf`/`glyphTone` vs `runMark`/`gateTone`, already noted in wave 1).
4. render-model.ts was trimmed in tidy-002. What is left is projection logic whose ordering is contract-bound by AGENTS.md (tiers, archive cascade, board lanes).
5. Wave 1 rejected merging the workspace renderer (`actionWorkspaceBlocks` / `compactActionWorkspace` / `renderActionWorkspace`) with the fleet card (`selectedCard` / `detailFieldSections`). Re-reading confirms it: the card already reuses the workspace blocks only where the bytes match (subagent body, Details), so nothing more can merge.

## Candidates (ranked; all below the 100-line bar)

### 1. Row records instead of parallel index arrays (list window + workspace strip): about 45–60 net
- **Files and functions:** in `src/tui/layout.ts`:
  - `SessionListContent` (897-912), `renderSessionList` `pushLine`, the `noMatches` early return, `continuationPriorities.set` and `contextIndexes.set` (959-1158)
  - `ListWindow` + `pickRows` (1217-1237), `windowList` (1241-1324), `windowSelectedSpan` (1335-1355), `restoreRowTitles` (336-347)
  - `WorkspaceRendered` (1427-1431), the `block()` closure in `actionWorkspaceBlocks` (1478-1532), `compactActionWorkspace` (1619-1657), `renderPinnedDecisionStrip` (864-874), and the empty `{ lines: [] as string[], targets: [] as (string|undefined)[] }` literals in `renderSessions` (212-217, 252-254)
- **Evidence:** the list carries five aligned structures: `lines[]`, `targets[]`, `lineMeta[]`, `continuationPriorities: Map<index, n>` and `contextIndexes: Map<index, number[]>`. `pickRows` exists only to re-slice all three arrays in step: `pick((i) => list.lines[i] ?? "", (l) => l)`, `pick((i) => list.targets[i], () => undefined)`, `pick((i) => list.lineMeta[i], () => undefined)`. On the workspace side, `compactActionWorkspace` converts the parallel `{lines, targets}` into `{ line, target: undefined as string | undefined }` rows four times, then splits them back with `rows.map(({line}) => …)` and `rows.map(({target}) => …)`. About 10 sites build `{ lines: [], targets: [] }` pairs by hand.
- **Design:**
  ```ts
  interface ListRow { line: string; target?: SessionListTarget; meta?: SessionLineMeta; priority?: number; context?: number[] }
  interface SessionListContent { rows: ListRow[]; selectedIndex: number; selectedEndIndex: number; selectedOwnerId?: string; docked?: boolean; priorityIndexes?: number[]; spanScroll?: number }
  interface ListWindow { rows: ListRow[]; selectedIndex: number; selectedEndIndex: number; top: number }
  // pickRows: rows.map((r) => typeof r === "string" ? { line: r } : list.rows[r] ?? { line: "" })
  // a continuation test: list.rows[i]?.priority !== undefined  (was continuationPriorities.has(i))
  interface WorkspaceRow { line: string; target?: string }
  interface WorkspaceRendered { rows: WorkspaceRow[]; panelViewport?: PanelViewport }
  ```
  `renderSessions` still emits `SessionsLayout` with its parallel `rowTargets` / `workspaceRowTargets`, so sessions-view.ts does not change.
- **What stays different, and how:** nothing in the output. The list and workspace keep separate row types, because their target types differ, so no flag is needed. One subtlety: `continuationPriorities` is set only on module/board detail lines, never on gap, lesson or heading lines. `priority` must be set at exactly the same `pushLine` calls. `restoreRowTitles` reads the next row's `target`/`runLine`, which works unchanged on records. The `meta` default-from-owner logic in `pushLine` stays as it is.
- **Estimated net:** about 25–30 on the list side (pickRows, the noMatches return, pushLine, interfaces) and about 20–25 on the workspace side (compactActionWorkspace's conversions, empty literals, the block closure). Total about 45–60.
- **Risk:** medium-low. The risk is in `windowList`'s index arithmetic: the `for (index = ownerIndex + 1; list.continuationPriorities.has(index); …)` loops must become `rows[index]?.priority !== undefined`. **Proof:** the tidy-002 byte matrix (1408 cases: themes, widths 30–160, heights, fleet/board/pin/panel/filter), with every `SessionsLayout` field deep-equal; plus `npm test` (render-model, cockpit, phone-layout, pin, board tests).
- **Perf conflicts:** none. It touches no listed function. `pad`/`truncate` calls do not change, and the per-frame work is the same or lower (one array instead of three plus two Maps).

### 2. One ticket-mark helper for the run gauge and ticket table: about 8 net (below the bar; listed only because it is real)
- `runGauge` `cell` (2351-2355), `runCardLines` `mark`/`tone` (2444-2445) and `runGauge` `kinds` (2361-2367) each map a ticket to the same glyph and tone (done → text filled, queued → dim empty, failed/parked → error cross, stalled → warning triangle, else accent filled). A `ticketMark(ticket, styles)` serves the first two. `kinds` must keep its own fixed order, because `gaugeOrder` order is not kind order.

### 3. `footerLayout` reuses `keyItems()` for parsing: about 4 net
- `footerLayout` (121-157) re-implements `keyItems`'s `key label` split with an equivalent regex. Packing, dropping and hit rules differ (single row, notice, tappable filter), so only the parse can be shared.

## Considered and rejected (with the byte difference that blocks each)
- **One title-row fitter for module / outcome / lifecycle / subagent / card identity / `titleStatusRow`:** their right-side parts, separators (`"  "` vs bordered ` · `), minimum titles (8, 12, `min(18, title)` on narrow boards, `min(12, headline)` for age on the card), group placement (badge before the title vs `   group` after it vs a muted group on the metadata line) and `new`-badge rules all differ. A shared fitter needs per-surface flags.
- **`rowRightAdornment` board ladder vs `hierarchy()`:** different rung order (age/workflow, and the position of `[hidden, running, workflow]`). Folding them saves about 6 lines and hides the order.
- **`selectedCardIdentity` + `inboxMetadataLine`:** they share only the `branchName` expression (1 line). The branch text differs (` · merge · branch` vs marker + word + branch).
- **`renderHeaderSummary` / `renderTopSummary`:** the needs-you/health counts come from different sources (board parent rows vs `cockpitNavigation`) on purpose. About 6 lines.
- **`whereLine` stage marks vs `fitStepper` `glyphOf`:** done tones differ (`success` vs `text`).
- **`visibleTreeRows` vs `projectExpandedBoardRows`:** the same filter, but the owner trace runs over different row sets (all rows vs projected active rows). About 8 lines. It also sits next to the perf-owned `dashboardProjection` path, so leave it.
- **`memoRow` and per-rung `renderSessionList` reruns:** per-frame cost, which is the perf agent's area.

**Total realistic lines removable in this area: about 55–70 net (candidates 1–3), not enough to clear the 100-line bar for any single item.**
