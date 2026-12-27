# feedback-009: Remove finished subagents

Ended subagents can be cleared from the list, one or all, with undo, on the dashboard and the web. Nothing on disk is deleted, and each surface keeps its own list. All eight acceptance criteria are met.

## What changed

- **Memory:** `removeEnded()` / `restoreEnded()` in `src/app/controller.ts` mark exact endings (`HelperEnding`: id and time) in the controller's `ended` list. A refresh does not bring them back; a subagent that runs again shows again. Hidden rows make room first, and a row above a subagent that still exists stays past the limit of 20.
- **Listing:** a subagent of a removed one keeps `parentId` and gets the runtime-only `listedUnder`, read through `listedParent()`.
- **Dashboard:** the line of ended subagents is a target of its own (`ended-fold`, placed once by `endedFoldAfter`). `d` on it removes all it counts, `d` on a row removes that one, and `z` brings back the last removal.
- **Web:** `POST /api/sessions/:parent/remove-agents`; `×`, Remove all, and Remove on a subagent's page, with Undo on the parent's row. An open page of a removed subagent goes to its parent.

## Decisions

- After `d` on a row the selection skips the fold line, so a second `d` cannot remove everything by accident.
- `z` keeps one slot, shared with the registry changes. Undo restores what it can and says how many it could not.
- The web still lists direct subagents only, so one nested under a removed subagent is counted as running but not listed.
- Removal goes through the refresh queue, since that refresh finds a subagent that runs again.
- A selected fold line leaves the card side blank, as a selected tier header does.

## Checks

On the tree merged with feedback-005 and feedback-007: `npm test` 2733 pass, 1 skip; `npm run package:check` and `npm run test:web` pass. Main tests: `test/remove-ended.test.ts`, `test/controller.test.ts`, `test/web-server.test.ts`, `test/web-writes.test.ts` and the web check "Remove takes an ended subagent…".
