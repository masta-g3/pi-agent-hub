# Hub dashboard vs phone web app

Tested group **gamma** on the 393×852 phone viewport. Used only the supplied UI, tmux wrapper, and user manual. All nine tasks received attempts on both sides. No shared session was stopped or deleted. “Not found” below means no control appeared in the inspected list, chat, session card, or help; it is not a source-code claim.

| # | Task | What the dashboard does | What the web app does | Kind | Severity |
|---|---|---|---|---|---|
| 1 | 1: tiers | Shows NEEDS YOU, HEALTH, NEW, ACTIVE, QUIET in that order, including empty HEALTH when unfiltered. | Initial list showed NEEDS YOU, ACTIVE, QUIET; NEW appeared after creation. No empty HEALTH heading. | different | low |
| 2 | 1: row information | Rows show model `haiku4.5`, workflow `EX`, group, age, and labeled `ASK`, `NOW`, or `DOING` text. Selected detail adds repo, effort, provider, GOAL, WHERE, LOG and SAID. | List has title, group, age, EX and text/status icons, but no model/effort/provider or GOAL/WHERE/LOG. Session card supplies these deeper details. | friction | medium |
| 3 | 1: children | Project Notes has an expandable `helper-notes` child row directly in the fleet. | No child row in the list; session card shows `SUB 1 done`. | friction | medium |
| 4 | 1: selection and folds | Shaded row/left stripe identifies selection; details remain beside list. Subagent tree was expanded. | Tapping title opens a separate chat. QUIET initially folded; searching gamma revealed it. No persistent selected-detail split on phone. | different | medium |
| 5 | 1: counts | Filter bar explicitly says `4/12 sessions` and `8 hidden` initially. | Filtered heading said `NEEDS YOU 2`, but header still showed six needs-you dots for the whole fleet. No hidden-count explanation. | friction | medium |
| 6 | 2: filters | `/` filters; `:` searches actions, sessions and named filters. Help lists Lifecycle Active/Backlog/Archived and Status Starting/Running/Waiting/Idle/Error/Stopped. | Search finds gamma. Entering `status:running gamma` produced `No matches`, despite Slow Counter working. No named status/lifecycle filter picker found. | missing | high |
| 7 | 2: palette | `:` exposes action names and unavailable-action reasons. `f` actually opens `Fork session`, not a filter. | Meta+k is search, not an action palette. No action palette found. | missing | medium |
| 8 | 3: views | `v` changed fleet to repository grouping; `S` opened WORKFLOW with EXECUTE and OTHER ACTIVE sections and five workflow columns. | No repo grouping or board control found; trying v/S outside search did not open either. | missing | medium |
| 9 | 4: new form | Primary directory editor, directory chooser, Favorite, Add directory, Options, worktree, group, Actions and Save favorite. Ctrl+Y created a gamma session. | `+` opens repository radio choices and Group combobox, then `Start session`. No directory editor, favorites, extra repos, worktree/branch options or Actions. Neither inspected form had a title field. | missing | high |
| 10 | 4: repositories | One offered primary path `/tmp/hubt.X0cL/repo`. | Offered two identically named `repo` choices: `/tmp/hubt.X0cL/repo` and `/private/tmp/hubt.X0cL/repo`. These are confusing choices for a user. | friction | medium |
| 11 | 4: startup | Created session stayed selected in fleet as `New · repo`. | Opened created session's chat as `New · repo · 2`; temporarily said `Session is starting. Open it in the terminal dashboard.` before composer became available. | friction | medium |
| 12 | 5: rename | `R` opened Rename session; editing and confirming changed my created session to `New · repoGamma terminal test` (my attempted Ctrl+U did not clear the original text). | Created session's title button opens Session card, not an editor. No rename control found; manual confirms this limit. | missing | high |
| 13 | 5: group | `g` opened Move to group. Moved my session to gamma-test; `z` returned it to gamma. | Group is visible in chat, but no move-group control found in Session card. Could not perform the requested round trip. | missing | high |
| 14 | 5: lifecycle taps | `B` backlogs; `A`, then `d` records Done; `U` restores. Exercised Backlog and Done on my dashboard-created session, reversing with z/U. | On my web-created session: title → Backlog = 2 taps from chat. With card still open: Archive… → Done = 2 more taps. Restore = 1 more tap. All succeeded. | different | low |
| 15 | 5: undo | `z` reverses Backlog, Archive, Restore, Mark read or Move group. | No undo; Restore reverses lifecycle placement but does not offer the same general undo. | missing | medium |
| 16 | 6: restart/delete/fork | Inspected `r` choices: `r Restart selected`, `n New conversation`, `a Restart active`. Inspected `d Delete session` confirmation on my created session without confirming. `f` opened group-entry Fork form, then cancelled. | Live Session card has Compact, Reload, Archive…, Backlog/Restore, Close; no restart-new-conversation, delete or fork. Manual documents Resume for stopped/failed sessions, which I did not create. | missing | medium |
| 17 | 6: stop | Help/manual distinguish lifecycle changes from stopping. Manual says opening Pi lets Esc interrupt its turn. I did not stop any shared session. | Opened gamma Slow Counter: empty composer visibly offers `Stop` while Working. This interrupts the turn, not the session; I did not press it. | web-better | medium |
| 18 | 7: reorder | Help exposes `K`/`J` for tied rows in Status view. Tried both on my created row; no clear reorder result was visible. | No drag handle, move-up/down control, or documented reorder shortcut found. | missing | low |
| 19 | 7: read/navigation | `a` marks read; `]` successfully selected Pick Format, the next visible request. | `Mark read` is an explicit chat button; used it on gamma Project Notes. No Next request control found; trying ] did not provide the dashboard action. Help offers j/k next/previous session instead. | different | medium |
| 20 | 8: help | Footer advertises `? Help`; scrollable help covers actions, views, filters, navigation and status legend. | `?` opens Keyboard shortcuts, including j/k, / or ⌘K, n, p, i, ⌘Enter and Esc. No visible phone help button found. A touch-only newcomer must discover tappable header/title/status controls without this reference. | friction | high |
| 21 | 9: focused reply | `p` opened Project Notes reply beside fleet, with workflow choices and explicit Enter/Esc hints. | Focused Reply screenshot has **four control rows** below conversation: Mark read; workflow buttons; Reply/Send; model-effort and CTX. Workflow row clips at right after /reflect, with another button partly visible. No native software keyboard appeared in this browser emulation. | friction | high |
| 22 | 9: repeated detail | Selected detail presents workflow progression and context in a single terminal region. | Project Notes header shows `EX 2/5`; Session card repeats `STEP EX 2 of 5` and five workflow chips. CTX appears in composer, card top strip, and `CONTEXT 15k / 200k (8%)`. Model/effort appears in composer and card. | friction | low |
| 23 | 9: card size | Pick Format occupies roughly three terminal rows before answer focus. | Phone screenshot: first question card runs from y≈200 to bottom y≈852, about **652 px / 77% of the viewport**. Scrolling is necessary before seeing other sessions. | friction | high |
| 24 | 1,9: answering | Dashboard requires selecting request and Tab before answer controls. | Question cards immediately expose labeled answer buttons, descriptions, typed-answer box and Next/Send answer. Easier direct touch access. No answer was submitted in this management test. | web-better | medium |
| 25 | 9: conversation | Terminal offers compact fleet/detail and optional read-only Conversation. | Chat uses distinct user bubbles, readable prose, bold text and a persistent composer; easier to read on a phone. | web-better | medium |

## Five daily annoyances

1. No rename or move-group controls: routine organization needs the terminal.
2. No named status/lifecycle filters or action palette.
3. Large expanded question cards hide the rest of the fleet.
4. Four composer control rows consume phone height; workflow buttons clip horizontally.
5. Help is available through `?`, but no visible touch entry point was found.

## Three web advantages

1. Large, explicit answer buttons directly in request cards.
2. Readable conversation bubbles and a persistent reply composer.
3. Visible Stop control while an agent works, without entering its terminal.

## Test state and limits

Created two sessions in gamma: dashboard `New · repoGamma terminal test` and web `New · repo · 2`. Both remain available; no delete was confirmed. Web session was backlogged, archived Done, then restored. Dashboard session was moved out and back, backlogged and reversed, archived Done and reversed. Shared Project Notes was marked read. Restart/fork/delete were inspected, not executed. Reorder had no clear visible result. Browser closed after testing. Screenshots: `list.png`, `reply.png`, `card.png`, `scroll.png` (the last also captures Keyboard shortcuts). No source code or HTTP API was read.
