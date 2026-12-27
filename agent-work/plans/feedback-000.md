# Epic feedback: session feedback, December 2026

Goal: Hub tells the truth about failed and cut-off turns, and replying takes less work.

**Start branch and PR target:** `main`. **Integration branch:** `feedback-integration`. One draft PR, marked ready when all checks pass. Never merged, installed or deployed by the run.

| Ticket | Outcome | After |
|---|---|---|
| feedback-001 | Failed and cut-off turns are named on the dashboard and web | |
| feedback-002 | A hand-off can carry a reply in the user's voice (Hub and Rules) | |
| feedback-003 | Up and Down recall earlier messages | feedback-002 |
| feedback-004 | Model panel: search at once, most used first | |
| feedback-005 | Running calls show their elapsed time | feedback-001 |
| feedback-006 | The overview reads in time order, with ages | feedback-001, feedback-002 |
| feedback-007 | Web questions and answers get a careful redesign; the user approves a mockup before it is built | feedback-001, feedback-002 |
| feedback-008 | Hub blocks an agent command that would close the live tmux server. Installed ahead of the rest, with the queued-message change, as the user approved | |
| feedback-009 | `d` removes one finished subagent, or all from the fold line; undo; nothing on disk is deleted; web has Remove and Remove all with Undo; the two surfaces keep separate lists | feedback-001 |
| feedback-010 | List rows word a wait for subagents the same way; ORCH rows show the run | feedback-001 |
| feedback-011 | A subagent's web page works like a main session's; the parent keeps its lifecycle | feedback-001, feedback-002, feedback-007 |

Already done: queued messages expand in the web preview (`4095650`). The `/session-name-refresh` button was an entry in the user's own `config.json`; it was removed there, with no code change.

## Approved by the user, 2026-12-26

- Failed turns (provider, credit, token errors) join HEALTH with the reason. Cut-off sessions stay in their tier with `Interrupted · question not answered`. Both clear when the next turn starts. Automatic retries show as running. A turn the user stopped is not a failure. Replying works and nothing resumes by itself.
- Main agents only. Subagents and notifications do not change.
- `Use as reply` uses only the suggested reply; without one there is no button and the dashboard reply starts empty. `recommendation` stays the agent's advice, and Next stays the workflow command.
- Model panel: search always visible over every model; current first, then most used in 30 days; no usage data keeps today's order; the phone keyboard does not open by itself.
- History: this session's messages; Up at the start of the box, Down returns to the unsent draft; multi-line caret movement and the skill list keep their arrows; no new phone button.
- Overview (web): You and Agent in real time order, oldest first, each with an age; then Now, only while the agent works, with the step note under it; then the queued messages. Stopped: no Now, and the step note moves to Details. Requests and questions still lead. Long messages stay folded so Now stays visible. Dashboard card: layout kept, same ages, and a message older than the user's is labelled EARLIER, not SAID.
- Overview example from the user, 2026-12-26: the run goal and the agent's latest message showed one after the other at the top with no labels, so the second did not read as the agent's answer. Every text there names what it is: `Goal`, `Agent`, `You`.
- Question design (feedback-007): designed and built by GPT-6.3 Astra (`openai-codex/gpt-6.3-astra`). No build before the user approves the mockup.
- List rows, dashboard and web: a session whose turn ended while subagents run reads `WAITING  for 3 subagents`, an orchestrator adds ` · 2 of 7 done`. A working orchestrator reads `ORCH  Planning · 2 of 7 done`, never the stage symbols of its own step. Ordinary workflow rows keep their symbols (`PLAN  ✓✓✓ ◉ audit · ◇`). The count beside the title stays, and the card tells direct from nested subagents.
- Subagent page (web), approved 2026-12-26, replaces the read-only rule for subagents: the same page as a main session. Works: conversation, tool calls, waiting messages, Send, Steer and Queue, Stop the current turn, model and thinking level, answering its questions. Different: it says it is a subagent and links to its parent; no rename, archive, restart, fork or delete; a finished one keeps its saved answer and has no reply box. The parent sees the result of what the user changed but is not told that the user wrote. The producer already records a model change and keeps it on resume. The dashboard needs no new page: `Enter` opens the subagent in Pi. Change the rule in `AGENTS.md` and `docs/STRUCTURE.md` with it. To settle in the plan: what the producer reports to the parent after a user stop or a reply to an idle reusable subagent, and a one-shot subagent closing while the user writes.
- Found with the user, 2026-12-26: while an orchestrator is in an unfinished `plan-md`, Rules withholds the run (`orchestrationLens()` in `extensions/workflow-runtime/core.ts`), so the card shows planning stages and no ticket list. feedback-010 fixes this too: the ticket list shows from the first `set_orchestration`, also while planning. It needs a small Rules change, on its own local branch like feedback-002's.
- Overview order, added by the user 2026-12-26: when only the agent's latest message shows, say there were others. `Agent · 1m ago · latest of 4` counts the messages the agent wrote since the user's last one, and `› 3 earlier` under it opens those messages in place, oldest first, each with its age, with `Show fewer` to fold them (user, 2026-12-26; replaces the jump to the conversation). Same behavior as the queued list's `2 more`, which stays as it is. Long messages keep `Show all`. With one message neither shows. An agent message older than the user's goes above it and shows no count. Never show a number the read cannot know.
- Stay after sending (web), user 2026-12-26, in feedback-006: sending a message from the overview or conversation never moves the reader to another session, however they got there. Today `write(..., { advance: true })` on the two composer replies does this when the session was reached through Next request or is the default right pane. The default right pane must hold the session replied to, also once its request clears, until the reader picks another. Answers and Mark read keep moving on (user confirmed). Update `docs/WEB.md` (Stay or advance) and the web checks that expect a reply to advance.

## Finish, user 2026-12-26

When all tickets are merged: review the whole integration branch with GPT-6.3 Astra (`openai-codex/gpt-6.3-astra`), fix high-impact findings, run the full checks, then merge into `main`. This replaces "no merge to `main`" below. Then install Hub globally from the merged `main`, and clean up the epic's worktrees, branches and subagents (user, 2026-12-26); after that the user reviews it with the parent and gives feedback. Also merge the two Rules changes (`feedback-002`, contained in `feedback-010`) into Rules `main` and deploy them with Rules' own sync, after Hub is installed (user, 2026-12-26). Session restarts still need the user. `/reload` stays refused on a subagent's page (user agreed).

## Limits while the user is away

The parent answers from the plans and makes reversible choices. No changed criteria, wider scope, new dependencies, merge to `main`, install, or session restart. Rules changes stay on a local branch, not pushed or deployed.

## Working rules

- `$TMUX` beats `TMUX_TMPDIR`: a plain `tmux kill-server` from an agent's shell closes every live session (it did on 2026-12-26 at 10:40, 13:27 and 13:44). Use `env -u TMUX -u TMUX_PANE tmux -S <own socket>`.
- Run a build, `npm test`, `npm run package:check` and the web checks one at a time in a worktree; each build empties `dist`.
- `web/app.js`, `scripts/web-check.mjs`, `docs/WEB.md` and `CHANGELOG.md` are shared by every ticket: keep edits local and merge the integration tip before reporting a commit.

## Decisions
