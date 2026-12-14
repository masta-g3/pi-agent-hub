**Feature:** tidy-008 → Test harnesses
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-008`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Test harnesses

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules, Decisions and acceptance criteria apply here.

## Scope

Second-wave scout report: `agent-work/tidy/scout/w2-tests.md`, items 1, 2, 4 and 5 (item 3, `scripts/web-check.mjs`, was done by tidy-007). Verify each candidate in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `test/extension.test.ts`, `test/sessions-view.test.ts`, `test/tmux.test.ts`, `test/controller.test.ts`, `test/side-pane-lifecycle.test.ts`, `test/helpers.ts` (only for a helper two or more files use)
- **Reference:** the scout report, `agent-work/history/20261214_tidy-00*.md` (what earlier tickets did and reverted, with reasons), `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first (`test/helpers.ts`, `layout.ts` exports). A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Leave the five extension tests the report names as they are. Do not turn tests into table-driven loops: the scout showed their assertions differ. tidy-006 is editing `src/tui/sessions-view.ts` and may touch a few lines of `test/sessions-view.test.ts` on its own branch: keep edits in that file local to each test's setup lines.

## Implementation Phases

### Phase 1: Baseline
- [ ] Merge the `tidy-integration` tip. Run `npm ci`, then `npm test`; record the test count and the line counts of `src/`, `test/`, `web/`, `scripts/`.
- [ ] Verify each candidate in the code; write the accepted list and the skipped list (with reasons) below.

### Phase 2: Refactor
- [ ] Apply the accepted candidates one at a time, lowest risk first. Run `npm run typecheck` and the covering tests after each.
- [ ] Remove code made obsolete. Re-read each changed function: it must be easier to read than before.

### Phase 3: Verify
- [ ] `npm run typecheck` and `npm test` pass; test count matches the baseline.
- [ ] Record after line counts and `git diff --shortstat`.
- [ ] Check each acceptance criterion below.

## Candidates

Accepted:

Skipped:

## Acceptance Criteria

- [ ] `extension.test.ts` builds its repeated setup and cleanup through one file-local harness; each test keeps its own registration order, mocked timers, shutdown arguments and cleanup order.
- [ ] `sessions-view.test.ts` restores `TMUX` and builds the new-session form view through one helper each; `tmux.test.ts`, `controller.test.ts` and `side-pane-lifecycle.test.ts` lose their repeated arrange lines.
- [ ] The test count and every test name are unchanged, and no assertion is changed or removed.
- [ ] No file under `src/`, `web/` or `scripts/` changes.
- [ ] Net reduction in `test/`; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
