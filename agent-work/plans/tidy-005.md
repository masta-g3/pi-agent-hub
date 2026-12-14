**Feature:** tidy-005 → Core validators
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-005`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Core validators

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/core.md`, all items. Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/core/worktree.ts`, `src/core/atomic-json.ts`, `src/core/heartbeat.ts`, `src/core/session-context.ts`, `src/core/config.ts`, the other `src/core` parsers, `src/extension/index.ts`, `src/mcp/direct-client.ts`
- **Reference:** `agent-work/tidy/scout/core.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

A drop-undefined helper must keep meaningful false-like values such as `currentStepComplete: false`, `0` and empty strings exactly as today; check each site. Keep the bounded-text helpers separate (they differ on purpose). `extension/index.ts` runs inside Pi: keep it small and fault safe.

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

- [ ] One exported plain-object check and one set of number checks replace the per-file copies; unused helpers are removed.
- [ ] Worktree finish and remove share one ordered loop and one remove-plus-branch-delete step; `-d` for finish and `-D` for remove, and every message, stay the same.
- [ ] Config on/off settings are driven by one table with byte-identical error text.
- [ ] Heartbeat and context parsing accept and reject exactly the same input: `test/heartbeat.test.ts` and `test/session-context.test.ts` pass unchanged.
- [ ] Net reduction in `src/` of at least 120 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
