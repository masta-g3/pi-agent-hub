**Feature:** test-isolation-002 → Web Check Isolation
**Branch:** `test-isolation-002` (PR target: main)

## Outcome

`npm run test:web` gives the same result inside a Hub-managed Pi session as in a plain shell. Before, inherited variables such as `PI_AGENT_HUB_GLYPHS` changed server-rendered glyphs and failed checks, so runs needed `env -u PI_AGENT_HUB_GLYPHS` by hand.

## Implemented

- `scripts/web-check.mjs` imports `dist/test/setup-env.js` (the same isolation as `npm test`) after Playwright resolves and the browser launches, and before every `dist` import.
- Order matters: `loadPlaywright()` reads `PI_CODING_AGENT_DIR`, which setup-env replaces with an empty temp directory. Importing setup-env first would make the check skip with exit 0.
- `PLAYWRIGHT_PATH`, `PLAYWRIGHT_CHROME` and `SHOTS` stay honored.
- `docs/DEVELOPMENT.md` web-check paragraph notes that the check clears inherited Hub variables as `npm test` does.
- No change to `test/setup-env.ts` or `npm test`; no new dependency.

## Verification

- Reproducer `PI_AGENT_HUB_GLYPHS=ascii node scripts/web-check.mjs "Details is folded"` failed before, passes after.
- `npm run test:web` with `PLAYWRIGHT_PATH` unset, a temp `PI_CODING_AGENT_DIR` linking Playwright, and `PI_AGENT_HUB_GLYPHS=nerd|ascii`, `PI_AGENT_HUB_DIR=/nonexistent`, `PI_TMUX_SUBAGENTS_X=1`, `PI_SUBAGENT_X=1`: 187 checks, no skip warning, same count as a clean run.
- `npm run typecheck` clean; `npm test` 2141 pass.
- code-critic: no actionable issues.

## Reflection

No further guidance or follow-up ticket needed.
