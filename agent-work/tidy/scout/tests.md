# Tidy scout: test/*.ts + scripts/*.mjs

I found no `test/helpers*` module. The only shared test code is `test/setup-env.ts` (env scrub plus temp `PI_CODING_AGENT_DIR`), `test/fixtures/*` (cockpit, orchestration, theme, qr, tmux-chain) and `test/usage-fixture.ts`. Every file defines its own session factories, env and temp-dir handling, and render harness. The proposal is one new `test/helpers.ts`, about 120 lines. It is compiled to `dist/test/helpers.js`, so `web-check.mjs` can import it the same way it imports `dist/test/fixtures/orchestration.js`.

## 1. A shared session/runtime-row factory (36 copies)
- **Files:** `function session(...)` is defined in 35 test files. Examples: `action-undo.test.ts:12`, `archive-section:7`, `controller:14`, `dashboard-filter:7`, `explain-session:12`, `render-model:10`, `session-order:6`, `session-undo:6`, `status:12`, `theme:12`, `run-tui:25`, `multi-repo:19`, `fleet-cards:16`, `instrument-panel:26`, `model-badge:55`, `orchestration-marker:14`, `row-hierarchy:11`, `run-view:134` and `sessions-view:40`. There are also `row()` copies in `web-writes:16`, `session-target:16`, `state-sweep:17` and `web-header:14`, plus `session()` in `scripts/web-check.mjs:55`. In total, 67 test files contain `tmuxSession:` literals.
- **Evidence:** About 12 files use the same body: `{id,title:id,cwd:/tmp/${id},group:"default",tmuxSession:pi-agent-hub-${id},status,createdAt:1,updatedAt:1,...overrides}`. Only the `status` default changes. The other files change one to three defaults (title `Session ${id}`/`Title-${id}`, cwd, group, `NOW` timestamps). Many are 10 to 14 lines long.
- **Proposal:** Export `managedSession(id, overrides)` with the canonical defaults. Files that need different defaults keep a one-line wrapper, for example `const session = (id, o = {}) => managedSession(id, { status: "running", title: \`Session ${id}\`, ...o })`. Each file keeps its exact defaults, so the rendered text does not change.
- **Net lines:** test −200 to −240. src 0.
- **Risk:** Low. A changed default would show up at once as a failing assertion in that file. Keep each file's current values exactly, including `tmuxSession: id` and `/repo/${id}`.
- **Touches:** none.

## 2. `withEnv` and `withTempDir` (52 save sites, 75 restores, 46 `rm` calls)
- **Files:** `session-commands.test.ts` (16 env saves in 13 tests, e.g. 130–168, 172–213, 215–256, 336–378, 441–461, 560–584, 596–633, 644–663, 676–695, 699–731). `sessions-view.test.ts` repeats `const oldTmux = process.env.TMUX … finally restore` 20 times (from line 2271). `withTempSessionsDir` appears 3 times, almost identically: `controller:91`, `refresh-loop:13`, `unopened-sessions:37`. `tempPath` appears 3 times: `registry:11`, `json-store:14`, `repo-history:9`. Other env save/restore blocks are in `status:40`, `state-sweep:23`, `usage-integration:15`, `session-interaction:70`, `side-pane-lifecycle:840/883`, `run-tui:523`, `web-writes:52`, `session-target:33` and `extension.test.ts` (4).
- **Evidence:** Each site repeats 4 to 8 lines: save, set, `try`, then `if (old === undefined) delete …; else …` for each variable, then `rm(root, {recursive, force})`.
- **Proposal:** Add `withEnv(vars: Record<string,string|undefined>, fn)`, which sets the variables, runs `fn`, and restores them exactly, including deleting variables that were unset before. Add `withTempDir(prefix, fn)`, which runs `mkdtemp`, runs `fn` and removes the directory. Then `withTempSessionsDir` = `withTempDir(p, dir => withEnv({PI_AGENT_HUB_DIR: dir}, fn))`. Delete the 3 `withTempSessionsDir` copies and the 3 `tempPath` copies.
- **Net lines:** test −220 to −270.
- **Risk:** Low to medium. A few tests change `PATH` or `TMUX` in the middle of the test, or rely on `rm` running after a handler shutdown in `finally`. Keep that order. This is covered by the tests themselves.
- **Touches:** none.

## 3. A fake `tmux`/`pi` executable on PATH (33 copies)
- **Files:** `session-commands.test.ts` (13 copies: 54–57, 135–137, 220–222, 264–266, 339–341, 388–390, 444–446, 473–475, 561–563, 597–599, 645–647, 681–682), `worktree.test.ts` (4), `session-target.test.ts` (4), `web-writes`, `install-diagnostics`, `fork-compact-startup`, `extension`.
- **Evidence:** Each copy does `mkdir(bin)`, `writeFile(join(bin,"tmux"), "#!/bin/sh\necho \"$@\" >> log\n<case>\nexit 0")`, `chmod 0o755`, and saves, prepends and restores `PATH`. Only the `has-session`/`new-session` line changes. Three bodies cover most copies.
- **Proposal:** Add `fakeBin(root, { tmux?: extraShell, pi?: body })`, which writes the scripts and returns `{ bin, log }`. It is used together with `withEnv({ PATH: \`${bin}:…\` })`. `git()`/`createRepo()` are also duplicated in `session-commands:27-40` and `worktree:20-50`, and `tempEnv` in `worktree:25` and `delete-session:19`. Move them to the same helper file. `seedRegistry` is a 3-line wrapper defined 3 times (`delete-session:15`, `session-commands:292`, `worktree:16`). Call `updateRegistry(() => r, path)` inline instead.
- **Net lines:** test −110 to −140.
- **Risk:** Low. The shell bodies stay byte-identical.

## 4. Shared render-fixture harness
- **Files:** 13 files define the same `render(sessions, input)` as `renderSessions(buildRenderModel({sessions, selectedId: sessions[0].id, width, height, now: NOW, guidanceHidden: true, ...input}), darkTheme)`. Examples: `model-badge:59`, `orchestration-marker:18`, `row-hierarchy:15`, `run-view:139`, `fleet-cards:38`, `instrument-panel:44`, `dense-fleet:23`, `board-consistency:21`. `lineOf`/`titleLine` (find the `rowTargets` index, then `stripAnsi`) appears 5 times: `model-badge:63`, `orchestration-marker:22`, `row-hierarchy:19`, `fleet-cards:64`, `unopened-sessions:30`. `dockStart` appears 3 times: `framed-cards:21`, `instrument-panel:532`, `fleet-cards:69`.
- **Proposal:** Export `renderFleet(sessions, input, theme = darkTheme)` with the common defaults, and export `rowLine(layout, id)` and `dockStart(layout)`. Files with a different `height`/`width` pass it in `input`.
- **Net lines:** test −60 to −80.
- **Risk:** Low. Pure functions, and the snapshot-style assertions stay as they are.

## 5. Small async primitives in several copies
- **Files:** `deferred` ×4 (`refresh-loop:26`, `fork-compact-startup:28`, `side-pane-lifecycle:158`, `run-tui:15`, each about 8 lines). `until` ×3 (`action-undo:19`, `fork-compact-startup:22`, `mcp-register-tools:170`). `tick` ×5 (inbox-reply, inbox-receipts, inbox-answers, conversation-ui, conversation-panel). The inline poll loop in `session-commands:191-200`. `fakeTmux` recorders ×4 (`dashboard:15`, `web-inbox-lifecycle:10`, `tmux:21`, `side-pane:27`). The last two are nearly identical handler-based recorders.
- **Proposal:** Export `deferred`, `until` and `tick` from the helpers. Merge the `tmux`/`side-pane` `fakeTmux` into one helper (the `commands` field is a superset).
- **Net lines:** test −60 to −75.
- **Risk:** Low. Keep the `mcp-register-tools` `until`, which returns a string, local.

## 6. web-check.mjs: one way to open a browser context
- **Files:** `scripts/web-check.mjs` `desktop()` 2437–2445, `inScheme()` 2938–2946 (identical apart from options), the cold-tab block at 6748–6755, the screenshot loops at 7139, 7167, 7618, 7674, 7697, 7737 and 8136 (each `newContext → newPage → open → wait → screenshot → close`), and the runner at 8213–8220.
- **Evidence:** There are 11 `newContext` blocks, and 5 of them repeat the same setTimeout/pageerror/assert/close lines. The screenshot loops differ only in the options, `show`, and the file name. Another repeated pair is `await open(x, "/#/s/a"); await reply(x).waitFor();`, which appears 27 times.
- **Proposal:** Add `withPage(browser, contextOptions, fn)`, which owns the timeout, the page-error check and `close`. Use it in `desktop`, `inScheme`, the cold-tab check, the runner, and `shoot(opts, path, show, file)` for the 7 screenshot loops. Optionally add `openSession(page, id)` for the open plus reply pair. Optionally import the session factory from item 1 (`dist/test/helpers.js`) so the file stops defining its own; its extra `piSessionId`/`interaction` defaults stay as a wrapper.
- **Net lines:** scripts −80 to −110.
- **Risk:** Medium. The screenshot checks run only with `SHOTS`, so the normal `npm run test:web` does not run that path. Before and after, compare the screenshot file names and one run with `SHOTS` set. The runner's error message format must stay the same.
- **Touches:** depends on the helpers module from item 1.

## 7. sessions-view.test.ts view construction (100 sites)
- **Files:** `sessions-view.test.ts` has 284 `new SessionsView(` calls. 100 of them are `new SessionsView(new SessionsController({ version: 1, sessions: [...] }), () => {}, {...})`. `dialog-mouse:14`, `action-undo:27`, `inbox-reply:21` and `conversation-panel:14` each wrap this in their own `setup`/`view`.
- **Proposal:** Add `viewOf(sessions, actions?)`, which returns `{ view, controller }`. Most savings come from multi-line constructions that become one line. Many sites are already a single line, so the gain is mostly shorter lines.
- **Net lines:** test −40 to −70. This is the weakest candidate; do it only alongside item 2's TMUX `withEnv` in the same file.
- **Risk:** Low.

**Total:** about 770–1,000 lines can be removed: about 690–890 in test/*.ts, about 80–110 in scripts/web-check.mjs, and none in src. A new `test/helpers.ts` of about 120 lines is needed; the totals already account for it.

Files changed: only /tmp/tidy-scout/tests.md. Validation: read-only, using rg, wc and sed. I did not run any build or tests.
