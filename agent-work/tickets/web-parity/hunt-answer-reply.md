# Keyboard comparison: alpha

Tested only alpha through the dashboard and browser UI. Read the manual, not source. Completed both questionnaire submissions, both Project Notes replies, dashboard steering, web queueing and web Stop. Screenshots: `question-focus.png`, `reply.png`, `skills.png`.

| # | Task | What the dashboard does | What the web app does | Kind | Severity |
|---|---|---|---|---|---|
| 1 | 1–2: choose answers | On One Question: `Tab` opens the card; `2` moves the cursor to Amber. `Space` on the single-choice question did not advance. `Esc` leaves answer focus; `Tab` restores it with Amber still selected. `Enter` sends. | On Pick Format, clicking `Plain text` advances to Detail without a separate confirmation. Clicking `JSON` after returning to question 1 also advances. | different | medium |
| 2 | 2: answer keyboard | Card explicitly shows `1–2 Choose`, `t Type`, `n Note`, `Enter Send`, `Esc Fleet`. | Tried Enter, digits 1–3, Tab then Enter, Space and Escape after choosing. No answers were sent by this sequence; Detail remained unanswered. Digits did not choose Detail. There is no equivalent answer-key legend. | missing | high |
| 3 | 2: focus after choosing | Cursor stays visibly on the chosen answer until confirmation. | Screenshot after clicking JSON shows Detail, not the clicked option, and no visible option focus. Keyboard continuity is unclear after the view changes. | friction | high |
| 4 | 3: question navigation | Manual: Left/Right visit questions; Enter confirms/advances, then sends all confirmed answers. | `Question 1, answered` shows ✓; current question uses ●; unanswered uses ○. Click these dots or `‹ Back` to revisit. Choice clicks advance automatically. | different | medium |
| 5 | 3: notes | Manual and help expose `n` for a per-question note; Enter saves, Esc retains it. | No note control appeared beside choices, custom textbox, navigation or send control. Cannot add a note separately from the answer in the shown UI. | missing | high |
| 6 | 3: custom answer and send | Manual: `t` / `Type something.` opens literal input. | `Type an answer` is always visible. Enter after filling `Full with examples` did not submit even with both questions answered. Clicking `Send 2 answers` submitted. | different | medium |
| 7 | 4: reply opening and cancellation | `p` opens an in-card editor. Esc closes focus and preserves `Say hello in five words`; `p` restores it. Enter sends. | Reply dock is already visible; `p` focuses it. Shift+Enter added a line. Esc left the draft visibly in place; refocusing and Enter sent it. There is no need to reopen an editor. Dashboard Shift+Enter was not separately verified. | web-better | low |
| 8 | 4: delivery feedback | Busy/idle status updates on the card/list. Slow Counter retained `✓ Sent · Accepted · Steer requested` under its list row after steering. | Project Notes showed `Accepted · 09:00 PM` above the reply dock and the sent text in conversation. Feedback and message history remain together. | web-better | medium |
| 9 | 5: busy delivery | Reply starts `Steer now`; Tab focuses Delivery, Right selects `Queue for later` with `Use after the current run`. Left restores steer; Tab returns to text; Enter sent `note one`. | Typing `note two` exposes separate `Queue` and `Steer` buttons. Clicked Queue. Wording omits the dashboard's “now” / “for later” explanation. Enter defaults to Steer according to help; Queue has no listed direct key. | friction | medium |
| 10 | 5: stop | Help has no Stop key. Searching `stop` in the action palette found Open in Pi, archive/backlog/close-pin explanations, Status: Stopped, and Phone inbox, but no interrupt-agent action. Manual says opening Pi then Esc interrupts. Did not attach or stop other sessions. | Empty busy reply offers `Stop`; clicked it after Queue. Slow Counter became quiet. | web-better | high |
| 11 | 6: skill list | `/` showed six visible alphabetical entries: commit, context-md, cua-driver, docs-health, epic-init, execute. Down then Tab completed `/context-md `. Enter on a fresh `/` completed `/commit ` without sending. | Same six visible entries, same order and descriptions. Down then Tab left `/` unchanged and focused `Send`. Repeated using actual typed `/`, with the same result. | bug | high |
| 12 | 6: skill Enter | Enter completes a selected skill; sending requires another Enter. | After filling `/`, Down then Enter sent literal `/`, rather than completing a skill. Conversation showed `/` and agent replied: “I'm not sure what you mean by "/". Could you clarify what you'd like me to do?” | bug | high |
| 13 | 6: skill layout | Six compact completion rows occupy a small part of the card; footer explains `↑↓ Choose` and `Tab Complete`. | Large six-entry menu above the dock covered much of the conversation at 1440×900. No completion-key hint was visible. | friction | medium |
| 14 | 6: workflow steps | Empty reply showed `plan-md [execute] review reflect commit`, with `Enter Send /execute`, `←/→ Step`. | Empty reply showed no workflow skill chips in the tested session. Summary still showed PL/EX/RV/RF/CM and implement/verify/done, away from the editor. | missing | high |
| 15 | 7: shortcuts | Dashboard help contains many direct actions. | `?` lists only `j k` next/previous session; `/ ⌘K` search; `n` new; `p` reply; `i` session card; Enter send/steer; Shift+Enter newline; `⌘B` list; Esc leave textbox/close sheet; `?` help. No answer or skill-completion keys appear. | missing | high |
| 16 | 7: unpaired dashboard keys | Help keys without a listed web equivalent: Tab answer; n/C/O inside answers; r restart choices; > next skill; R rename; N sync name; f/F fork; g/G move/rename group; A archive; B backlog; U restore; d delete; w finish worktree; s skills; m MCP; C full message; y copy path; a mark read; K/J reorder; P pin; 1–4 assign slots; x close pin; +/- resize; Alt+1–4 focus slots; c conversation; o follow; : actions; t theme; S board; v grouping; b show backlog; ] next request; z undo; u usage; q quit; Up/Down and PgUp/PgDn navigation; Alt+Left/Right spatial navigation; Ctrl+Q return; Left/Right collapse/expand subagents and Shift+Left/Right all. | These are absent from the web shortcut sheet. Some corresponding actions have mouse controls; absence here means no advertised key, not necessarily no function. | missing | medium |
| 17 | 4/6: repeated information | Latest message lives in the selected card. | Screenshot shows “Hello, nice to meet you.” both in conversation and again in right-side `SAID`. Workflow is likewise shown as step meter and rail. | friction | low |

## Five daily annoyances

1. Skill Enter sent literal `/` instead of completing the skill.
2. Skill Tab moved to Send instead of completing.
3. Questionnaire choices lack the dashboard's digit/Enter keyboard flow and focus cues.
4. No separate per-question note control.
5. Empty reply lacks the dashboard's keyboard-selectable workflow skills.

## Three web advantages

1. Direct `Stop` button interrupts a working agent without entering Pi.
2. Always-visible reply dock supports multiline input with Shift+Enter.
3. Conversation shows sent replies and delivery feedback together.

## Limits

Questionnaire key sequence was tested as one sequence after a choice; it establishes that nothing submitted, not the exact focus target after every individual key. The focus screenshot shows the resulting next-question screen, not a browser focus inspector. Two-question dashboard behavior is documented from the manual/help, as requested, because the web submission consumed that request. No source code or HTTP APIs were used. Browser closed; dashboard left running.
