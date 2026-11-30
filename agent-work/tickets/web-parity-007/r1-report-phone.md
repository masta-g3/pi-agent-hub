| # | Story | Dashboard: done? | Web: done? | Receipt or message texts you saw (quote them) |
|---|---|---|---|---|
| 1 | Answer questions | Yes, with note | Yes; initial One Question opened chat. Later repeated successfully from list | Dashboard: “Selected Petrol as the accent color.” Web: “Which color do you prefer? Petrol Notes: Keep it calm”; “Recorded Markdown table format and Short detail preference.” |
| 2 | Reply and stop | Yes | Yes | Dashboard: “✓ Sent · Accepted · Steer requested”, “✓ Sent · Accepted · Queued”, “✓ Sent · Accepted · Stop requested”. Web: “Sent”, “Queued”, and “Accepted · 12:58 PM”. Both left Working. |
| 3 | Skills and workflow | Yes | Skill yes; step selected, deliberately not sent twice | Dashboard unslop: “The sentence \"hello\" is already clean—no unslop patterns to fix.” Web: “\"Hello\" is already plain speech—no unslop needed.” Automatic next-step action: “current workflow step is not complete”. Sent `/review` through the dashboard’s empty reply step picker instead. |
| 4 | Read session | Partial: no task checklist found | Partial: no task checklist found | Dashboard: “GOAL Describe notes4.txt”, “DOING Implementing”, “Execute · step 2 of 5”, “beat ✓ fresh · 1s old · Pi state waiting”. Web: “GOAL Summarize notes4.txt”, “heartbeat fresh · 6s old · Pi state waiting · agent result is newer than your last read · tmux session present · placed: quiet”. |
| 5 | Model and effort | Inspected its own twin; changing model is not offered | Yes | “Accepted · claude-haiku-4-5-20251001 · medium · 12:59 PM”. Dashboard twin showed “haiku4.5 · low · anthropic · ctx 27%”. |
| 6 | Subagents | Partial after three approaches: task read, answer unavailable in Hub view | Yes | Dashboard: “Open in Pi for this subagent”. Task: “Read README.md and calc.py and reply with a three-line summary.” Web answer: “This is a minimal test project called \"Scratch\" with two simple files. README.md describes it as a tiny project for testing purposes. calc.py contains a single add function that takes two parameters and returns their sum.” |
| 7 | Find things | Yes | Yes | Dashboard initially: “no visible requests”. Web initially: “No other requests”. After creating another small question, `]` selected it in the dashboard; web palette “Next request One Question ]” opened it. Both status/group filters and repository grouping worked. |
| 8 | Manage | Yes; distinct final receipts were not visible/captured for every operation | Yes, except fork-and-compact reported a timeout | Dashboard: “Undone · Group moved → Phone test New · repo”, “z Undo · Archived · Done → Phone test New · repo”, “z Undo · Reopened → Phone test New · repo”, “session deleted”. Web: “Accepted · Renamed · 01:03 PM”, “Group moved · Undo”, “Undone · Group moved”, “Archived · Done”, “Reopened · Undo”, “Deleted · Phone web test”, “Accepted · New conversation · 01:09 PM”. Fork warning quoted below. |
| 9 | Board and usage | Yes | Usage yes; phone board correctly unavailable | Dashboard: “WORKFLOW”, “EXECUTE 2”, “OTHER ACTIVE 4”; “No usage data yet.” Web: “Board” / “Needs a wider screen”; “No usage data. Install pi-accounts to publish it.” |
| 10 | Compact | Yes, including small-session refusal | Yes, including small-session refusal | Dashboard: “✓ Sent · Accepted · Compact”, “Context compacted from 54k tokens”. Web: “Accepted · 01:07 PM”, “Context compacted from 53k tokens”. Both: “Rejected · Nothing to compact (session too small)”. |
| 11 | Help | Yes | Yes; reference is incomplete | Dashboard: “pi agent hub help”. Web: “Help”, with touch-control descriptions such as “The title or the readout” / “Session summary”, rather than a keyboard shortcut chart. |
| 12 | Draft | Not requested; inspected empty reply picker in story 3 | Yes | “Draft: keep this message unsent” remained after summary, model panel and palette were each opened and closed. No visible content jump during this sequence. |

| # | Story | What the dashboard does | What the web app does | Kind | Severity |
|---|---|---|---|---|---|
| 1 | 1 | `Tab` answers the selected session without leaving the list. | Only the first question has its form in the list. One Question’s “Answer” initially opened its conversation because Pick Format occupied that slot. | friction | medium |
| 2 | 1 | Numeric keys select; Enter advances or sends. | Touch choices advance a multi-question form automatically; dots and “Back” revisit questions. Sending remains a separate tap. | different | low |
| 3 | 2 | Stop requires discovering “Stop turn” in `:`; Help shows no assigned key. | An empty busy reply has a plainly visible red “Stop” at bottom right. | web-better | medium |
| 4 | 2 | Receipt explicitly says “Steer requested”, “Queued” or “Stop requested”. | Bottom receipt just said “Accepted” with time. Message bubbles distinguish “Sent” and “Queued”, but the stop receipt does not name the action. | friction | medium |
| 5 | 4 | Wide card shows goal, workflow, log and optional live details together. | Phone summary needs a sheet, then “Details”; its narrow label was clipped to “DETAI…”. | friction | low |
| 6 | 4 | Selected card includes model/context; list also has the model. | With summary open, model, context percentage and numeric step position each appear once, in the top readout. Summary does not repeat them. | web-better | low |
| 7 | 5 | Cannot change model or effort. | Tap the top-right model; select a model and effort; “Apply” submits both. | web-better | medium |
| 8 | 5 | Model tags are visible across the terminal fleet. | Phone fleet omits model tags. I had to open a session to see its model/context readout. | friction | medium |
| 9 | 6 | Child conversation view says “Open in Pi for this subagent”; it did not show the answer. | Child has its own readable conversation and “Read only” footer. | web-better | medium |
| 10 | 7 | Named status filter replaced my free-text `dash` filter. | Group and status chips combined, visibly, as “web” and “Waiting”. | web-better | medium |
| 11 | 8 | `z` remains discoverable in the footer after a group move. | “Undo” vanished before a later receipt recheck. Palette then had no Undo entry; I moved that session back manually. An earlier immediate undo did work. | friction | medium |
| 12 | 8 | Fork-and-compact created a separate fork without the workflow marker. | Fork opened and later contained a compaction marker, but the receipt said compaction timed out. I could not get a clean success verdict from that receipt. | friction | medium |
| 13 | 8 | Delete confirm says removal from Hub and preservation of conversation files. | More explicit: deletion stops the session and children; “Keep” has initial focus. | web-better | medium |
| 14 | 9 | Workflow board works at the supplied terminal size. | On this phone, Board is disabled: “Needs a wider screen”. Three taps did not open it. This is an explicit limitation, not an unexpected failure. | missing | medium |
| 15 | 11 | Scrollable Help lists session management, stop, compact, undo, grouping and filters. | Touch Help omits many of these operations. They exist in the palette but are not individually documented in Help. | friction | medium |
| 16 | 11 | Help lists the keyboard model of interaction. | Touch Help still says “Type an answer, then Return”, but does not describe the explicit “Send answer” button used in this test. | friction | low |

## What I did and where I hesitated

### Answers and delivery

- Dashboard One Question: select row, `Tab`, `n`, type “Keep it calm”, Enter saves the note, Enter sends the highlighted Petrol answer. The answer remains on the card, not in the agent terminal.
- Dashboard Pick Format: `Tab`, `2` chooses Markdown table, Enter means “Next”; on Detail, Enter sends the highlighted Short answer. The footer changes from “Enter Next” to “Enter Send”. Left/Right move between questions. `n` adds a per-question note.
- Web original One Question: I tapped “Answer” from the list twice and reached the conversation both times. Petrol, “Add a note”, note text, “Send answer” worked there. After the required restart, I asked that same session another short color question. With Pick Format already answered, its form appeared in the list. Petrol → “Add a note” → note → “Send answer” then worked entirely by touch in the list. This repeat is not the untouched original questionnaire.
- Web Pick Format: tap Markdown table to move immediately to Detail, tap Short, then “Send 2 answers”. “Question 1, answered”, “Question 2” and “Back” provide navigation. A selection did not send the whole questionnaire. I used taps to submit, not Enter. Touch Help says Return moves to the next question or sends when all are answered; I did not independently verify that key in a question form.
- Slow Counter messages were “Say hello in five words” and “Say goodbye in five words”. Dashboard `p` defaults to “Steer now”; Tab focuses delivery and Right changes to “Queue for later”; Enter sends. The explanations say “Use before the next model call, after current tools” and “Use after the current run”. Accepted dispatch did not prove immediate execution while the long tool was still running.
- Dashboard `:` → search “Stop turn” → Enter stopped the turn. Web bottom-right Stop did the same. Both became waiting/quiet, not Working.

### Skills, workflow and reading

Dashboard: `p`, `/`, type `unslop`, Tab completes, append “this sentence: hello”, Enter sends. Web: `/` opens the skill list; tap `/unslop`, append those words, tap Send. Both agents acknowledged the clean sentence.

The automatic next-step action refused because the current step was not complete. On the dashboard, an empty reply instead exposed `plan-md [execute] review reflect commit`; Right selected review and Enter sent `/review`. In the web empty reply, `/plan-md`, `/execute` and `/review` chips appeared above the box. Tapping `/review` filled the box; I did not send it again. The workflow message was sent only in the dashboard.

For task lists, I inspected the dashboard card, live details and board details. In the web I inspected summary, expanded Details and the reopened summary. Neither showed a checklist or task-count meter for these seeded sessions. I found the goal, workflow rail, implement/verify/done stages and recent reads, but cannot claim to have read a task list.

In the web summary, the three recent log entries were `read notes4.txt`, `read notes3.txt`, `read notes2.txt`. The top readout held `EX 2/5`, `CTX 26%`, and `haiku4.5 low`: one numeric position, one context percentage, one model. WHERE also showed the workflow rail, not another numeric position.

I first looked at the model text at the top right for the model control. It was the correct control. I selected only `claude-haiku-4-5-20251001` and changed low to medium. The dashboard twin remained independently on low. Its fleet row showed `haiku4.5`; context appeared in the selected right-hand card, not in every fleet row.

Subagents: from the selected dashboard parent, `j` selected helper-notes and `c` opened its conversation area: two keys, but no answer. I also tried Details and Open in Pi. Enter attempted native-terminal attachment and displayed “switching: tmux switch-client -t pi-agent-hub-0ec6ed82-5da · Ctrl+Q Return”; I used Ctrl+Q to return. This was the accidental native-terminal detour the brief warned about; I did not obtain the child answer there. Web tested route was parent row → title → “SUB” → helper-notes: four taps to the child; closing the remembered summary sheet exposes its conversation. The answer is quoted in the first table.

### Search and management details

Dashboard palette `:` successfully ran Stop turn and a “Status: Waiting” filter. `/` with `dash` filtered by group text. `v` changed to a `repo` heading. Initially `]` reported “no visible requests”; after a fresh short Continue question, I selected another row and `]` jumped back to the question.

Web magnifier opens the palette. I ran Usage from it, applied “Group: web” and “Status: Waiting”, and selected “Group by repo”. Applied chips stayed visible. “Next request One Question ]” later opened a fresh Continue question from Project Notes. I answered the extra questions No so neither remained pending.

Dashboard management:

- `n` opened “New session”, with primary `/tmp/hubt.ZAB1/repo` and “Options dash · worktree off”; Enter created “New · repo”. No separate creation receipt was captured.
- `R` opened “Rename session”, “exact Pi session name”; Enter renamed it “Phone test New · repo”. I observed “renaming session…” and then the new title.
- `g`: “Move to group”, “existing or new group label”, “Enter Move”. Moved to `moved`; `z` restored `dash`.
- `r` on the original One Question: “r resumes this session; n starts a new conversation.” It also said “a restarts every Active session.” I used only `n`. Its title became “New · repo · 2”; no separate final receipt was captured.
- `f` on original Project Notes: “Fork session”, group `dash`, “Enter Fork”; created “Fork · Project Notes”. `F` on the original: “Fork and compact”, group `dash`, “Enter Fork and compact”; showed “forking and compacting session…” and created “Fork · Project Notes · 2”, without its inherited workflow marker. No distinct final success receipt was captured.
- `A`: “Archive session”, “Done Finished what I needed”, “Abandoned Decided not to continue”, “Archive only No outcome recorded”. Confirm text: “Moves to Archived. Keeps workflow and conversation.” and “Does not stop Pi or running children. U reopens.” `d` chose Done; `U` restored it.
- Delete confirm named my created session and said “Removes this session from pi-agent-hub.” and “Pi conversation files are kept.” It offered “d Delete session” and “Esc Cancel”. I deleted only my created session.

Web management:

- Plus → “New session”; choose `repo`, fill Group `web`, “Start session”. It opened “New · repo”; no separate creation receipt was captured.
- Palette “Rename…” → “New name”, “Cancel” / “Rename”. Renamed to “Phone web test”.
- “Move group…” → “Move to group”, “Now in web”, “Cancel” / “Move”. Immediate Undo worked. During a later receipt check on Project Notes, Undo expired; I manually returned it to `web`.
- “Restart…” offered “Resume conversation” and “New conversation”. New conversation opened a blank conversation and retained the same Hub record. I repeated this once to capture the receipt.
- “Fork…” asked “Fork into group”, default `web`, with Cancel/Fork. It opened “Fork · Project Notes · 3”. “Fork and compact…” similarly opened “Fork · Project Notes · 4”. Its exact final warning was: “Forked; compaction did not finish: fork compaction timed out for 2552ddb5-d3de-4cce-939b-68e129f05f39 (last phase: running)”. That fork’s conversation nevertheless showed “Context compacted from 53k tokens”. I did not retry and create more forks.
- Archive opened “Archive as” with “Done”, “Abandoned”, “Archive only”. Done archived; the restore palette action was labeled “Reopen”, not “Restore active”.
- Delete named “Phone web test” and said: “Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk.” Buttons were “Keep” and “Delete”; **Keep had initial focus**. I tapped Delete. There was no further confirmation.

### Compact, help and draft

Project Notes context: dashboard **27% → temporarily absent → 11%** after a short hello follow-up. Web **26% → temporarily absent → 11%** after its follow-up. The compact markers appeared in the conversations. Both fresh-conversation versions of One Question refused compact with the exact too-small message in the table.

Dashboard Help: `?`, PageDown, Escape. Web Help: magnifier → “Help”. Touch Help describes screen controls under Find, Session, Answer, Views and Reply. It does not individually list the management actions, Stop, Compact, Undo, status/group filtering or repo grouping used here. The palette is more complete than Help.

The draft survived all three panel cycles. The header stayed fixed; the underlying notes4/unslop conversation remained at the same visible position. Sheets cover the reply while open and the palette replaces the screen, but closing them restored the draft. A pre-existing “New messages ↓” button remained; I did not count it as a panel-induced jump.

Validation used only visible terminal/web UI and the permitted user manual. I did not read source or call an HTTP API. I inspected at least one phone screenshot per story. The browser was closed at the end. Task checklist absence and dashboard child-answer access remain unverified, not inferred successes.

## Five web frictions most likely to annoy a daily user

1. Touch Help omits many actions that the palette can perform.
2. Only one list question is answerable inline; another “Answer” changes screens.
3. The phone fleet hides model tags, adding session-opening taps for comparison.
4. Undo disappears quickly; a slower check requires manually reversing the change.
5. Fork-and-compact leaves an ambiguous timeout warning even when the child later shows a compaction marker.

## Three things the web does better

1. Visible Stop and separate Steer/Queue buttons make busy-session controls easy to find.
2. Model and effort can be changed together with an explicit Apply receipt.
3. Subagent conversations are readable in the app instead of requiring native-terminal attachment.
