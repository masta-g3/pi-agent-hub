| # | Story | Dashboard: done? | Web: done? | Receipt or message texts you saw (quote them) |
|---|---|---|---|---|
| 1 | Answer questions | Yes | Yes | Dashboard result: “Selected Petrol as the accent color.” and “Recorded Markdown table format with Short detail.” Web: “Your choices: Markdown table format with Short detail (totals only).” Added “Calm please” to One Question in both. |
| 2 | Reply and stop | Yes | Yes | Dashboard: “✓ Sent · Accepted · Steer requested”, “✓ Sent · Accepted · Queued”, “✓ Sent · Accepted · Stop requested”. Web footer: “Accepted · 01:00 PM”; queued message: “Queued”. Both counters left Working. |
| 3 | Skills and workflow | Yes | Yes; step selected, not sent twice | Dashboard unslop answer: “\"Hello\" is fine as-is—it's plain speech, no AI tells.” Web: “\"hello\" is already clean—no AI patterns, no puffery, no decorative language. It's plain speech. No changes needed.” Sent /review only in dashboard. Web empty-box hint: “Enter Send /review · ←/→ Step”. |
| 4 | Read session | Yes | Yes | Dashboard: “GOAL Describe notes files”, “DOING Implementing”, “Execute · step 2 of 5”, “beat ✓ fresh · 2s old · Pi state waiting”, “read ✓ agent result is newer than your last read”. Web goal: “Review project files and notes”; details included “heartbeat fresh · 0s old · Pi state waiting · agent result is newer than your last read · tmux session present · placed: quiet”. |
| 5 | Model and effort | Inspected; cannot change | Yes | Web: “Accepted · claude-haiku-4-5-20251001 · medium · 01:01 PM”. Dashboard twin showed “haiku4.5” on its list row and “ctx 26%” in the selected-session pane, not on the row. |
| 6 | Subagents | Partial after three routes; read answer in parent | Yes | Dashboard conversation view: “Open in Pi for this subagent”; C: “unavailable for subagents”. Web child: “Read only”, “Open parent”, and its three-line summary. Details below. |
| 7 | Find things | Yes | Yes | Dashboard palette “Stop turn”; status filter “idle” produced “No sessions match.” Web filters “web”, “Waiting”, “By repo”; palette “Usage”. Both support “]” and “v”. |
| 8 | Manage | Partial: fork-and-compact failed three times; other operations worked | Yes, with one fork-and-compact retry | Dashboard: “Undone · Group moved → New · repoTest Dash”, “Undone · Archived · Done → New · repoTest Dash”, “session deleted”. Web: “Accepted · Renamed · 01:03 PM”, “Group moved”, “Undone · Group moved”, “Archived · Done”, “Reopened”, “Deleted · Test Web”, “Accepted · New conversation · 01:04 PM”, “Accepted · Forked · 01:04 PM”. Fork-compaction failures below. |
| 9 | Views | Yes | Yes | Dashboard usage: “No usage data yet.” Web: “No usage data. Install pi-accounts to publish it.” Web board showed columns at 1440 pixels. |
| 10 | Compact | Yes | Yes | Dashboard: “✓ Sent · Accepted · Compact”; conversation: “Context compacted from 54k tokens”. Web: “Accepted · 01:07 PM”; conversation: “Context compacted from 53k tokens”. Too-small session in both: “Rejected · Nothing to compact (session too small)”. |
| 11 | Help | Yes | Yes | Dashboard title: “pi agent hub help”. Web title: “Help”. Web omits Stop and Compact from this reference. Full key inventories below. |
| 12 | Resize | Not applicable: web-only story | Yes; draft survived, reading anchor shifted | Draft “Keep this draft” remained at 1000×800, 800×800 and 1500×900. Summary disappeared at 1000 and 800; returned on the right at 1500. Content reflow changed the passage at the top. |

| # | Story | What the dashboard does | What the web app does | Kind | Severity |
|---|---|---|---|---|---|
| 1 | 1 | Tab enters the selected card's answer mode directly. | Tab follows ordinary page controls. I had to tab past unrelated controls to get into the list question before number/n keys worked. | friction | medium |
| 2 | 1 | Enter sends a single answer; on the first of two questions it says “Enter Next”. | Enter in the note saves it. I then needed to reach and activate “Send answer”; Enter was not one universal send action. | different | medium |
| 3 | 2 | Receipts distinguish “Steer requested”, “Queued” and “Stop requested”. | Footer said “Accepted” for these operations. The message bubble separately distinguished “Queued”. Stop's receipt did not explain what was accepted. | friction | medium |
| 4 | 3 | Slash menu shows skills; empty reply shows workflow skill names. | Same keyboard operations, plus clickable workflow buttons above the reply. | web-better | low |
| 5 | 4 | Fixed GOAL/DOING/WHERE/LOG labels are readable. | Right summary renders Details as “DETAI...” and Subagents as “SUB ›”. Details text is a dense inline sentence. | friction | medium |
| 6 | 4 | Model appears on row and selected pane; workflow appears on row and in selected pane. | Model is repeated on row and header; workflow is repeated in row, header and right summary. | friction | low |
| 7 | 5 | Cannot change model in dashboard. | Header model/effort button opens a usable model picker with an “Apply” button and “From the next turn”. | web-better | high |
| 8 | 6 | Child selection shows task; c shows an empty conversation area and an Open-in-Pi prompt. C is unavailable. | Two clicks open a read-only child conversation, with answer and a clear parent route. | web-better | medium |
| 9 | 7 | Palette action runs and closes. | Selecting “Group: web” applied the chip but left the palette open. My next j went into its query until I pressed Escape. | friction | medium |
| 10 | 8 | New-session dialog starts with repository path and inherits dash; supports directories/options. | Must select the only repository and explicitly fill Group; group did not inherit web despite the web filter. | different | medium |
| 11 | 8 | Rename field retained old text when I tried Ctrl+U; my new name was appended. | A labelled “New name” field was straightforward to replace. | different | low |
| 12 | 8 | Delete says Hub record is removed and conversations kept. | Delete explicitly says it stops the session and subagents as well as forgetting them. “Keep” receives first focus. | different | high |
| 13 | 8 | First fork-and-compact timed out; two later attempts after original compaction failed as too small and left error sessions. | First attempt also timed out but produced a fork; second attempt produced a child with a compaction marker. | dash-bug | medium |
| 14 | 8 | Timeout appears as a long technical error at bottom. | “Forked; compaction did not finish: fork compaction timed out for d34adb71-7180-47ed-8b2c-486434e45c22 (last phase: running)” remained above the composer. | friction | medium |
| 15 | 9 | Board uses workflow sections arranged vertically. | Board uses PL/EX/RV/RF/CM/OTHER ACTIVE columns at 1440. | web-better | medium |
| 16 | 9 | Board retained the dash text filter. | Board showed both dash and web sessions despite the web list filter. I only read them. | different | medium |
| 17 | 10 | Context percentage vanished after compaction. | Context percentage also vanished after compaction; no after percentage was available. | bug | medium |
| 18 | 11 | Help names Stop turn and Compact even though they have no key. | Help lists shortcuts, not all available actions: Stop, Compact and opening a subagent were absent. | friction | medium |
| 19 | 12 | Not applicable. | Draft survives, but responsive reflow changes the top visible passage. Summary silently disappears at narrower desktop widths. | friction | medium |

## Test notes

I used only the dashboard's dash sessions and the web app's web sessions for changes. I read no source and called no HTTP API. I did not attach to an agent terminal. Screenshots were taken and viewed for all twelve web stories. The browser is closed.

### 1. Question keys

**Dashboard:** j/k select, Tab enters answer mode, 1/2 choose, n opens a note editor. I typed “Calm please”, escaped back to the answer and pressed Enter to send. For Pick Format, 2 chose Markdown table, Enter moved to Detail, 1 chose Short, Enter sent. The first footer said “Enter Next”; the single-question footer said “Enter Send”. Left/Right also switch questions. t is the typed-answer control.

**Web:** I answered One Question from the list with keyboard only. The important prerequisite was getting focus inside the inline question, rather than merely selecting a session. I used Tab to reach Petrol, 1 to choose, n to open Note, typed the note, then Enter to save it. Subsequent Enter presses reached and activated “Send answer”. My early 1/n attempt outside the question did not answer: n opened New session, which I cancelled. This was focus friction, not a rejected answer.

I answered Pick Format with the visible “Markdown table A table per run” and “Short Totals only” radios and “Send answer” in the conversation. Both questions were displayed there at once. Left/Right and t/n are documented answer keys; I did not establish a successful keyboard-only two-question send. Stale snapshot references were treated as tool issues, not findings.

### 2–5. Reply, workflow and summary

In the dashboard, p opened Slow Counter's reply. Enter steered. For the second message, Tab focused delivery and Right selected Queue, then Enter sent. I found Stop turn by searching “Stop turn” in the : palette. The counter moved to QUIET and its state became waiting.

In the web app, Enter in Slow Counter's working reply steered. Typing a second message exposed “Queue” and “Steer” buttons; I clicked Queue. Emptying the reply exposed “Stop”, which I clicked. Working changed to Waiting. The three operations all had the generic “Accepted” footer; Queue also had a “Queued” bubble. I accidentally sent one additional cheap hello message to Pick Format while recovering from a stale reference, before correctly selecting Slow Counter.

Both slash pickers filtered to /unslop after I typed /unslop; Tab completed the skill, then I appended “this sentence: hello” and Enter sent. Dashboard empty reply showed “plan-md [execute] review reflect commit”; Right selected review and Enter sent it. The agent acknowledged the review skill without performing review work. In web I selected /review with Right in the empty reply but did not send it again; clickable “/plan-md”, “/execute”, “/review”, “/reflect”, “/commit” buttons also appeared.

Project Notes' tasks were implement, verify, done. Recent log listed reads of notes4.txt, notes3.txt and notes2.txt. Dashboard i exposed heartbeat/read evidence. Web “Details ▸” expanded it in the right summary.

With web summary open at 1440: model appeared in **two** places, list and header; context percent in **one**, header; current workflow step in **three**, list EX, header EX 2/5, summary WHERE EX. The explicit numeric “2/5” appeared only once.

I first looked at the model name at the upper-right of the web header. It was the control. I chose only claude-haiku-4-5-20251001, changed low to medium with Right, and applied. The dashboard twin retained haiku4.5/low. Its list row had model but no context percentage; its selected pane had context before compaction.

### 6. Child conversation

From the web list: one tap on “Project Notes: subagents”, one on helper-notes: **two taps**. Its task was “Read README.md and calc.py and reply with a three-line summary.” Its answer was:

> README.md describes this as "Scratch" – a tiny project for testing.
> calc.py contains a simple add() function that takes two parameters and returns their sum.
> This is a minimal demo repository designed for testing purposes.

Dashboard child was initially expanded. One j from Project Notes selected helper-notes. I tried c, i and C: c offered “Open in Pi for this subagent”, i showed runtime details, C said “unavailable for subagents”. I did not use Enter to attach. As a fourth, indirect route I read the parent's conversation with c and PageUp. It quoted the child's three lines: Scratch is a minimal test project, calc.py has add(a, b), and this is a lightweight testing codebase. Thus the content was readable indirectly, but the direct child-reading story remained incomplete.

### 7–9. Finding and management

Dashboard: / then dash filtered group text; : then “Status: Idle” ran a status filter; Escape cleared it. ] jumps to the next visible request; v grouped by repository. Web search offered “Group: web”; : offered “Status: Waiting”. Escape closed the palette, v added “By repo”, and ] was the Next request key. I exercised ] while questions still existed as well as after answering them. Web Usage was run from the palette.

Management controls were n, R, g, z, r, f, F, A, U and d in both, with these differences:

- Dashboard new confirmation: “Enter Create · Ctrl+O Choose directory · Esc Cancel”. New session appeared as “New · repo”. Rename dialog said “exact Pi session name”, “Enter Rename”. My attempted clear did not clear, so the renamed session was “New · repoTest Dash”. Move said “existing or new group label”, “Enter Move”. I moved to moved and used z to undo.
- Dashboard archive choice: “d Done Finished what I needed”, “x Abandoned Decided not to continue”, “a Archive only No outcome recorded”. Explanatory text: “Moves to Archived. Keeps workflow and conversation. Does not stop Pi or running children. U reopens.” I chose d, then restored through z. Delete confirmation: “Removes this session from pi-agent-hub.” and “Pi conversation files are kept.” Action: “d Delete session”. Receipt: “session deleted”. Only my created session was deleted.
- Dashboard restart confirmation for One Question: “r resumes this session; n starts a new conversation.” and “a restarts every Active session.” I chose n only. It became “New · repo”. Fork dialog had group dash and “Enter Fork”; the new session was “Fork · Project Notes”. F's dialog said “Enter Fork and compact”. First attempt ended with “fork compaction timed out ... (last phase: running)”. Two later attempts, after original compaction, each ended “Fork compaction failed: Nothing to compact (session too small)”. These left extra fork records, including two error rows. I did not delete them because deletion was limited to my new-session test record.
- Web new dialog: repository radio, Group combobox, “Close”, “Start session”. I explicitly supplied web. Rename: “New name”, “Rename”. Move: “Move to group”, “Move”. Archive palette: “Done”, “Abandoned”, “Archive only”; chose Done. U gave “Reopened”.
- Web delete confirmation: “Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk.” Buttons were “Keep” and “Delete”; **Keep had focus first**. Receipt: “Deleted · Test Web”.
- Web restart options: “Resume conversation”, “New conversation”; chose the latter. Fork field: “Fork into group”, prefilled web. F field: “Fork and compact into group”, prefilled web. First compacting fork timed out with the long receipt quoted above. Second attempt created “Fork · Project Notes · 7”, with “Context compacted from 53k tokens” in its conversation. I did not capture a separate success receipt for that second fork.

Both S and u opened their views. Dashboard usage had Cost/Tokens/Limits tabs; web usage had 24h/7 days/30 days/90 days/All buttons. There was no usage data, so I could not compare populated charts.

### 10. Compaction

Original Project Notes: dashboard was **27%** immediately before compaction; web **26%**. After completion, **neither showed a context percentage**, rather than showing a measured lower percentage. Conversation markers confirmed completion: dashboard 54k, web 53k. Dashboard c displayed its marker; web displayed a horizontal marker near the bottom. A click during the second web fork's completion landed in that fork and produced “Rejected · Already compacted”; I then selected and compacted the original Project Notes explicitly.

One Question had already been restarted as required by story 8, so it was now called New · repo / New · repo · 2. I compacted those same original session identities, not the temporary session I deleted. Both rejected the request as too small.

### 11. Full help key inventories

**Dashboard ? reference:** Tab answer; n/C/O question note/context/original; Enter Open in Pi; r restart; p reply; > next skill; R rename; N sync name; f fork; F fork-and-compact; g move group; G rename group; A archive; B backlog; U restore; d delete; w finish worktree; s Skills; m MCP; i Details; C full message; y copy path; a mark read; K/J reorder; P pin; 1/2/3/4 assign slots; x close pin; +/− size; Alt+1/2/3/4 focus slots; n new; c conversation; o follow view; : actions; t theme; S board; v group; b show/hide backlog; ] next request; z undo; u usage; ? help; q quit. Navigation: Up/Down/j/k; Escape; Alt+Left/Right; Ctrl+Q. Help scrolling: Up/Down/PageUp/PageDown. Stop turn and Compact were listed with no key, as were attention/follow/phone settings and lifecycle/status filters. I did not press q.

The dashboard reference did not teach every local operation I used: reply Tab/Left/Right delivery and slash completion were explained by the reply's own footer, not the main reference.

**Web ? reference:** Cmd+K/:/ search/actions; j/k sessions; ] next request; Cmd+B list visibility; ? help; n new; p reply; > next skill; i summary; a read; A archive; B backlog; U restore; R rename; g group; r restart; f fork; F fork-and-compact; d delete; z undo; Escape leave field/close sheet. Answer: Tab controls; 1–9 choose/toggle; Space focused option; Left/Right questions; t typed answer; n note, Enter saves; Enter in typed answer advances/sends; Escape field/question. Views: S board; u usage; v repository grouping; Escape close view. Model: Up/Down model, Left/Right effort, Enter apply. Reply: Enter send/steer; Shift+Enter newline; Up/Down skill; Tab or Enter complete skill; Left/Right empty-box workflow selection, Enter send; Ctrl+U clear.

Web Help did not list Stop, Compact, subagent opening, or the mouse control that opens model selection. It is not a complete action reference.

### 12. Resize details

I read and drafted in Project Notes, without sending the draft. I first overscrolled near the start, then moved into the middle and repeated the narrow-width check.

- **1000×800:** draft present. List remained on the left; summary was not on screen. The top passage changed from the subagent/notes1 area at wider size to the notes3 area on the repeated middle check.
- **800×800:** draft present. List and summary were absent; conversation occupied the centered page with a back arrow. I was still among the notes, not returned to the bottom.
- **1500×900:** draft present. List and right summary returned. I was still within the notes conversation, but not at exactly the same text anchor.

So the draft was reliable; reading position was approximate, not stable across reflow. I cleared the test draft afterward.

## Five web frictions most likely to annoy a daily user

1. Fork-and-compact can leave a fork plus a long timeout receipt instead of a clear completed operation.
2. Keyboard question answering depends on focus deep inside the card; selecting a session is not enough, and n outside it starts New session.
3. Context fullness disappears after compaction, just when I want to verify freed space.
4. Resize retains the draft but shifts the reading anchor and removes the summary.
5. Stop/Compact/subagent operations are not in Help; summary labels such as “DETAI...” make discovery harder.

## Three things the web does better

1. Changes model and thinking effort directly, with a clear receipt.
2. Opens a readable subagent conversation in two taps, without terminal attachment.
3. Shows a real multi-column workflow board at desktop width.
