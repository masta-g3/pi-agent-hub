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

- [ ] Dashboard: `d` on an ended subagent removes it at once, without a question. `d` on the fold line removes all it stands for. `z` brings back exactly what the last `d` took.
- [ ] The fold line can be reached with the keyboard and the mouse; on it no action for a session works, and Enter still opens and closes it.
- [ ] Web: an ended subagent's page and the fold line offer Remove and Remove all, with Undo in the receipt.
- [ ] Failed subagents, which stay in view, can be removed one by one the same way; Remove all takes only what the line counts.
- [ ] Nothing on disk is deleted: saved answer, conversation and producer files stay. The dashboard and web lists stay separate.
- [ ] A removed subagent does not come back on a refresh. One that runs again shows again.
- [ ] Undo skips a subagent whose parent is gone and says so. Deleting a running subagent works as before.
- [ ] After a removal the selection moves to a sensible neighbour, and an open page of a removed subagent goes to its parent.

## Reuse

`SessionsController.ended`, `keepEndedHelpers()`, `attachedHelpers()` and `removeSession()` in `src/app/controller.ts`; `endedFolds`, `foldsAway()` and the synthetic headers' keyboard and guard rules in the dashboard; the `delete` action in `src/tui/dashboard-commands.ts` and `undoLastChange()`; the web's undo tokens (`UNDO_TTL_MS`, `/api/undo`), `endedOpen` and `microRow()`.

## Approach

- Removal is controller memory, like the ended list itself: ids with the time they ended. A refresh keeps them out; a later run of the same id, or an ending after that time, clears the mark. The limit per parent counts what is left.
- The controller returns what it took, and undo gives exactly that back. The dashboard's undo is a registry change today: let it hold either kind without a second undo key or slot.
- The fold line joins the existing synthetic targets, so guards, hit map and selection repair are shared. No new projection.
- Web routes take the parent and exact child ids shown, never "all" by name, so a subagent that ended meanwhile is not taken. Undo uses the same token store and expiry. Writes to a running subagent stay refused as today.
- Label it `Remove`, not Delete, wherever an ended subagent is selected.

## Implementation Phases

### Phase 1: Memory
- [ ] Test and add remove and restore of ended subagents to the controller

### Phase 2: Dashboard
- [ ] Test and add the fold line as a target, `d` on it and on a row, and `z`

### Phase 3: Web
- [ ] Write failing web checks, then add Remove, Remove all and Undo on phone and desktop

### Phase 4: Close
- [ ] Fix the flaky web check "finished subagents fold": give its ended rows one shared time (each has its own `Date.now()`, so `done-0` can fall past the limit of 8)
- [ ] Update CHANGELOG, Help, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time
