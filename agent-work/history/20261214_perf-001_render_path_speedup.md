**Feature:** perf-001 → Render path
**Epic doc:** agent-work/plans/perf-000.md
**Evidence:** `agent-work/tickets/perf-assessment/tui-render.md` (findings 1–4, 6, 7), `tmux-extension.md` finding 2; numbers in `agent-work/tickets/perf-001/validation.md`.

# perf-001: halve frame cost, drop redundant redraws, unblock the selected card

## Shipped

- **`pad()`/`truncate()` fast path** (`src/tui/layout.ts`): `fittingWidth()` returns fitting text as is instead of running pi-tui's `truncateToWidth` scan. pi-tui truncates the runs between escape codes and tabs apart, so styled or tabbed text takes the fast path only when every character is in the `CLUSTER_SAFE` allowlist of non-joining ranges. Unit test `test/layout-pad.test.ts` compares with the old formula, including grapheme clusters split by escape codes.
- **Unfiltered projection slot** (`src/tui/sessions-view.ts`): `commandSessions()` uses `unfilteredProjection()`, a second cache slot keyed by `projectionViewKey()` (the main key minus the filter) and `snapshot.sessions` identity. The command input and the `visible`-then-`allRows` order are unchanged.
- **`NO_COLOR` read once per `createStyles`**: the style helpers in `theme.ts` take an optional `plain` argument that defaults to the live read.
- **Render only on change after a bridge poll**: `refreshInteraction()` compares `interactionView()` (target, state by value, error, transcript fields, inline question and its availability, card panel, message) before the poll, right after the state is published, and at the end.
- **Hung bridge does not delay the next selection** (`src/tui/conversation.ts`): `SelectedInteractionObserver` allows one request per target generation. `poll()` returns `false` when the target changed while it waited and passes `current()` to the page reader. The view stops on `false`, so a late reply after A→B→A never reconciles the question, accepts a page, or renders.
- `docs/STRUCTURE.md`: commands use a separate unfiltered projection; new shared view-state inputs belong in `projectionViewKey()`.

## Results (copied real fleet of 65 rows, plus a synthetic 200-row fleet)

- 588 golden frames (color and `NO_COLOR`, 7 sizes, 21 states) byte-identical.
- Render at 200 columns: real 2.1–2.5 → 0.92–0.98 ms; 200 rows 5.4–5.8 → 2.0 ms.
- Renders per idle tick and per `j` key: 2 → 1.
- Next card loads after leaving a hung session: 5002 → 1.3 ms.
- `npm run typecheck` and `npm test` (2214 tests) pass.

## Decisions

- Mouse-release item skipped: removing its no-op render needs pi-tui `addInputListener`, which Hub does not use (approved).
- Reusing `dashboardProjection()` for the unfiltered slot was rejected: the command input leaves out `filterDisclosure` and `selectedRepo` and must stay exact.
- Review fixed two code-critic findings: the fast path changed bytes when escape codes split a grapheme cluster (now an allowlist, fuzzed with 0 mismatches), and a poll whose page read restored the same error requested no render.
- Reflection: pi-tui's `visibleWidth`/`truncateToWidth` disagreement is upstream behavior (no action), and the one-request-per-target rule lives in the class comment.
