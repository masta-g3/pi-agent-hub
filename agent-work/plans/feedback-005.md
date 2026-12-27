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

- [ ] Each running call in an opened group shows `Running` and its own elapsed time, also when several run together, in the web and dashboard conversation of a main session and a subagent.
- [ ] The web time moves with the page's clock and the dashboard's with its redraw, without a new read for it; nothing else on the line moves.
- [ ] A finished call shows the time it does today; a stopped one still reads `No result`.
- [ ] A call whose start is unknown (older bridge, restarted Pi) reads `Running`, never a guessed time.
- [ ] Polls stay cheap: an unchanged conversation still answers `unchanged`.

## Reuse

The extension's `running` map with `at` beside `toolMs`; `readConversation()` and `ToolLine` in `src/core/conversation.ts`; `callResult()` and `spanLabel()` in `src/core/transcript.ts`; `drawCall()` and the `.log-age` clock in `web/app.js`; `lineRows()` in `src/tui/conversation.ts`.

## Approach

- A pending `ToolLine` gets an optional start time, asked by Pi's call id as `toolMs` is. It is constant while the call runs, so it does not change the page revision by itself.
- `callResult()` words it with `spanLabel()`, the same words as a finished call, from a time the caller passes. The web clock needs that format, not `ageShort()`.
- Validate the field in the bridge result. `EXTENSION_PROTOCOL` stays 3.
- Check that both screens' equality checks (`sameItem` in transcript.ts, the dashboard's row cache) redraw when time passes and only then.

## Implementation Phases

### Phase 1: Build
- [ ] Test and add the start time to the conversation read and its validation
- [ ] Test and show it in the web conversation and in the dashboard's Conversation

### Phase 2: Close
- [ ] Update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time
