**Feature:** tidy-003 → App plumbing
**Session:** 01a27574-7e3d-7767-9cbd-35f08b9e71f1
**Worktree:** set by the parent at launch (branch `tidy-003`)
**Start branch:** `tidy-integration`
**PR target:** `tidy-integration` (the epic PR targets `main`)

# App plumbing

Epic doc: `agent-work/plans/tidy-000.md`. Read it first; its rules and acceptance criteria apply here.

## Scope

Scout report: `agent-work/tidy/scout/app.md`, all items; the pass-through safety modules in item 6 stay (epic rule). Each candidate there names files, functions, evidence, a proposed simplification and its risk. Verify each in the code before acting. Take a candidate only when the result is simpler and behavior is identical; otherwise list it under Skipped with the reason.

## Context Files

- **Core:** `src/app/side-pane-lifecycle.ts`, `src/app/side-pane.ts`, `src/core/tmux.ts`, `src/app/session-lifecycle.ts`, `src/app/controller.ts`, `src/app/run-tui.ts`, `src/app/refresh-loop.ts`, `src/web/run-web.ts`
- **Reference:** `agent-work/tidy/scout/app.md`, `docs/STRUCTURE.md`, `AGENTS.md`

## Reuse

Reuse existing helpers first; the report names them. A new helper needs two or more call sites and a one-line reason here once added.

## Notes

Each poll loop differs in immediate run, error handling and stop-await; a shared loop must keep each exactly, or leave that loop alone. `guardedMutate` must keep 'return latest, then throw' (no write). `src/core/worktree.ts` belongs to tidy-005; touch only its imports.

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

- [ ] Side-pane lifecycle methods share one intent opening and one focus ending; the duplicated focus, capacity and kill-pane code is merged.
- [ ] The two tmux return-binding mechanisms share their release and inspect steps; one `errorMessage` and one process-alive check exist in the codebase.
- [ ] Worktree finish and discard share one closeout flow; heartbeat/name file removal exists once.
- [ ] The poll loops and the registry mutator wiring exist once and serve the TUI and the web.
- [ ] Lifecycle order is unchanged: stopped checks, reveal/acknowledge/touch order, Git preflight before tmux stop, additional repos before primary, `expected` check last, unbind-then-source order, and every error text.
- [ ] Net reduction in `src/` of at least 200 lines; report the number.
- [ ] The epic acceptance criteria hold.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` / `AGENTS.md` entries that name a moved or removed file, function or helper.
