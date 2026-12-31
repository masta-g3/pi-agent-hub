# pi-agent-hub Development

This page covers local setup, test commands, package checks, and smoke testing.

Requirements: Node.js 22.19+, Pi 1.11.0+, and tmux 3.1+. Earlier Pi versions can move pending input to another branch during navigation, so [historical forks](STRUCTURE.md#historical-forks) refuse them.

## Local setup

```bash
git clone https://github.com/masta-g3/pi-agent-hub.git
cd pi-agent-hub
npm install
npm run build
npm link
pi install "$PWD"
pi-hub doctor
pi-hub
```

- `npm link` provides the `pi-hub` and `pi-agent-hub` shell commands for local development only; release users normally install the CLI from npm, and [Two installed copies](CONFIG.md#two-installed-copies) covers `PATH` conflicts with a Pi-installed copy.
- `pi install "$PWD"` lets Pi discover the package extension through `package.json#pi.extensions`.
- Re-run `npm run build` after pulling updates.

## Uninstall local setup

```bash
pi remove /path/to/pi-agent-hub
npm unlink -g pi-agent-hub
```

## Tests

```bash
npm test
npm run package:check
```

Do not run these concurrently: both rebuild `dist`. If the linked Hub is in use, run `npm run typecheck` without rebuilding it.

For an isolated full-suite run, use a temporary copy of the approved source, including new feature files and its `package.json` and lockfile. Install matching dependencies there with `npm ci --ignore-scripts`. Run `npm test` from that source root inside a [private tmux server](#smoke-test-with-temp-state) with a temporary home and Pi and Hub directories. Some attach tests depend on the shell's `TMUX` setting. The existing build creates `dist/cli.js`; CLI tests need that launcher and the real package name/version metadata. This keeps the live checkout's `dist` unchanged. Remove the temporary copy afterward.

The SDK in `node_modules` can differ from the Pi running the extension. The historical fork tests use the locked SDK. To run them against another supported Pi, such as the installed one, run `PI_HUB_TEST_SDK=/absolute/path/to/pi-coding-agent/dist/index.js npm test` with its public entry point. This selects the test SDK, not the `pi` executable.

To check terminal fork delivery through real Pi, build, then run `node agent-work/tickets/branching-003/terminal-fork.mjs <pi package root> <rules checkout>`. It sends keys to a disposable dashboard with a local provider. Start Pi in such scripts through the `bin` entry of its `package.json`, as these do: Pi ships a bundled and a modular build with separate classes, so passing on `dist/cli.js` does not prove the installed `pi` works.

Before writing test setup, check `test/helpers.ts`. It holds the session factory (`managedSession`; a file with other defaults wraps it in one line), env and temp-dir helpers (`overrideEnv`, `withEnv`, `withTempHubDir`), the stub-binary and Git repo helpers and `deferred`/`tick`; the render harness lives in `test/tui-helpers.ts`. Use these helpers instead of adding a per-file copy.

Test a new conversation item role, result field or request kind of the interaction bridge through `requestSessionInteraction` (the fixture in `test/session-interaction.test.ts`), and assert that the role or field survives the round trip, not only through the function that produces it: the client checks each response's shape and rejects a role it does not know or a checked field with an unexpected value, which a direct unit test never reaches. The conversation roles are one list, `CONVERSATION_ROLES` in `src/core/conversation.ts`.

Direct Node TypeScript execution does not resolve this repo's `.js` source imports. A temporary `tsc --outDir` build with a type-only `package.json` can run focused tests, but is not sufficient for the full CLI suite.

## Feature-only installation

Before installing from a dirty checkout, confirm which changes the user approved. The working-tree diff can include unrelated work or reversions of shipped behavior; a passing build alone does not make that whole diff safe to install.

For a feature-only install, use temporary staging from an agreed committed baseline plus the reviewed patch. From inside that directory, run `npm ci --ignore-scripts` with its own lockfile, then test and pack it. Do not mix dependencies from the installed package and another checkout. Install the tested tarball rather than linking the dirty checkout. Keep the exact patch and validation evidence under the ticket's `agent-work/` directory until closeout; remove temporary staging afterward.

Installation does not reload an already running dashboard. Quit that dashboard with `q`, then run `pi-hub` to load the installed code; managed Pi sessions remain running.

A running `pi-hub web` serves the installed `web/` files fresh on each request, so page changes need only a reload. Server changes need a restart: stop `pi-hub web` and start it with the same command and `PI_AGENT_HUB_DIR`. If it is the only command of a tmux session, stopping it ends that session, so start a new one. After a global install, restart it with the installed `pi-hub web`; a server started as `node dist/cli.js web` keeps running checkout code and changes with the next rebuild.

## Git hooks

This repo includes lightweight local hooks in `.githooks/`:

- `pre-commit` runs `npm run typecheck` so commits fail on TypeScript errors without rebuilding `dist`.
- `pre-push` clears Git's hook-local variables such as `GIT_DIR`, then runs `npm test`, which rebuilds and runs the full Node test suite. Without that step, test fixtures that create temporary repos would write to this repo or a linked worktree.

Enable them once per clone:

```bash
npm run hooks:install
```

Use Git's normal `--no-verify` escape hatch for intentional bypasses.

## Pi package declaration

The package declares its extension in `package.json`:

```json
{
  "pi": {
    "extensions": ["dist/src/extension/index.js"]
  }
}
```

## Release/versioning

Use lightweight manual SemVer for npm and GitHub releases:

- `patch` for fixes and polish, for example `1.0.4` → `1.0.5`
- `minor` for new user-facing features, for example `1.0.4` → `1.1.0`
- `major` for breaking behavior or config changes, for example `1.0.4` → `2.0.0`

Before publishing, move `CHANGELOG.md#Unreleased` entries into a dated version section. Then release with:

```bash
npm version patch   # or minor/major
git push --follow-tags
npm publish
```

Push first: the npm page loads the README images from GitHub.

Create the matching GitHub Release from the generated `vX.Y.Z` tag and copy the changelog entry into the release notes.

## Web app checks

The `web/` page has no build step: edit it and reload. `npm test` covers the server, projection, push code, Markdown parser, and transcript merge, but not the page in a browser.

```bash
npm run test:web                              # build, then every browser check
node scripts/web-check.mjs "Earlier messages" # only checks whose name contains the text; needs a current build
```

`scripts/web-check.mjs` serves the real page from the built server over an in-memory fleet, with no registry, tmux, or Pi, and drives it in Chrome at 390 × 844 with touch. After it finds Playwright, it clears inherited Hub variables as `npm test` does, so it gives the same result inside a Hub session. Checks for the tablet layout resize to the tablet step, 760 wide; checks for the list beside the session resize to 1180 × 820, and those that need a mouse or `Enter` to send open their own context without touch through `desktop()`. It is not part of `npm test` and adds no dependency.

Several processes share the checks, half the cores up to eight, each with its own server, fleet and browser, so results print in the order checks finish and a check must not depend on another one having run. `WEB_CHECK_WORKERS=<n>` sets the number; `WEB_CHECK_WORKERS=1` runs them in file order in one process. A process that dies fails the run and names the check it held.

The checks' server has no Pi settings: a check that needs a theme sets `world.theme` to a sheet from `webThemeSheet()`, and never reads the machine's own theme.

It uses the Playwright in `PLAYWRIGHT_PATH`, else in this repository's `node_modules`, else in Pi's package directory, and the installed Chrome or the executable in `PLAYWRIGHT_CHROME`. Without Playwright or a browser it prints `WARNING: web check skipped` and exits 0, so read its output before relying on a pass. The checks that also use Firefox or WebKit take them from the same Playwright and print a `WARNING` for each one missing; after a change to a drawing's frame or headers, run them with a Playwright that has both. Run it after any change under `web/` or `src/web/`, and add a check with each page behavior.

Before you measure a control's colour or a row's geometry, wait for its CSS transitions to finish, and when the render replaces the element, wait for the new one: a check that reads at once passes or fails by timing.

Check a button that must survive a finger with `press()` (pointer down, a short wait, up), not `click()` or `tap()`: those have no duration, so they pass when the button moves between down and up, as a focus change can make the dock do. Drive keys the same way: `dispatchEvent()` and `KeyboardEvent` never trigger the browser's own activation, so a synthetic `repeat` event cannot show what a held key does to a focused button; call `keyboard.down()` several times, then `keyboard.up()`. `getByLabel()` matches part of a name: give a new control a label that no existing check's label is part of, or use `{ exact: true }`. Find the open session's row with `.row-main[aria-current="page"]`, never a bare `[aria-current="page"]`: the band's current tab carries it too.

A test stub that answers a fixed value for a field the page also shows from the session (such as one `thinking` level for every session's model list) makes two parts of one screen disagree; answer from the session's row instead. Every sheet and the palette share one `<dialog>`, whose `close` event arrives a task after `close()`: its handler must do nothing when the dialog is open again, or it clears the sheet opened in between; a check that closes one sheet and opens another at once catches it only now and then, so repeat it before trusting a pass. Each open sheet also adds one `sheet`-marked history entry that closing steps back off: after closing a sheet, navigate directly only through `open()`, which waits for that step to land, and to test a swallowed `popstate`, stub `history.back` as a no-op and check that the queued in-app navigation still runs.

For screenshots, `SHOTS=<dir> node scripts/web-check.mjs screenshots` runs the screenshot checks (`list screenshots`, `step nodes screenshots`, `palette screenshots` (also Help and New session), `session screenshots` for a transcript with a request block, `timeline screenshots` for an opened turn and its calls (set `THEMES` to a folder with the Catppuccin theme files to draw them in Latte and Mocha), `view screenshots` for the board, usage and repo grouping, each over a fixed fleet in both schemes, `theme screenshots` (every screen under a dark and a light Pi theme, and the list under the page's own palette), and `readme screenshots`, the README's web image at 2x, in the Pi theme file that `README_THEME` names); without `SHOTS` they do nothing. Give each new screen a row in the screenshot check for its area rather than writing a separate capture script. Where a fixture stands for a complete rollup that two parts of a screen total (for usage, each day's project rows and model rows), make the totals agree, or the image shows a disagreement that reads as a bug.

`npm test` covers web lifecycle guards. `test/web-writes.test.ts` runs the real routes and `webWrites()` over a temporary Hub with a logging `tmux` stub. The browser checks stub writes, and both suites stub the historical fork engine at the web boundary. To verify delivery, use a disposable Hub with a local provider: drop the HTTP response **after** publication, find the same fork and check that the provider saw the edit once. Each destructive route has two race tests: the conversation replaced after the HTTP check and before the queued step, and replaced after the web's own check and before the app function's last check, as another Hub process would. Both must end with nothing stopped, launched or removed. Check a new guard by removing it once and seeing its test fail.

To open the page by hand against temporary state, create a directory with `tmp=$(mktemp -d)`, run `PI_CODING_AGENT_DIR="$tmp/agent" PI_AGENT_HUB_DIR="$tmp" node dist/cli.js web --port 4791` (without the first variable, **Use theme** writes your real Pi settings), and open `http://127.0.0.1:4791` at a phone-size viewport. Remove `$tmp` after stopping the server. To seed temporary state from a copy of real state, rewrite each row's `workspaceCwd` under the temporary Hub directory: pruning refuses a workspace outside the active Hub directory, so an unrewritten copy fails the refresh that prunes it. iOS behavior, such as Home Screen push, suspended pages, and the keyboard over the dock, needs a real iPhone over `tailscale serve`.

### Replaying web flows with testers

For timing, navigation and lost reading position, use the [flow simulator](../agent-work/tickets/web-polish-002/). It serves the real page over scripted sessions on private loopback ports, not the live Hub or port 4747. The simulator needs no Pi sessions or credentials. Page timers run continuously; scripted work advances during inputs and `wait`.

1. With a current build, `cd agent-work/tickets/web-polish-002`. Check `magick` is on `PATH` and the Playwright, Chromium headless shell and Catppuccin theme paths in `go` match the machine. Run `./go A prove` before assigning A, and after any change to `scripts/web-check.mjs`: the simulator edits a copy of it by exact text and stops when that text changed.
2. Use agents that can run commands and read pictures, each with a fresh context. Give each a different letter, this directory and [BRIEF.md](../agent-work/tickets/web-polish-002/BRIEF.md), not the suspected faults or earlier reports. `./go A brief` lists A’s goals. A–L have the first round’s goals, M–X the second round’s (25 to 36, with some old ones). For a focused rerun, use `flows.mjs` to pick the three letters assigned to each affected goal (390, 820 and 1440 pixels; goal 27 is for the keyboard, so all three sit at 1440). Pilot two testers before scaling up to check replay quality and quota cost.
3. Using their own letter in place of A, each tester runs `./go A start`, then `./go A open <goal>` with the first selected number from `./go A brief`. Follow the brief and replay before opening the next goal. Finish with `./go A stop`.
4. Save new JSON reports separately from the originals. Check each claim against its own `runs/<letter>-<id>/` replay, `actions.jsonl` and `samples.jsonl`. `audit.mjs` needs the original recordings, which Git ignores, and does not grade a new run.

### User-story testing against a disposable Hub

The checks above use a scripted fleet. To test the page on real Pi sessions, as a user would, run a second Hub that shares nothing with yours.

1. Make a short root, `T=$(mktemp -d /tmp/hubt.XXXX)`: the bridge socket path must stay under the 103-byte Unix limit, which the default macOS temp path breaks. Create `$T/sock` first, then `$T/hub`, `$T/agent`, `$T/repo` (a scratch git repository) and `$T/subagents`.
2. Give `$T/agent` its own `settings.json` whose package list holds only this build, the subagent producer and the question tool package. Symlink the real profile's credential and model files into it; never copy or print them. With the `claude-code` provider package, link none: Claude Code uses its own login, so keep the real `HOME`. Set `defaultModel` to the full ID, such as `claude-haiku-4-5-20251001`: Pi replaces a short name with the default model without failing.
3. Run every command for the test Hub (tmux, `pi-hub`, `pi`) through `env -i` with only `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `LANG`, `PATH`, `TMUX_TMPDIR=$T/sock`, `PI_CODING_AGENT_DIR=$T/agent`, `PI_AGENT_HUB_DIR=$T/hub` and the producer's own directory variable. `env -u TMUX` is not enough: a shell inside Pi carries `PI_AGENT_HUB_SESSION_ID`, `PI_AGENT_HUB_KIND` and similar, which reach the private tmux server and make a test parent look like a subagent, so its bridge starts as a subagent's, which refuses shortcuts, images and forks. Read the `pi` on your `PATH` first: a wrapper can write your real `settings.json` (such as its theme) whatever `PI_CODING_AGENT_DIR` says. If it is one, put a directory first on `PATH` with a `pi` link to the real binary.
4. With that environment, start `node dist/cli.js web --port 4791` in a detached tmux session (`tmux new-session -d`), which also starts the private tmux server; never use the port of your own Hub. Before creating Pi sessions, check that `tmux show-environment -g` on that server lists only those variables. Launch fixture subagents with `autoStopOnComplete: false`: an auto-stopped child leaves only its in-memory ended row, which a restart of that Hub forgets. Do not probe CLI flags on a Hub you care about: `pi-hub add` has no `--help`, and `add --help` creates a session whose folder is `--help`.
5. Extension check: the page loads; a parent's bridge answers `models` (open the model panel); `GET /api/sessions/<parent>/agents/<child>` for a running subagent returns `identity` and `conversation` (without them the page shows "Conversation not available"). If a bridge check fails, stop and fix the test profile or environment; do not point testers at your own Hub.
6. To confirm fixes, give testers one check per fix with the exact text to quote, not the whole story list.
7. Teardown: `tmux -S "$T/sock/tmux-$(id -u)/default" kill-server`, stop the web server by its pid, remove the credential links, then `$T`. Check that no process names `$T`, no row in your own registry names `$T`, your `settings.json` hash is unchanged, and your tmux server has the same pid and lists the same sessions as before. Never select the test server with `TMUX_TMPDIR` alone: inside a tmux pane the inherited `TMUX` wins, and `kill-server` ends your real server.

### Comparing design options

When a study offers independent choices, preview the recommended combination on the existing page before implementation. Compare it with the original scene on phone and desktop. Isolated crops can hide a crowded header or a reply box that covers an action. For the build, read sizes, spacing and colours from the browser’s computed styles in that preview, not just the mock stylesheet.

### Blind A/B screenshot judging

To learn whether a change to the page reads better, show fresh judges matched screenshots from before and after, without telling them which is which. `agent-work/tickets/web-parity-007/` holds a worked example: `ab-driver.mjs` (fixture and states), `ab-key.json`, the answers and `ansi2png.mjs`.

1. Export each build to its own temporary root: `git archive <commit> | tar -x -C <root>`, then `npm ci --ignore-scripts` and `npm run build` there. `scripts/web-check.mjs` imports `dist` and serves `web/` from its own checkout, so one checkout cannot render two builds.
2. Run one driver per build over one fixture, such as `node ab-driver.mjs <buildRoot> <outDir> before|after` (it imports Playwright from Pi's package directory; change that path to yours). Both runs must end with `no problems`; a failed step still writes an image, so look at each pair before judging. The driver sets: the same sessions, heartbeat fields, conversation items and pending questions, a fixed clock (`now` for the server, `page.clock.setFixedTime()` for the page), the same viewport and colour scheme per state (light for half the states, dark for the other half). Only the steps that reach a state may differ between builds, such as a renamed control; name them per build in the driver. The fixture must be identical.
3. Save each pair in its own folder as `A.png` and `B.png`, ordered by a seeded shuffle. Keep the key file out of the judges' reach: their working directory holds only the image folders and the rubric, and no image carries version text.
4. Rubric, per pair: which is clearer at a glance; which is more minimal (fewer things that are neither information nor a needed control); which you would rather use daily; one sentence of why for each. "No difference" is allowed. Use two judges on different models with no project context.
5. Save every A/B answer before any later question. A sister test (each after-image beside the dashboard showing the same sessions: same product yes, partly or no, and the one thing that breaks the likeness) shows which image is After, so it comes in a second turn. Render the dashboard from `tmux capture-pane -e -p` with `ansi2png.mjs`.
6. Score a pair as a problem when either judge prefers Before on any question, or the judges disagree on "rather use daily"; a sister "no" from either judge, or "partly" from both, is a problem too. To confirm a fix, re-judge with a new shuffle and new judges: a judge who did the sister test knows which side is After.
7. Before a re-judge, pixel-compare each new render with the last one to find the pairs that really changed, and look at each changed pair yourself: a fix can move a complaint instead of removing it, such as a name made whole by cutting its neighbour. Mix one or two unchanged pairs in as controls so the changed one is not singled out, and give judges a README that lists exactly the pairs in their folder.

### The bundled font

`web/fonts/hub-mono-*.woff2` are committed outputs; `npm run build` does not make them. Rebuild them only when an icon is added to a glyph table or to `webIcons`: add its code point to `scripts/web-font-chars.txt` (`test/glyph-sets.test.ts` fails until the list matches the tables), then run `scripts/build-web-fonts.sh`. It needs `uv` and the Nerd Fonts 3.5.0 JetBrainsMono files (in `~/Library/Fonts`, or `FONT_DIR`), checks each source file's hash, and refuses a subset that keeps a ligature feature, lacks a listed character, or draws an icon wider than one cell. A changed subset needs a new version in its file name (`VERSION` in the script, then the names in `src/web/server.ts`, `web/app.css`, `web/index.html`, `scripts/web-check.mjs` and `test/web-server.test.ts`), because browsers keep the old name for good. An icon from an icon set the subsets do not use yet also needs that set's copyright and licence in `web/fonts/NOTICE.md` (the set and licence are in the Nerd Fonts `license-audit.md`).

## README images

The screenshots in `assets/` come from the real code with anonymized sample sessions, not from a live Hub. Each has a light and a dark version (`-dark`). After a visible dashboard or web change, draw them all again with `agent-work/tickets/dashboard-polish-003/render.sh`; `notes.md` beside it has the command and what it needs. Look at each image before you commit it.

- `pi-agent-hub-dashboard`: the dashboard renderer, in Nerd Font mode.
- `pi-agent-hub-web-loop`: the `readme loop` web check, real clicks through two requests, as an animated GIF.
- `pi-agent-hub-web`: the `readme screenshots` web check, a conversation on a desktop and a question on a phone, side by side on a transparent background.
- `pi-agent-hub-visual`: the `readme visual` web check, an interactive visual whose slider moves, as an animated GIF.

The README names the images by their full address on `main`, so they also load on pages outside GitHub, such as npm. A new image shows only after it is pushed.

## Package smoke before publishing

```bash
npm run package:check
npm publish --dry-run
```

## Smoke test with temp state

`scripts/smoke.sh` runs `doctor` and `list` against fresh temporary state. For manual checks, set the same variables yourself:

```bash
TMP=$(mktemp -d)
PI_CODING_AGENT_DIR="$TMP/agent" PI_AGENT_HUB_DIR="$TMP/sessions" node dist/cli.js doctor
```

For interactive tests on an isolated tmux server, create a bootstrap session, set the server-global state paths, then launch Hub on that same socket before it creates managed sessions:

```bash
tmux -L pi-hub-smoke new-session -d -s bootstrap
tmux -L pi-hub-smoke set-environment -g PI_CODING_AGENT_DIR "$TMP/agent"
tmux -L pi-hub-smoke set-environment -g PI_AGENT_HUB_DIR "$TMP/sessions"
tmux -L pi-hub-smoke new-session -d -s pi-agent-hub -c "$PWD" "node dist/cli.js tui"
tmux -L pi-hub-smoke kill-session -t bootstrap
tmux -L pi-hub-smoke attach-session -t pi-agent-hub
```

Run lifecycle CLI commands such as `add` from a window on that same socket. Run outside it, they create managed sessions on the default tmux server.

A per-command environment override changes the dashboard process but not the isolated server's inherited environment for later managed sessions. Sidebar pins and follow view cannot be tested on `tmux -L`: their nested attach clears `TMUX` and reconnects through the default socket. To test them end to end, isolate the whole server with its own `TMUX_TMPDIR` instead. Create the directory first (`mkdir -p "$TMP/sock"`); tmux falls back to the default directory when it is missing. Then run every tmux command, including the one that starts Hub, with `TMUX_TMPDIR="$TMP/sock"`, `TMUX` unset, and no `-L`. Do not use the default tmux server.
