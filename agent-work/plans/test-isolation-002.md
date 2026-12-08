**Feature:** test-isolation-002 → Web Check Isolation
**Session:** 01a22841-04a7-7405-8743-5a0f9da2c6c8
**Worktree:** /Users/manager/.local/share/agent-worktrees/test-isolation-002-db36e49d25ac/pi-agent-hub (branch `test-isolation-002`)
**Start branch:** main
**PR target:** main

Planned by the orchestrator while the user is offline. The user approved "do the important follow-ups cleanly" with draft PRs only: no merge, no install, no live config.

## Outcome

`npm run test:web` gives the same result inside a Hub-managed Pi session as in a plain shell.

Today `npm test` imports `dist/test/setup-env.js`, which deletes inherited `PI_AGENT_HUB_*`, `PI_TMUX_SUBAGENTS_*` and `PI_SUBAGENT_*` variables and points `PI_CODING_AGENT_DIR` at a temporary directory. `scripts/web-check.mjs` does neither. Inside a Hub session `PI_AGENT_HUB_GLYPHS=nerd` is set, and `src/tui/glyphs.ts` reads it when the module loads, so server-rendered glyphs differ from what the checks expect. The last two runs needed `env -u PI_AGENT_HUB_GLYPHS` by hand.

## Confirmed Decisions

- Reuse `dist/test/setup-env.js`; do not copy its regex into the script.
- Resolve Playwright before importing it: `loadPlaywright()` looks in `$PI_CODING_AGENT_DIR/npm/node_modules/playwright`, and setup-env replaces that variable with an empty temp directory. Importing setup-env first would make the check skip with a warning and exit 0, which hides every check. So the order is: resolve and import Playwright, then import setup-env, then import the `dist` modules.
- Keep `PLAYWRIGHT_PATH`, `PLAYWRIGHT_CHROME` and `SHOTS`; they are not `PI_*` and stay honored.

## Exclusions

- No change to `test/setup-env.ts` or to `npm test`.
- No new dependency.

## Reuse

- `test/setup-env.ts` (built to `dist/test/setup-env.js` by `npm run build`, which `test:web` already runs).
- `scripts/web-check.mjs` `loadPlaywright()` and its dynamic `dist` imports.

## Design

```js
const chromium = await loadPlaywright();
const browser = await chromium.launch(...);
// Same isolation as npm test: inherited Hub routing variables would change glyphs or reach live state.
await import(pathToFileURL(join(repo, "dist/test/setup-env.js")).href);
const { createWebServer } = await import(...dist/src/web/server.js);
```

All `dist` imports must come after the setup-env import; check that no `dist` module is imported earlier in the file.

## Implementation Phases

### Phase 1: Isolate

- [ ] Reproduce first: from this worktree after `npm run build`, run `PI_AGENT_HUB_GLYPHS=ascii node scripts/web-check.mjs "Details is folded"` and confirm it fails (ASCII turns the heartbeat separator `·` into `.`, which the check asserts). Nerd glyphs may not change web output (row glyphs are fixed in `web/app.js`; server steppers use Unicode), so ascii is the reproducer.
- [ ] Import `dist/test/setup-env.js` in `scripts/web-check.mjs` after Playwright resolves and before the first `dist` import.
- [ ] The ascii reproducer now passes.
- [ ] Full inherited-env run: `PLAYWRIGHT_PATH` unset, no repo-local Playwright in this worktree, `PI_CODING_AGENT_DIR` pointing at a directory that has Playwright under `npm/node_modules/playwright` (a non-default `mktemp -d` directory whose `npm/node_modules/playwright` is a symlink to `~/.pi/agent/npm/node_modules/playwright`, so the run proves `PI_CODING_AGENT_DIR` is honored rather than the `~/.pi/agent` fallback; remove it afterwards), plus sentinel values `PI_AGENT_HUB_GLYPHS=ascii PI_AGENT_HUB_DIR=/nonexistent PI_TMUX_SUBAGENTS_X=1 PI_SUBAGENT_X=1`. It passes with a nonzero check count equal to a clean `env -u PI_AGENT_HUB_GLYPHS npm run test:web` run, and prints no skip warning.
- [ ] Update the `scripts/web-check.mjs` paragraph in `docs/DEVELOPMENT.md` with one clause: it clears inherited Hub variables like `npm test`.

## Acceptance Criteria

- [ ] `npm run test:web` passes with `PI_AGENT_HUB_GLYPHS=nerd` and other inherited `PI_AGENT_HUB_*` variables set, as in a Hub session.
- [ ] It still finds Playwright through `PI_CODING_AGENT_DIR` with `PLAYWRIGHT_PATH` unset and runs every check (no skip warning, same nonzero check count as without the variables).
- [ ] `npm run typecheck` and `npm test` still pass.

## Discovered Work

## Reflection Candidates

- `docs/DEVELOPMENT.md` web check paragraph (covered in Phase 1).
