**Feature:** perf-001 → Render path
**Session:** 01a27572-50e7-7064-86b5-6925e4818d43
**Worktree:** set by the orchestrator per ticket (branch `perf-001`, based on `perf-integration`)
**Start branch:** perf-integration
**PR target:** perf-integration (integration PR targets `main`)
**Epic doc:** agent-work/plans/perf-000.md (read it first; its limits bind this plan)

# perf-001: halve frame cost, drop redundant redraws, unblock the selected card

Evidence: `agent-work/tickets/perf-assessment/tui-render.md` (findings 1–4, 6, 7) and `tmux-extension.md` finding 2.

## Approach

1. **`pad()` fast path** (`src/tui/layout.ts` `pad`, optionally `truncate`): measure `visibleWidth` first; truncate only when the value is too wide. Measured 1.07 ms of a 3 ms frame.
2. **Cached unfiltered projection** (`src/tui/sessions-view.ts` `commandSessions()`): stop calling `buildDashboardProjection` directly on every render and keypress. Reuse `dashboardProjection()` with a second cache slot for the unfiltered projection (same key minus the filter) so filtered and unfiltered calls do not evict each other. Projection inputs must stay exactly the same.
3. **Render only on change after a bridge poll** (`sessions-view.ts` `refreshInteraction`): request a render only when the poll ran and the observed state, error, or target changed (reference comparison before/after). Removes the second render per tick and per selection key.
4. **Hung bridge does not delay the next selection** (`src/tui/conversation.ts` `SelectedInteractionObserver`): scope `inFlight` to the target generation so `poll()` for a new target starts at once. The late reply is already dropped by the generation check. Do not change `INTERACTION_TIMEOUT_MS`.
5. **Small**: read `NO_COLOR` once per styles creation instead of 466 times per frame (keep tests that toggle the env working: resolve it where styles are created, not at module load); skip the view work for a mouse release that parses to nothing only if this is possible inside Hub without changing pi-tui usage, else skip this item.

## Plan review amendments (binding; they override the Approach where they differ)

- Item 2: do not pass `undefined`/the active filter to the existing cache. Add an explicit unfiltered slot. Keep the current command input and the `visible`-then-`allRows` order exactly. Key the slot on the same inputs as the main slot (including `snapshot.sessions`, so live metadata invalidates it) minus the filter.
- Item 3: every bridge read decodes a new state object, so compare the decoded state **by value**, and include transcript and inline-question changes in the render decision. Test with two separately decoded identical replies (no render) and with a differing reply (render).
- Item 4: once requests can overlap, an old request for A can finish during A→B→A and pass the view's same-target check. Guard transcript acceptance, question reconciliation and in-flight cleanup with the **request generation**, in both `src/tui/conversation.ts` and the caller in `sessions-view.ts`. Test A→B→A with A's old page arriving last.

## Reuse

- `dashboardProjection()` cache in `sessions-view.ts`; `visibleWidth`/`truncateToWidth` from pi-tui; the existing generation guard in `conversation.ts`.
- No new abstractions.

## Context Files

- Core: `src/tui/layout.ts`, `src/tui/sessions-view.ts`, `src/tui/conversation.ts`, `src/tui/theme.ts`
- Reference: `src/tui/render-model.ts`, `test/sessions-view.test.ts`, `test/conversation-panel.test.ts`, `test/plain-terminal.test.ts`

## Implementation Phases

### Phase 1: Baseline
- [ ] Write a throwaway benchmark (temp dir, copied state + synthetic 200-row fleet) that records ms per `view.render(W)` at 80, 200, 300 columns, renders per tick and per `j` key, and dumps a golden set of frames (several sizes, navigation, filter active, palette open, board, `NO_COLOR`) from the unmodified build. Save numbers in `agent-work/tickets/perf-001/validation.md`.

### Phase 2: Frame cost
- [ ] `pad()` fast path; add a unit test that pad output equals the old implementation for styled, wide (CJK/emoji), over-wide and exact-width inputs.
- [ ] Cached unfiltered projection slot; test that an active filter plus command lookup causes zero projection rebuilds per keypress and that commands still see the unfiltered fleet.
- [ ] `NO_COLOR` read once per styles creation.
- [ ] Verify: golden frames byte-identical; record new ms per frame.

### Phase 3: Redraws
- [ ] Failing test first: an unchanged tick produces one render request, not two; a selection key produces one extra render only when the polled state differs.
- [ ] Failing test first: with target A's request hung, `setTarget(B)` + `poll()` issues B's request immediately and A's late reply is ignored.
- [ ] Implement items 3 and 4; mouse-release item if clean.
- [ ] Verify: `npm test` passes; record renders per tick/key and the B-load delay (was 5002 ms).

## Acceptance Criteria

- [ ] Golden frames from Phase 1 are byte-identical after all changes (all captured sizes and modes).
- [ ] Median `view.render` time on the copied real fleet drops by at least 35% at 200 columns (target: ~3.0 → ~1.6 ms); 200-row synthetic also improves.
- [ ] An idle refresh tick with unchanged data triggers one render, not two.
- [ ] Moving the selection off a session whose bridge is hung loads the next session's card state without waiting for the 5 s timeout.
- [ ] `npm test` passes; `npm run typecheck` passes.

## Reflection Candidates

- `docs/STRUCTURE.md` render-model paragraph: note the unfiltered projection slot if the cache contract wording needs it.

## Discovered Work
