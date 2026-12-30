# branching-006 · Edit in place

[Conversation branching](../plans/branching-000.md) · [Web guide](../../docs/WEB.md#edit-an-earlier-message) · [Structure](../../docs/STRUCTURE.md#edit-in-place)

**Session:** 01a2c478-ca68-7483-8749-4cc624ea8e04
**Worktree:** `/Users/manager/.local/share/agent-worktrees/branching-006-57acf3a3f20a/pi-agent-hub` and `/Users/manager/.local/share/agent-worktrees/branching-006-57acf3a3f20a/rules`, branch `branching-006` in both; record `/Users/manager/.local/share/agent-worktrees/branching-006-57acf3a3f20a/worktree.json`
**PR target:** main (both repositories)

## What shipped

- **Send here** on the web replaces an earlier message and continues in the same session. It is the main button; **Send in new session** is second.
- While the agent works, compacts, has an open question or has messages waiting, Send here is off with the reason. The text stays and the button comes back by itself.
- `‹ 2/2 ›` under an edited message moves the session between its versions, also after a restart. The next reply continues the version shown.
- Rules restores the step, ticket, goal and plan of the branch Pi moves to. It never renames the session, restarts Focus or brings back an ordinary request.
- A session made by editing a message asks its agent for a new name on the first turn.

## Decisions

- Pi moves only from a command handler, so the bridge runs the move in a hidden command. A command that starts late moves nothing.
- A refusal means nothing was sent. Once Pi has the text, any other outcome is uncertain and is never sent again.
- Other Hub writes are refused until Pi has recorded the edit. A web reply is refused if another page moved the conversation since.
- Versions follow the same earlier message, not the same parent entry, because extensions write entries in between.
- Worktree sessions can edit in place but not fork, so the page checks the two apart.
- Bridge extension protocol is 5: older running sessions need `/reload`.

## Known limits

- Enter pressed in Pi's own terminal at the same moment can start a turn on the moved branch. The edit is then not sent and its text is kept.
- A version left through Pi's `/tree` on an unanswered message cannot be opened from the web; its arrow says why.
- A paused edit can only be copied after the version changes.
- Shortcuts and the next-step key are not tied to the version on screen. This matters only when two pages show one session.
- Not included: files are not restored, no tree view on the web, no Send here in the terminal dashboard.

## Verification

All 13 acceptance criteria passed. Hub: 2,894 Node tests, 759 browser checks, typecheck and package check. Rules: 74 tests. Phone, tablet and desktop renders were inspected in light and dark; no physical phone test.

The real-Pi proof passed all ten steps with Pi 1.12.0 and the changed Rules. Run from the built Hub checkout:

```sh
node agent-work/tickets/branching-002/web-fork.mjs <pi-package-root> <rules-checkout> <playwright-package>
```

## Rollout

Merge and install Rules before Hub. With older Rules the workflow step can be out of date after a move until a restart.
