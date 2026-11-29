**Feature:** web-011 → Web session controls
**Branch:** `web-011` (from and into `web-integration`; epic `web-000`)
**Visual reference:** `agent-work/decks/web-refresh-mockups.html` sections 5–9

# Web session controls

Added the session summary in three hosts, model and thinking effort, read-only subagents, and Compact/Reload keys to the web app, then rewrote its docs. No file under `src/tui/` changed; no new dependency; `pi-tmux-subagents` unchanged.

## What was built

- **Summary hosts** (`web/app.js` `syncCard(root, host)`, one renderer): bottom sheet below 820; from 820 one `.card-host` node under the readout (open state is page memory per session) or, by `@container stage` on the new `#stage` wrapper, in the right margin when the chat has room for 68ch + gap + 300px, where `#app` widens and the readout line hides. A sheet left open moves into the page when the window widens. The readout is a `div` with a full-strip `.readout-hit` button, so `↳N` is a sibling button. Disclosure: GOAL, DOING (else DONE/NEXT), rail, NOW and the open list item ±1 at rest; "Show N more" for the list window and LOG; SAID two lines then "Show all". Compact and Reload show only while Pi is idle and send `/compact` and `/reload` through `reply`. `i` toggles the sheet or drop-down and focuses the margin card. The reading position is anchored across width changes.
- **SAID:** server forwards the bridge's bounded `lastMessage` in the selected session's detail only.
- **Model and effort:** bridge `models` read (`sessionModels()`: scoped models when configured, else available; at most 60, current always listed, overlong ids left out) and `set-model` write (`provider`, `model`, `thinking?`). `thinkingLevels()` mirrors Pi's `getSupportedThinkingLevels` for display and validation. Validation before any change; the current model is accepted even outside scope; after an awaited switch the target, branch and live model are re-checked before setting effort, else Delivery unknown. Routes `GET …/models` (bound target in query, on demand) and `POST …/model`. Page: model and effort keys beside the reply box from 820, a focus-only tool row on phone; one panel (popover from 820, sheet otherwise or without `popover` support) with radio list, filter above 8, level keys, idle/busy note, receipt.
- **Subagents:** `card.subagents` = direct children `{ id, name, status, task?, step?, age? }`, running first, at most 24; `runningSubagents` still counts running descendants. `↳N` and SUB open RUNNING/DONE (folded) list. Read-only view at `#/s/<parent>/a/<child>`: `Parent / child` band, child readout and conversation, "Read only" + Open parent, no lifecycle actions. Server `GET /api/sessions/<parent>/agents/<child>` (+ `/conversation`) via `inboxChild()` (parent must be the child's top-level owner and not archived); `identify` bridge request (managed id only → `piSessionId`, `instanceId`); paging re-checks identity (409 on replacement, 503 on read failure). All POST routes, `findSession()`, `interactionTarget()` and dashboard interaction targets stay parent-only. Extension starts the bridge in mirrored subagents with `readOnly` (answers `state`, `read`, `identify`; everything else "Subagents are read only"); a failed socket start in a child is ignored.
- **Docs:** FEATURES and CONFIG "Web app" (anchor `#web-app`), README line, STRUCTURE web entry and subagent pointer, AGENTS.md compatibility bullet.

## Deviations accepted by the parent

1. `set-model` carries the model id as `model` (the envelope's `id` is the request id).
2. A child bridge also refuses `models`.
3. `identify` carries only the managed id.
4. The old test that detail never carries `lastMessage` now asserts it does (SAID).
5. A child's card uses its task as GOAL when it has no progress note.

## Real preflight

Disposable Hub per `web-012.md` "Test Hub" with `anthropic/claude-haiku-4-5`: a parent's bridge answered `identify` and `models`; a real `probe` subagent launched through `tmux_subagent` loaded the Hub extension via the package list, and its bridge answered `identify` and `read` and refused `send-message` and `models`. Teardown left no process naming the root, the real settings unchanged, the default tmux server unchanged and no live registry row naming the root.

## Verification

- `npm test` 1954/1954; `npm run test:web` 72 checks, three clean runs, no skip warning. New checks cover the three hosts at 390/820/1180/1440, disclosure, Compact/Reload, model panel and filter, phone tool row, popover fallback, subagent list and child view, no-bridge child, sheet-to-page move and reading position.
- Review: code-critic 3 passes, 12 findings fixed (popover and `:has()` fallbacks, out-of-scope current model, model switched under `set-model`, grandchild 404, sheet doubling on resize, split width cap, child history lost on failed poll and paging, hidden model receipt, reading anchor, flaky narrow-readout check). docs-critic 2 passes, all findings applied.

## Discovered work

- Web app resize anchor: inside one very long paragraph that starts above the band, a resize can move the reader back to the paragraph's start. Fix: anchor on a visible text position. Deferred with parent approval; parent to log.

## Reflection outcomes

- `web-012.md` Test Hub now uses `env -i` with only the recipe's variables and a `$T/bin/pi` link, and its teardown check is "no live registry row names `$T`" plus an unchanged real `settings.json`.
