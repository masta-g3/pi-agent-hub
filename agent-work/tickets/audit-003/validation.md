# audit-003 real tmux check

Disposable Hub: temp `PI_AGENT_HUB_DIR`, `PI_CODING_AGENT_DIR` and `TMUX_TMPDIR` under `$T=/tmp/a3-real.*`.
Every command ran through `env -i` with only `HOME USER LOGNAME SHELL=/bin/zsh TERM LANG PATH` and those three
paths, so it used a private tmux server. `refresh.mjs` builds a `SessionsController` on the temp registry and
prints each row after one `refresh()`. Built from this worktree's `dist`.

## 1. A launch that exits non-zero keeps its pane

```text
$ pi-hub config set session-prelude "echo prelude failing; exit 3"
updated session-prelude
$ tmux new-session -d -s bootstrap
$ pi-hub add $T/repo
2c4d1e37-cf37-4682-9834-7cb26a303031
$ tmux list-sessions -F "#{session_name} exit=#{@pi_hub_exit}"
bootstrap exit=
pi-agent-hub-2c4d1e37-cf3 exit=3
$ tmux capture-pane -p (pane text, for this check only; Hub never reads it)
prelude failing
Pi exited with status 3. Press Enter to close.
$ node refresh.mjs  (SessionsController.refresh on the temp registry)
2c4d1e37	error	Pi exited with status 3	pi-exited	{"state":"present","exitStatus":3}
$ pi-hub explain
2c4d1e37-cf37-4682-9834-7cb26a303031	New · repo
tmux      × pane kept after Pi exited with status 3
heartbeat × no heartbeat
read      · read state does not affect this result
result    → error · HEALTH · Pi exited with status 3; the pane is kept; owner reported an error
workflow  · no workflow reported
$ tmux send-keys Enter  (Press Enter to close)
$ tmux has-session
can't find session: pi-agent-hub-2c4d1e37-cf3
```

## 2. Restart replaces a kept pane; a lost tmux server reads stopped

```text
$ pi-hub start (prelude still exit 3, new kept pane)
$ tmux list-sessions
bootstrap exit=
pi-agent-hub-2c4d1e37-cf3 exit=3
$ pi-hub config set session-prelude "sleep 300"   (a long-running launch that never reports)
updated session-prelude
$ pi-hub restart (kills the kept pane, launches again)
$ tmux list-sessions
bootstrap exit=
pi-agent-hub-2c4d1e37-cf3 exit=
$ node refresh.mjs
2c4d1e37	starting	-	heartbeat-missing	{"state":"present"}
$ tmux kill-server  (as after a reboot)
$ node refresh.mjs
2c4d1e37	stopped	-	tmux-missing	{"state":"missing"}
$ pi-hub list
2c4d1e37-cf37-4682-9834-7cb26a303031	stopped	default	New · repo	/tmp/a3-real.KGPR/repo
$ pi-hub explain
2c4d1e37-cf37-4682-9834-7cb26a303031	New · repo
tmux      · tmux session missing
heartbeat × no heartbeat
read      · read state does not affect this result
result    → stopped · NEW · tmux session is gone; restart to continue; not opened yet
workflow  · no workflow reported
$ ls $T/sock/tmux-*  (socket file left?)
default
```

## 3. After a reboot (socket file gone), rows read stopped

```text
$ rm -rf $T/sock/tmux-*   (as after a reboot: the socket is gone); row set to running
$ tmux list-sessions
error connecting to /private/tmp/a3-real.KGPR/sock/tmux-501/default (No such file or directory)
$ node refresh.mjs
2c4d1e37	stopped	-	tmux-missing	{"state":"missing"}
```

## 4. Wrapper does not detach Pi from the terminal

With a stub `pi` that records its tty and process group and traps SIGHUP, under `/bin/zsh` and `/bin/bash`
login shells, with and without a prelude: Pi's stdin is the pane's tty, its process group is the terminal's
foreground group (`pgid == tpgid`), and `tmux kill-session` ends Pi with SIGHUP (`got-hup`, process gone).

## 5. A Pi that leaves the tty raw still closes on Enter

Stub `pi` runs `stty raw -echo; exit 4`. The pane stays with `@pi_hub_exit=4`; after `tmux send-keys Enter` the
session closes (the wrapper runs `stty sane` before `read`).

## 6. Ordinary quits exit 0, so they never hold the pane

Installed Pi 1.8.0 (`/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent`). In
`dist/modes/interactive/interactive-mode.js`, `/quit`, Ctrl+D (`handleCtrlD`), Ctrl+C twice within 500 ms
(`handleCtrlC`) and extension `shutdown()` all call `shutdown()`, which ends in `process.exit(0)`; SIGTERM/SIGHUP
(`fromSignal`) also exit 0. Non-zero exits are crashes (`uncaughtCrash`, fatal error: 1), a lost terminal (129) and
startup argument/config errors in `main.js` (1).

Live check: real `pi --no-extensions --offline` in a private tmux server (temp `TMUX_TMPDIR`, `PI_CODING_AGENT_DIR`,
`PI_AGENT_HUB_DIR`, `env -i`):

```text
probe `pi …; echo $?`:   /quit → 0   Ctrl+D → 0   Ctrl+C Ctrl+C → 0
under managedPiCommand:  /quit, Ctrl+D, Ctrl+C Ctrl+C → session closed (clean exit)
control, one Ctrl+C:     Pi keeps running (session present, no @pi_hub_exit)
```
