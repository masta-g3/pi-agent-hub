**Feature:** feedback-001 → Failed turns
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Repositories:** Hub, branch `feedback-001`

## Outcome
- A main agent whose turn died on a provider, credit or token error is in HEALTH as `Turn failed · <reason>` on the dashboard and web, before an older request. Both conversations end with the reason.
- A session cut off by a crash or restart keeps its tier and reads `Interrupted · question not answered` or `Interrupted · turn did not finish`. The conversation ends with the matching line, and the old question no longer looks open.
- Retries and recovery show as running. Turns the user stopped are not failures. Replies and other live actions work on a marked session, and nothing resumes by itself.
- Subagents and notifications are unchanged. Open sessions need `/reload` to report the marks.

## Decisions
- One heartbeat field, `turn` (`open`, `failed`, `interrupted`), owned by `src/core/turn.ts`. `state: "error"` is not used, because Hub reads it as a dead session and blocks replies. `EXTENSION_PROTOCOL` is 3 for the whole epic.
- The outcome is decided at `agent_settled`. A mark after a restart needs the managed session's own last heartbeat for the same conversation, confirmed by the branch; in doubt nothing is marked.
- `Esc` during a retry in Pi's own screen is read from Pi's `context_edit`, at least 250 ms before the run settles (accepted at the gate by the orchestrator). A faster `Esc` shows as failed. Pi 1.12's `aborted` covers other stops.
- `cutOffRequest` keeps a dead question out of the heartbeat until the producer asks something new.
- `piStartedAt` lets an ending Pi give way to the one that replaced it.
- After a failed turn the dashboard's Reply starts without the older request's suggested reply.

## Discovered Work
- Fixed here: after a restart with a question open, Hub could never reply to the session, because the ending Pi still held the interaction socket. The new Pi now retries for up to 15 seconds.
- Fixed here: `pi-hub explain` named another tier than the dashboard for a failed turn.
- Left as is: after a restart with a new conversation while a question is open, the old Pi can show for up to 5 seconds.

## Verification
- After merging feedback-003: `npm test` (2693 passed, 1 skipped), `package:check` and all 646 web checks.
- Real Pi 1.12.0 with a local failing provider in isolated directories, before that merge: errors, retries, `Esc`, kills, restarts, reload, fork, the unanswered-question provider error of 2026-12-26, and two overlapping Pi processes.
