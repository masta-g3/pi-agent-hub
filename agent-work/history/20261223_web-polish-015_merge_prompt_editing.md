# Merge prompt editing

**Feature:** web-polish-015 → Merge prompt editing
**Branch:** `web-polish-015`, PR target `web-polish-integration`

`main` gained PR #49 (edit an earlier prompt in a new session; links between a session and its forks, web and terminal) while the redesign was built. This ticket merged it so both work together.

## Decisions

- Merge `origin/main` (`e6fc5c0`) with a merge commit (`f236b1e`), no rebase; keep every behaviour of both sides.
- PR #49 owns what its controls do; the redesign owns their look and navigation.
- Fork links and a new fork from an edit are picks: they clear the queue flag (`history.state.queue`).
- Visible web words stay Helpers, not subagents.

## Outcome

- Merge: 9 conflicted files, each resolved keeping both sides. `openSession(id, read, queue)` takes main's fork read and 012's queue flag. `editablePrompt` moved to `src/core/prompt.ts` (it uses the parser; `web/chat.js` keeps `editRefusal` and `storedEdit`). `cardBody` keeps a small set of Hub-owned fields (From, a place-only Where) that are not reports. The terminal card fits RECENT and shows FROM; Details drops the repeated original.
- Look: the replaced prompt is muted text without an outline (data never has a border); prompt bubbles stop at `min(85%, --measure)`, leaving the pencil room (approved).
- Fixes: `renderDetail` no longer throws when a snapshot lands before the route's first read (made a PR #49 check flaky; may cover `web-nav-001`). Two PR #49 checks were updated for the redesign (summary on demand at 1440, `helpers` name).
- Last touches from the repeated user test: the palette field names prompts in an open conversation; undo receipts say what was reversed (`Archive undone`, `Move undone`, `Mark read undone`, …, sent by the server with the token); a preview whose request left keeps the same conversation's read until the fresh one, without the answered form or live controls, and no empty rule under the band; Markdown list markers align with the text column; the simulator records Pi's answer item, and its pre-redesign `study` baseline was removed.

## Validation

- `npm test`: 2383 pass, 1 skipped. Full web checks: 424/424.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha.
- Real-Pi proofs from PR #49 on the merged build: `branching-002/web-fork.mjs` 6/6, `branching-003/terminal-fork.mjs` 4/4, `branching-004/fork-links.mjs` 5/5.
- code-critic (two passes) found no lost behaviour or clear bug.

## Discovered Work

- `web-nav-001` (Back loading race) may be fixed by the `renderDetail` guard; its owner should confirm before closing it.
