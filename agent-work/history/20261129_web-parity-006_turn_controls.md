**Feature:** web-parity-006 → Dashboard turn controls
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** branch `web-parity-006`, set by the orchestrator
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Dashboard turn controls

**Status:** done. `npm test` 2035/2035 pass; `npm run test:web` all checks passed, no skip warning.

The terminal dashboard gains three things the web app already had: stop the running turn, Compact as a named action, and context use on the selected card. Mockup section 9. This is the only ticket in the epic that changes the dashboard.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups: `agent-work/decks/web-parity-mockups.html`.

## Outcome

All acceptance criteria met. The real-session check is left to web-parity-007.

- **Stop turn** (`stop-turn`): in the `:` palette and Help, and in the card actions after Reply.
  - Enabled for a live parent whose bound bridge reports busy, also when Hub's status reads idle or waiting. Otherwise disabled with "Pi is not working".
  - Calls `stopSessionRun` through `writeInteraction`; the receipt reads "Stop requested". Pi and tmux stay up; no confirmation.
  - No direct key: reserving one in `RESERVED_DASHBOARD_KEYS` would make a configuration that uses it for a shortcut fail at startup. The approved mockup showed `!`; the maintainer was told at approval.
- **Compact** (`compact`): palette and Help only. Enabled while idle, otherwise "Pi is busy". Sends `/compact` through Reply's send path; a refusal from Pi shows as Rejected with Pi's reason.
- **Shared guard:**
  - `bridgeAvailability(capability, reason)` is shared by Reply, Stop turn (new `stopTurn` capability, `NavigationActions.stopTurn`) and Compact.
  - "write is submitting" also blocks the two new actions (`BRIDGE_WRITES`).
  - Neither action is offered for subagents, stopped sessions or synthetic headers.
- **Exact target:**
  - Command ids carry `:<piSessionId>:<instanceId>`.
  - `writeBound(command, …)` in `sessions-view.ts` (also used by Next skill) acts on the fresh command's target session, and `writeInteraction` refuses a changed bridge identity. A choice made before a Pi restart therefore writes nothing.
- **Palette search:** a substring filter in presentation order whose first match is highlighted. The two actions (`labelSearch`) match only their labels and are emitted after configured shortcuts, so no established action, shortcut, filter or view loses first place. "compact" finds Fork and compact first.
- **Help** draws an action without a key with an empty key column. On the card, a keyless action is one keycap holding its label, with no-break spaces. The unchanged `\S+` parser in `keyItems` keeps it whole when the framed card re-reads its key line.
- **Context use:**
  - The selected card's metadata line (`inboxMetadataLine`) ends with `· ctx N%`, in the warning role from 80 percent.
  - It shows only when no earlier part was dropped or cut, and is absent when unknown or stopped.
  - `toRenderSession` carries `contextPercent`; roster rows are unchanged. `contextUsage` stays live-only.
  - `contextPercent()` in `src/core/heartbeat.ts` is the one percent for `src/web/inbox.ts` and the card.
- **Web:** unchanged except the shared helper. The commands route test asserts that neither `stop-turn` nor `compact` is listed.

## Review

- **Palette order test:** covers every word of every established entry's search text, plus "stop", "compact", "summarize" and "context". The original "summarize" shortcut test passes unchanged.
- **Keyless keycap test:** width-exact, clickable through `cardCommandHits`, and whole under `NO_COLOR`, ascii and nerd glyphs. A click stops the exact parent.
- **code-critic** (job be4f9c0a, 3 passes). Fixed:
  - Bridge-bound ids.
  - Stop turn on a busy card whose Hub status reads waiting.
  - ctx admitted only when nothing before it dropped.
  - Placement after configured shortcuts.
  - The parser change reverted.
- Declined:
  - Passing the fitted key rows to the framed card instead of no-break spaces: it changes more of `layout.ts`, which another branch is redesigning.
  - Reserving a card slot for Stop turn on request, Backlog, Archived or shortcut-filled cards: the plan names the working card only, and the palette always has it.
  - Making a session result whose title matches "stop turn" outrank the action: the documented palette order puts selected-target actions before sessions for every action, and the query is the action's exact label.

## Reflection

- **`docs/STRUCTURE.md` catalog entry:**
  - Help's empty key column.
  - Label-only search and order.
  - Why Stop turn has no key.
  - The bridge-bound ids.
- **`docs/STRUCTURE.md` web entry:** names `contextPercent()`.
- **`AGENTS.md`:** one pointer sentence in "Dashboard Behavior" and one ctx rule in "TUI Rules".
- **`docs/FEATURES.md`:** keys, palette and card text.
- docs-critic (job bde2e44c) accepted, with one decline: keep Stop turn's no-key reason, as the parent asked.

## Discovered Work

None.
