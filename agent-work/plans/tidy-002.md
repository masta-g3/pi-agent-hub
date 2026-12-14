**Feature:** tidy-002 → Render model trim
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-002`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Render model trim

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/layout.md`, items 1 and 4 (item 2 is excluded by the epic; item 3 belongs to tidy-004). Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/tui/render-model.ts`, `src/tui/layout.ts`, tests that assert on removed fields
- **Reference:** `agent-work/tidy/scout/layout.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Before deleting a field check `src/app/explain-session.ts`, `src/tui/status-evidence.ts`, `src/web/*` and `scripts/`. Removing a computation must not remove a side effect or a thrown error.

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

- [ ] Render-model fields, types and exports that nothing in `src/`, `web/` or `scripts/` reads are removed with their computations (verify each with `rg` first).
- [ ] `renderSessions` builds its layout result, header hits and footer layout once instead of in repeated copies.
- [ ] Rendered output is byte-identical: all render, cockpit, phone-layout, usage-header and hit-map tests pass unchanged.
- [ ] A test changes only where it asserts on a removed field or export; each such change is listed in the plan.
- [ ] Net reduction in `src/` of at least 100 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
