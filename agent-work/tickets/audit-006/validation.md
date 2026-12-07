# audit-006 validation

## Real tmux check (Phase 3)

Two real clients can attach headlessly: each is `script -q /dev/null tmux -L audit006real attach -t pi-agent-hub`. The run used an isolated server (temp `TMUX_TMPDIR`, `TMUX` unset, `-L audit006real`) and a temp `PI_AGENT_HUB_DIR`, and killed the server afterwards. A nested pin attach (`split-window … env -u TMUX tmux attach-session -t pi-agent-hub-pin`) stayed open the whole time. The script called the built `switchClientWithReturn` once per client, as the dashboard's handoff does. Keys were pressed with `tmux send-keys -K -c <client>`, so tmux dispatched them through the real root bindings. Bound commands are cut to 120 characters below.

Result:
- After A's Ctrl+Q, only A switched. B kept every binding, and `active.json` stayed.
- B's Alt+R wrote `{"action":"rename","tmuxSession":"pi-agent-hub-bbb"}`, which is B's own session, and switched only B.
- B was the last full-screen client. Its return restored the user's original `C-q`, `M-r` and `MouseDown1Status` bindings and removed `active.json`.
- The nested pin client (tty `/dev/ttys139`, which is a pane tty) did not delay cleanup.
- The second handoff kept the first saved `previous.tmux` (`display-message user-cq`).

Clients: A=/dev/ttys137, B=/dev/ttys138; nested pin client in a pane tty.

```
/dev/ttys137 pi-agent-hub
/dev/ttys138 pi-agent-hub
/dev/ttys139 pi-agent-hub-pin
```

### Before any handoff (user bindings)

```
bind-key -T root MouseDown1Status switch-client -t =
bind-key -T root M-r display-message user-mr
bind-key -T root C-q display-message user-cq
bind-key -T root C-MouseDown1Status swap-window -t @
```

After both handoffs:

```
/dev/ttys137 pi-agent-hub-aaa
/dev/ttys138 pi-agent-hub-bbb
/dev/ttys139 pi-agent-hub-pin
```

### Both clients full screen

```
bind-key -T root MouseDown1Status if-shell -F "#{==:#{mouse_status_range},pi-hub-return}" "run-shell \"C=#{q:client_name}; S=#{q:
bind-key -T root M-r run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root M-w run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root C-q run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root C-MouseDown1Status swap-window -t @
```

saved previous.tmux: `bind-key  -T root C-q display-message user-cq`

A pressed Ctrl+Q:

```
/dev/ttys137 pi-agent-hub
/dev/ttys138 pi-agent-hub-bbb
/dev/ttys139 pi-agent-hub-pin
```

### After A returns (B still full screen)

```
bind-key -T root MouseDown1Status if-shell -F "#{==:#{mouse_status_range},pi-hub-return}" "run-shell \"C=#{q:client_name}; S=#{q:
bind-key -T root M-r run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root M-w run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root C-q run-shell "C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; case \"\$S\" in pi-agent-hub-*) tmux has
bind-key -T root C-MouseDown1Status swap-window -t @
```

`active.json` still present.

B pressed Alt+R:

```
/dev/ttys137 pi-agent-hub
/dev/ttys138 pi-agent-hub
/dev/ttys139 pi-agent-hub-pin
```

dashboard-action.json: `{"action":"rename","tmuxSession":"pi-agent-hub-bbb"}`

### After B (last full-screen client) returns

```
bind-key -T root MouseDown1Status switch-client -t =
bind-key -T root M-r display-message user-mr
bind-key -T root C-q display-message user-cq
bind-key -T root C-MouseDown1Status swap-window -t @
```

`active.json` removed.


## Script-level and unit tests

- `test/tmux.test.ts`: "a second handoff keeps the user's saved bindings…" and "return keys act on the pressing client…". The second test runs the generated scripts in `/bin/sh` against a stub `tmux`. It covers Ctrl+Q, the status tap, Alt+R and Alt+W from each client, passthrough outside managed sessions, the pin Ctrl+Q in the dashboard session, the nested pin client, and the last return's restore.
- `test/tmux.test.ts`: "sidebar return reconciliation leaves Ctrl+Q to its own full-screen binding…". While another client is full screen, the dashboard's pin focus keys are bound.
- `test/side-pane-lifecycle.test.ts`: "pin keys come back after a full-screen open and return with the default binding state dirs". It fails without the fix (checked by a temporary revert).
- `test/run-tui.test.ts`: `DASHBOARD_TUI_COMMAND` is `cliTuiCommand` of this CLI file.

## Review rerun

- The return script now targets `=<dashboard>` exactly. code-critic re-ran the two-client return, the status-tap wrapper and the prefix-match case on its own `tmux -L` server, and all passed. With the dashboard gone and `pi-agent-hub-a` present, the return now recreates the dashboard instead of prefix-matching the managed session.
- Direct-attach risk results are in the plan's "Review notes".
