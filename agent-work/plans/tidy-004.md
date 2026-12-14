**Feature:** tidy-004 → Dialog primitives
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-004`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Dialog primitives

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/dialogs.md`, all items, plus `layout.md` item 3 (one shared frame, `pad`, `truncate`). Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/tui/dialog.ts`, `src/tui/*-dialog.ts`, `src/tui/*-dialogs.ts`, `src/tui/two-column-picker.ts`, `src/tui/repo-picker.ts`, `src/tui/form.ts`, `src/tui/new-form.ts`, `src/tui/usage-view.ts`, `src/tui/layout.ts` (dialog helpers only)
- **Reference:** `agent-work/tidy/scout/dialogs.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

`two-column-picker`'s `pad` uses `truncateToWidth(..., true)` and layout's `truncate` returns an empty string at width <= 1: share only what is truly identical. Keep sync/async ordering in each settle site (e.g. `retryLoad` sets the dialog before `load()`). In `sessions-view.ts` change only the lines this ticket's removals force; the rest belongs to tidy-006.

## Implementation Phases

### Phase 1: Baseline
- [ ] Merge the `tidy-integration` tip. Run `npm ci`, then `npm test`; record the test count and the line counts of `src/`, `test/`, `web/`, `scripts/`.
- [ ] Verify each candidate in the code; write the accepted list and the skipped list (with reasons) below.

### Phase 2: Refactor
- [ ] Apply the accepted candidates one at a time, lowest risk first. Run `npm run typecheck` and the covering tests after each; commit nothing yet.
- [ ] Remove code made obsolete. Re-read each changed function: it must be easier to read than before.

### Phase 3: Verify
- [ ] `npm run typecheck` and `npm test` pass; test count matches the baseline (or the listed removals).
- [ ] Record after line counts and `git diff --shortstat`.
- [ ] Check each acceptance criterion below.

## Candidates

Accepted:

Skipped:

## Acceptance Criteria

- [ ] The unused grouped action interfaces and fields in `SessionsViewActions` are removed.
- [ ] Async dialog actions use one pending-then-settle helper; list window and scroll clamp math exist once; box frame, `pad` and `truncate` exist once.
- [ ] Form dialogs open through one opener; `form.ts` helpers are generic so `new-form.ts` needs no wrappers or casts.
- [ ] Dialog output is byte-identical with color and with `NO_COLOR`, at narrow widths (1-2 cells) too; mouse hit rows are unchanged; all dialog, picker and form tests pass unchanged.
- [ ] Net reduction in `src/` of at least 200 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
