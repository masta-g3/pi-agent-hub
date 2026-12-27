**Feature:** feedback-005 → Running call time
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-005-bca8e33cc881/hub, branch `feedback-005`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: every running tool call in a conversation shows how long it has run, on the web and in the dashboard's Conversation.

**Looks like**

```text
  bash   npm test                 Running 1m 12s
  bash   npm run package:check       Running 14s
  read   src/core/turn.ts                      1s
```

**Adds**: the start time of a running call in the live conversation read.
**Removes**: nothing.
**Not included**: the line that already says what runs now, times for calls Hub never saw start.

## Acceptance Criteria

- [x] Each running call in an opened group shows `Running` and its own elapsed time, also when several run together, in the web and dashboard conversation of a main session and a subagent.
- [x] The web time moves with the page's clock and the dashboard's with its redraw, without a new read for it; nothing else on the line moves.
- [x] A finished call shows the time it does today; a stopped one still reads `No result`.
- [x] A call whose start is unknown (older bridge, restarted Pi) reads `Running`, never a guessed time.
- [x] Polls stay cheap: an unchanged conversation still answers `unchanged`.

## Reuse

The extension's `running` map with `at` beside `toolMs`; `readConversation()` and `ToolLine` in `src/core/conversation.ts`; `callResult()` and `spanLabel()` in `src/core/transcript.ts`; `drawCall()` and the `.log-age` clock in `web/app.js`; `lineRows()` in `src/tui/conversation.ts`.

## Approach

- A pending `ToolLine` gets an optional start time, asked by Pi's call id as `toolMs` is. It is constant while the call runs, so it does not change the page revision by itself.
- `callResult()` words it with `spanLabel()`, the same words as a finished call, from a time the caller passes. The web clock needs that format, not `ageShort()`.
- Validate the field in the bridge result. `EXTENSION_PROTOCOL` stays 3.
- Check that both screens' equality checks (`sameItem` in transcript.ts, the dashboard's row cache) redraw when time passes and only then.

## Implementation Phases

### Phase 1: Build
- [x] Test and add the start time to the conversation read and its validation
- [x] Test and show it in the web conversation and in the dashboard's Conversation

### Phase 2: Close
- [x] Update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Deviations

- The web server copies each tool line field by field (`src/web/server.ts`), so it needed the new field too. The plan did not name it.
- A timed running call holds room for `Running 59m 59s` on both screens, so a growing time never moves or rewraps the command beside it. A long command is cut a few characters sooner.
- Review: Pi records the results of calls that ran together only when the last one ends, so a call that ended first fell back to a bare `Running`. The bridge now gives its measured time until then (`toolSoFar`); the line shows that time, with no success or failure mark before Pi records the result.
- Review: an opened call without a result says `No result yet. It shows here once Pi records it.`, true also for a call that ended first. It said `Still running`.
- Review: a long tool name gives way to the time on a narrow line, on both screens.

## Discovered Work

None.

## Reflection Candidates

- **Resolved.** A new `ToolLine` field goes in three places, and the web server's copy drops an unknown one without an error. `docs/STRUCTURE.md` names all three, with the start of a running call and the time of one that ended before the calls beside it.
- **No ticket; listed in the PR.** Every age on the web is the page's clock minus the host's time. A phone behind the host shows ages too short (a new call reads `Running` until the clocks meet), one ahead too long. A fix belongs to all ages at once.
- **No ticket; listed in the PR.** While a prompt waits, a session is not running, so a call that still runs beside it reads `No result`. This is older than this ticket. The `ui_prompt_start` handler in `src/extension/index.ts` reports `waiting`, and both screens take a call's liveness from the session's status. Not a one-line fix: the status is right for the session.

## Evidence

`agent-work/tickets/feedback-005/`: `running-calls-390.png`, `running-calls-1440.png`, `dashboard-conversation.txt`.
