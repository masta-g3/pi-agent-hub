# connectors-003: Subagent questions

When a running subagent asks a question, its dashboard and web rows show `?` and the question in place of its task. A folded parent counts it (`?1`). Nothing else about the parent changes, and nothing notifies. All seven acceptance criteria are met. The change spans Hub and `pi-tmux-subagents`.

## What changed

- **Publish (subagents):** `src/child-bootstrap.ts` keeps open questions by call ID and puts the oldest in the Hub heartbeat as `context.attention`; `hubQuestion()` in `src/hub-workflow.ts` bounds it. `ask_question` opens on its tool call, a questionnaire on rpiv's `rpiv:ask-user:prompt` event (2.15 or later, older ones send no call ID).
- **Clear:** on the result, the settled event, the end of the call, the end of the turn, a new run, reload and shutdown. Never restored from an earlier heartbeat.
- **Show (Hub):** `runningQuestion()` in `src/core/unread.ts` serves only the subagent's own row and the hidden child counts. It needs a fresh heartbeat that says the subagent runs.
- **Silent or ended subagents:** the controller drops the question. Review found that a row last seen waiting would otherwise turn an old question into an unread request with a notification.

## Decisions

- The subagent stays `running`. Reported as waiting, its parent could move from WORKING to RESTING.
- Internal `attention` still covers `ask_question` only: with it set, `send` pastes text into the child, which an open option list must not get.
- A question row omits model and run time, and shows the step only beside the whole question. In narrow columns a ticket name is cut from its start.
- An `ask_question` that another extension blocks can show for up to one 2-second heartbeat.

## Checks

- On the code merged with connectors-001 and connectors-002: subagents `npm test` 227 pass; Hub `npm test` 2781 pass, `npm run package:check` passes, `npm run test:web` 703 pass with `WEB_CHECK_WORKERS=3` (the default worker count timed out under machine load).
- Dashboard frames at 30, 60, 100 and 160 columns, ASCII and `NO_COLOR` included; web list at 390 and 1440 points.
- Main tests: Hub `test/subagent-question.test.ts`, subagents `test/child-bootstrap.test.ts`.

## Discovered work

The epic's orchestrator files these as tickets after the merge.

- A parent agent gets no notice when its subagent opens an `ask_user_question` questionnaire. It needs a safe way to answer first.
- When another extension blocks `ask_question`, the child's internal attention stays until the next run, so the parent keeps seeing `needs input`. Older than this ticket.
- The dashboard card's `SUB` line and the subagent list on a web session page still show the task while a subagent asks.
