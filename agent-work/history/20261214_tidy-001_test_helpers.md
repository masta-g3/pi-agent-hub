**Feature:** tidy-001 → Test helpers
**Branch:** `tidy-001` → `tidy-integration` (epic `agent-work/plans/tidy-000.md`)

# Test helpers

Pulled the duplicated test setup into one `test/helpers.ts` (scout report `agent-work/tidy/scout/tests.md`, items 1–5 and 7). Behavior frozen: no assertion, default value, env restore or cleanup order changed; no file under `src/`, `web/` or `scripts/` changed.

## Result

- Tests: 2207 pass before and after (`npm run typecheck` clean).
- Lines: test 36348 → 35646 (−702 net, including the new 130-line helper file); src 29190, web 7563, scripts 8387 unchanged.

## Helpers (call sites)

- `managedSession(id, overrides)`: canonical session row; 31 per-file factories became imports or one-line wrappers with each file's exact defaults, plus 7 inline literals.
- `overrideEnv(vars)` returns a restore function, so each test keeps its `finally` order (shutdown handler, `restore()`, `rm`); `withEnv` and `withTempHubDir` cover the callback shape; `tempFile` replaces three `tempPath` copies.
- `fakeBin`, `loggingTmux`, `pathWith`: stub executables with byte-identical shell bodies; `git`/`createRepo` shared by session-commands and worktree; `seedRegistry` wrappers inlined as `updateRegistry(() => …, path)`.
- `renderFleet`, `rowLine`, `dockStart`: render harness for fleet tests.
- `deferred`, `tick`: async primitives.
- `viewOf(sessions, actions)`: 176 constructions in `sessions-view.test.ts`.

## Skipped (reasons)

- Factories, renders and env blocks whose shape differs (extra workflow/workspace wiring, `Array.map` fixtures, restore inside `close()`, keys saved but not set) — a wrapper would not be simpler.
- `until` copies (different timing, ENOENT handling, string return) and the `tmux`/`side-pane` `fakeTmux` recorders (different fields): merging would need flag parameters.
- framed-cards `dockStart` (returns line count), `tempEnv` in delete-session/worktree (different shapes).

## Review

- All 33 changed factories evaluated against the originals with 24 argument sets: deep-equal; five differ only in key order.
- Assertion counts per file unchanged except model-badge/orchestration-marker (−1 each: the `lineOf` check now runs inside `rowLine`).
- code-critic fix: worktree closeout race fixtures keep their updater and counter under `bin/`, so fake tmux bodies stay byte-identical. Accepted as-is: an unset `PATH` is now deleted on restore instead of set to `"undefined"`; one extension test restores four independent keys in another order.
- Flakiness: under machine load 17–23 three tests fail intermittently on base and branch alike (see Discovered Work); alternating full runs passed 2207/2207 on both.

## Discovered Work

- Load-sensitive tests (no ticket, per parent): `extension.test.ts` "name commands apply once…" and "compact fork waits…", `json-store.test.ts` "contenders recovering one dead lock…".

## Reflection

- Added a pointer to `test/helpers.ts` under Tests in `docs/DEVELOPMENT.md`. No `docs/STRUCTURE.md`/`AGENTS.md` entry named a moved helper.
