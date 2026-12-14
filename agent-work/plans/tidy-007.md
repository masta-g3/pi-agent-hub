**Feature:** tidy-007 → Web tidy
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-007`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Web tidy

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/web.md`, all items, plus `tests.md` item 6 (`scripts/web-check.mjs`). Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/web/server.ts`, `src/web/inbox.ts`, `web/app.js`, `scripts/web-check.mjs`
- **Reference:** `agent-work/tidy/scout/web.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

`web/app.js` and `scripts/web-check.mjs` have another agent's uncommitted edits on `main`: keep edits local and small per hunk to limit merge conflicts, and do not reorder functions. Screenshot loops run only with `SHOTS`; compare file names in one `SHOTS` run before and after if you change them. Skip the CSS and time-formatter merges the report rejects.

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

- [ ] Server routes share one Pi-id guard, one cursor/paging helper and one action lookup; every status code, body, message and check order is unchanged.
- [ ] `inbox.ts` has one `optional` helper and one child-name helper.
- [ ] `web/app.js` builds repeated keys, glyphs, state segments and write bodies through shared helpers with identical DOM, classes and attributes.
- [ ] `scripts/web-check.mjs` opens pages through one helper; the number of checks and the runner's message format are unchanged.
- [ ] `npm test` and `npm run test:web` pass. Run `npm run test:web` on the untouched base first and record the result; an existing failure is reported, not fixed.
- [ ] Net reduction of at least 150 lines across `src/web`, `web/` and `scripts/`; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
