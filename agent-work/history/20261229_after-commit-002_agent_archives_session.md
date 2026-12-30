**Feature:** after-commit-002 → Agent archives session
**Session:** 01a2c48f
**Worktree:** `/Users/manager/.local/share/agent-worktrees/after-commit-001-817083e142d2/hub`, branch `after-commit-001`
**Start branch:** main
**PR target:** main

## What You'll Get

**Changes:** you can ask an agent to file its own session, such as "merged, clean up and archive".

**Looks like** (approved 2026-12-29):

```
You:   merged, clean up and archive
Agent: cleans up and checks it
Agent: marks this session Done
Hub:   row moves to Archived
```

**Adds:** one agent tool in the Hub extension, `move_session`. The closest existing pieces are the `A`, `B` and `U` keys, which an agent cannot press.
**Removes:** nothing.
**Not included:** changing other sessions; deleting or stopping sessions; automatic archiving.

## Acceptance Criteria

- [x] Done, Abandoned, Backlog and Active give the same result as the user's own keys.
- [x] The tool can only change its own session.
- [x] Subagents do not get the tool.
- [x] The agent is told to use it only when the user asks, never on its own judgment.
- [x] If cleanup fails, the agent tells the user and leaves the session active.
- [x] Pi keeps running, and `U` restores the row.

## Reuse

`SessionsController.closeSession()`, `moveSessionToBucket()` and `restoreSessionBucket()` (`src/app/controller.ts`), which the dashboard and web already share; the extension entry (`src/extension/index.ts`).

## Approach

- `move_session({ to: "done" | "abandoned" | "backlog" | "active" })`. There is no session parameter: the ID comes from the managed launch environment, and the Pi conversation ID guards against a replaced session.
- It is registered only for a managed parent. The controller is imported when the tool runs, so ordinary startup does not load it.
- The registry is read without `refresh()`, which would run dashboard-only pruning. The current bucket and outcome go into `restoreSessionBucket()` as `expected`, since it does nothing without them on an empty controller. The controller takes its own lock.
- A closed session refuses Backlog or another outcome, as the keys do; `active` reopens it.
- The terminal dashboard closes the session's pin at its next refresh, as after an archive from the web (`newlyArchivedPins()`).
- The failed-cleanup rule is tool guidance: Hub cannot see whether a cleanup worked.

## Verification

Tests cover the four moves, the own-session limit and the conversation guard. In an isolated Hub state a real Pi agent did not archive when told only that the work was finished, then archived and restored when asked.
