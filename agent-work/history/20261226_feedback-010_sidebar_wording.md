**Feature:** feedback-010 → Sidebar wording
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Branches:** Hub `feedback-010` (PR target `feedback-integration`); Rules local branch `feedback-010`, from local `feedback-002`, never pushed or deployed

## Outcome

- Dashboard and web lists word a wait for subagents one way, with or without a workflow step or run: `WAITING  for 3 subagents`, or the one by name with what it does.
- An orchestrator's row says what it does, then its committed tickets: `ORCH  Planning · 2 of 7 done`. Its own note leads, else `Planning` during its unfinished plan step, else its live call, else the run's goal. The count is never cut. Ticket marks and the parent's step symbols left the row.
- Requests, faults, failed or cut-off turns, stale and compacting rows keep their own words without a count. Ordinary workflow rows and the board recaps are unchanged.
- Both cards and the pin strip tell running direct from nested subagents when both exist.
- Rules: a declared run owns the parent's card from the first `set_orchestration`, also while it plans or runs one ticket. The parent's planning questions and critic passes are still tracked in the held step and survive a reload.

## Acceptance Criteria

- [x] Both lists word a wait the same way, one subagent by name
- [x] An orchestrator adds its committed count to that line
- [x] A working orchestrator says what it does, never step symbols; the count outlives the text
- [x] Requests, faults, stale and compacting rows, and ordinary workflow rows, read as before
- [x] The count beside the title stays; the card tells direct from nested subagents
- [x] Rules shows the run from the first call, and still tracks the parent's planning
- [x] New Hub with older Rules, and the reverse, show no error

## Decisions

- `rowLead()` and its neighbours in `src/core/row-lead.ts` hold the words and the count for both lists. `fitRun()` stays for the boards only.
- An orchestrator is known by its declared ticket ids. Older Rules sends its planning lens; Hub reads that as `Planning`.
- A run of one ticket has no count and shows its ticket on the card. A run from Rules that sent only the tally still gets its count.
- One-line rows in short windows still name the problem ticket on the title.
- The web board card gets `boardLine` where its line differs from the list's, because its ticket line already names the goal.
- The ticket map and run card came from separate work, merged from `feedback-integration`; their contracts are unchanged.
- `EXTENSION_PROTOCOL` stays 3.

## Verification

- Hub: `npm test`, `npm run package:check` and all browser checks. Board output matched the integration build over 1,584 renders.
- Rules: the full suite with a temporary HOME.
- An isolated Pi with a scripted model, its own Hub directory and tmux socket, with new and with older Rules.
- `code-critic` ran twice and `docs-critic` once; every accepted finding is fixed.
