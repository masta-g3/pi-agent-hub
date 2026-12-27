**Feature:** feedback-009 → Remove finished subagents
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-009-8f46484de834/hub, branch `feedback-009`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: finished subagents can be cleared from the list, one or all, with undo.

**Looks like**

```text
  3 finished
    scout-turn-outcome     d  removes this one
    plan-critic-001
  d on the "3 finished" line: removes all three
```

**Adds**: `d` for an ended subagent and for the fold line on the dashboard; Remove and Remove all with Undo on the web.
**Removes**: the `already ended` refusal.
**Not included**: deleting any file, removing running subagents, one shared list for dashboard and web.

## Acceptance Criteria

- [x] Dashboard: `d` on an ended subagent removes it at once, without a question. `d` on the fold line removes all it stands for. `z` brings back exactly what the last `d` took.
- [x] The fold line can be reached with the keyboard and the mouse; on it no action for a session works, and Enter still opens and closes it.
- [x] Web: an ended subagent's page and the fold line offer Remove and Remove all, with Undo in the receipt.
- [x] Failed subagents, which stay in view, can be removed one by one the same way; Remove all takes only what the line counts.
- [x] Nothing on disk is deleted: saved answer, conversation and producer files stay. The dashboard and web lists stay separate.
- [x] A removed subagent does not come back on a refresh. One that runs again shows again.
- [x] Undo skips a subagent whose parent is gone and says so. Deleting a running subagent works as before.
- [x] After a removal the selection moves to a sensible neighbour, and an open page of a removed subagent goes to its parent.

## Reuse

`SessionsController.ended`, `keepEndedHelpers()`, `attachedHelpers()` and `removeSession()` in `src/app/controller.ts`; `endedFolds`, `foldsAway()` and the synthetic headers' keyboard and guard rules in the dashboard; the `delete` action in `src/tui/dashboard-commands.ts` and `undoLastChange()`; the web's undo tokens (`UNDO_TTL_MS`, `/api/undo`), `endedOpen` and `microRow()`.

## Approach

**Memory**
- A removed subagent stays in the controller's `ended` list with a hidden mark; every projection for display, counts and folds leaves it out. So a refresh cannot bring it back, a removed subagent that is itself a parent still links its own subagents to their owner, and undo only clears the mark. Only named rows are hidden, never their descendants.
- The per-parent limit trims hidden rows first. Pruning with the parent stays as it is, so marks need no store of their own.
- A new registry row with the same id replaces the ended entry, as today, and its next ending shows. Bind removal and undo to the exact ending, not the id alone, and make the mark survive an `endedHelper()` read already on its way.
- Undo restores the endings it took that are still in the list, and reports how many it could not.

**Dashboard**
- The fold line already has a mouse hit (`ended-fold`). Give it its own selection beside the synthetic headers, placed from the same visible tree order as the renderer, in Status, Repo and board. A click selects it and toggles, Enter toggles, `d` removes. No session action, card or evidence applies to it.
- The fleet and board windows keep the selected fold line in view, as they do a selected row. When it goes, the selection moves to a visible neighbour, else the owner.
- `z` keeps one slot: a tagged entry that is either the registry change of today or a removal. Only a successful undoable action replaces it.

**Web**
- The fold's payload names its exact members and their endings, bounded by the per-parent limit; the list still draws at most eight. The server checks that same set against its own controller, so one that ended meanwhile is not taken.
- One parent route takes remove for the named endings, behind the existing Origin and JSON guards; Undo uses the token store as it is. They are buttons on the row and page, not palette actions: `WEB_ACTIONS` and the subagent read routes do not change.
- After a removal an open page of that subagent goes to its parent, and the receipt with Undo sits on the parent or the list, not on the line that went away.
- `AGENTS.md` gets the exception in one sentence: the web may hide and restore ended subagents in its own memory; it touches no bridge, registry or file. feedback-011 changes the same rule later.

Label it `Remove`, not Delete, wherever an ended subagent is selected.

## Implementation Phases

### Phase 1: Memory
- [x] Test and add remove and restore to the controller: refresh, race with a read, removed parent of a live subagent, run again, limit

### Phase 2: Dashboard
- [x] Test and add the fold line as a target, `d` on it and on a row, and `z`

### Phase 3: Web
- [x] Write failing web checks, then add Remove, Remove all and Undo on phone and desktop

### Phase 4: Close
- [x] Fix the flaky web check "finished subagents fold": give its ended rows one shared time (each has its own `Date.now()`, so `done-0` can fall past the limit of 8)
- [x] Update CHANGELOG, Help, `docs/FEATURES.md` and `docs/WEB.md`
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Progress (execute, 2026-12-26)

**Done and passing (`npm test` 2723 pass, 1 skip, after Phase 2)**
- Memory: `removeEnded()` / `restoreEnded()` in `src/app/controller.ts`; the mark is `removed` on the private `EndedHelper` row; an ending is `HelperEnding {id, at}`. A removed parent's own helpers get `listedUnder` (runtime only, `parentId` unchanged), read through `listedParent()` in `src/core/session-tree.ts`.
- Dashboard: the fold line is a `ListHeader` (`ended-fold`), model input `selectedEndedFold`; `d` on it is catalog command `fold:<parent>:remove:<endings>`, action `remove-ended`; on a row it is `delete`, labelled `Remove`, with the ending in its ID. `RemovedHelpers` and `missedRestore()` in `src/core/session-undo.ts`. Tests in `test/remove-ended.test.ts`.
- After `d` the selection goes to the next session row of the same tree, else the one before; never the fold line, whose `d` takes more.

**Web: written, with server, inbox and write tests passing**
- Server: `POST /api/sessions/:parent/remove-agents {endings}`; `/api/undo` can answer with a `note`.
- Page: `removeHelpers()`, `leaveChild()`, `here` receipts on the parent's list row, `x` on ended micro rows, `Remove all` beside the fold line, `Remove` in a subagent page's bottom strip.
- Web check "Remove takes an ended subagent..." (run with `SHOTS=agent-work/tickets/feedback-009` for the four screenshots); the flaky fold check has one shared time.

**Closed**
- `npm test` 2728 pass, 1 skip after review; `npm run package:check` and `npm run test:web` (all checks) pass, one at a time.
- Evidence in `agent-work/tickets/feedback-009/`: fold line and receipt at 390 and 1440, `dashboard-frames.txt`.
- Criteria are covered by `test/remove-ended.test.ts` (dashboard, undo, neighbour), `test/controller.test.ts` (refresh, run again, files, limit), `test/web-server.test.ts` and `test/web-writes.test.ts` (route, undo, parent gone, files), and the web check "Remove takes an ended subagent...".
- `docs/STRUCTURE.md` also got half a sentence, as it said what the fold line is.

## Review (2026-12-26)

- Three code-critic passes. Fixed: `listedUnder` no longer sticks after undo; a late read never replaces a known ending; rows above a working subagent stay past the 20 limit; the page of a removed subagent leaves only when its own read finds it gone, and Back still leads to the list; a Remove that failed or timed out says so.
- Shared: `endedFoldAfter` in `buildDashboardProjection()` places the fold line for renderer and navigation; the filter in `session-tree.ts` uses the tree index in place of two walkers.
- Kept: the web lists direct subagents only (`docs/WEB.md`), so one nested under a removed subagent stays counted but is not listed, as before. The dashboard lists it and its fold line removes it.
- A selected fold line leaves the card side blank, as a selected tier header does.

## Reflection (2026-12-26)

- Applied: `docs/STRUCTURE.md`, `docs/FEATURES.md`, `docs/WEB.md` and one clause in `AGENTS.md` now match the code after review (limit, hidden mark, `listedUnder`, fold line target, undo). One docs-critic pass.
- No action: the synthetic-header sentence in `AGENTS.md` is still correct. No follow-up tickets.
