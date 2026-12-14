**Feature:** tidy-006 → Sessions view
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-006`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# Sessions view

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/sessions-view.md`, all items. Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/tui/sessions-view.ts`, `src/tui/dashboard-commands.ts`, `src/tui/dialog.ts` (action types only)
- **Reference:** `agent-work/tidy/scout/sessions-view.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Selection restore in `normalizeListSelection` is the delicate part. Check that no ASCII-glyph layout relies on the framed `replaceFooter` branch before removing it. The catalog in `dashboard-commands.ts` stays the single source for keys, palette and Help.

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

- [ ] `runSyncAsyncAction` and the hand-written promise blocks are replaced by the existing `runAction`; the repeated notice reset exists once.
- [ ] One header selection field replaces the four `*Selected` fields; the `buildRenderModel` input shape is unchanged.
- [ ] Dialog input and render dispatch use one typed map; command-key lookups use one helper; the one-call `startXDialog` wrappers are inlined.
- [ ] One layout hit-map and one double-click check replace the per-field copies; footer and tier hits stay suppressed while a dialog or conversation is open.
- [ ] Dead code and compatibility leftovers named in the report are removed after `rg` proves them unused in production.
- [ ] Every key, mouse action, message and rendered frame is unchanged: `test/sessions-view.test.ts` and the other view tests pass with changes only where a test used a removed test-only fallback (listed in the plan).
- [ ] Net reduction in `src/` of at least 250 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
