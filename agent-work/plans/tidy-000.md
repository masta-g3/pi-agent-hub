# Tidy epic

Goal: make the code cleaner, smaller and free of duplication, with every feature exactly as it is. The user asked for big-impact refactors, not marginal ones, and is away for the day; the parent orchestrator stands in.

Inputs: `agent-work/tidy/scout/*.md` (one read-only scout report per area, from commit `c0d4396`). Line numbers there may have moved; re-locate before editing. A report is a list of candidates, not a contract: verify each claim in the code, and skip a candidate when it does not hold or would not make the code simpler.

## Rules for every ticket

- **Behavior is frozen.** No change to rendered bytes, key bindings, messages and error texts, HTTP status codes and bodies, persisted file formats, CLI output, tmux commands and their order, or the order of side effects. If a simplification needs a behavior change, however small, do not make it; note it under `Discovered Work`.
- **Clean, not clever.** The result must read more easily than what it replaces. No code golf, dense one-liners, type tricks, or helpers with flag parameters that hide two behaviors. A helper needs two or more real call sites and must remove more lines than it adds. Prefer deleting code and reusing an existing helper over adding one. Use direct names.
- **Tests keep their strength.** Do not weaken, delete or loosen an assertion to make a refactor pass. A test may change only when it asserts on something the ticket removes as dead (an unused field or export), or when its setup moves to a shared helper. Do not add tests that only mirror the refactor.
- **No new dependency. No change to `pi-tmux-subagents`, the registry lock name, or any cross-package contract** in `AGENTS.md` and `docs/STRUCTURE.md`.
- **Kept on purpose:** `src/app/delete-session.ts`, `src/app/worktree-session.ts` and the re-exports in `session-commands.ts` (documented safety entry modules); `src/index.ts` exports (public API); the hand-written theme lookup in `src/tui/theme.ts` (replacing it loads Pi's package on cold paths).
- **Performance is another workstream** (`perf-integration`). Do not make performance changes. Do not make a hot path slower: no extra work per frame, per tick, or per request.
- Update `docs/STRUCTURE.md` or `AGENTS.md` only where a file, function or contract they name is moved or removed (in the reflect phase).

## Acceptance criteria (every ticket)

- `npm run typecheck` and `npm test` pass in the ticket worktree, with no fewer tests than before except tests removed with dead code, each listed in the plan.
- The ticket's own acceptance criteria pass.
- `git diff --shortstat` against the integration branch shows a net line reduction in the ticket's area; the plan records before/after line counts for `src/`, `test/`, `web/`, `scripts/`.
- Each skipped candidate is listed in the plan with the reason.

## Test seams

- Each worktree needs `npm ci` once. `npm test` builds that worktree's own `dist`; it does not touch the installed Hub. Do not run `npm test`, `npm run test:web` and `npm run package:check` at once in one checkout.
- Tests isolate state through `test/setup-env.ts`. Any hand-run script must set a temp `PI_AGENT_HUB_DIR` (and `TMUX_TMPDIR` if it starts tmux).
- Baseline on `c0d4396`: 2207 tests pass.
- Web tickets also run `npm run test:web` (real page in Chrome).

## Tickets

| Ticket | Title | Scout report | Blocked by |
|---|---|---|---|
| `tidy-001` | Test helpers | `tests.md` (items 1-5, 7) | – |
| `tidy-002` | Render model trim | `layout.md` (items 1, 4) | – |
| `tidy-003` | App plumbing | `app.md` | – |
| `tidy-004` | Dialog primitives | `dialogs.md`, `layout.md` item 3 | 002 |
| `tidy-005` | Core validators | `core.md` | 003 |
| `tidy-006` | Sessions view | `sessions-view.md` | 002, 004 |
| `tidy-007` | Web tidy | `web.md`, `tests.md` item 6 | 001, 003 |
| `tidy-008` | Test harnesses | `w2-tests.md` | – |
| `tidy-009` | Guards and rows | `w2-view.md`, `w2-layout.md` | 006 |

"Blocked by" means those tickets are merged into `tidy-integration` first (they edit the same files). At most three children run at once.

## Decisions

- 2026-12-14 (user): scope is `pi-agent-hub`; `rules` only where it interacts. Work lands on `tidy-integration` with one draft PR to `main`. Full tests may run in worktrees. Conflicts with the performance work are resolved at merge.
- 2026-12-14 (parent): ticket entries and this doc are committed on `tidy-integration`, not `main`, because `main` has another agent's uncommitted edits.
- 2026-12-14 (parent, for the user): the "at least N lines" numbers in ticket plans are scout estimates, not gates. The gate is: net reduction, number reported, and every accepted candidate leaves the code shorter or clearly simpler at its call sites. A candidate whose shared helper costs about as many lines as it saves, and does not remove a real parallel mechanism, is reverted rather than kept. Alternative not taken: hold the numbers and force denser code.
- 2026-12-14 (parent, for the user): "keep `src/index.ts` exports" means do not prune `index.ts` itself. Symbols with no production reader that reach the package only through `export *` may be removed.
- 2026-12-14 (parent): a second scout wave (`agent-work/tidy/scout/w2-*.md`) and a clone detector found almost no textual duplication left and no structural change over 100 lines that keeps output identical. Two smaller tickets, `tidy-008` and `tidy-009`, take what it found. The web page second-wave items (about 60-90 lines in fragile sheet/popover code) are not taken.
