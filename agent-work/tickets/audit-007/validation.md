# audit-007 validation: idle cost

Method: a throwaway script under `/tmp` (not kept) against this worktree's `dist/`, with a temp `PI_AGENT_HUB_DIR`, a temp `PI_CODING_AGENT_DIR`, `TMUX` unset for child processes, and a counting fake tmux exec (it keeps pane titles, so settled ticks do not rewrite them). Frame times are medians of 60 renders after 10 warm-up renders on synthetic fleets (mixed statuses, every 5th row a question, every 3rd a progress note) at 160×50 with the dark theme. `j`+render is the median of 40 alternating `j`/`k` + render. CLI time is the median of 9 runs of `node dist/src/cli.js --help`. Each figure is the median of 3 script runs. The machine was loaded by other agents, so wall-clock numbers are noisy; counters are exact.

## Before (integration tip 568539b)

| Measure | Value |
|---|---|
| Frame 20 / 50 / 200 rows | 2.75 / 4.94 / 17.2 ms |
| `j`+render 20 / 50 / 200 rows | 2.71 / 5.26 / 17.5 ms |
| Registry writes over 6 refreshes, mismatched-conversation heartbeat | 6 |
| Theme loop | `defaults export` + config + settings read every 1 s, focused or not |
| Settled presence tick, 1 pin | 3 tmux (list-panes, list-clients, show-options) |
| Settled presence tick, follow view | 3 tmux (list-panes, list-clients, show-options) |
| Settled presence tick, 2 pins | 2 tmux (list-panes, list-clients) |
| Enter inside tmux, no pins | 19 tmux, 2 registry mutations (each followed by a full refresh) |
| Enter inside tmux, 1 pin | 27 tmux, 2 registry mutations |
| `pi-hub --help` wall time | 445 ms |

Enter, no pins: list-sessions, list-panes, list-sessions, set-option (chrome), display-message ×2, list-keys ×4, bind-key ×4, display-message, resize-window, switch-client, set-option, list-panes (presence resume).
Enter, 1 pin adds list-clients and 7 unbind-key (sidebar binding removal before the switch).

## After (this branch, same script)

| Measure | Before | After |
|---|---|---|
| Frame 20 / 50 / 200 rows | 2.75 / 4.94 / 17.2 ms | 2.46 / 3.51 / 7.25 ms (2.4× at 200) |
| `j`+render 20 / 50 / 200 rows | 2.71 / 5.26 / 17.5 ms | 2.49 / 3.60 / 8.02 ms |
| Title reads in one 50-row frame that walks the whole ladder | 503 | 103 |
| Registry writes over 6 refreshes, mismatched-conversation heartbeat | 6 | 0 |
| Theme loop | every 1 s, focused or not | every 5 s, skipped while another pane has the keyboard |
| Settled presence tick, 1 pin | 3 tmux | 1 tmux |
| Settled presence tick, follow view | 3 tmux | 1 tmux |
| Settled presence tick, 2 pins | 2 tmux | 1 tmux |
| Enter inside tmux, no pins | 19 tmux, 2 registry mutations | 12 tmux, 1 registry mutation |
| Enter inside tmux, 1 pin | 27 tmux, 2 registry mutations | 19 tmux, 1 registry mutation |
| `pi-hub --help` wall time | 445 ms | 162 ms |

Enter, no pins, after: list-panes, list-sessions, set-option (chrome), display-message ×2, list-keys (whole root table), bind-key ×4 chained in one process, display-message, resize-window, switch-client, set-option, list-panes (presence resume).
Enter, 1 pin, after: the same plus 7 `unbind-key` from removing the sidebar binding before the switch. Batching that removal was not in scope.

Output identity: 100 frames (3/20/50/200 rows × 60×20, 90×30, 120×24, 160×50, 220×60 × no keys, `jjj`, `v`, `S`, `i`), rendered before and after the render change, are byte-identical. The existing layout and snapshot tests pass unchanged.

Real tmux (temp `TMUX_TMPDIR`, temp `PI_AGENT_HUB_DIR`, `TMUX` unset), tmux 3.8: `inspectWindow` returns the panes, the nested client's session and the follow flag in one call. Installing and then removing the sidebar binding restores a pre-existing `M-w`. A saved `list-keys` line with `-r`, quotes and `;` sources back to the same binding.

The machine was loaded, so frame times moved by about ±1 ms between runs. The counters were identical in all runs.
