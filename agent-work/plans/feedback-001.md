**Feature:** feedback-001 → Failed turns
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-001-3f4ac3742ba2/hub, branch `feedback-001`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: a main agent whose turn died on a provider, credit or token error says so, with the reason. A session cut off by a crash or restart says so, instead of looking like an open question or a calm idle agent.

**Looks like**

```text
FAILED TURN (dashboard and web)
  HEALTH
  myapp · Checkout                2m
  ✗ Turn failed · Credit balance too low

  End of conversation:
  ✗ Turn failed
    Credit balance is too low to access...
  [ Reply box still works ]

CUT OFF BY CRASH OR RESTART (keeps its tier)
  RESTING
  hub · Queued Messages           1m
  Interrupted · question not answered      (a running turn: Interrupted · turn did not finish)

  End of conversation:
    3. Plan only - Write the plans...
    Not answered. The session restarted. Reply to continue.
```

**Adds**: one optional heartbeat field for how the last turn ended. `status: "error"` cannot carry it, because Hub reads that as "Pi is dead" and blocks replies.
**Removes**: the waiting state Hub publishes at `agent_end`, before Pi knows whether it retries.
**Not included**: notifications, subagents, automatic resume, fixing the provider error itself.

## Acceptance Criteria

- [x] A final provider error puts a main session in HEALTH with `Turn failed · <reason>` on the dashboard and web, and ends both conversations with the reason.
- [x] While Pi retries or recovers by itself, the session shows as running, never waiting or failed; a recovered turn leaves no failure.
- [x] A turn the user stopped is not a failure.
- [x] After Pi was killed and restarted, an open question reads `Interrupted · question not answered` and a running turn `Interrupted · turn did not finish`, in the session's normal tier; the conversation ends with the matching line.
- [x] Both marks clear when the next turn starts, and opening the session does not clear them.
- [x] Reply, model, rename, compact and the other live-session actions work on a marked session; nothing resumes by itself.
- [x] New and forked sessions, finished turns, turns stopped with `Esc`, and a `/reload` while idle are never marked.
- [x] Subagents and notifications behave as before.

## Reuse

- `src/extension/index.ts` lifecycle handlers; `turn_end` gives `outcome` and `message`, `agent_settled` comes after retries, compaction recovery and queued messages.
- `src/core/heartbeat.ts` (`EXTENSION_PROTOCOL`, bounded parsing), `src/core/status.ts` fresh-heartbeat rules, the transient live-details path in `src/app/controller.ts`.
- `src/tui/render-model.ts` placement, `rowLead()` in `src/core/row-lead.ts`, `src/core/session-order.ts`, `src/web/inbox.ts` line tones, existing fault styles on both surfaces.
- `src/core/conversation.ts` and both conversation renderers.

## Approach

- New optional heartbeat field, for example `turnEnd: { kind: "failed", reason } | { kind: "interrupted", what: "question" | "turn" }`. Status stays waiting or idle. The reason is one bounded, terminal-safe line; readable text is taken out of a JSON provider error when present, otherwise the message as it is. Never registry state. Raise `EXTENSION_PROTOCOL`.
- Keep the last turn's outcome in the extension and decide only at `agent_settled`; `agent_end` keeps its queue flush and other cleanup and loses only the waiting publish. A later turn or run replaces the outcome, and a cancellation overrides a cached error: `Esc` during retry backoff and a cancelled recovery compaction settle without an `aborted` turn.
- Restart needs positive evidence, never the branch's shape alone: the managed session's own previous heartbeat, for the same Pi conversation, says a run was unsettled, or which open question it had, or carries a failed mark. After a kill that is the last running heartbeat; the shutdown heartbeat must keep the fact, because Hub's Restart and Stop end Pi in order. Any process end with an unsettled run counts, Hub's own Stop included. The branch only confirms the question has no answer. When unsure, do not mark.
- Hub's forks start Pi with inherited history and reason `startup`, so another conversation's evidence never applies. `session_tree` clears a mark that belongs to the branch left behind.
- A failed turn classifies as HEALTH, before an older request, and orders with errors; the card still shows the request. Extend the placement evidence words; never set `status` or `error`.
- An interrupted question must not come back as an open request: suppress exactly that request in the shared projection on both surfaces, without touching other requests, stored read state or notifications.
- Fault looks today test `status === "error"` in more places than `rowLead()`: the dashboard card and board counts, the web board and the preview. Give them the projected fact; leave action guards on `status`.
- The conversation notice is replaceable data of the newest page only: part of the page revision, the web serializer and the dashboard's redraw check, so it appears and clears in an already open view. It is never an answerable question and never written to history. An interrupted question loses its open look on both surfaces.

- Real case to cover, 2026-12-26: after a crash with a question open, the user's first message ended in an assistant message with empty `content`, `stopReason: "error"` and a provider 400 (`tool_use ids were found without tool_result blocks`). Hub showed nothing. It must now show as a failed turn. The provider's own handling of the unanswered call is outside this ticket.

## Implementation Phases

### Phase 1: Outcome
- [x] Write failing extension tests for each way a turn can end
    Final error, retry, recovery, abort, Esc in backoff, cancelled recovery compaction, queued message that succeeds after an error, next turn.
- [x] Publish the outcome from `agent_settled` and stop publishing waiting at `agent_end`
- [x] Write failing tests for each restart case, including the never-marked ones
    Hard kill, Hub Restart, Hub Stop and Resume, Hub fork, idle reload, `/tree`.
- [x] Derive interrupted and failed marks at `session_start`
- [x] Parse, bound and validate the heartbeat field; raise the protocol

### Phase 2: Lists
- [x] Test and add HEALTH placement, order and row words for both kinds
- [x] Show the reason on the dashboard card, board and web list and preview
- [x] Prove live actions still work on a marked session on both surfaces

### Phase 3: Conversation
- [x] Test and add the closing notice to the conversation read
- [x] Render it in the dashboard and web conversation, and close the interrupted question

### Phase 4: Check
- [x] Run a real Pi against a failing local provider stub, then kill and restart it mid-question
    Isolated `PI_CODING_AGENT_DIR`, `PI_AGENT_HUB_DIR` and tmux socket; no paid calls and no live sessions touched.
- [x] Update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
- `docs/STRUCTURE.md` status, placement, heartbeat and conversation contracts: resolved, in **How a turn ended** and small corrections.
- The HEALTH and ordering lines in `AGENTS.md`: resolved.
- `docs/CONFIG.md` on when heartbeats fire: resolved.
- Ordering ties in `docs/STRUCTURE.md` and `AGENTS.md` skip the group step (docs-critic): no action, older text outside this ticket.

## Discovered Work

- **Fixed here:** after an ordinary restart with a question open, Hub could never reply to the session again. The old Pi needs about 5 seconds to end and still held the interaction socket, and the new Pi gave up at once. The integration branch has the same fault. The new Pi now retries in the background for up to 15 seconds.
- **Fixed here:** `pi-hub explain` did not know the marks and named another tier than the dashboard.

## Execution Notes

- **Field:** `turn` in the heartbeat: `failed`, `interrupted`, or `open` (an unsettled run, with the open question's `toolCallId`), which is the evidence for the next Pi. Only the first two are projected, as `RuntimeSession.turnEnd`. `src/core/turn.ts` owns it.
- **Cancelled retry:** Pi 1.12 sends `aborted` with `agent_settled`, which covers Stop turn. `Esc` in Pi's own screen during a retry still sends `aborted: false`, so the `context_edit` inference with its 250 ms rule stays (accepted at the gate by the orchestrator).
- **Shutdown:** the turn is frozen when `session_shutdown` begins, and no later state replaces the shutdown heartbeat.
- **Request suppression:** at the source. The heartbeat keeps the dead question's request ID in `cutOffRequest` and leaves that request out of `context`, through later turns and restarts, until the producer asks something new.
- **Failed mark after a restart:** only when the failed message (`entryId`) is still the last one in the branch.
- **Overlap of two Pis:** `piStartedAt` in the heartbeat. A Pi that is still ending does not write over a later one on the same conversation, and once it closes, over any later one. Left as is: after a restart with a *new* conversation, the old Pi can show for up to 5 seconds, because a Pi started inside a session looks the same.
- **Real run:** Pi 1.12.0 with the real question extension, a local failing stub and an own tmux socket. Covered: credit error, retry that works, `Esc` in backoff, exhausted retries, kill with a question open, kill mid-turn, ordinary restart, second restart, idle reload, `Esc` then restart, fork of a marked session, the 2026-12-26 case, and reply, model, rename and Compact on a marked or restarted session. No model call was made without a message.
