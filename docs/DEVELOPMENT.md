# pi-agent-hub Development

This page covers local setup, test commands, package checks, and smoke testing.

Requirements: Node.js 22.19+, Pi 0.99.x (0.99.2 minimum), and tmux 3.1+.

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

- `npm link` provides the `pi-hub` and `pi-agent-hub` shell commands for local development only; release users normally install the CLI from npm, with Pi-package PATH/shim diagnostics documented in `README.md`.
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

For an isolated full-suite run, use a temporary copy of the approved source, including new feature files and its `package.json` and lockfile. Install matching dependencies there with `npm ci --ignore-scripts`, then run `npm test` from that temporary source root. The existing build creates `dist/cli.js`; CLI tests need that launcher and the real package name/version metadata. This keeps the live checkout's `dist` unchanged. Remove the temporary copy afterward.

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
- `pre-push` runs `npm test`, which rebuilds and runs the full Node test suite.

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
npm publish
git push --follow-tags
```

Create the matching GitHub Release from the generated `vX.Y.Z` tag and copy the changelog entry into the release notes.

## Phone inbox checks

The `web/` page has no build step: edit it and reload. `npm test` covers the server, projection, push code, Markdown parser, and transcript merge, but not the page in a browser.

```bash
npm run test:web                              # build, then every browser check
node scripts/web-check.mjs "Earlier messages" # only checks whose name contains the text; needs a current build
```

`scripts/web-check.mjs` serves the real page from the built server over an in-memory fleet, with no registry, tmux, or Pi, and drives it in Chrome at 390 × 844 with touch. Checks for the tablet layout resize to the tablet step, 760 wide; checks for the list beside the session resize to 1180 × 820, and those that need a mouse or `Enter` to send open their own context without touch through `desktop()`. It is not part of `npm test` and adds no dependency. It uses the Playwright in `PLAYWRIGHT_PATH`, else in this repository's `node_modules`, else in Pi's package directory, and the installed Chrome or the executable in `PLAYWRIGHT_CHROME`. Without Playwright or a browser it prints `WARNING: web check skipped` and exits 0, so read its output before relying on a pass. Run it after any change under `web/` or `src/web/`, and add a check with each page behavior. Check a button that must survive a finger with `press()` (pointer down, a short wait, up), not `click()` or `tap()`: those have no duration, so they pass when the button moves between down and up, as a focus change can make the dock do. Drive keys the same way: `dispatchEvent()` and `KeyboardEvent` never trigger the browser's own activation, so a synthetic `repeat` event cannot show what a held key does to a focused button; call `keyboard.down()` several times, then `keyboard.up()`. `getByLabel()` matches part of a name: give a new control a label that no existing check's label is part of, or use `{ exact: true }`. A harness dependency that answers a fixed value for a field the page also shows from the session (such as one `thinking` level for every session's model list) makes two parts of one screen disagree; answer from the session's row instead. Every sheet and the palette share one `<dialog>`, whose `close` event arrives a task after `close()`: its handler must do nothing when the dialog is open again, or it clears the sheet opened in between; a check that closes one sheet and opens another at once catches it only now and then, so repeat it before trusting a pass. For screenshots, `SHOTS=<dir> node scripts/web-check.mjs screenshots` runs the screenshot checks (`list screenshots`, `palette screenshots`, `view screenshots` for the board, usage and repo grouping), each over a fixed fleet in both schemes; without `SHOTS` they do nothing. Give each new screen a row in the screenshot check for its area rather than writing a separate capture script. Where a fixture stands for a complete rollup that two parts of a screen total (for usage, each day's project rows and model rows), make the totals agree, or the image shows a disagreement that reads as a bug.

`npm test` covers the real guards of web lifecycle writes (restart, fork, delete, group, undo); the browser checks cover their controls and receipts over stubbed writes. `test/web-writes.test.ts` runs the real `webWrites()`, server routes and app functions over a temp Hub directory with a stub `tmux` that logs every call, so no test reaches your registry or tmux server. Each destructive route has two race tests: the conversation replaced after the HTTP check and before the queued step, and replaced after the web's own check and before the app function's last check, as another Hub process would. Both must end with nothing stopped, launched or removed. Check a new guard by removing it once and seeing its test fail.

To open the page by hand against temporary state, create a directory with `tmp=$(mktemp -d)`, run `PI_AGENT_HUB_DIR="$tmp" node dist/cli.js web --port 4791`, and open `http://127.0.0.1:4791` at a phone-size viewport. Remove `$tmp` after stopping the server. iOS behavior, such as Home Screen push, suspended pages, and the keyboard over the dock, needs a real iPhone over `tailscale serve`.

### User-story testing against a disposable Hub

The checks above use a scripted fleet. To test the page on real Pi sessions, as a user would, run a second Hub that shares nothing with yours.

1. Make a short root, `T=$(mktemp -d /tmp/hubt.XXXX)`: the bridge socket path must stay under the 103-byte Unix limit, which the default macOS temp path breaks. Create `$T/sock` first, then `$T/hub`, `$T/agent`, `$T/repo` (a scratch git repository) and `$T/subagents`.
2. Give `$T/agent` its own `settings.json` whose package list holds only this build, the subagent producer and the question tool package. Symlink the real profile's credential and model files into it; never copy or print them.
3. Run every command for the test Hub (tmux, `pi-hub`, `pi`) through `env -i` with only `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `LANG`, `PATH`, `TMUX_TMPDIR=$T/sock`, `PI_CODING_AGENT_DIR=$T/agent`, `PI_AGENT_HUB_DIR=$T/hub` and the producer's own directory variable. `env -u TMUX` is not enough: a shell inside Pi carries `PI_AGENT_HUB_SESSION_ID`, `PI_AGENT_HUB_KIND` and similar, which reach the private tmux server and make a test parent look like a subagent, so its bridge starts read only. Put a directory first on `PATH` with a `pi` link to the real binary if your `pi` on `PATH` is a wrapper that edits your profile.
4. With that environment, start `node dist/cli.js web --port 4791` in a detached tmux session (`tmux new-session -d`), which also starts the private tmux server; never use the port of your own Hub. Before creating Pi sessions, check that `tmux show-environment -g` on that server lists only those variables.
5. Extension check: the page loads; a parent's bridge answers `models` (open the model panel); `GET /api/sessions/<parent>/agents/<child>` for a running subagent returns `identity` and `conversation` (without them the page shows "Conversation not available"). If a bridge check fails, stop and fix the test profile or environment; do not point testers at your own Hub.
6. Teardown: `tmux kill-server` with `TMUX_TMPDIR=$T/sock`, stop the web server by its pid, remove the credential links, then `$T`. Check that no process names `$T`, no row in your own registry names `$T`, your `settings.json` hash is unchanged, and your tmux server lists the same sessions as before.

## Package smoke before publishing

```bash
npm run package:check
npm publish --dry-run
```

## Smoke test with temp state

```bash
TMP=$(mktemp -d)
PI_CODING_AGENT_DIR="$TMP/agent" PI_AGENT_HUB_DIR="$TMP/sessions" node dist/cli.js doctor
PI_CODING_AGENT_DIR="$TMP/agent" PI_AGENT_HUB_DIR="$TMP/sessions" node dist/cli.js list
```

For interactive tests on an isolated tmux server, create a bootstrap session, set the server-global state paths, then launch Hub on that same socket before it creates managed sessions:

```bash
tmux -L pi-hub-smoke new-session -d -s bootstrap
tmux -L pi-hub-smoke set-environment -g PI_CODING_AGENT_DIR "$TMP/agent"
tmux -L pi-hub-smoke set-environment -g PI_AGENT_HUB_DIR "$TMP/sessions"
tmux -L pi-hub-smoke new-session -d -s pi-agent-hub -c "$PWD" "node dist/src/cli.js tui"
tmux -L pi-hub-smoke kill-session -t bootstrap
tmux -L pi-hub-smoke attach-session -t pi-agent-hub
```

Run lifecycle CLI commands such as `add` from a window on that same socket. Run outside it, they create managed sessions on the default tmux server.

A per-command environment override changes the dashboard process but not the isolated server's inherited environment for later managed sessions. Sidebar pins and follow view cannot be tested on `tmux -L`: their nested attach clears `TMUX` and reconnects through the default socket. To test them end to end, isolate the whole server with its own `TMUX_TMPDIR` instead. Create the directory first (`mkdir -p "$TMP/sock"`); tmux falls back to the default directory when it is missing. Then run every tmux command, including the one that starts Hub, with `TMUX_TMPDIR="$TMP/sock"`, `TMUX` unset, and no `-L`. Do not use the default tmux server.
