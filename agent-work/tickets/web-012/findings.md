# web-012 findings

Round 1: 2026-11-28. Build: `web-integration` at `65eca91`. Three tester agents (`openai-codex/gpt-6.1-terra`), one per viewport, each with its own three real Pi sessions (Claude Haiku 4.5) on a disposable Hub: phone 393×852 touch light, iPad 810×1080 touch dark, desktop 1440×900 mouse and keyboard light then dark. The coordinator also drove the page with Playwright to confirm or reject what the testers reported. Tester reports: `r1-report-*.md`.

## Preflight (all passed)

- Page loads at `http://127.0.0.1:4791` from the integration build; port 4747 and the live Hub untouched.
- Private tmux server environment held only the recipe's variables.
- A parent bridge answered `models` (60 models, current model marked, levels per model).
- A real subagent's bridge answered through `GET /api/sessions/<parent>/agents/<child>` with its identity and 3 conversation items.
- Fixture model (Haiku 4.5) and tester model each answered.

## Story results, round 1

| # | Story | Phone | iPad | Desktop |
|---|---|---|---|---|
| 1 | Answer a question from the list | not completed (F3) | completed | completed |
| 2 | Read what a session does; stop it | Stop failed (F1) | Stop failed (F1) | completed |
| 3 | Send, Steer, Queue | completed | partly | completed |
| 4 | Context, compact, marker | partly (F6) | partly (F6) | partly (F6) |
| 5 | Model and effort | completed (F5) | completed (F5) | completed (F5) |
| 6 | Summary: goal, step, last said | completed | partly (no goal yet) | completed |
| 7 | Subagents: list, open, back | completed | completed | completed |
| 8 | Skill with `/`; workflow chips | completed | completed | partly |
| 9 | New session, Backlog, Archive Done, Restore | completed | partly (not attempted fully) | completed |
| 10 | Reload Pi, keep working | completed | completed | completed |
| 11 | Keyboard only | n/a | n/a | completed |
| 12 | Resize / rotate with a draft | n/a | draft kept | draft kept |

Confirmed on real sessions, with receipt text:
- **Stop** (desktop): "Accepted"; the session left Working. Pi's own footer showed the run ended.
- **Model and effort**: "Accepted"; Pi's footer changed to `claude-haiku-4-5-20251001 • medium`; the page showed `haiku4.5 · medium`.
- **Reload**: "Accepted · 06:32 PM"; the next message was answered.
- **Compact**: "Accepted", but Pi refused it ("Nothing to compact (session too small)") and the page showed nothing (F6). Not yet confirmed on a session large enough; round 2 must use one.

## Findings

Severity: bug / friction / question. Decision: Fix / List / Not a problem.

| id | Story | Viewport | What happened | Severity | Decision | Reason |
|---|---|---|---|---|---|---|
| F1 | 2 | phone, iPad (below 820) | Tapping **Stop** with the reply box unfocused did nothing: no request was sent and the session kept working for 13 minutes. Coordinator reproduced it: pressing the button gives it focus, `.compose:focus-within .tools` then shows the model and context row, the dock grows and the button moves up 51px before the press is released, so the click lands on nothing. A zero-length tap works; a press with any duration does not. The same shift hits Send, Queue and Steer when the box is not focused. | bug | Fix | Stop must work. Show the tool row only for the reply box's own focus (or reserve its space), never for a button's focus. Check must press with a real down, wait, up. |
| F2 | 1 | all | A session that calls another tool (here `set_session_name`) and then asks a question in the same turn stays "running": the question never reaches NEEDS YOU, on the page or the dashboard, although it is pending and answerable. Without the earlier tool call the same question shows at once. Coordinator traced the heartbeat: it never becomes `waiting`. Likely cause, to confirm with a failing test first: `session_info_changed` calls `applyThemeAndHeartbeat(currentState, …)` with the state read before an await, and writes that stale `running` after `ui_prompt_start` set `waiting`. Predates this epic. | bug | Fix | It hides a question from the one place built to show it. Small change in `src/extension/index.ts`: use the state current at write time. If the cause is different or the fix is not small, stop and report. |
| F3 | 1 | phone | The tester tapped an option and believed the answer was sent; it was only selected. Before a choice the button reads "Answer each question" (disabled) even for one question, and changes to "Send answer" after. | friction | Fix | Keep one label, "Send answer", disabled until every question has an answer; for several questions keep the existing count hint. Copy only. |
| F4 | 1, 2 | all (3 of 3 testers) | Ordinary list rows do not show the group, so sessions with the same title cannot be told apart without searching. Request rows do show it. The dashboard shows the group beside the title. | friction | Fix | Show the group, muted, in the row's meta when the fleet has more than one group. Matches the dashboard's roster rows. |
| F5 | 5 | all (3 of 3 testers) | After changing to `claude-haiku-4-5-20251001` the page still read `haiku4.5`, the same short tag as the model before, so the change could not be confirmed from the page. | friction | Fix | The receipt names the full model id and effort ("Accepted · claude-haiku-4-5-20251001 · medium"), and the summary's model line shows the full id. Keep the short tag on the keys and readout. |
| F6 | 4 | all (3 of 3 testers) | **Compact** showed "Accepted" but Pi refused ("Nothing to compact (session too small)"). The page showed no error and no marker. | bug | Fix | Pass Pi's immediate refusal back: the bridge waits briefly (about 2 seconds) for `onError` and rejects with Pi's reason; otherwise it accepts as today. No live "compacting" state (not yet specified in the epic). |
| F7 | 7 | phone, iPad, desktop | With no running subagent the list opened with DONE folded, so every tester needed one more tap to see anything. | friction | Fix | Open DONE when RUNNING is empty. |
| F8 | 5 | phone | On a phone the model control shows only while the reply box has focus; the tester's first attempt did not find it. The summary shows the model as plain text. | friction | Fix | Make the model line in the summary a control that opens the same panel. The focus tool row stays. |
| F9 | — | iPad | An iPad at 768 or 810 points wide (iPad mini, iPad 7–9) gets the phone treatment: no model keys beside the reply box and the summary as a sheet, because the tablet step starts at 820. The tester's iPad was 810. | question | Fix | Decided for the maintainer: lower the tablet step from 820 to 760 so portrait iPads get the tablet layout. Reversible; listed in the final report. |
| F10 | 9 | phone | Right after creating a session the page briefly said to restart the session to reply from Hub, then the reply box appeared. | friction | Fix | While a session is starting, say that it is starting. Only if it is a small text condition; otherwise List. |
| F11 | 1 | phone, desktop | One question card fills a phone screen; with several pending questions the others are far below. | friction | List | Changes the approved list design (folding later questions). Needs the maintainer's taste. |
| F12 | 3 | phone, iPad | Enter adds a line on touch devices; testers with a keyboard expected it to send. | question | List | Earlier maintainer decision (touch keeps Enter as newline; ⌘/Ctrl+Enter sends). An iPad with a hardware keyboard is the real case. |
| F13 | 9 | iPad, desktop | The New session form offered the same repository twice, as `/tmp/…` and `/private/tmp/…`. | friction | List | Repo history does not resolve symlinked paths. Outside the web page; predates this epic. Discovered work. |
| F14 | 10 | desktop | "Accepted" after Reload does not say the reload finished. | friction | List | The receipt means delivered, as for every write. A finished state needs a new signal from the extension. |
| F15 | — | phone (coordinator) | With chips, the focused phone dock is four rows: Mark read, workflow chips, reply, tool row. | question | List | Heavy but approved; candidate: put Mark read in the chip row. |
| F16 | 2 | all | After Stop, messages queued for the stopped run go back into Pi's own editor and the page does not show that. | question | List | Pi behaviour; needs a design decision. |
| F17 | 6, 12 | desktop | "Summary was already open" at 1440; "the full summary disappeared at narrower sizes". | — | Not a problem | The approved margin host and its width rule. One tester. |
| F18 | 6 | iPad | No GOAL on the summary at the time the tester looked. | — | Not a problem | The session had not published a goal yet; later it showed. One tester. |

Tester overall remarks (heavy or unclear): identical rows without group (3 of 3); short model tag (3 of 3); Stop without visible effect (2 of 3); large question cards (2 of 3). Worked well: NEEDS YOU count and heading; option descriptions; search by group; summary showing context, goal, step and last message together; subagent view with a clear way back; Archived · Done with Restore in place; "Press ? for keyboard shortcuts"; keys did what the sheet said.

## Round 2

2026-11-28, build: branch `web-012` with F1 to F10 fixed (uncommitted at the time), fresh disposable Hub, new sessions, three new tester agents. Compact fixtures held 51k tokens. Reports: `r2-report-*.md`.

| Finding | Result | Evidence |
|---|---|---|
| F1 Stop with a real press, box unfocused | fixed | phone and iPad: held 120 ms, "Accepted · 07:05 PM", Waiting after 10 s, Send beside the reply box |
| F2 question after another tool call | fixed | all three "Pick Format" fixtures (name tool, then question in one turn) reached NEEDS YOU |
| F3 one "Send answer" label | fixed | "Send answer" before and after, disabled before a choice (phone, desktop). The phone tester's own send used a stale element ref; the coordinator repeated it by hand: `POST answer`, question gone |
| F4 group on rows | fixed | 3 of 3 testers read the group on ordinary rows |
| F5 full model name | fixed | "Accepted · claude-haiku-4-5-20251001 · medium · 07:06 PM"; full id in the summary (phone, iPad) |
| F7 DONE open | fixed | phone: two taps from the conversation to the subagent's name |
| F8 model from the summary | fixed | phone and iPad opened the panel from the summary |
| F9 tablet step 760 | fixed | iPad 810: model and effort beside the reply box without focus; summary opened in place |
| F6 compact refusal | not exercised | the fixtures were large enough, so Pi accepted; covered by unit and browser checks only |
| F10 starting text | not exercised | covered by a browser check only |

### New finding

| id | Story | Viewport | What happened | Severity | Decision | Reason |
|---|---|---|---|---|---|---|
| F19 | 4 | all (3 of 3 testers) | After a real compaction the session's page shows "Invalid interaction response. Open it in the terminal dashboard." The conversation, reply box, Compact and context all disappear and do not come back. Cause: the bridge's response validator in `src/core/session-interaction.ts` (`validResult`, kind `read`) lists the roles `user`, `assistant`, `question`, `answer`; the `compaction` role added in commit `cf88964` is missing, so every read of a conversation that contains a compaction is rejected. `readConversation` was unit-tested directly, never through the request path. **This is in `main` and in the maintainer's installed build since `cf88964`:** any real session that compacts loses its web conversation and the dashboard's `c` view. | bug | Fix | One word in the validator, plus a test that reads a branch with a compaction entry through `requestSessionInteraction`, and a check that the validator and the role type cannot drift apart again. |

## Round 3

2026-11-28, build: branch `web-012` with F19 fixed, fresh disposable Hub, one new tester agent at phone size. Report: `r3-report-phone.md`.

| Finding | Result | Evidence |
|---|---|---|
| F19 conversation after a compaction | fixed | Context "50k / 200k (25%)"; Compact: "Accepted · 07:18 PM"; 60 s later the conversation was still shown with "Context compacted from 50k tokens"; no error; the next message was answered; context then "30k / 200k (15%)" |
| F6 compact refusal | fixed | second Compact straight after: "Rejected · Nothing to compact (session too small)"; the same text from the route on a second small session (HTTP 409) |

Noted, not a finding: the context number is absent between a compaction and the next model reply. Pi does not know it in that interval; the docs say so.

## Final story status

Every story completed at every size it applies to, in round 1 or in the confirming rounds, except the listed questions F11 to F16. Stop, Compact (accepted and refused), model and effort, and Reload were each confirmed on a real session with the receipt texts quoted above.

## Teardown

After each round: private tmux server killed, web server on 4791 gone, test root removed. After the last: no process names a test root; no row in the live registry names one; port 4747 still answers; the default tmux server has the same sessions as before plus this run's own runner subagent.

Two things to know about the live Pi profile:
- The test profile linked to the real `auth.json` and `models-store.json` (approved). Pi sessions in the test Hub therefore wrote Pi's model cache through the link, as any Pi session does. No credential was copied or printed, and the links are removed.
- The real `settings.json` changed once during the run, at 18:39:57: its `theme` value. A theme command in the live Hub's own state directory carries the same second and theme name, so it was a theme choice made through the live dashboard or a live session, not a write from the test root, which had its own profile directory and never ran the profile's `pi` wrapper. The package list and defaults are unchanged.
