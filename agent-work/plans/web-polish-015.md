# Merge prompt editing

**Feature:** web-polish-015 → Merge prompt editing
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-015`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

`main` gained PR #49 while the redesign was built: edit an earlier prompt in a separate session, and links between a session and its forks, on the web and in the terminal. PR #47 cannot merge until both work together.

## Decisions

- Merge `origin/main` (`e6fc5c0`) with a merge commit. No rebase. Keep every behaviour of PR #49 and every behaviour of the redesign.
- PR #49 owns what its controls do. The redesign owns how they look and how navigation works.
- New controls follow the approved look (`docs/STRUCTURE.md` **Web page look**): flat, no boxes around content, one filled button at most, existing tokens and type sizes. No new component when an existing one fits.
- Navigation from a fork link or to a new fork is a pick by the reader: it clears the queue flag (`history.state.queue`), as 012 does for every other pick.
- A phone header has no room for another key. Fork controls go in the summary, All actions or the message itself.
- `web/chat.js` no longer holds the prompt parser: it moved to `src/core/prompt.ts` (014). Functions PR #49 added to `web/chat.js` stay there unless they are part of the parser.
- Visible web words: Helpers, not subagents (013).

## Context files

**Core:** the conflicted files: `web/app.js`, `web/app.css`, `web/chat.js`, `src/web/inbox.ts`, `src/tui/layout.ts`, `test/web-chat.test.ts`, `docs/WEB.md`, `docs/STRUCTURE.md`, `agent-work/features.yaml`.
**Reference:** the branching plans in `agent-work/history/` and `agent-work/plans/` on `origin/main`; `agent-work/history/20261223_web-polish-012*`, `013*`, `014*`.

## Reuse

The checks of both sides in `scripts/web-check.mjs` define what must still work.

## Implementation Phases

### Phase 1: Merge
- [ ] Merge origin/main and resolve each conflict by keeping both behaviours.
- [ ] Check files that merged without a conflict but use changed functions.
  `openPreview`, `openSession`, `write`, `renderDetail`, `cardBody`, `promptLabel`, the palette and `history.state` changed on this side.
- [ ] Run `npm test`, then the full web checks, and fix real failures in the code, not in the check.

### Phase 2: Fit
- [ ] Look at every new control at 390, 820 and 1440 in catppuccin-latte and mocha.
- [ ] Bring them to the approved look and check touch size, contrast and enlarged text.
- [ ] Check that editing a prompt and following a fork link set the queue flag and Back correctly.
- [ ] Correct the docs where the two sides describe the same screen.

## Acceptance Criteria

- [ ] Editing an earlier prompt and moving between an original and its forks work on the web and in the terminal as on `main`. (checks from PR #49)
- [ ] All behaviour of 005 to 014 still works. (existing checks)
- [ ] The new controls follow the approved look at phone, tablet and desktop size, in a light and a dark theme. (screenshots, contrast and touch checks)
- [ ] The branch contains `origin/main` and merges without conflicts.

## Discovered Work

## Reflection Candidates
