# Finished helpers

**Feature:** web-next-004 → Finished helpers
**Branch:** `web-next-004`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- A helper that ended stays under its parent on both surfaces, as finished, failed or stopped, and opens to the last answer it saved.
- A helper's web page opens at an overview: error, whole task, agent, time, cost and tokens, step, current and recent calls, and place. Its conversation or saved answer follows. Previous and next walk the parent's helpers.
- The terminal's `c` reads a live helper's conversation or an ended one's answer; `Enter` on an ended helper does too. The helper card shows the same facts.
- The helper lists show how each one ended, how long it works or took, and what it does or did last.

## Decisions

- The producer removes a helper's row and heartbeat the moment it closes. The controller keeps the last row it saw, in memory only: at most 20 for a parent, newest first, gone with the parent or the process. These rows are never in the registry and change no tier, count or notification. The web server and the dashboard each keep their own list.
- Hub reads only `result.md` in the folder named after the helper: a regular file with one name, never a link, checked again after the open, at most 64 KB, and only for the helper someone opened or selected.
- The file can hold an earlier run's answer. It is called final only when the helper finished and saved it in its last run.
- `interactionTarget()` still refuses helpers. Reads use a separate target, so no write reaches one.
- The whole task is the first prompt without the producer's contract. The read-only bridge sends it with `state`; helpers started before the update show the short preview when the page does not start the conversation.
- Usage totals show as the producer publishes them. Counts of tools or files read are not shown, because nobody publishes them.
- Links in a saved answer are plain text. A nested helper has no page of its own on the web.

## Verification

- `npm test`: 2,509 passed, none failed. Full web checks: all 503 passed.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha.
- A disposable Hub with its own tmux server: a helper ended through the producer's own removal code showed its final answer, and no copy was in Hub's files. No real Pi helper was run.
- Code-critic ran three times and docs-critic once; every finding is fixed.
- The flow simulator's self-check passed; no simulated testers.
