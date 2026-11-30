# Hub tablet confirmation report

All nine checks were attempted at 810-pixel portrait width with touch. Browser closed. Full report: `report.md`. Screenshots: `summary.png`, `subagent.png`.

| Check | Web | Dashboard | Exact texts and results |
|---|---|---|---|
| 1. Summary labels | works | — | “GOAL”, “DOING”, “WHERE”, “LOG”, “SUB ›”, “DETAILS ▾”. None cut off. Details: “heartbeat fresh · 0s old · Pi state waiting · agent result is newer than your last read · tmux session present · placed: quiet”. |
| 2. Receipts | works | works | Web: “Accepted · Steer requested · 02:27 PM”; “Accepted · Queued · 02:27 PM”; “Accepted · Stop requested · 02:26 PM”; “Accepted · Compact · 02:26 PM”. Dashboard: “✓ Sent · Accepted · Steer requested”; “✓ Sent · Accepted · Queued”; “✓ Sent · Accepted · Stop requested”; “✓ Sent · Accepted · Compact”. Web words identify each accepted action. |
| 3. Undo later | works | works | Web: “Group moved · Undo”. After `sleep 30`, inline Undo disappeared. Used summary → “All actions” → “Undo: Group moved z”. Receipt: “Undone · Group moved”; group returned to “web”. Dashboard: `g`, entered moved, waited 30 seconds, pressed `z`. Text: “z Undo · Group moved → One Question”, then “Undone · Group moved → One Question”. Returned to dash. |
| 4. Help | does not work | — | All requested topics present, but answer instructions do not fully match actual controls. Details below. |
| 5. Filtered board | works | works | Web showed only its four sessions. Visible control: “Remove Group: web”. Before removal: “PL 0”, “EX 1/2”, “RV 0”, “RF 0”, “CM 0”, “OTHER ACTIVE 3/6”. After removal: “PL 0”, “EX 2”, “RV 0”, “RF 0”, “CM 0”, “OTHER ACTIVE 6”. Dashboard `/` dash, then `S`: “FILTERED dash”, “EXECUTE 1”, “OTHER ACTIVE 3”; only dash sessions, plus helper-notes beneath Project Notes. |
| 6. Board back control | works | — | Conversation’s top-left link was named “Back to board”. It returned to the board. |
| 7. New session | works | — | Filtered Group held “web”. Started “New · repo”. Confirmation: “Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk.” Buttons: “Keep”, “Delete”. Receipt: “Deleted · New · repo”. Without filter, Group was empty. Closed without starting. |
| 8. Fork navigation | works | — | Forked, immediately opened One Question, waited 20 seconds. “One Question” stayed on screen. Fork appeared under “NEW 1” as “Fork · Project Notes”, group web. Parent receipt: “Accepted · Forked · 02:30 PM”. Second fork while staying on parent opened “Fork · Project Notes · 2”; “Accepted · Forked · 02:31 PM”. |
| 9. Subagent title | works | — | Screenshot title: “Project Notes / helper-notes”. Both names whole and readable. Returned using “Open parent”. Top-left alternative: “Back to Project Notes”. |

## Help text

- **Stop:** “Stop in the reply box” / “Stop turn, while the agent works and the box is empty”.
- **Compact:** “Compact in the summary” / “Summarize the conversation to free context”.
- **Subagent:** “↳N on the readout, or SUB in the summary” / “Open a subagent”.
- **Model:** “The model on the readout” / “Model and effort”.
- **Session actions:** “All actions” / “Rename, Move group, Restart, Fork, Fork and compact, Archive, Backlog, Restore, Delete”.
- **Undo:** “Undo on a receipt, or All actions” / “Undo the last archive, backlog, restore, group move or mark read”.
- **Answer:** “An option” / “Choose it and move on”; “Type an answer, then Next or Send answer” / “Next question, or send once all are answered”.

Tapping Petrol in One Question only checked its radio and enabled “Send answer”. It did not advance or submit, contrary to the option instruction.

## Web confusion and problems

1. **Medium — Answer Help mismatch.** Expected advancement after selecting Petrol. The question stayed pending and required “Send answer”.
2. **Low — Delayed Undo discovery.** Expected Undo near the receipt after 30 seconds. Its button disappeared; the working action remained under All actions.
3. **Low — Unexplained board fractions.** Expected clear matching-session counts. “EX 1/2” and “OTHER ACTIVE 3/6” required interpretation.
4. **Low — Startup directs tablet users to terminal.** Saw “Session is starting. Open it in the terminal dashboard.” Expected a web waiting state. Normal reply controls appeared afterward.

Stale snapshot references and one automation timeout were recovered. They were not counted as app findings.

## Three changes

1. Explain when selecting an answer also requires Next or Send answer.
2. Keep delayed Undo visible or show where to find it.
3. Explain filtered board counts.

## Validation and remaining state

No source code or direct HTTP APIs used. Required waits completed. Temporary session deleted. Group moves undone. Slow Counter turns stopped. Two requested forks remain. Petrol is selected but not submitted. No blocker remains.
