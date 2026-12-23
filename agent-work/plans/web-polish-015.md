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
- [x] Merge origin/main and resolve each conflict by keeping both behaviours.
- [x] Check files that merged without a conflict but use changed functions.
  `openPreview`, `openSession`, `write`, `renderDetail`, `cardBody`, `promptLabel`, the palette and `history.state` changed on this side.
- [x] Run `npm test`, then the full web checks, and fix real failures in the code, not in the check.

### Phase 2: Fit
- [x] Look at every new control at 390, 820 and 1440 in catppuccin-latte and mocha.
- [x] Bring them to the approved look and check touch size, contrast and enlarged text.
- [x] Check that editing a prompt and following a fork link set the queue flag and Back correctly.
- [x] Correct the docs where the two sides describe the same screen.

### Phase 3: Last touches

From the repeated user test; approved by the parent after the execute gate.
- [x] In an open conversation the palette field names what it finds: prompts too (placeholder and accessible name). Elsewhere unchanged. (check)
- [x] An undo receipt says plainly what was reversed (`Archive undone`, `Move undone`, `Mark read undone`, …) for every undoable change, with no old state word alone at its end. (check)
- [x] A preview that stays after an answer shows no empty rule, and keeps its content until the fresh read arrives, never with stale controls or the answered form. (check)
- [x] Numbered and bulleted lists in Markdown on a phone align their markers with the text column's left edge. (check)
- [x] The simulator records Pi's answer item after a question, so the conversation shows the reader's choice.

## Acceptance Criteria

- [x] Editing an earlier prompt and moving between an original and its forks work on the web and in the terminal as on `main`. (checks from PR #49)
- [x] All behaviour of 005 to 014 still works. (existing checks)
- [x] The new controls follow the approved look at phone, tablet and desktop size, in a light and a dark theme. (screenshots, contrast and touch checks)
- [x] The branch contains `origin/main` and merges without conflicts.

## Execution Notes

- `origin/main` was still `e6fc5c0`. Merge commit `f236b1e`; 9 files conflicted, all resolved keeping both sides.
- `editablePrompt` moved from `web/chat.js` to `src/core/prompt.ts`: it calls the parser, and `web/chat.js` cannot import `/prompt.js` under Node tests. `editRefusal` and `storedEdit` stay in `web/chat.js`.
- `openSession(id, read, queue)`: main's fork `read` plus 012's `queue`; a fork link and a new fork open with `queue` false, so they are picks.
- `cardBody`: kept a small `hubOwned` set (redesign had replaced it with one `placeOnly` node) so From and a place-only Where are both not reports.
- `layout.ts`: RECENT fitting kept; FROM and the forkedFrom-stripped Details blocks applied inside `cardContent()`.
- Two PR #49 checks assumed the old look: the 1440 margin card (gone since 007) and the `subagents` disclosure name (Helpers since 013). Fixed the checks, not the code.
- Look: the replaced prompt had an outline; the approved look says data never has a border, so it is now muted text without a fill. The prompt bubble keeps `--measure` as its cap.
- Fixed a crash (`web-nav-001` shape) in `renderDetail`: a snapshot before the route's first read read `state.readFail.text` with no detail. It made `Fork links: leaving an open edit…` fail about 1 run in 3.
- Added a check: a fork link, a link back and a new fork from an edit each clear the queue flag, and Back leads to the list.
- Validation: `npm test` 2383/2384 pass (one lock-timing test failed once under load, passed 3/3 alone); full web checks 422/422.

- Phase 3: the palette field reads "Prompt, session or action" in an open conversation. The server now sends each undo's plain receipt (`undone`: Archive/Backlog/Restore/Move/Mark read undone) with its token; the page shows it. A preview whose request left keeps the same conversation's read until the fresh one, with no form and blocked controls; the first section under the band has no rule. Markdown list markers sit at the column edge with a hanging indent (`counter(list-item)` keeps `start`). The simulator records Pi's `ask_user_question` tool result, so "Your answer" shows; `prove.mjs` asserts it.
- Validation after Phase 3: `npm test` 2383/2384 (one skipped), web checks 424/424, simulator `./go A prove` passed.

- Review: code-critic (claude-opus-5-5) found no clear bug in Phase 3 or the merged edit paths. Its "right pane flashes Loading" note did not reproduce: a handled request leaves the pane to the next request or the idle digest, so no change. Manual probes (temporary, removed) covered an open edit through Answer instead, the advance, `]`, Mark read and Undo, reload, and reply drafts; edit and draft stayed apart. Main's real-Pi proofs passed on the merged build: `branching-002/web-fork.mjs` 6/6, `branching-003/terminal-fork.mjs` 4/4, `branching-004/fork-links.mjs` 5/5.
- Final validation: `npm test` 2383 pass (one skipped), web checks 424/424.

## Discovered Work

- `web-nav-001` (Back loading race) may be fully or partly fixed by the `renderDetail` guard; its owner should confirm before closing it.

## Reflection Candidates

- Simulator `./go A study` asserted the pre-redesign page and no longer ran (fails in `study.mjs`). Resolved: removed `study.mjs` and its `go` command; corrected the pointers in `docs/DEVELOPMENT.md` and the ticket's `findings.md`. `./go A prove` still passes.
- PR #49 checks assumed the 1440 margin card and the `subagents` name. No action: fixed in the checks; the web check run is the gate that caught them.
- `renderDetail` crash shaped like `web-nav-001`. No guidance change; noted under Discovered Work for that ticket's owner.
