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

- [ ] A final provider error puts a main session in HEALTH with `Turn failed · <reason>` on the dashboard and web, and ends both conversations with the reason.
- [ ] While Pi retries or recovers by itself, the session shows as running, never waiting or failed; a recovered turn leaves no failure.
- [ ] A turn the user stopped is not a failure.
- [ ] After Pi was killed and restarted, an open question reads `Interrupted · question not answered` and a running turn `Interrupted · turn did not finish`, in the session's normal tier; the conversation ends with the matching line.
- [ ] Both marks clear when the next turn starts, and opening the session does not clear them.
- [ ] Reply, model, rename, compact and the other live-session actions work on a marked session; nothing resumes by itself.
- [ ] New and forked sessions, finished turns, turns stopped with `Esc`, and a `/reload` while idle are never marked.
- [ ] Subagents and notifications behave as before.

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
- [ ] Test and add the closing notice to the conversation read
- [ ] Render it in the dashboard and web conversation, and close the interrupted question

### Phase 4: Check
- [ ] Run a real Pi against a failing local provider stub, then kill and restart it mid-question
    Isolated `PI_CODING_AGENT_DIR`, `PI_AGENT_HUB_DIR` and tmux socket; no paid calls and no live sessions touched.
- [ ] Update CHANGELOG, `docs/FEATURES.md` and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
`docs/STRUCTURE.md` status, placement and conversation contracts; the HEALTH line in `AGENTS.md`.

## Discovered Work

## Execution Notes (resume here: Phase 3)

State: Phases 1 and 2 done, nothing committed, `npm test` 2658 pass, 1 skipped. `web/app.js` passes `node --check` but has not been seen in a browser yet.

- **Test safety:** the shell sits in the user's live tmux server. Run every suite as `/tmp/fb001/t.sh npm test`: it unsets `TMUX_PANE`, sets `TMUX` to a socket that does not exist (some dashboard tests need `TMUX` set) and `TMUX_TMPDIR` to an own directory. If the script is gone, recreate it with those three settings. For real runs use `env -u TMUX -u TMUX_PANE tmux -S <own absolute socket>`, start Hub and Pi without `TMUX` and `TMUX_PANE`, and never run `kill-server` without `-S` on an own socket.
- **Core:** `src/core/turn.ts` owns parsing, `failureReason()`, `resumedTurn()`, `turnEndOf()`, `failedTurn()`, `turnEndWords()`, `turnEndLine()`, and the still unused `conversationNotice()` and `validNotice()`. Types `TurnEnd` and `SessionTurn` are in `types.ts`.
- **Field:** the one heartbeat field is `turn`. Besides `failed` and `interrupted` it has `open` (unsettled run, with the open question's `toolCallId`), which is the evidence for the next Pi. The controller projects only the first two, as `RuntimeSession.turnEnd`.
- **Cancelled retry:** Pi reports it to no extension. It is read from Pi's `context_edit` that omits the last failed message, at least 250 ms before the run settles; an overflow with nothing to compact also omits it but settles at once and stays a failure.
- **Shutdown:** the turn is frozen when `session_shutdown` begins, and no later state replaces the shutdown heartbeat.
- **Request suppression:** in `outstandingAttention()`, by the exact `requestId` of the interrupted question. Rules also drops such a question itself at `session_start`.
- **Words:** a failure without a message reads `Turn failed · no reason given`.
- **Tests:** `test/turn-end.test.ts` (extension) and `test/turn-end-lists.test.ts` (lists). Two older extension tests now settle after `agent_end`.

Phase 3, planned: add `turn()` to the bridge adapter in `src/extension/index.ts`; `readConversation()` puts `notice` on the newest page only (no `before`) and in its revision hash only when present; accept it in the response check of `src/core/session-interaction.ts`; copy it in `conversationPage()` in `src/web/server.ts`; hold it on `Transcript` in `acceptPage()` and `clearTranscript()`; add it to the redraw key in `src/tui/sessions-view.ts` (near line 862); draw it last in `ConversationReader.render()` and in the web chat; give the interrupted question (`notice.toolCallId`) a closed look on both. Cover the empty-content error message from the plan's real case. The web session view's `requestBlock()` still tests `status === "error"`; check that a failed turn needs nothing more there than the notice.

Phase 4 also needs web checks for the failed and interrupted rows, the board card, the preview and the reply box.
