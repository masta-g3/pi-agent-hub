**Feature:** tidy-006 → Sessions view
**Branch:** `tidy-006` → `tidy-integration` (epic `agent-work/plans/tidy-000.md`)

# Sessions view

Behavior-frozen tidy of `src/tui/sessions-view.ts`, from the scout report `agent-work/tidy/scout/sessions-view.md`.

## Done

- **Pane actions:** `runSyncAsyncAction` and its nine handler bags became the private `runPaneAction(action, onSuccess)` (pin, slot, follow, focus, close, resize, return, focus-pinned). It keeps the old behavior: no pending text shows, and the message clears after the success handler. `syncPiNameSelected` uses `runAction`, now generic `<T>`. `resetNotice()` replaces 12 copies of clear-restart, clear-flash, clear-message.
- **Selection:** `selectedHeader?: ListHeader` (archive disclosure, tier section, repo header) replaces three fields; the release cue keeps its own flag. Helpers: `isListHeader`, `listTargetValue` (bare value, for selection changes as before), `listTargetKey` (kind-prefixed, for double-click identity only), `sameHeader`, `toggleHeader`, and a `selectedRepo` getter. `buildRenderModel` inputs are unchanged.
- **Keys and dialogs:** `runKey(data, commands?)` replaces six command-key lookups and `activateFleetSelection`. The seven one-call `startXDialog` wrappers are inlined as `openDialog(...)`.
- **Mouse:** one `hits?: SessionsLayout` replaces 14 hit-map fields. It is reset every frame, set only when the fleet renders, and has no footer while a dialog or the conversation is open. `spans()` and `isDoubleClick()` replace the repeated range and double-click checks.
- **Dead code:** the `actions.acknowledge` fallback, `liveCapability`, an unused import, the always-true key check in `completeFullScreenReturn`, and the framed `replaceFooter` branch (unreachable: the dashboard is frameless) are gone. `hasKeptPane`, `renderConversationHeading` and the `archive-section` constant and types are module-private. Local `padVisibleLine`/`truncateVisible` copies were replaced by `pad`/`truncate` from `layout.ts`. The six `errorMessage` imports now come from `../core/atomic-json.js`; the `dialog.ts` re-export is gone.

## Skipped

- Merging the theme and picker load pairs: `q` cancels only a theme load.
- `acknowledgeAndAttach`, theme and picker loading through `runAction`: different step order, error escape and cancel tokens.
- Merging the three settings toggles, a `treeDisclosureSet()` helper, merging the release-cue and header input branches, the `project:skills`/`skills` case pairs: no simpler result.
- Typed dialog input/render map: per-kind signatures differ, so it needs a lambda per kind and a cast.
- Help frame through `frameBox`: it styles border glyphs separately, so themed bytes differ.

## Deviations (approved by the parent for the user)

1. `runPaneAction` instead of `runAction` for the former `runSyncAsyncAction` callers (`runAction` would show pending text).
2. Three selection fields merged, not four; the release cue is not a header.
3. Typed dialog map skipped.

Net `src/` reduction: 190 lines, below the 250 estimate (estimates are not gates per epic Decisions).

## Review

code-critic found that prefixed keys changed when a refusal flash clears if a session id equals a header value (session `quiet`, QUIET header). It was fixed by comparing bare values, with a regression test. It also found an extra scan in `normalizeListSelection`, which was fixed. Deferred: the rename hand-off builds the dialog context before refusing a subagent; the message and return value are the same.

## Verification

- `npm run typecheck`; `npm test` 2207 pass: baseline 2206 plus the regression test. Test edits: two tests use `acknowledgeSession`; five read `hits` or set `selectedHeader`.
- Frame proof: `agent-work/tickets/tidy-006/` (`drive.mjs`, `compare.sh`, `README.md`) rendered scripted key and mouse sessions through the base and new builds. Output was byte-identical in Unicode and ASCII glyphs (240,496 lines and 796 action calls each). A temporary throw and a 3,920-layout ASCII sweep showed the framed `replaceFooter` branch is unreachable.
- Lines on base `1c747df` → after: src 28703 → 28513, test 35625 → 35639, web 6322, scripts 8308.

## Reflection outcomes

No doc names a removed or privatized symbol. The scout report's claim that `runSyncAsyncAction` equals `runAction` was wrong; recorded here. The frame driver is kept for tidy-009.
