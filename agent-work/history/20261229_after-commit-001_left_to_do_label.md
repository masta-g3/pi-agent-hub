**Feature:** after-commit-001 → Left-to-do label
**Session:** 01a2c48f
**Worktree:** `/Users/manager/.local/share/agent-worktrees/after-commit-001-817083e142d2/{hub,rules}`, branch `after-commit-001` (record: `worktree.json` beside them). after-commit-002 is built on the same branch, as its own commit.
**Start branch:** main (both repositories)
**PR target:** main (both repositories)

## What You'll Get

**Changes:** after Commit, a session says what is still left: Merge, Clean up or Check. The agent records it; Hub shows it.

**Looks like** (approved 2026-12-29):

```
BEFORE                                AFTER
 plaza                     2h          plaza              Merge  2h
 Monterrey contacts                    Monterrey contacts

                                       plaza           Clean up  2h
                                       Left-out word speed

                                       hub   Merge 1 · Clean up 2  2h
                                       Edit In Place

Opened session or selected card:       Left to do   Merge · PR #42
```

**Adds:** an optional `remaining` list in the generic Hub context, and one Rules tool, `set_remaining`. The closest existing piece is the worktree snapshot; it needs a worktree and has no place for a plain branch PR. The workflow lens summary goes away when the workflow is cleared.
**Removes:** nothing.
**Simpler option:** wording the existing `⇡` worktree mark. Rejected: it misses PRs without a worktree.
**Not included:** checking GitHub for merges; a new workflow step; labels for sessions already done.

## Acceptance Criteria

- [x] Web list, web board, terminal list and terminal board show the label.
- [x] It works with or without a worktree.
- [x] A failed cleanup shows `Check`.
- [x] Several repositories show counts.
- [x] The label stays through follow-ups and a cleared workflow, until the agent updates it.
- [x] With nothing left, or without Rules, there is no label.
- [x] The label never moves a row, notifies the user or archives anything.

## Reuse

- Hub: `parseSessionContext()` (`src/core/session-context.ts`), `renderSessionRow()` and card fields (`src/tui/layout.ts`), `rowFacts()` and `cardField()` (`web/app.js`), `inboxSession()` and `inboxCard()` (`src/web/inbox.ts`).
- Rules: `contextSnapshot()`, `parseContext`, `publishContext()` (`extensions/workflow-runtime/`), `skills/commit/`.

## Approach

- Contract: `context.remaining: [{ label, detail? }]`, 1 to 16 items, label up to 16 characters, detail up to 80. Hub validates it apart from the rest, as `worktree` is: a malformed list hides only itself.
- Hub gives no label a meaning. One pure function in core groups equal labels in first-seen order; both front ends use it. One item reads `Merge`. Any count above one shows counts on every label.
- Quiet tone: it is a fact, not a request. It gives way after the age and before the project and title are cut. Archived rows leave it out.
- `set_remaining` takes `items: [{ kind: merge | cleanup | check, detail? }]` and replaces the list; empty clears it. It works after `complete_workflow` and `clear_workflow`. It survives a restart and a ticket change. A new conversation or fork starts without it, since the original session still owns the work.
- The list belongs to the session, not to a conversation branch: a branch move keeps the current list and publishes it again, so an old branch cannot bring back cleared work.
- The runtime prompt repeats the open list each turn, so an agent that replaces it after a compaction or for another ticket keeps the other items.
- Raise `EXTENSION_PROTOCOL`: an older running Hub extension strips the field, and the raise shows the existing reload hint.
- Commit skill: record what is left before `complete_workflow`, and update it after a merge or cleanup.
- Risk: a label goes stale when the user merges and does not say so. Accepted.

## Verification

2,907 Hub tests, 74 Rules tests and every web browser check pass. A real Pi agent recorded a merge and cleared it, and Hub's heartbeat carried it. Review fixes: ordinary Hub forks start without the list, Focus turns see it, and the label never hides a ticket's exception or squeezes the project.
