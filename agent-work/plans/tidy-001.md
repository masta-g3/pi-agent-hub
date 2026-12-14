**Feature:** tidy-001 → Test helpers
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-001`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Test helpers

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/tests.md`, items 1-5 and 7 (item 6, `scripts/web-check.mjs`, belongs to tidy-007). Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `test/helpers.ts` (new), `test/*.test.ts`
- **Reference:** `agent-work/tidy/scout/tests.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Order of cleanup matters where a test changes `PATH`/`TMUX` mid-test or needs `rm` after a shutdown handler in `finally`. Keep the `until` in `mcp-register-tools` local (it returns a string). Do item 7 only where a multi-line construction becomes shorter and clearer.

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

- [ ] One `test/helpers.ts` holds the shared session factory, `withEnv`/`withTempDir`, fake `tmux`/`pi` binaries, git repo setup, the render harness and the async primitives; the per-file copies are gone.
- [ ] A file that needs different defaults keeps a one-line wrapper with its exact current values; fake shell script bodies stay byte-identical.
- [ ] The test count is unchanged (2207) and no assertion is changed or removed.
- [ ] No file under `src/`, `web/` or `scripts/` changes.
- [ ] Net reduction in `test/` of at least 500 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
