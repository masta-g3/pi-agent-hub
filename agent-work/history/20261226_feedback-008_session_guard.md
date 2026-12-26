**Feature:** feedback-008 → Session guard

An agent-atlas agent cleaned up a test with `TMUX_TMPDIR=<dir> tmux kill-server`. In an agent's shell `$TMUX` decides the server first, so the command closed the user's live server and every session. The user's outages on 2026-12-26 at 13:27 and 13:44 match the command's times to the second; 10:40 matches with the sessions silent afterwards. The computer had not restarted (up 11 days).

- `closesLiveTmux()` in `src/extension/tmux-guard.ts` reads a bash command's own text; Hub's extension blocks it on `tool_call` in main agents and subagents, with the safe form in the reason. A named other socket passes. A script the command runs is not read.
- Checks: unit tests, 2648 passed with 1 skipped, package check, 633 web checks, and two real Pi agents (Claude and Codex providers) against a throwaway server, which survived.
- Installed on 2026-12-26 with the queued-message change, as the user approved. Backup: `backups/pi-agent-hub-before-session-guard.tgz` in the Hub state directory. Open sessions need `/reload`.
- Seen: four dashboard tests fail when `npm test` runs with `TMUX` unset, also without this change.
