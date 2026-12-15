# tidy-009 equivalence proof

- `matrix.mjs <distDir>`: prints every `renderSessions` layout (34,848 cases: 22 modes × 11 selections × 8 widths × 9 heights × plain/dark) and, for every action command, `id|enabled|reason|label|key|hint|search|bindings|target` over fleet sessions × interaction states × pin states × capability sets × blocked/submitting inputs. It also prints a generated cross-product of the session attributes the guards read (362,880 command sets), the workspace selection, and `webActions` output.
- `compare.sh <newDist>`: runs the matrix on `/tmp/t9-base-dist` and `<newDist>` and `cmp`s them.
- Base build: `git archive 633f3f7 src test tsconfig.json package.json scripts | tar -x -C <dir>`, symlink `node_modules`, `npx tsc -p tsconfig.json`, move `dist` to `/tmp/t9-base-dist`, symlink `node_modules` beside it.
- Mutation checks (each caught): backlog check order swapped; continuation scan cut to one row; compact workspace primary reserve at 3 rows; one-row pin strip dropping its primary.

Result: identical (973,773 lines). The tidy-006 frame driver (`../tidy-006/`) on the same base: identical, 240,496 lines and 796 events per glyph set.

Review additions:
- `web-matrix.mjs <distDir>`: `webActions` (`GET /api/commands`), `registryActionRefusal` (write-route guards), `nextSkillRefusal`, `archiveRefusal` over 69,120 cases. Identical to base.
- `bench.mjs <distDir>`: per-call time of `buildDashboardCommands` and `renderSessions`. Base and new are within noise.
