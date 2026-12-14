**Feature:** tidy-008 → Test harnesses
**Branch:** `tidy-008` → `tidy-integration` (epic `agent-work/plans/tidy-000.md`)

# Test harnesses

Moved repeated setup in five test files into file-local helpers (scout report `agent-work/tidy/scout/w2-tests.md`, items 1, 2, 4 and 5). The following are unchanged: assertions, setup values, env handling and cleanup order. No file under `src/`, `web/` or `scripts/` changed.

## Result

- Tests: 2206 pass before and after, with identical sorted test-name lists. `assert.` counts per file are unchanged.
- Lines: test 35625 → 35336 (−289). src 28703, web 7561 and scripts 8326 are unchanged. Per file: extension −97, sessions-view −141, tmux −34, controller −11, side-pane-lifecycle −6.
- `extension.test.ts`: 10 alternating runs of the base file and the branch file passed 38/38 every run on both.

## Helpers (all file-local)

- `extensionHarness(id, prefix, { env, pi })` (17 tests) owns:
  - the extension-key reset, temp root and env override;
  - the handler map and `pi`;
  - `load`, `readHeartbeat`, `shutdown(ctx)` and `close()`.

  Each test keeps its own load position, timers, shutdown arguments and cleanup order.
- `insideTmux(t)` (19 sessions-view tests): sets `TMUX` and restores it with `t.after`, which also runs when a test fails. No converted test reads `TMUX` after the setup line.
- `openNewForm(knownCwds?)` (18 sessions-view tests): opens the new-session form on an empty dashboard; `created()` returns the submission.
- `returnExec(handle?)` (10 tmux tests): `handle` answers first, then the `control` session and `/dev/ttys011` client, then empty output.
- `seedHeartbeat(id, data)` (19 controller writes): makes the heartbeat dir and writes one JSON line. The 3 raw writes without a trailing newline stay as they were.
- `pinsSettled(n)` (11 side-pane sites): waits for the pin count, then clears the recorded events.

## Skipped (reasons)

- Extension tests whose setup differs, left unchanged:
  - the registration count, name commands, `before_agent_start` cases, `heartbeatWithSessionManager` and `faultHarness` (left as they are per the plan);
  - the mirrored subagent (sets env by hand across several loads);
  - unmanaged theme commands (has no session id).
- sessions-view: the outside-tmux test (only one clears `TMUX`) and the selected-session form test (needs its own controller).
- tmux `twoClientHandoff`: it uses different session and client answers.
- Table-driven loops: the assertions differ between tests.

## Review

- code-critic: LGTM.
- No converted test refreshes before its first `seedHeartbeat`, so removing the up-front `mkdir` changes nothing.

## Reflection

- No doc names a moved helper. No guidance updates.
