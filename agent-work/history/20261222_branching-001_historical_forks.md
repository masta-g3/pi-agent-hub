# branching-001 · Historical forks

[Conversation branching](../plans/branching-000.md) · Hub and Rules · shared engine only. Web editing, terminal editing and navigation are separate tickets.

## What shipped

- `createHistoricalFork()` creates an independent parent from the active Pi history strictly before the selected prompt. Both sessions use the current project files. The original can keep working. No file rewind, Git branch, compaction or change to existing replies, `f` or `F`.
- The live bridge identifies complete native text prompts up to 64 KiB, including the first prompt and deliberate unchanged retries. It rejects stale selections, commands, skill blocks, shortened text, images and forms. A new turn after the selection does not invalidate it.
- The source extension stages and verifies one new Pi file. If the copied history contains context or workflow entries, Rules supplies a detached reset for this attempt. The copy keeps the discussion but starts unlinked. Missing or unverifiable reset evidence prevents publication.
- Publication is the save boundary. The registry holds an ID-only origin and separate file identity. Resume reconciles reservations and rejects missing, empty or replaced files. Lost replies and launch failures do not trigger another send.
- The first send is literal, bound to the exact fork and launch. Only the exact recorded prompt confirms `accepted`, not model delivery. Keep the draft otherwise: `refused` creates nothing for the request, `saved-not-sent` identifies the fork to open or reconcile, and `unconfirmed` requires inspection before resending.

## Compatibility and proof

Historical editing alone requires the running Pi 1.11.0+ SDK. On 0.99.2, navigation after reload or guard timeout could move pending input to another branch during delayed authentication. The [isolated first-send probe](../tickets/branching-001/first-send.mjs) reproduced both failures with a local provider; all seven cases passed on 1.11.0. Run from Hub with `env -i PATH="$PATH" node agent-work/tickets/branching-001/first-send.mjs <pi-package-root>`.

All eight acceptance criteria passed. Hub typecheck, 2,312 tests in private tmux with Pi 1.11.0 (no skips), three locked SDK checks, two Rules runtime tests and both whitespace checks passed. Seven isolated CLI cases covered normal and busy sources, an unchanged first prompt, missing Rules, source reload, transformed input and swallowed input. Verified history, provider calls, multi-repo workspaces, identity, reload and restart.

## Follow-ups

Hub's structure and development guides cover recovery and SDK testing. Rules' README covers reset and reload. No editor commands were added. Created `test-isolation-003` for four attach tests that assume `TMUX` is set (pin Enter, red subagent Enter, mouse section headers and side-pane double-click). Updated `audit-011` after two of four lock contenders failed with `ENOENT` creating owner files in a full run. Both full reruns passed.
