# Frame-comparison driver

Proves a TUI refactor keeps every rendered frame and action call identical.

- `drive.mjs <distDir>`: scripts keys and mouse clicks through `SessionsView` (pins, follow, dialogs, subagents, board, repo view, failing actions; sync and async actions; widths 60/100/160; plain and themed) and prints each frame and every action call. Timers are stubbed so output does not depend on timing.
- `compare.sh <newDist>`: runs the driver on `/tmp/t6-base-dist` and `<newDist>` with Unicode and ASCII glyphs, then `cmp`s the output. It exits on the first driver failure.

Base build: `git archive <base> src test tsconfig.json package.json scripts | tar -x -C <dir>`, symlink `node_modules`, run `npx tsc -p tsconfig.json`, move `<dir>/dist` to `/tmp/t6-base-dist`, and symlink `node_modules` beside it. The new build is the worktree's `dist` after `npm test` or `npm run build`. Both runs need the same `PI_AGENT_HUB_DIR` (the script uses `/tmp/t6-frames/hub`), because the Usage page shows that path. Change the `/tmp/t6-*` paths in `compare.sh` to reuse it elsewhere.

tidy-006 result: identical, 240,496 lines and 796 action calls per glyph set.
