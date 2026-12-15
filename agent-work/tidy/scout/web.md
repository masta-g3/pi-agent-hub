# Web area scout (src/web/*, web/*)

Bottom line: the web area is already dense. Its helpers are reused, and I found no dead top-level code in `web/*.js`: every top-level name in app.js, markdown.js and chat.js is referenced. Only one candidate comes close to the 60-line bar (#1). The rest are groups of 15–40-line extractions. Ranked by impact:

## 1. Server POST routes: one guard plus a route table instead of an if-chain
- Files: `src/web/server.ts` `createWebServer` → `routes`, lines ~261–285 (child paging), ~347–362 (parent paging), ~400–560 (session POST chain).
- Evidence:
  - The `body.piSessionId !== undefined && typeof … !== "string"` → 400, then `session.piSessionId !== expected.piSessionId` → 409, is written three times (424/429, 454/456, 498/500). `resume` (415) and `read` (507) repeat a variant of it.
  - About 12 `const fn = deps.x;` aliases (resume, lifecycle, restart, fork, rename, moveGroup, remove, run, stop, setModel, create, undo) exist only for closure narrowing.
  - `async () => {}` is passed as `after` 9 times, and `() => deps.touch(session.id)` is passed 8 times.
  - Cursor parsing (`before`/`branch` length checks) and the `CURSOR_GONE ? 409 : 503` mapping are copied between the child route and the parent `conversation` route.
  - `error instanceof Error ? error.message : "Session interaction unavailable"` → 503 appears 5 times. `errorMessage()` already exists in `src/tui/dialog.ts:301`.
  - The 400 guard `!sessionRoute?.[2] || … "conversation" || "models" || "site"` exists only because GET and POST share one regex.
- Proposal:
  - Add a `shownPi(body, session)` helper that returns `expected` or throws.
  - Add a `cursorParams(url)` helper and a `pageOr(err)` helper, and use them in both paging routes.
  - Make `after` optional, defaulting to a no-op, and add a `touching` flag or a `touch` constant.
  - Replace the `sessionRoute[2] === …` chain with a `Record<action, (session, body) => Promise<void>>` that is looked up once. A missing handler gives 404, as it does today.
  - Keep every status code, message and check order exactly as now. Refusal order matters to the tests.
- Estimated net: src −45 to −60; test 0.
- Risk: medium (check ordering, 404 versus 400 precedence). Covered by `test/web-server.test.ts` (1165 lines, all routes), `test/web-writes.test.ts`, and `scripts/web-check.mjs`.
- Cross-area: none. `run-web.ts` `webWrites` is unchanged.

## 2. app.js: repeated band, glyph and key DOM builders
- Files: `web/app.js`.
  - Search icon button, 5 copies: 1378, 1461, 2332, 3568, 3799.
  - "Next request" `?N ›` / `Next · N` button, 3 copies: 2030, 2352, 3798.
  - Status/attention glyph span with the `request`/`fault`/`live` class ternary, 6 copies: 878, 938, 2771, 3480, plus the readout state segment in 2265 and 3804. Each copy re-derives `status === "running" || "starting"`, which appears 9 more times.
  - The readout "ro-state" segment is copied between `syncReadout` (2264) and `syncPreview` (3803).
  - Tier digest wording with the `health … s` plural, 2 copies: 1344, 3846.
- Proposal: add `searchKey(extraClass)`, `nextKey(count, face, onclick)`, `stateGlyph(row)`, `live(row)` and `stateSegment(session)`. Each call site becomes one call with identical classes and attributes.
- Estimated net: src −30 to −40; test 0.
- Risk: low if attributes are copied exactly. Note that `title` and `aria-hidden` differ per site and must remain parameters. Covered by `scripts/web-check.mjs` (268 checks, DOM-level).
- Cross-area: `scripts/web-check.mjs` has uncommitted edits by another agent. Avoid touching both files at once.

## 3. app.js: write bodies are built by hand in many places
- Evidence: `write()` has 23 call sites.
  - Restore body: `cardActions` (3052) and `runAction` (3134).
  - Mark read: `markRead` (703) and `runAction` (3132).
  - Compact reply: `cardActions` (3050) and `runAction` `reply()` (3122).
  - `{ piSessionId: shown.piSessionId, … }` appears 11 times.
  - `postPush` (3978) and the New-session fetch (4277) re-implement `post()` (552) without its receipt mapping.
- Proposal:
  - Make `runAction`'s `mark-read`, `restore` and `web:compact` entries call shared `markRead`, `restore(shown, section)` and `compact(shown)` helpers that `cardActions` also uses.
  - New session can use `post("/api/sessions", body, { timeout: 60_000 })` and map `kind` to its current receipt. Its accepted/unknown/rejected text must stay as now, including the 200-without-id case being "unknown".
- Estimated net: src −20 to −25.
- Risk: low/medium. The `post` reuse changes the lost-response path to `kind: "unknown"`, which is the same receipt today. Covered by web-check write/receipt checks.
- Cross-area: none.

## 4. app.js: model and subagent panels share the host mechanism
- Files: `openModels`/`closeModels`/`renderModels` guard (2551–2596, 2668–2678) and `openSubs`/`closeSubs`/`renderSubs` guard (2737–2760).
- Evidence: each pair duplicates the same steps:
  - pick `panelHost()`
  - position the popover or `openSheet(NAME, …)`
  - close: `hidePopover` if pop, `leaveSheet` if a sheet is still open
  - render guard: `entry.host === "sheet" && !entry.open?.()` → clear, then `root = host === "pop" ? pop : settings.lastChild`
- Proposal: add `showPanel(entry, pop, name, sheetClass, place)`, `hidePanel(entry, pop)` and `panelRoot(entry, pop)`. Keep focus-return and placement as per-panel callbacks.
- Estimated net: src −15 to −20.
- Risk: medium. Popover and sheet history are fragile, and the CSS 760 boundary is involved. Covered by web-check model and subagent panel checks.
- Cross-area: none.

## 5. inbox.ts: three local `optional` helpers and two child-row builders
- Files: `src/web/inbox.ts`.
  - `optional` is defined three times: in `inboxChildRow` (398), `inboxCard` (436) and `inboxSession` (514). The only difference is the default limit.
  - `listChild` (338) and `inboxChildRow` (395) both build `name: boundedText(agentName ?? title, 60) ?? id` and the step.
  - "running" is spelled four ways (298, 442, 559, 572), while `running()` already exists.
  - `inboxSession`'s step-state ternary (539–542) re-implements the positional rule of `workflowStepMarker` (`src/tui/layout.ts:1364`).
  - `inboxDetail` and `inboxChild` repeat the projection plus owner check.
- Proposal:
  - Use one module-level `optional(key, value, limit)`.
  - Add a `childName(child)` helper.
  - Use `running()` everywhere.
  - Add a small exported `stepState(workflow, index)` in core and use it in both inbox.ts and layout.ts `workflowStepMarker`.
- Estimated net: src −20 to −25; test 0.
- Risk: low. Covered by `test/web-inbox.test.ts` (736 lines, snapshot shapes).
- Cross-area: the `stepState` part touches `src/tui/layout.ts` (TUI owner).

## 6. Small dead exports (zero behavior)
- Exported but only used in their own file (verified with rg across src, test, web and scripts):
  - `INBOX_ARCHIVED_LIMIT` (inbox.ts)
  - `deleteRefusal` (commands.ts)
  - `WEB_PING_MS` and `WEB_BODY_CAP` (server.ts)
  - interfaces `InboxLane` and `InboxDetails`
- `openSettings()` (4341) only wraps `renderSettings()`.
- Removing the `export` keywords saves about 0 lines. The `openSettings` wrapper saves about 3. Do this only as part of another edit.

## Checked and not worth it
- **CSS (app.css, 1228 lines):** only about 10 exact-duplicate declaration blocks, all 1–2 lines. The scattered `@media (min-width: 760px)` and `(hover: hover)` blocks could be merged for about 10–15 header lines. Reordering cascade-sensitive rules is a real risk for little gain.
- **Time formatters** (`runTime`, `workedLabel`, `ageShort`, `untilLabel`, `ageSince`): their outputs differ ("<1m" vs "0s", "d" units). Merging them changes output bytes.
- **`loadAsks` vs `loadPaneDetail`:** both make the `?conversation=0` read with binding checks. Their scopes differ (up to 8 rows vs the held pane, and a refresh on reconnect). Unifying their caches risks behavior changes, for about 20 lines.
- **theme.ts, push.ts, markdown.js, chat.js, sw.js:** already minimal, with no duplication against core.

Total estimated lines removable in this area: about 130–170 src lines (no test reduction); none of the candidates alone reliably reaches 60 lines.
