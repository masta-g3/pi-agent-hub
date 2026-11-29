# web-parity-007 findings, round 1

Build under test: `web-parity-integration` at `dbb216d`. Before build for the blind A/B: `e6458e5`.

Sources:
- **T-phone, T-tablet, T-desktop:** `r1-report-*.md`. One tester per viewport, each on its own disposable Hub (ports 4791–4793), 8 real sessions, 12 stories in the dashboard and in the web app.
- **J1, J2:** blind A/B over 12 pairs (`ab-answers-j*.json`, key `ab-key.json`, scored `ab-scored.json`), then the sister test over 6 pairs (`sister-j*.json`). A/B answers were saved before the sister test and did not change.

Results in one line each:
- Stories: every story completed in the web app wherever it completed in the dashboard. The web completed story 6 (read a subagent's answer) and story 5 (change model); the dashboard did not.
- Blind A/B: After 54, Before 16, no difference 2. After won all three questions with both judges on 6 of 12 pairs.
- Sister test: "yes" from both judges on 1 pair, "partly" from both on 3 pairs (s4, s5, s6), no "no".
- Receipts confirmed on real sessions: dashboard `✓ Sent · Accepted · Stop requested`, `✓ Sent · Accepted · Compact`, `Rejected · Nothing to compact (session too small)`; web `Accepted · Renamed`, `Group moved`, `Undone · Group moved`, `Archived · Done`, `Reopened`, `Deleted · <title>`, `Accepted · New conversation`, `Accepted · Forked`.
- Teardown: three test roots removed, no process or registry row names one, live Hub answers, 19 live parents before and after, `settings.json` unchanged.

## Fix

Each needs a check that fails without the fix.

| id | source | story / pair | viewport | what happened | severity | reason for Fix |
|---|---|---|---|---|---|---|
| F1 | T-phone, T-tablet, T-desktop | 4 | all | The summary's Details key reads "DETAI…": `.card-label` clips it to the 6ch label column. | friction | Three testers. The key must show its whole word at every width. Layout only. |
| F2 | T-phone, T-tablet, T-desktop | 2 | all | Steer, Queue and Stop all leave the receipt "Accepted · 12:58 PM". The dashboard says "Steer requested", "Queued", "Stop requested". | friction | Three testers. Name the action in the receipt with the dashboard's words (`receiptOf` already takes a `what`). |
| F3 | T-phone, T-tablet | 8 | 390, 810 | Undo is offered for 8 s (`UNDO_RECEIPT_MS`), then the receipt key, `z` and the palette's Undo entry all disappear. The server keeps the token ten minutes; the dashboard's `z` stays. | friction | Two testers. Keep `z` and the palette's "Undo: …" entry while the page's token can still be used (until the server's ten minutes pass or another undoable change replaces it). The receipt line may still fade. The server stays the judge of a late token. |
| F4 | T-phone, T-tablet, T-desktop | 11 | all | Help lists neither Stop nor Compact (the dashboard's Help lists both without a key), nor opening a subagent, nor that the model in the readout is a control. Touch Help omits rename, group, restart, fork, delete and undo, and still says "Type an answer, then Return" where the control is Send answer. | friction | Three testers. Help is a static reference: add the missing rows (keyless where there is no key) in both variants and correct the touch answer line. |
| F5 | T-tablet, T-desktop | 9 | 810, 1440 | The board shows every session while the list is filtered (`boardView()` reads `rows()` unfiltered). The dashboard's board keeps the filter. | bug | Two testers. Apply the list's filters to the board's cards, show the applied chips on the board, and count per lane what is shown. No change to the snapshot or `boardProjection`. |
| F6 | T-tablet | 7–9 | 810 | A conversation opened from the board has a back link named "Back to inbox" that returns to the board. | friction | The label must name where the link goes. |
| F7 | T-desktop | 8 | 1440 | New session leaves Group empty while the list is filtered to one group. The dashboard starts the dialog with the selected session's group. | friction | Prefill Group when exactly one group filter is applied; otherwise unchanged. Prefill only. |
| F8 | T-tablet, T-desktop | 8, 10 | 810, 1440 | A fork answer that arrives late opens the fork even after the reader moved to another session or view; a tap meant for one session landed in the fork ("Rejected · Already compacted"). | bug | Two testers. Open the new fork only if the reader is still on the session it was forked from; otherwise leave the receipt. |
| F9 | J1, J2 | subagent-390 | 390 | A subagent's read-only view cuts its name to "helper-n…"; the before build showed it whole. | friction | Both judges preferred Before as clearer. The name must show whole at 390 for a name of this length: give way with the crumb or a band control first. |

## List

Listed for the maintainer. Each is an approved design value, an earlier decision, a wider change, or not this epic's code.

| id | source | story / pair | viewport | what happened | severity | reason for List |
|---|---|---|---|---|---|---|
| L1 | J1, J2 (A/B and sister) | chat-390, reply-390 | 390 | The narrow readout shows a bare "8%" and drops the task meter. Both judges found the before strip (task bar 5/8, labelled context) clearer. | question | The approved mockup draws the bare "8%" and this drop order. Recommended: drop the context value with its word, never the word alone. |
| L2 | J1, J2 | chat-390, question-390, working-390, subagent-390 | 390 | Both judges called Before more minimal: the phone title bar now carries the `?N ›` next-request key and the search key. | question | Both were approved in web-parity-004's mockup; they are the phone's only route to next request and the palette. |
| L3 | J2 (sister s4) | summary-390 | all | WHERE reads `✓PL ●EX ·RV` on the web and `PL✓ EX◉ RV·` in the dashboard. | question | The approved mockup draws the mark first. Recommended: follow the dashboard; it is a one-line change. |
| L4 | J1, J2 (sister s5) | working-390 | all | The conversation shows the running command as a three-dot line with no NOW label; the dashboard's cue is a green `NOW bash …` row. | question | The mockup draws the three-dot line. The list row already says NOW. |
| L5 | J1, J2 (sister s6) | question-390 | all | The readout says "? Question" and the form "DETAIL — 2 OF 2"; the dashboard says ASK. | question | State words in the readout are an Epic 1 decision. |
| L6 | J2 (sister s2, s3) | list-390, summary-1440 | all | A waiting session's ◐ is grey on the web and amber in the dashboard; the readout strip replaces the dashboard's `repo model · effort · provider · ctx N%` line. | question | The web keeps amber for requests only (approved palette); the readout is the epic's approved design. |
| L7 | J1, J2 (sister s1, s2), T-phone, T-tablet | 1 / list | all | The first question opens as a form in the list; a second question's Answer key opens its conversation. The dashboard keeps every ASK to one line and answers any selected one with Tab. | question | "One open question card" is web-parity-003's approved design. Both A/B judges preferred the new list. |
| L8 | T-desktop | 1 | 1440 | Number keys answer only after Tab moves focus into the card; outside it `n` starts New session. | friction | Decision in web-parity-001: browser Tab order stays native. Related: `web-022`. |
| L9 | J1 | model-810 | 810 | One judge found the before model panel clearer (MODEL and THINKING headings, filter field). | question | The maintainer asked for the short panel; the other judge preferred After on all three questions. |
| L10 | T-desktop | 7 | 1440 | The palette stays open after a filter is chosen; the next `j` went into its field. | question | web-parity-004 keeps it open so several filters can be added. One tester. |
| L11 | T-tablet, T-desktop | 12 | 810, 1440 | Rotation and resize keep the draft but move the reading position. | friction | Already logged as `web-013`. |
| L12 | T-tablet, T-desktop | 10 | both front ends | Context percent disappears after compaction until the next turn, in the dashboard and the web. | bug | Pi reports no token count after compaction; the extension then omits `contextUsage`. Producer-side, both front ends. Logged as Discovered Work. |
| L13 | T-phone, T-tablet, T-desktop | 8 | both front ends | Fork and compact reports "fork compaction timed out … (last phase: running)" while the fork goes on to compact; later attempts on the compacted source fail as too small and leave error rows. | bug | Existing fork-compaction wait in `src/app` and `src/extension`, not this epic's code; same in the dashboard. Logged as Discovered Work. |
| L14 | T-phone, T-tablet, T-desktop | 6 | dashboard | The dashboard cannot show a subagent's answer: `c` says "Open in Pi for this subagent". The web reads it in two taps. | question | A dashboard function this epic did not plan. Logged as Discovered Work. |
| L15 | T-phone, T-tablet | 4 | both front ends | No task checklist found in either front end. | question | The test sessions published plan steps (shown in WHERE) and no task list; the same in both front ends. A test-fixture limit, not a difference. |
| L16 | T-tablet | 8 | dashboard | After Archive the dashboard selects another row; `U` then says "session already active". | friction | Existing dashboard behaviour outside this epic. |
| L17 | T-desktop | 8 | dashboard | Ctrl+U did not clear the dashboard's rename field. | question | Seen once, through tmux key injection; not reproduced. Outside this epic. |

## Not a problem

One tester each; each is the approved design.

| id | source | story | viewport | what happened | reason |
|---|---|---|---|---|---|
| N1 | T-phone | 5 | 390 | The phone list has no model tags. | Approved mockup: no model tag below 760; the readout shows it one tap in. |
| N2 | T-phone | 9 | 390 | The board is unavailable on a phone and says "Needs a wider screen". | Planned. |
| N3 | T-desktop | 12 | 1000 | The margin summary goes away below the wide desktop width. | Planned: the readout opens it. |
| N4 | T-tablet | 3 | 810 | A step chip fills the reply and Send sends it. | Decision in web-parity-001: on touch nothing is sent until Send. |
| N5 | T-desktop | 4 | 1440 | Model shows on the list row and in the readout; the step in the row, the readout and WHERE. | "Each fact once" holds within the open session; the list row is the dashboard's row. The phone tester counted each once. |
| N6 | T-phone, T-tablet, T-desktop | 8 | all | Delete's confirm is more explicit on the web and focuses Keep. | Reported as better or different, not as a problem. |

# Round 2: confirm

Build under test: the `web-parity-007` worktree after the F1–F9 fixes and review. Three fresh disposable Hubs (ports 4791–4793), 8 real sessions each, nine checks (one per fix), reports `r2-report-*.md`. Two fresh judges re-judged the five pairs whose after-image changed or that were a problem in round 1 (`r2-ab-answers-j*.json`, key `r2-ab-key.json`, scored `r2-ab-scored.json`).

| fix | phone | tablet | desktop | text seen |
|---|---|---|---|---|
| F1 | confirmed | confirmed | confirmed | `GOAL DOING WHERE LOG SUB › DETAILS ▾`, none cut |
| F2 | confirmed | confirmed | confirmed | `Accepted · Steer requested`, `Accepted · Queued`, `Accepted · Stop requested`, `Accepted · Compact` |
| F3 | confirmed (palette) | confirmed (All actions) | confirmed (`z`) | after 30 s: `Undo: Group moved`, then `Undone · Group moved`; the session was back in its group |
| F4 | topics present; answer line unclear | topics present; answer line wrong | confirmed | see R1 |
| F5 | board unavailable, as planned | confirmed | confirmed | `EX 1/2`, `OTHER ACTIVE 3/6`; after removing the chip `EX 2`, `OTHER ACTIVE 6` |
| F6 | not applicable | confirmed: "Back to board" | no back control beside the list | see R2 |
| F7 | confirmed | confirmed | confirmed | Group held `web`; empty without the filter |
| F8 | confirmed | confirmed | confirmed | stayed on One Question; `Accepted · Forked` on the source; a fork with the reader still there opened |
| F9 | child whole; parent cut to "Project N…" | both names whole | both names whole | see R3 |

Re-judge, five pairs: After 23, Before 6, no difference 1. After won all three questions with both judges on `summary-390` and `summary-1440`, and all but one "no difference" on `chat-810`. `working-390`: both judges still call Before more minimal (L2). `subagent-390`: one judge still prefers Before on all three questions (R3).

Teardown: three test roots removed, no process, link or registry row names one, live Hub answers, 19 live parents before and after, `settings.json` unchanged.

## Fix, round 2

| id | source | check | viewport | what happened | severity | reason for Fix |
|---|---|---|---|---|---|---|
| R1 | T-phone, T-tablet (round 2) | 4 | 390, 810 | Touch Help says "An option: Choose it and move on". With one question, a tap chooses the option and nothing moves on: Send answer sends. | friction | Two testers. Wording only: say that the next question opens, and that Send answer sends after the last one. |
| R2 | T-desktop (round 2) | 6 | 1440 | A conversation opened from a board card beside the list has no control back to the board: `body.split .back` hides the link. `S` returns. | friction | Small and has a precedent: a subagent's `.back.up` link stays beside the list. Show the board's back link there too. |
| R3 | J3 (round 2), T-phone (round 2), J1 and J2 (round 1) | subagent-390 | 390 | F9 shows the subagent's name whole, and the parent's name is now cut to "Project N…". The `?N ›` next-request key takes the room. | friction | Below 760, a subagent's read-only view leaves out the next-request key (the palette keeps "Next request"), so both names show. The approved mockups do not draw this view. A decision for the maintainer; reversible. |

## List, round 2

| id | source | check | viewport | what happened | severity | reason for List |
|---|---|---|---|---|---|---|
| L10 (updated) | T-desktop (rounds 1 and 2), T-phone (round 2) | 5, 7 | all | The palette stays open after a filter is chosen. | question | Now two testers. web-parity-004 keeps it open so several filters can be added. Recommended: close it after a filter is chosen from a typed search. |
| L18 | T-phone, T-tablet (round 2) | 3 | 390, 810 | The receipt's Undo key fades after 8 s; after that Undo is in All actions (and `z`). Both found it, with a search. | question | The short receipt key is web-parity-008's planned behaviour. Recommended: keep the key while the receipt shows and the token is valid. |
| L19 | T-tablet, T-desktop (round 2) | 5 | 810, 1440 | Lane counts `EX 1/2` under a filter needed a comparison to read. | question | The same form as the list's `4/8 · 4 hidden`. A design call. |
| L20 | T-tablet (round 2) | 7 | 810 | A new session says "Session is starting. Open it in the terminal dashboard." for a moment. | question | Existing text; one tester, low. |

# Round 3: re-judge after R1–R3

Build under test: the `web-parity-007` worktree after R1, R2 and R3. Two fresh judges, three pairs with a new shuffle: `subagent-390` and two unchanged screens as controls (`r3-ab-answers-j*.json`, key `r3-ab-key.json`, scored `r3-ab-scored.json`).

| pair | J5 (clearer, minimal, daily) | J6 (clearer, minimal, daily) |
|---|---|---|
| list-390 (control) | after, after, after | after, after, after |
| summary-810 (control) | after, after, after | after, after, after |
| subagent-390 | none, none, after | none, before, none |

Total: After 13, Before 1, no difference 4.

- **R3:** both names now show whole at 390 ("Project Notes / helper-notes"). No judge calls Before clearer any more. One judge still calls Before more minimal, for the model label and the search key in a read-only view. This was the pair's second round, so it is listed, not fixed again: see L21.
- **R1, R2, R3 were not re-run by testers on a real Hub.** Their evidence is the browser checks (`F4:`, `F6:`, `F9:` in `scripts/web-check.mjs`, each seen failing without its fix), the fixture render, and `img/f9-subagent-390.png` and `img/r2-board-back-1440.png`.

## List, round 3

| id | source | pair | viewport | what happened | severity | reason for List |
|---|---|---|---|---|---|---|
| L21 | J6 (round 3), J3 and J4 (round 2), J1 and J2 (round 1) | subagent-390, working-390 | 390 | Judges call the before title bar and readout more minimal on a phone: the after build adds the search key, the model and effort, and (outside a subagent's view) the `?N ›` key. | question | Same question as L2. The search key is the phone's only route to the palette and the model in the readout is the epic's approved control, so removing either changes the approved design. Open after two rounds. |

## Pairs where a judge still prefers Before

Every one is a listed question:

| pair | question | listed as |
|---|---|---|
| chat-390, reply-390 | bare "8%" and no task meter in the narrow readout | L1 |
| chat-390, question-390, working-390, subagent-390 | phone title bar carries more controls | L2, L21 |
| model-810 | one judge preferred the long model panel | L9 |

Not re-judged after round 1, because no fix touched them: `chat-390`, `reply-390`, `question-390`, `model-810`.
