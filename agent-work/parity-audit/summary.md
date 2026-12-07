# Terminal ↔ web parity audit — ranked summary

Sources: `workflow.md`, `fleet.md`, `card.md` (three read-only scouts, file:line evidence inside).
Already at parity: tier partition, `rowLead()` precedence, stepper nodes and lens runs, pass, stages, DOING/NOW/LOG/SUB, `↳N`, model tag, ctx %.

## Unjustified drift (fix), ranked

| # | Gap | Where | Fix size |
|---|-----|-------|----------|
| 1 | **Step expressiveness:** web never exports `workflow.activity` ("Writing plan", pass N). Active mode only in summary WHERE, never on rows, readout, board or micro rows. No ✓ when the current step is complete. | inbox.ts (no activity), app.js:478/1490; TUI layout.ts:1599/1637/2553/2558 | S–M: snapshot fields + render |
| 2 | **NEW never clears from the web:** detail GET does not touch, so `unopened` and recency stay stale on both front ends. | server.ts:280; TUI run-tui.ts:554 | S: one POST touch per real open |
| 3 | **Answer options:** no `[Recommended]` badge, no catch-all merged into typed answer (STRUCTURE.md contract). | server.ts:551; TUI question-dialog.ts:172-234 | S: reuse `displayOption()`/`coLocateCatchAll()` |
| 4 | **Stop turn / Compact** not catalog-matched in `WEB_ACTIONS`; no palette Stop though route exists. | commands.ts; dashboard-commands.ts | S |
| 5 | **Markers missing on rows:** worktree (web even refuses Delete for these), `⊛ ticket` orchestration identity, `⧉N` multi-repo, ` new` outside tier view, child request glyph on micro rows. | inbox.ts:29-72, app.js:554 | M |
| 6 | **Search** skips lens DOING, stage labels, activity, repo, agent/task text. | app.js:810 vs dashboard-filter.ts:107 | S |
| 7 | **Board card recap:** no ticket line, compact stepper, progress count/unit dropped, lane heads show `EX` not `EXECUTE`. | app.js:2768; layout.ts:1585-1635 | M |
| 8 | **Summary consistency:** DONE/NEXT shown beside an open request; Mark read chip shown when already read; no "Thinking…" in NOW; fault cut at 240 chars. | app.js:1704; layout.ts:2697 | S |
| 9 | Tier/repo headings lack `?N child` / unread cues (QUIET folded hides a waiting owner); archived age uses last activity. | app.js listSections | S–M |

## Justified (keep different)

- Readout owns state/step/tasks/ctx/model; conversation owns request and SAID ("each fact once", STRUCTURE.md:97).
- Board columns replace the step grid; stacked lanes print a rail (STRUCTURE.md:97).
- No pins, panes, Open in Pi, worktree finish/discard, subagent writes (STRUCTURE.md:96).
- Choices commit on tap; undo is token-based; folds are page memory; Backlog/Archived capped and uncounted.

## Needs a product decision

- Rename group, Sync Pi name, Skills, MCP, Move up/down, Dismiss result: not in `WEB_ACTIONS`, no documented reason.
- Backlog section folded: a backlogged request can sit unseen.
