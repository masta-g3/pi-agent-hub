**Feature:** feedback-005 → Running call time
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Branch:** `feedback-005` (PR target `feedback-integration`)

## Outcome

- Every running call in an opened group shows its own time, `Running 1m 12s`, also when several run together, on the web and in the dashboard's Conversation, for a main session and a subagent.
- The live conversation read carries a running call's start. Each screen's own clock turns it into a time, so polls of an unchanged conversation still answer `unchanged`.
- A call whose start Hub did not see reads `Running`. A stopped call reads `No result`.

## Acceptance Criteria

- [x] Each running call shows its own elapsed time, also several together, on both screens, for a main session and a subagent
- [x] The time moves with the page's clock and the dashboard's redraw, without a new read; nothing else on the line moves
- [x] A finished call shows the time it did before; a stopped one reads `No result`
- [x] An unknown start reads `Running`, never a guessed time
- [x] An unchanged conversation still answers `unchanged`

## Decisions

- Pi records the results of parallel calls only when the last one ends. Until then a call that ended first shows its measured time, with no success or failure mark (`toolSoFar`).
- A timed call holds room for `Running 59m 59s` from the start, so the command beside it never moves. A long tool name gives way before the time does.
- An opened call without a result says `No result yet. It shows here once Pi records it.`, true also for a call that ended first.
- `EXTENSION_PROTOCOL` stays 3. Open sessions need a reload to show times.

## Left Out

- Every age on the web is the page's clock minus the host's time, so a phone whose clock differs shows ages too short or too long. A fix belongs to all ages at once.
- While a prompt waits, the session is not running, so a call that still runs beside it reads `No result`. It needs liveness for each call on both screens.

## Verification

- `npm test`, `npm run package:check` and all browser checks, after the merge with feedback-006.
- `code-critic` and `docs-critic` ran once each; accepted findings are fixed.
