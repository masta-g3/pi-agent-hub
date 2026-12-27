# Nested subagents

**Feature:** nested-subagents-001 → Nested subagents
**Session:** 26a283ea-c55c-41b0-93ff-f8e53661adf1
**Worktree:** none (main checkout, user approved "do both")
**Start branch:** main
**PR target:** n/a

## What You'll Get

**Changes:** the web app lists a subagent of a subagent, indented under the one that started it, in the inbox list and the Subagents panel. It opens, takes replies and is removed like any other subagent.

**Looks like:**

```
beta · Project Notes
  └ runner-feedback-009     reviewing
      └ code-critic         reading server.ts
  › 10 finished                       Remove all
```

On its page the band says **Subagent of runner-feedback-009**, which opens that subagent; `‹ 1/2 ›` steps through the subagents of the same one. **Back** and the button at the bottom return to the main session. The button of a nested one reads **Open session**.

**Finished ones:** as on the dashboard, every finished or stopped one below the session, nested or not, folds under the one line, and **Remove all** takes exactly those. One still working under a finished one stays in view, one level up.

**Adds:** nothing new (one field, `under`, on the listed children). **Removes:** the direct-children-only rule.
**Not included:** notifications for a subagent's own request (none today for direct ones either); any dashboard change.

## Acceptance Criteria

- [x] A nested subagent shows under the one that started it in the list and the panel, at any depth.
- [x] Its page opens, by link and after a reload, names who started it, and links there.
- [x] Reply, queue, stop, model and answers reach that exact subagent; every wrong owner, sibling, parent, replaced or ended target is refused with nothing sent.
- [x] `×`, **Remove all** and **Undo** work for nested ones; when the one in between is removed, its own stay listed one level up.
- [x] A request on a shown nested row is no longer counted as hidden; folded, it still is.
- [x] An archived session, a cycle or a missing link opens nothing.

## Reuse

`createSessionTreeIndex().trace(row).owner`, `listedParent()` (src/core/session-tree.ts), `directChildren()`, `foldsAway()`, `foldedWord()`; `microRow()`, `childFold()`, `helperStep()`.
Files: `src/web/inbox.ts`, `src/web/server.ts`, `web/app.js`, `web/app.css`, their tests, `docs/WEB.md`, `docs/STRUCTURE.md`, `CHANGELOG.md`.

## Approach

- Addresses and routes stay `<main session>/<subagent>`. `inboxChild()` accepts a subagent whose traced owner is that main session, instead of whose `parentId` is it. `trace()` gives no owner for a cycle or a missing parent. `childTarget()` and its identity comparison do not change: the write goes to the child's own id, never to the parent in the path.
- `directChildren()` groups by `listedParent()`, so a removed one in between keeps its children listed. `listedChildren()` walks it depth first; each row carries `under` (the listed parent's id) unless that is the main session. Caps stay 8 unfolded, 8 folded, 24 in the card.
- The page indents by the number of ancestors that are in the same shown group, so a row under a folded one is not indented under an unrelated neighbour.
- Caps choose before they cut: working rows and their ancestors first, then the rest in tree order; the chosen rows are drawn in tree order. In the panel an ancestor of a working row stands with it under **Running**, once, so the row keeps its indentation.
- The page keeps two names apart: the main session is the owner for every request, Remove, Back and **Open session**; the listed parent is only the breadcrumb's `{ id, name }`. The breadcrumb replaces the history entry as `helperStep()` does, so Back still lands on the main session.
- `remove-agents` matches ended rows by traced owner instead of `parentId`; exact id and ending time stay required.
- The ticket mark (`⊛ id`) stays for direct runners only.
- `InboxHelper.under` names a nested one's listed parent; `place` counts its siblings.

Main risk: a message to the wrong session. The refusal table in `test/web-server.test.ts` runs for the nested path too.

## Implementation Phases

### Phase 1: Server
- [x] Turn the tests that refuse a grandchild into tests that it is listed and opens
- [x] Add refusals: other owner, middle one as owner, cycle, missing link, archived, middle's target
- [x] Build `listedChildren()`, the owner checks and `under`
- [x] Final check: `npm test`

### Phase 2: Page
- [x] Web checks: list, panel, page, reply, step, removal, undo, hidden count, at 390 and 1440
- [x] Indent rows, link the band to who started it, name the bottom button
- [x] Update docs and changelog
- [x] Final check: `npm run test:web`, screenshots

## Reflection Candidates
- AGENTS.md: subagent compatibility entry may name the owner check.
