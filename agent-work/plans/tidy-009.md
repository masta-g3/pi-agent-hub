**Feature:** tidy-009 → Guards and rows
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-009`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Guards and rows

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules, Decisions and acceptance criteria apply here.

## Scope

Second-wave scout report: `agent-work/tidy/scout/w2-view.md and w2-layout.md`, `w2-view.md` items 1, 2 and 4; `w2-layout.md` items 1, 2 and 3. Verify each candidate in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/tui/dashboard-commands.ts`, `src/tui/sessions-view.ts` (action-name readers and the three per-session fields only), `src/web/commands.ts` (`actionName`), `src/tui/layout.ts` (session list and workspace row assembly), `src/core/run-view.ts`
- **Reference:** the scout report, `agent-work/history/20261214_tidy-00*.md` (what earlier tickets did and reverted, with reasons), `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first (`test/helpers.ts`, `layout.ts` exports). A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Guards that become `const` values must be defined above `actionSpecs`, which is built at module load. Do not add work per frame: the row array must not add passes or allocations beyond what the parallel arrays did. Leave the performance agent's functions alone (`commandSessions`, `dashboardProjection`, `refreshInteraction`, `pad`, `truncate`). The `windowList` loops that walk continuation rows by index are the delicate part.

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

- [ ] Each command availability guard is an ordered list of small checks; every refusal message and its precedence is unchanged for every command and session state.
- [ ] A command carries its action name; no code re-parses it from the command ID, and command IDs are unchanged.
- [ ] The session list and the workspace each build one row array instead of parallel `lines`/`targets`/meta arrays; the layout result `sessions-view.ts` reads is unchanged.
- [ ] Rendered frames and hit maps are byte-identical (compare old and new builds over a wide case matrix, as tidy-002 did with 1408 cases), and enabled/reason values match for every command across a matrix of session states.
- [ ] Net reduction in `src/`; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
