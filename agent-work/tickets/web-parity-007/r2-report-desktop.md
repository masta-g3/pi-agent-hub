# Hub desktop confirmation report

All nine checks received real attempts. Browser closed. No source code or HTTP APIs accessed.

| Check | Web | Dashboard | Exact text and observations |
|---|---|---|---|
| 1. Summary labels | works | — | Labels: `GOAL`, `DOING`, `WHERE`, `LOG`, `SUB`, `DETAILS` (snapshot control: `Details ▾`). None cut off with `…`. Details: `heartbeat fresh · 14s old · Pi state waiting · agent result is newer than your last read · tmux session present · placed: quiet`. |
| 2. Receipts | works | works | Web: `Accepted · Steer requested · 02:27 PM`; `Accepted · Queued · 02:27 PM`; `Accepted · Stop requested · 02:27 PM`; `Accepted · Compact · 02:27 PM`. Each identifies its action. Dashboard: `✓ Sent · Accepted · Steer requested`; `✓ Sent · Accepted · Queued`; `✓ Sent · Accepted · Stop requested`; `✓ Sent · Accepted · Compact`. |
| 3. Undo later | works | works | Web: `g` → moved → waited 30 seconds → `z` from Help. `Group moved ·` with `Undo`, then `Undone · Group moved`. One Question returned to web. Dashboard: `g` → moved → waited at least 30 seconds → `z`. `z Undo · Group moved → One Question`, then `Undone · Group moved → One Question`. Returned to dash. |
| 4. Help | works | — | Present: `Stop turn: Stop in the reply box, with the agent working and the box empty`; `Compact: in the summary, or All actions`; `Open a subagent: ↳N on the readout, SUB in the summary, or its row in the list`; `Model and effort: the model on the readout`; `Rename…` R; `Restart…` r; `Fork…` f; `Delete…` d; `Undo the last archive, backlog, restore, group move or mark read` z. Answer guidance matched observed options, typed answer, note, and question controls. |
| 5. Filtered board | works | works | Web showed only web’s four sessions. Removable chip: `Remove Group: web`. Before removal: `PL 0`, `EX 1/2`, `RV 0`, `RF 0`, `CM 0`, `OTHER ACTIVE 3/6`. After: `PL 0`, `EX 2`, `RV 0`, `RF 0`, `CM 0`, `OTHER ACTIVE 6`. Dashboard showed only dash sessions and helper-notes: `FILTERED dash`, `EXECUTE 1`, `OTHER ACTIVE 3`. |
| 6. Back from board | does not work | — | No desktop conversation back control appeared in repeated attempts or snapshots. `S` returned to `#/board`, headed `Board`. `Close board` existed only on the board itself. |
| 7. New session | works | — | Filtered Group field: `web`. Created and deleted only the new session. Confirmation: `Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk.` Receipt: `Deleted · New · repo`. With filter removed, Group was empty. Closed without starting. |
| 8. Fork, move away | works | — | Started plain Fork, immediately opened One Question, waited 30 seconds. One Question stayed on screen. Fork appeared under web as `Fork · Project Notes`; parent receipt: `Accepted · Forked · 02:30 PM`. Second Fork while staying navigated to `Fork · Project Notes · 2`. |
| 9. Subagent name | works | — | Screenshot read: title `Project Notes / helper-notes`. Both names complete and readable. Returned with `Open parent`. |

## Web confusion and problems

- **Medium:** Opening a conversation from the board showed no visible Back to board control. Expected a named return control; used `S` instead.
- **Low:** Selecting `Group: web` left the palette open. Pressing `S` typed into search instead of opening the board. Escape, then `S`, worked.
- **Low:** `EX 1/2` and `OTHER ACTIVE 3/6` needed comparison with the unfiltered board to understand filtered/total counts.

## Three changes

1. Add a visible `Back to board` control.
2. Close the palette after selecting a filter, or explain the Escape step.
3. Explain filtered/total lane counts.

Full report: `report.md`. Evidence: `summary.png`, `subagent.png`. Validation used UI interaction, snapshots, inspected screenshots, and dashboard captures. The temporary session was deleted; both requested forks remain.
