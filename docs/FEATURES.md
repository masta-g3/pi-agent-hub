# pi-agent-hub Features

`pi-agent-hub` keeps Pi agents alive in tmux. You watch them and reply to them from one session list.

## Daily loop

Start `pi-hub` and press `n` to create a session. Then work from the list:

```text
] Next request → Tab Answer or p Reply → ] Next request
```

The top band shows `pi hub`, the view name, and a fleet meter with one dot per agent. The bottom band shows keys you can press or tap. Each section starts with a ruled heading.

Every agent that is not archived shows a title line and its status under it. Short labels on the left, such as `ASK`, `ERR`, `DOING`, `NOW`, and `DONE`, say what the agent is doing or where it stopped. An agent in a workflow step shows that step's own steps instead, under the step's name: `EXECUTE ✓✓ ◉ Render 3/7 · ◇ 0/5` reads two plan phases done, the third at 3 of 7 tasks, one to come, and the acceptance check at 0 of 5 criteria. Archived agents take one line. In a short window every agent drops to one line.

The selected agent has a shaded row and a colored stripe on its left edge. Yellow means it needs you, red means an error, and the accent color is used otherwise.

Colors keep one meaning everywhere. Yellow is your move, for every request kind, including `RDY` and `BLK`. Red is a fault. Green is work in progress. The accent color marks things you can press. The theme you pick with `t` sets the actual colors.

`i` toggles Details, `Enter` opens Pi, and `Ctrl+Q` returns. Inside Pi, `Alt+W` opens the next request.

Pins and follow view are opt-in. Use `P` to keep a live session beside the list, or `o` for one pane that follows selection. `Alt+1`–`Alt+4` focuses a pin; `Ctrl+Q` returns.

## Core capabilities

| Capability | How to use it |
| --- | --- |
| Long-running sessions | `n` creates; `Enter` opens or restarts. tmux keeps sessions alive. |
| Attention-first dashboard | Status view separates explicit requests, errors, running work, quiet sessions, and archives. |
| Repository grouping | `v` switches between Status and Repo views. |
| Live pins | `1`–`4` assigns a free slot; `P` chooses the first free one. |
| Follow view | `o` shows the selected session beside the list and follows the selection. |
| Search and actions | `/` filters; `:` finds actions, sessions, and named filters. |
| Task context | Fleet cards keep the task and request separate, with workflow position and selected-session actions. |
| Card answers | `Tab` answers supported questions without opening Pi. |
| Conversation | `c` shows read-only completed messages and question/answer history below the fleet. |
| Explainable status | `i` or `pi-hub explain <id-or-prefix>` shows the evidence behind status and placement. |
| Reply | `p` edits a reply on the card: Send while idle, or Steer/Queue while busy. `/` completes the agent's skills; workflow steps appear as chips. |
| Next skill | `>` sends the next workflow step's skill once the current step is complete. |
| Stop turn and Compact | **Stop turn** interrupts a working agent's turn and leaves Pi open; **Compact** sends `/compact` to an idle agent. Both are in `:` and Help, with no key; **Stop turn** can also appear on a working parent's card. |
| Web app | `pi-hub web` serves a web app for phone, tablet and desktop: answer, reply with skills, read the session summary, change model and effort, read subagents, find actions, sessions and filters with `⌘K`, compact or reload, advance workflows, archive or backlog, resume or start sessions, and get notifications. Start or stop it from the dashboard's `:` palette; the header shows `web` while it runs. |
| Custom shortcuts | Configure keys that send Pi commands to a live session. |
| Themes | `t` previews Pi themes and saves a global or Hub-only choice. |
| Usage and quotas | `u` shows Cost, Tokens, and Limits from an optional usage producer. |
| Multi-repo sessions | `Ctrl+R` adds a repo in the new-session form. |
| Isolated worktrees | `Ctrl+T` enables a branch session; `w` finishes it. |
| Project skills and MCP | `s` and `m` choose capabilities for the primary repo. |
| Optional subagents | `pi-tmux-subagents` reports child agents under their parent. A child that runs a workflow skill shows its step and `DOING`, and its own card when selected. |
| Optional workflows | Compatible Pi extensions supply tickets, explicit requests, workflow steps, and progress. `S` opens the board. |

Hub works without the optional integrations. See [Configuration](CONFIG.md#optional-integrations) to set up Rules, tmux subagents, inline questions, pi-accounts, or your own metadata producer.

## Dashboard keys

| Key | Action |
| --- | --- |
| `n` | Create a new Pi session |
| `Enter` | Open/switch or restart the selected session at every width |
| `1`–`4` | Pin the selected live session into that exact free slot |
| `P` | Pin into the lowest free slot, or focus the session's existing pin |
| `Alt+1`–`Alt+4` | Focus an occupied slot from the dashboard or a live pane |
| `x` | Close the selected session's pin without stopping Pi |
| `+` / `-` | Resize the main pin split by ten percentage points, within 30/70 |
| `o` | Turn follow view on or off |
| `Ctrl+Q` | Return to the dashboard from a managed session or pin |
| `/` | Filter sessions |
| `b` | Show or hide Backlog in the current filter |
| `:` | Search actions, sessions, and named filters |
| `]` | Select the next visible session that needs you, without opening it |
| `Tab` | Answer a supported pending question on the selected card |
| `n` / `C` / `O` in answer focus | Edit this question's note / toggle Context / show Original; text editors keep literal keys |
| `p` | Reply on the selected live parent's card |
| `>` | Send the next workflow step's skill, such as `/skill:reflect` |
| `c` | Show or hide Conversation below the fleet |
| `?` | Show help and status legend |
| `q` | Quit the dashboard |
| `i` | Toggle Details in the selected fleet card or pinned strip; below 120 columns the board opens its full-width view |
| `↑↓` / `j` / `k` | Move selection |
| `←` / `→` | Collapse / expand the selected subagent tree |
| `Shift+←` / `Shift+→` | Collapse / expand all trees in the current view |
| `Space` | Toggle the selected tree on the workflow board |
| `r` | Restart choices: `r` resume selected, `n` new conversation, `a` restart all Active parents |
| `R` | Rename the selected live, unlinked session |
| `d` | Delete or forget the selected session |
| `f` | Fork the selected session through the group-selection form |
| `F` | Choose a group, fork, clear inherited ticket/workflow metadata, and compact |
| `a` | Mark the selected session read; this also clears an open question or blocker from `NEEDS YOU` |
| `y` | Copy the selected handoff's evidence path |
| `A` / `B` / `U` | Archive (Done, Abandoned, or archive only) / move to Backlog / restore or reopen to Active |
| `z` | Undo the last Backlog, Archive, Restore/Reopen, Mark read, or Move group |
| `w` | Finish the selected hub-owned worktree session |
| `N` | Sync the Hub title from Pi's saved name |
| `g` / `G` | Move a session to a group / rename its group |
| `K` / `J` | Reorder tied Active/Backlog rows within their group in Status view |
| `Shift+↑` / `Shift+↓` | Same as `K` / `J` |
| `s` / `m` | Pick project skills / MCP servers |
| `Alt+E` | Edit the skill pool path inside the skills picker |
| `t` | Preview and configure the dashboard theme |
| `u` | Open Usage; clicking a header quota bar opens Limits |
| `v` | Toggle Status / Repo fleet grouping |
| `S` | Visit the workflow board or return to the chosen fleet grouping |
| Click / double-click | Select / open a session; double-click folds a section header. In dialogs, click selects, double-click confirms, and footer hints are tappable; Delete and Finish choices need keys |

Session actions apply to the exact selected row. Section headers are not sessions. Unavailable actions appear with a reason in `:`.

**Stop turn** and **Compact** have no key; use `:`. **Stop turn** can also appear on a working parent's card, after **Reply**. It interrupts the agent's turn without stopping Pi or tmux and needs no confirmation; it is unavailable with "Pi is not working" while the agent is idle. **Compact** sends `/compact` while the agent is idle and is unavailable with "Pi is busy" while it works. Both show the card's receipt, and a refusal from Pi shows as **Rejected** with Pi's reason. Both are disabled for subagents.

Press `?` for a static reference grouped into Session actions, Pins, Views, and Filters, followed by navigation, dialogs, and the status legend. Help uses base action names and primary keys even when no session is selected; it does not show availability. Keys stay aligned on the right. At 160+ columns, sections use two columns. Palette-only filters have no key and share the note `via : palette`. Use `↑` / `↓` or `PgUp` / `PgDn` to scroll, and `Esc` to return.

## Usage

Press `u`, or choose **Usage** in `:`, for the full-screen Cost, Tokens, and Limits view. A producer such as `pi-accounts` publishes the data through the [usage snapshot contract](CONFIG.md#usage-snapshot). Without a snapshot, Usage explains where the producer writes its files. Limits-only and history-only producers work independently. With pins open, Usage zooms the dashboard to the whole window; closing it brings the pins back unchanged.

Header quota bars show each account and its windows when space permits. Each bar is followed by the time until that window resets (`▰▰▰▱▱ 3h ▰▰▱▱▱ 4d`), as in the pi-accounts footer; the countdown turns warning or error at 25% or less remaining. Limits keeps the window names. Narrower headers keep each account's tightest window, then only the tightest account plus a count of the others, then omit quotas. Session counts, requests, health, and tier chips keep priority. A quota click opens Limits from Status, Repo, board, or pin mode. Without account data, the existing header stays unchanged.

| Key in Usage | Action |
| --- | --- |
| `c` / `t` / `l` | Cost / Tokens / Limits |
| `Tab` / `Shift+Tab` | Next / previous tab |
| `1`–`5` or `[` / `]` | 24h / 7d / 30d / 90d / All; previous / next period |
| `←` / `→` | Move the chart cursor; the readout shows provider values |
| `b` | Cycle Models / Providers / Projects; a model used through several providers, such as Codex and OpenAI, is one Models row |
| `↑` / `↓` | Select a breakdown row, or scroll Limits |
| `Enter` | Toggle selected-row details |
| `PageUp` / `PageDown`, mouse wheel | Scroll Limits; selectors and close stay fixed |
| `Esc`, `q`, or `u` | Close Usage, without quitting Hub |

Tabs, periods, chart buckets, breakdown selectors, rows, and footer controls are tappable. Projects require daily data and are disabled at 24h. Tab, period, cursor, breakdown, selection, and scrolling reset with the dashboard process; they are not saved.

Cost shows an API-equivalent estimate, recorded cost separately, cache hit rate, producer-computed cache savings, and change from the prior equal period. Estimates are not your bill. Unpriced models still count tokens. Tokens shows the input/output/cache split; long periods on taller terminals also show weekday activity and the current streak. Breakdowns sort by the active metric. Row details show a sparkline and token/cache/cost figures; project details show only project totals and session counts.

Limits shows plan, reset credits, remaining capacity, local reset times, and pace. `┃` marks even pace (`|` in ASCII). **Room to spare** and **on pace** are neutral; **fast: runs out ≈ …** warns about projected exhaustion. `~` marks stale cached readings. `?????` means a window has expired and needs a fresh reading. Account errors remain visible; Hub does not refresh credentials or quota endpoints itself.

The chart shows the Breakdown row selected with `↑`/`↓` as a solid accent fill (`█`, ASCII `#`) on top of everything else in a light muted fill (`░`, ASCII `.`); its share bar uses the same fill, and the cursor readout gives the day's total and that row's value. Quota colors alone express healthy, low (25% or less), and exhausted capacity. Usage works down to 30 columns and drops the outer frame at 60 columns or less.

## Conversation

Press `c` to read the selected live parent's completed messages below the fleet. Close pinned panes or leave follow view first. `YOU` and `PI` headings separate messages. `PgUp` / `PgDn` scroll history; `End` returns to the latest messages. A working indicator appears while Pi runs.

Conversation is read-only. It shows completed text and validated question/answer history, not tools, thinking, or streaming fragments. It reads the live bridge without saving a second transcript or searching messages. Opening or hiding it neither answers nor cancels a request. Stopped sessions require Restart. After updating Hub, reopen the dashboard and run `/reload` in existing idle Pi sessions if their extension changed.

## Answer from a card

`Tab` opens questions and closes Conversation. Board/pin/follow panels share content, without an extra frame.

- Ask first, conditions indented. `C` Context / `O` Original change display only; ambiguity keeps original text.
- Option keys show in the accent color with bold labels; `[Recommended]` is accent too.
- Filled `[1]` tiles mark cursors, not checks. `[Recommended]` needs an explicit marker, never inferred.
- Numbers/`↑`/`↓` choose; numbers/`Space` toggle multi-select. `t`/**Type something.** edits literal text. A catch-all may share the row; its number and custom route stay distinct.
- `n` edits per-question notes (8,192 UTF-16 units). `Enter` saves; `Esc` returns, keeping them. Notes stay exact-request-bound and send with that question, never as its answer.
- Outside input, `←`/`→` visits questions; `Enter` confirms/advances or sends all confirmed answers. `Esc` leaves input, then focus without declining; `Tab` restores choices.
- `PgUp`/`PgDn` scroll. Descriptions: all at 100+, cursor only below. Exact live-call previews appear when available; **preview in Pi** remains answerable.

Answers require [rpiv 2.15.0+](CONFIG.md#inline-questions) official events. `Tab` explains unavailable questions, keeping **Open in Pi**; older Hub bridges request `/reload` in Pi. Native/Hub submissions race; first valid answer wins. **Submitting**, **✓ Sent · Accepted**, **Rejected**, or **Delivery unknown** stays visible. Accepted never moves selection; unknown delivery never retries. Check Pi before retrying.

## Reply

Press `p` to edit a reply on the selected live parent's card. `Enter` sends; `Esc` leaves focus and keeps the draft in dashboard memory. `Ctrl+U` clears it. Reopening restores the draft for the exact Pi conversation and bridge instance; restart or replacement drops it. A new draft for a ready handoff starts with `Go ahead: <recommendation>` when one exists. Nothing sends until you press `Enter`.

Idle Pi offers **Send**. Busy Pi starts with **Steer now**, which delivers before its next model call after current tool calls finish. Press `Tab` to focus delivery and `←` / `→` to choose **Queue for later**, which delivers after the run. Press `Tab` back to the text and `Enter` to submit. If idle Pi becomes busy before submission, Hub rejects the send without losing text and exposes the busy choices.

### Skills in Reply

Type `/` to list the skills loaded in that Pi session, with their descriptions. Keep typing to filter, use `↑` / `↓` to choose, and `Tab` or `Enter` to complete the name. Type `/review` or `/skill:review`; Hub sends Pi's `/skill:review` with any words after it. A skill that an extension command of the same name hides is not listed.

```text
REPLY · Subagent lens · Send
█
plan-md execute review [reflect] commit
 Enter Send /reflect   ←/→ Step   Esc Keep draft
```

When the session reports workflow steps that are all loaded skills, an empty Reply shows them as chips. The next step is picked: the one after a completed step, or the current step. `←` / `→` move the pick, and `Enter` sends it. Typing hides the chips. With chips, a ready handoff's draft starts empty; its recommendation stays above the editor. While **Delivery** has focus, `←` / `→` still choose Steer or Queue.

`>` sends the next step's skill without opening Reply. It works only when the current step is complete, the next step is a loaded skill, and Pi is idle. Otherwise the card says why. The card shows it as `> Next: /reflect`.

`/compact`, with optional instructions after it, and `/reload` run Pi's own commands from a reply, here and on the phone inbox. A compaction, whoever started it, leaves a **Context compacted** line in the conversation with the size it started from; the summary itself is not shown. They run only while Pi is idle; a busy session rejects them and says so. When Pi refuses a compaction at once, such as **Nothing to compact (session too small)**, the reply is rejected with Pi's reason. After `/reload` the card or page reconnects by itself within a few seconds. An extension command with the same name takes their place.

Replies use Pi's exact-session bridge without changing its editor draft. Idle Send expands commands and prompt templates; busy Steer/Queue send literal text, except a loaded skill, which still runs as that skill in the chosen queue. Card feedback uses **Submitting**, **Accepted**, **Rejected**, or **Delivery unknown**. Accepted means dispatch, not task completion. Unknown delivery never retries automatically; check Pi before retrying. Use `]` to move on.

After updating Hub, reopen the dashboard and run `/reload` in existing Pi sessions once idle to enable the bridge. New sessions load it automatically.

## Repo grouping

`v` groups complete parent/child trees alphabetically by repository: errors and unanswered requests first, then other trees by last interaction, newest-first. Open, focus, answer and send count as interaction. Archived stays separate, newest-first. The group shows as muted text beside card titles (on the selected card's metadata line if the title row is full), or as `[group]` before Backlog/Archived titles.

Repository identity comes from the primary source path. Hub-owned worktrees stay with their source repo; multi-repo sessions appear once under their primary repo. Different folders with the same name remain separate. The selected card shows repository context.

Select a repo header and press `Enter`, or double-click it, to fold the section. Header counts show parent sessions and requests; hidden child requests have a separate count. Filters temporarily reveal matching repos. Hub saves the Status/Repo choice, but repo folds reset on dashboard launch.

`S` visits the workflow board and returns to your chosen fleet view. `v` and manual row reordering are unavailable on the board; reordering is also unavailable in Repo view.

## Fork and compact

`F` creates a child with the default fork name. Rules must confirm that the child's inherited ticket and workflow are cleared before Hub starts compaction. Hub reports success only after compaction finishes and the child still has no linked task. The source conversation and project files stay unchanged; the child retains compacted discussion context.

Use matching updated Hub and Rules extensions. If Rules is missing, disabled, or cannot confirm the reset, Hub reports an error and does not start compaction. The child stays available for inspection. Enable or update Rules, then retry Fork and compact from the original session. Compaction errors and timeouts also leave the child available; a timeout does not mean compaction succeeded or stopped.

Normal `f` forks retain ticket ownership and do not request this reset.

## Intent palette

Press `:` to search built-in actions, configured shortcuts, current sessions, and named filters. Session search includes names, repos, groups, tasks, tickets, requests, and workflow context. It never searches raw pane output or Pi conversation content.

Selecting a session result reveals and selects it in Hub. It does not open, restart, or mark it read. Press `Enter` afterward to open it. Disabled actions stay visible with a reason. `Esc` closes the palette without clearing the dashboard filter.

## Session filters

Use `/` for a live text filter. The `FILTERING` bar above results shows input focus. `Enter` applies the draft and returns to navigation; an empty draft clears the filter. `Esc` cancels editing and restores the filter that was active before the edit.

Applied filters show a `FILTERED` bar, including filters restored on launch. When space allows, `N hidden` counts owner trees excluded by the filter, not folded or offscreen rows; the workflow board counts only Active trees. Use `/` to edit or `Esc` to clear from the normal dashboard. With no registered sessions, a restored filter offers only `Esc` to clear.

Named filters share the same filter state. For example, `lifecycle:archived,backlog release` finds matching text in either lifecycle bucket. Lowercase `b` changes Backlog visibility; uppercase `B` moves the session to Backlog. Hub saves the text and lifecycle filter.

## Status vocabulary

```text
● running or starting (only the selected row animates)
◐ waiting
○ idle/read
× error
- stopped
```

Status describes runtime state, not workflow completion or a request for input. Pi prompts report waiting while open; compaction reports running while in progress.

Status view groups complete session trees into these sections:

| Section | What belongs here |
| --- | --- |
| NEEDS YOU | A waiting/idle parent with an explicit request from a Pi extension |
| HEALTH | A parent with a runtime error |
| NEW | A new or forked parent you have not opened, focused, answered, or sent to yet |
| ACTIVE | A running/starting parent or child |
| QUIET | Other non-archived sessions |
| ARCHIVED | Archived trees, newest-first |

Click a group of dots in the Status header's fleet meter to select that tier's first session and reveal the section without opening or marking it read. Each tier has its own dot (Nerd Font mode uses the tier icons instead): `●` NEEDS YOU, `×` HEALTH, `◉` NEW, `◐` ACTIVE, and `·` for QUIET, then ARCHIVED. Zero counts are hidden; narrow headers show `·15` for big groups, then every group, then plain counts, then fewer tiers. Repo, board, and pinned summaries have no tier-chip targets. Their optional quota bars still open Usage → Limits.

A waiting session alone does not enter `NEEDS YOU`. A running child can put its tree in `ACTIVE`, but a child's request or error does not become the parent's state. Hidden child requests show as `?N` on the parent and a child-request count on the section. Expand the tree to inspect them.

`NEEDS YOU` and `NEW` stay expanded. Other Status sections can fold, and Hub saves those preferences. A folded `ACTIVE` or `QUIET` header shows `◐ N unread` when it hides parents with an unread finished reply (the yellow `◐`). Filters reveal matching rows without changing their classification. From 100 columns the fleet is a 50-column sidebar list beside the selected agent's card, like a chat app's conversation list. Pinning or following a session keeps the same list: only the right side changes. An agent with nothing to report shows its title line alone, and an unfolded tree lists its subagents under it. The title line holds the title, its markers, `↳N`, `⧉N` for multiple repos and the muted group, then at the right the workflow step (`EX`, `RV✓` when the step is complete, or a mode such as `FOC`) and the age. While the window has rows to spare, a request or an error reads whole in the list, with the agent's `→` recommendation under it, and other statuses wrap to a second line. As the list fills, every row shortens together: requests to two lines, then one line each, where a request shows by its short name, such as `ASK    Sample result · How should its results be treated?` or `RDY    PR #6 ready: 5 of 7 merged`. The selected agent's card always shows the whole request and the task. The status line says the one thing that matters most right now, in this order: a request (`ASK`, `RDY` or `BLK`), `ERR` with the error, the step's own steps under the step's name, `DOING` with what the workflow step is doing, the agent's progress note (`NEXT` while it rests, else `DONE`), `NOW` with the tool call in progress such as `NOW    bash   npm test`, `SUB` for a collapsed tree's running subagent, `SAID` with a handoff you already read, or `TASK` with its ticket. A line that shows the step's own steps replaces the step's short name in the title and the task meter at the line's end. Short windows drop quiet notes before live work, and live work before requests and errors. When the workflow reports progress, such as tasks done during Execute, the status line ends with a meter and count such as `▰▰▰▱▱▱▱▱ 6/15`. Selecting an agent never changes its rows. The pinned sidebar shows the same rows, with no workflow step grid; each row names its own step. A parent you have not opened yet shows a `new` badge after its title until your first open, pin focus, answer, or send; Status omits it under the `NEW` heading, and Repo, board, and pinned views keep it. The worktree marker is one cell after the title, before any `new` badge: `⎇` means the session works in a worktree, `⇡` means its branch is ready to merge (`w` finishes it), and a warning-colored `⚠` means cleanup is pending or unverified. Verified cleanup shows no marker. The selected card repeats the marker with a word, such as `⇡ merge feat/x`. When worktree lifecycle evidence is present, selected-session controls show owner, branch, source and worktree paths, per-repository state, outcome, and verification. A cleared marker does not by itself mean changes were merged. `↳N` counts running/starting descendants. Backlog and Archived rows stay single-line.

Live sessions show a short model tag from their heartbeat, such as `opus4.5`, `son4.5`, `gpt5.1c`, or `gem2.5p`. Fleet title rows put it before the step and age. Pinned rows show it before the step and age, and subagent rows put it after the agent name. It fills only spare room: rows drop it before shortening the title or any other signal. The selected card adds the thinking level and provider, such as `opus4.5 · medium · claude-code`, then the context window used, such as `· ctx 43%`, in the warning color from 80 percent. Context use is the first part of that line to drop when it does not fit, and it is absent while unknown (a stopped session, or just after a compaction). Stopped sessions show no model, and Hub never saves it. With `PI_AGENT_HUB_GLYPHS=nerd` a vendor icon comes before the tag (see [Plain terminals](CONFIG.md#plain-terminals) for every icon).

### Details

The selected agent's card sits beside the list at 100+ columns and in a fixed strip below it on narrower windows. A card 100 columns wide or more sets its fields in columns: two, or three from 150, with the agent's message in the last. From top to bottom it shows, each only when there is something to show. The request is bold, and sentences wrap at 76 columns however wide the pane is. The narrow strip keeps `DONE` / `NEXT` after `NOW`, and with a step's own steps on the card it shows `WHERE` after them too. A stopped agent keeps its last `DOING`, `WHERE` and list. With an answer or reply open, `SAID` shrinks to four lines and the question sits under its own `── ASK ───` rule.

| Field | Meaning |
|---|---|
| `ASK` / `RDY` / `BLK` | The request in full, with its `→` recommendation and `▤` evidence path |
| `ERR` | The runtime error |
| `WHERE` | Workflow position (`PL✓ EX◉ RV·`), the task meter and count, and any mode. An orchestrator has no position of its own: its count names committed tickets, and its tickets show under `RUN`. Narrow windows drop the mode, meter and count in that order |
| `EXECUTE`, `REVIEW`, … | The steps inside the current workflow step, under that step's name: `✓` done, `◉` underway with its count, `·` to come, and a diamond (`◇` waiting, `◈` underway, `◆` passed) for the check that ends the step. During Execute these are the plan's phases and the acceptance criteria; during Review, `review`, `fix` with the settled findings, and the same criteria again; `pass N` follows the step underway. Narrow cards drop names before counts |
| `DOING` | What the workflow step is doing: during Execute the first open task, during Review and Reflect the finding or candidate being worked on, otherwise the current activity such as `Fixing findings`; for an orchestrator, what it is doing with its tickets |
| `DONE` / `NEXT` | The agent's progress note in plain words, shown only without `DOING`; `NEXT` hides while a request is open, and `DONE` while a ready handoff already says what was done |
| `TASKS` / `ACCEPT` / `DRAFT` / `FOUND` / `CANDS` / `CLOSE` | The step's list, named by the workflow. A list that can be counted starts with a meter, one cell per line, and its count. During Execute, `TASKS` with the current phase's tasks, then `ACCEPT` with the acceptance criteria once every task is done; during Plan, `DRAFT` with the plan's phase, task and criteria counts, answered and waiting questions, and the critic pass; during Review, `FOUND` with one line per finding, then `ACCEPT` while it checks the criteria again; during Reflect, `CANDS` with one line per candidate; Review and Reflect keep their final list after the step completes; during Commit, `CLOSE` with the archived plan, the finished ticket and one line per commit (repo, short hash, subject), kept after the workflow completes; for an epic orchestrator, `TIX` with one line per ticket (id, title, step or state, commit). Marks: `✓` done, `◉` underway, `·` to do, `!` needs attention, `–` skipped |
| `NOW` | The tool call in progress, with how long it has run in front; `Thinking…` while a running agent is between tool calls |
| `SUB` | A collapsed tree's running subagent |
| `SAID` | What the agent has said since your last message (nothing while it is still working on it), under its own rule, with its bold text kept, folded at 14 lines; `C` shows it whole or folds it, `c` opens the whole conversation |

An orchestrator running tickets through Rules' `workflow-orchestrator` gets its own card while it has no step of its own underway. For an epic, `WHERE` shows no rail: a meter of committed tickets such as `▰▰▱▱▱▱▱▱ 2/6 committed`. `RUN` shows one node per ticket, with the pull request as the gate: `✓` committed, `◉` running or at a gate with its step, `!` parked, `·` queued, such as `✓ 001  ✓ 002  ◉ 003 EX  ◉ 004 RV  ! 005  · 006  ◇ PR #41`. The card shows every ticket id, wrapped over several lines; the list row leads with the same nodes on one line, such as `RUN ✓✓ ◉ 003 EX ◉ 004 RV ! 005 · ◇ PR #41`, and with many tickets it joins done and queued tickets into counts (`✓10 ◉◉◉ !! ·9 ◇`). The web row and summary show the same nodes. `TIX` lists the tickets. For one ticket, `WHERE` shows that ticket's step rail and the gates the orchestrator accepted, such as `PL✓ EX✓ RV◉ RF· CM· │ 2 gates ✓`. A parked ticket with a question publishes a `BLK` request until it leaves parked; until you mark it read, it places the waiting or idle orchestrator in `NEEDS YOU`.

While a run is published, the orchestrator's title carries a muted `⊛` after any worktree marker, on fleet rows, its card and board rows, also while it plans its next ticket. Each ticket runner it launched names its ticket, such as `⊛ web-002`, in place of `ticket-runner`. A stopped orchestrator and its runners keep the marker; it clears once the live session no longer publishes a run. With `PI_AGENT_HUB_GLYPHS=ascii` the marker is `%`.

`NOW` and `LOG` show a tool's name and one short argument, such as a file path or the first line of a command, never its output. `DOING`, the step's own steps, the list, `DONE` and `NEXT` come from [Rules](CONFIG.md#workflow-heartbeat-bridge); `SAID` is read live from the selected session only. The narrow strip keeps the list head with the current item. `p` replies and `Tab` answers inside the card, also while the agent is working; the request and `SAID` stay above your draft. The card adds whole `key Label` actions that fit the width. A collapsed question leads with its asking sentence. A guidance line appears only for a concrete obstacle such as reloading Pi. Under a section header that names the steps, the card's title row carries the progress markers, and a branch with no repo name beside it follows the group. Worktree paths appear in Details. **All actions** opens `:`. `Enter` and double-click open, switch, or restart Pi at every width. Action items also accept a single click.

Press `i` to toggle `LIVE DETAILS` inside the card. Details show tmux presence, heartbeat, read state, the evidence behind runtime status and placement, and `LOG`: the finished tool calls, each with how long ago it ran. The CLI equivalent is `pi-hub explain <exact-id-or-unique-prefix>`; it observes the fleet without updating the registry. Neither view captures pane tails or searches conversations.

Only the board keeps a side workspace at 120+ columns. Below 120, `i` opens its full-width view and `Esc` returns. Board and pin actions put labels first and keys on the right; an accent `▌` and bold label mark the primary action. They retain identity, closure, request, task, workflow, and available actions when present. During a workflow step they add that step's own steps, the task bar and what the agent is doing. Progress bars stay on the board.

### Requests and notifications

Optional extension attention uses `✓` for a ready handoff, `?` for a question, and `!` for a blocker. Hub displays it on waiting/idle rows only, in place of the runtime glyph. Runtime status remains separate in Details. A handoff can add a recommendation (`→`) and an evidence path or URL (`▤`) below the request; press `y` or choose **Copy path** to copy that path on macOS. On other systems, copy the visible path manually. Rules publishes `✓` and `!` only when the agent calls its `hand_off` tool. For supported pending questionnaires, **Tab Answer** opens the card panel. Other questions and subagents offer **Open in Pi**. Selecting, reading, or marking a handoff read never approves it; a reply approves only what it says.

While you work inside a managed session, its bottom bar shows `⚑ N need you · alt+w next` when other sessions need you. `Alt+W` opens the top one, the same way `Enter` does from the dashboard.

Opening or explicitly focusing a waiting session marks it read. Pin creation, search results, and opening details do not. Use `a` to mark it read manually. Reading does not answer: an open question or blocker stays in `NEEDS YOU` until you answer it, the agent moves on, or you press `a`. A read handoff leaves `NEEDS YOU`.

Fresh requests with producer-supplied IDs can show a six-second notification band and a tmux message when you are elsewhere. Click the band or choose **Locate newest request** in `:` to reveal the session without opening it. **Attention bell** and desktop notifications (`dashboard.attentionNotify`, see [Configuration](CONFIG.md#desktop-notifications)) are optional and off by default. Requests already present when Hub starts do not announce themselves again.

Managed parent sessions always receive a dashboard agent note that asks them to use `ask_user_question` and `hand_off` when available, with context, a recommendation, and handoff evidence.

An empty first-run dashboard teaches create, open a request, and return with `Ctrl+Q`. That coaching ends after the first successful request round trip. The dismissible daily-loop cue teaches `Tab`, `p`, `Enter`, safe `Esc`, and `Alt+W`.

### Workflow board

Press `S` to see Active session trees in workflow lanes. A compatible Pi extension supplies the steps and current position. Sessions without compatible workflow data appear in `OTHER ACTIVE`; Backlog and Archived stay summarized in the footer. Each lane groups parent sessions by their existing group labels.

Rules supplies Plan → Execute → Review → Reflect → Commit. Other producers can supply their own ordered steps. Hub's board is read-only: it does not dispatch skills, advance stages, or infer completion from an idle agent.

Step checks show position, not an execution audit. Earlier positions are checked; the current position is active until the producer reports it complete. Later positions remain pending. A stopped session can retain its last workflow position.

At wider sizes, board cards show the step's own steps, or else the activity, beside the task bar when available. The fleet shows the selected agent's full card beside the list at 100+ columns, or docked below it on narrower windows; its body scrolls while identity and actions stay fixed. List rows share the same detail budget regardless of selection and shorten together before scrolling when needed. See [Details](#details) for the card and its fields. Rules' active focus mode displays `FOC` without creating another workflow lane. Task progress, workflow position, runtime status, and requests remain separate facts.

Subagent trees start collapsed in both fleet and board. Use `←` / `→` for one tree, Shift with those arrows for all trees, or `Space` on the board. Filtering reveals matching child context without changing saved section preferences. Each visible child remains independently selectable.

## Dashboard themes

Press `t` to choose a built-in or globally available Pi theme. Moving between fixed choices previews immediately. Automatic offers separate light/dark choices; use `←` / `→` to change them. `Space` toggles **Sync to Pi**, `Enter` applies, and `Esc` restores the opening theme.

Sync is on by default. Confirmation updates Pi's global default and applies it to current managed sessions, including subagents. Turn sync off for a Hub-only theme. Opening differently themed sessions does not recolor the dashboard. See [Theme behavior](CONFIG.md#theme-behavior) for details.

## Dashboard tmux behavior

`pi-hub` uses one tmux session named `pi-agent-hub`. Outside tmux, it creates or attaches to that session. Inside tmux, it switches the current client to it. `pi-hub tui` runs directly without that wrapper.

`Enter` switches to the selected live session and shows the equivalent tmux command. A stopped or error session restarts instead. Opening a waiting session marks it read. `q` quits the dashboard, not its managed agents.

### Sidebar workspace

Use `1`–`4` to assign a live session to an exact free slot, or `P` for the lowest free slot. If it is already pinned, `P` or its current number focuses it. An occupied slot refuses another session; Hub never replaces or evicts it. `x` closes only the selected session's pin.

| Terminal width | Available layout |
| --- | --- |
| Below 100 columns | No new pins; existing pins hide (see [Phone and small terminals](#phone-and-small-terminals)) |
| 100–119 | Two pins in any slots, stacked |
| 120–159 | Two pins in any slots; 1+3 or 2+4 stack, other pairs sit side by side |
| 160+ | Four pins in a 2×2 layout |

### Follow view

Press `o` with a live session selected, no pins open, and at least 100 columns. One pane opens beside the list and shows the selected session. When you stop moving the selection for about 200 ms, the pane switches to the new session. Keyboard focus stays in the list.

- `Enter` or double-click on a live row moves typing into the pane, like focusing a pin. It marks a waiting session read. `Ctrl+Q` returns to the list.
- `Enter` on a stopped or error row restarts it, as usual. The pane keeps the last live session, and its title names the selected row's state.
- The Open action in the selected-session controls or `:` palette still opens Pi full screen.
- Switching the pane never marks a session read, changes its order, or counts as interaction.
- Follow view and pins do not mix: `o` asks you to close pins first, and pin keys ask you to leave follow view first.
- Below 100 columns the pane hides like pins and returns, still following, when the window widens.
- `o` again closes the pane. Pi keeps running.
- Follow view is off by default. Enable **Follow view by default: On** to open it at startup and reopen it on the next live selection after you archive, stop, or delete the session it shows. After `o` closes it, it stays closed until you press `o` again. It does not open while pins or Conversation are open. Use **Follow view by default: On/Off** in the `:` palette to change the default; see [Follow view default](CONFIG.md#follow-view-default).

Slot numbers keep their 2×2 positions: 1/2 are top-left/top-right and 3/4 are bottom-left/bottom-right. Empty rows or columns give their space to occupied ones. `▢N` marks a pin; `▣N` marks the focused pin. `+` / `-` changes the main split in ten-point steps within 30/70.

`Alt+1`–`Alt+4` focuses occupied slots from the sidebar or live panes. `Ctrl+Q` returns to the sidebar. `Alt+←`/`Alt+→` is an optional spatial alias; some terminals consume it for word movement, so numeric focus is more reliable. Hub never binds `Alt+↑`/`Alt+↓`, because Pi uses `Alt+↑` to edit queued messages.

### Which pane has the keyboard

When the dashboard shares its window with pins, follow view, or your own split, it fades while another pane has the keyboard. Text turns muted, bold and the selected-row tint go away, and the spinner stops. Warning and error colors stay, so a new request or failure still stands out. The dashboard brightens within about half a second of focus returning, and at once when you press a key or click in it.

In that shared window, keys typed at typing speed are ignored. If a second letter arrives within 150 ms of a shortcut, Hub drops it, closes whatever the first key opened, and shows `Typing in the dashboard — keys ignored`. Keys stay ignored until you pause for 0.6 s. Held `j`/`k`/`J`/`K`/`+`/`-` keep repeating, and typing into an open text field is never affected. The first key of a burst still runs; Delete and Finish also cancel when confirmed within 0.5 s or on any other key.

Shrinking the terminal preserves pins and slot numbers. Hub blocks new pins and resizing when the layout is too small; closing pins still works. Pin creation keeps dashboard focus and does not mark a request read. Explicit focus does.

Pins are live tmux attaches, not copied output. Closing a pin leaves its Pi session running. If the dashboard tmux session is missing, the managed-session return binding recreates it before switching back.

### Phone and small terminals

A phone and a desktop can attach to the same dashboard. tmux sizes the shared window to the client you used last.

- Below 100 columns, Hub hides open pins and gives the dashboard the whole window. Pins keep running. Rows keep their `▢N` markers, and the header shows `N pins hidden`.
- `Enter` or `Alt+1`–`Alt+4` opens a hidden pin full screen. Back on a desktop-size window, Hub restores the pin layout.
- Below 100 columns the card docks under the roster. Selection does not expand list rows or move the footer: the docked card has a fixed height for the window size and scrolls with PgUp/PgDn when longer. An overflowing list still scrolls to keep the selection visible. An Answer or Reply panel, or Details, grows the dock only as far as it needs. The footer starts with the `]` Next request, `p` Reply, `:` All actions and `?` Help keycaps, or Next, Reply and Actions below 40; it adds New, Filter, Backlog, Group and Board at 140+. It leaves out any key the selected card already shows. Trailing items drop whole; tap to run their key. Card keys stay on one line: long labels shorten first (`P Pin`, `: Actions`, `Enter Open`), then keys drop from the right. The primary key and `: Actions` always stay; dropped keys still work and are listed under `:`.
- Fleet cards show a plain workflow step on `WHERE` below 80 columns. Board/pin rows switch below 40. The dashboard works down to 30 columns, including answering and replying.
- Below 100 columns and 20 rows, unselected fleet neighbors use one line. The selected card keeps task/request content. Focused Answer/Reply panels reserve identity and local keys while their body scrolls. If no body row fits, use **Open in Pi**. The narrow board alone has a tappable `Esc Back` full-width view.
- Inside a session, tap `ctrl+q return` (or `⌂ hub` on narrow clients) in the status bar to return. Tapping needs tmux 3.4+ and `set -g mouse on`; Hub does not change mouse handling inside Pi sessions.

### Web app

`pi-hub web` serves a web app for a phone, a tablet and a desktop browser. The dashboard calls it **Phone inbox**. It lists requests first, then every other active parent session, in the Status view's tiers and order, each as the dashboard's row (see **List rows** below). It answers, replies and reads sessions away from the terminal; it is not a second dashboard.

**By width.** Below 760 points, as on a phone, the list and a session each take the screen. Sheets open from the bottom edge below 700 points and as centered dialogs from 700. From 760, as on an iPad in portrait (an iPad mini is 768), the readout adds the context meter's cells, the model panel opens as a popover under the readout, and the session summary opens in place. From 900, the list stays on the left beside the open session. When the conversation column has room for its text and the summary beside it, the summary sits in the right margin. On a wide desktop this happens beside the list; hide the list with `⌘B` and it happens at smaller widths too. Resizing or rotating keeps the conversation and the reply draft, and keeps the message you were reading in view; inside one very long paragraph it can return to that paragraph's start.

- **Answer:** only one question card is open on the list: the first question row, in list order, whose session has exactly one questionnaire the page loaded (it loads at most eight), unless the open chat beside the list already shows that questionnaire. Every other question row shows its ask, up to two lines, with an **Answer** key at its right that opens the session's conversation: there the form shows, or a line says why Hub cannot answer it. A row whose conversation is already open beside the list has no **Answer** key. Ready and blocked requests have no **Answer** key; the row opens the session. Sending an answer opens the next card. The card is compact: the place and header (`1/2 Format`) on the line with the dots, the ask and any **Recommends:** line, one line per option with its description muted, then the typed answer as a plain line until it has focus, and **Send** on the last question (**Next** only for a multi-select). The card steps through its questions one at a time. Tapping a single choice moves to the next question; multi-select uses **Next**; any question accepts a typed answer, and **Add a note** adds a per-question note (8,192 UTF-16 units) that is sent with the answer and never counts as one. **Send answer** (**Send N answers** for several) comes only after the last question and stays disabled until every question has an answer, so one tap never sends. Open the session for option previews.
  - **Answer keys,** with a mouse or trackpad, while focus is in an answer card (the list card or the chat's form): `1`–`9` act as a tap on that option, `←` / `→` change question, `t` moves to the typed answer, `n` opens the note, and `Esc` leaves the field, then the card. On fine pointers each option shows its number, and the typed answer and note show `t` and `n`, while the pointer or focus is in the card. `Tab` and `Shift+Tab` move through the card's controls in the browser's order; `Space` and `Enter` on a focused option or button are the browser's own.
  - **Enter sends** once every question has an answer. A single choice that completes the answers puts focus on **Send**, so `Enter` sends: on the list card by tap or key, in the chat's form by number key. In a typed answer, `Enter` moves to the next unanswered question, or sends when every question has one, also on a touch keyboard. In a note, `Enter` saves it and returns to the question.
  - Two differences from the dashboard, on purpose: a choice commits at once, as a tap does (the dashboard stages it and `Enter` commits), and `Tab` reaches the card in the browser's own order (the dashboard opens answer focus with `Tab`). Other keys, such as `j` or `p`, do nothing while focus is in an answer card.
- **Chat:** open any live session to read its conversation and reply. **Send** is offered while Pi is idle. While it works, an empty reply box offers **Stop**, which interrupts the agent's turn as `Esc` does in Pi; once you type, it offers **Steer** and **Queue**. Stop does not stop the session: Pi stays open and waits for your next message. The receipt names what was asked, in the dashboard's words: **Accepted · Queued**, **Accepted · Steer requested** or **Accepted · Stop requested**, and **Accepted · Compact** for the summary's **Compact**.
  - It reads like a messenger: your messages are bubbles on the right, the agent writes full width on the left. The header holds the session name; a green dot means live data.
  - Under the name, the **readout** shows the session's instruments on one line, at every width, also beside the summary in the margin. It holds up to three separate keys. The left key holds the state, such as **● Working**, the step and its place, such as `RV 3/5`, the eight-cell task meter with its count, such as `▰▰▰▰▰▱▱▱ 5/8`, and the context, such as **CTX ▰▰▰▱▱▱▱▱ 43%** (in the warning color from 80%), then `▾`; tap it for the session summary. `↳N` in green, while a subagent runs, opens the subagents (for an archived session it is plain text). At the right edge the model and effort, such as `opus4.5 high` in the petrol control color, open the model panel; where you cannot reply, such as in a subagent's view, the model is plain text. The context percent shows at every width; its meter cells from 760 points. On a narrow phone the whole task reading goes first, then the context cells, the word **CTX**, `↳N` and the step's place; the state, the context percent and the model always stay. The readout is the only place on the session screen that shows the state, step, tasks, context and model. The context needs a session started or reloaded with this version of Hub, and is absent right after a compaction, until the model answers again.
  - A `/skill` command or an `@file` attachment shows as a folded chip with its name, followed by the words you typed. Tap the chip to read the full text.
  - Finished messages appear on the open screen within a few seconds. A typing indicator shows the live tool call, or **Thinking** between calls, then how many tools the run has called and how long it has worked, such as **14 tools · 2m**. The line flashes once at each new call. Message text is not streamed word by word.
  - Messages the agent wrote on the way to tool calls fold into one quiet line per turn, such as *4 notes ›*; tap it and the notes replace it, smaller and muted. The reply that ends the turn stays open at full size. While the agent works, its newest note stays visible below *N earlier notes ›*.
  - The tool count and the muted messages need a session started or reloaded with this version of Hub.
  - Agent messages render Markdown: headings, emphasis, lists, code blocks, tables, links, and quotes. Wide code and tables scroll inside their own block. Only `http`, `https`, and `mailto` links can be tapped, and images show as links.
  - The view follows new messages while you are at the end. When you have scrolled up it stays put and shows **New messages ↓**. **Earlier messages** loads history a page at a time.
  - A reply shows at once, marked **Sending…**, then **Sent** or **Queued**, until Pi records it. A slash command such as `/compact` shows only its receipt.
  - Message times need a session started or reloaded with this version of Hub.
- **Session summary:** the dashboard's card for the open session, without the readout's readings or the request and latest message the conversation shows. Below 760 points it is a sheet; from 760 it opens under the readout and pushes the conversation down, up to half the screen, with its fields scrolling and its actions always in view, and a second tap closes it; in the margin it is always visible. The chat header, the readout's left key and `i` open it. In order: **Backlog** or **Archived · Done** when the session is not Active, the ticket and its subtitle, **GOAL**, the step's own steps under the step's name (an epic orchestrator's tickets under **RUN**), **DOING** (or **DONE** and **NEXT** without one), the live tool call (**NOW**), **WHERE** (one printed line: the workflow rail such as `✓PL ●EX ·RV`, or an orchestrator's own stages, then the repository and branch, which wrap under the rail in a narrow summary), the open checklist item with one item either side (**Show N more** unfolds the window), the last three tool calls behind the **LOG** key, and **SUB**. It shows no state, step place, task count, context, model or latest message: the readout and the conversation do. Fields without a value are not shown, and the summary updates while open.
- **Summary keys:** at most three, pinned at its foot: **Restart…** for a stopped or failed session, else **Compact** while Pi is idle; **Archive…** for an Active session, else **Restore**; and **All actions**, which opens the palette. **Compact** and the palette's **Reload Pi** send `/compact` and `/reload` and show a receipt; while the agent works the palette lists them as unavailable.
- **Model and effort:** tap the model at the right of the readout. From 760 points the panel opens under it, 320 points wide; on a phone it is a bottom sheet. It lists the current model, marked, and up to four more in the order Pi gives them, then **All models…**, which shows every model with a filter. A provider heading shows only when the rows span more than one provider. Under the list, one strip of keys holds the chosen model's thinking levels, only those it supports, the chosen one filled. **Apply** stays off until you change something; it sends one change and an accepted change closes the panel and the receipt under the reply box names the full model id and effort, such as **Accepted · claude-sonnet-5 · medium**; a refused one keeps the panel open with the reason. `Esc`, a tap outside or a swipe down closes the panel without a change. With a keyboard, `↑` / `↓` choose a model, `←` / `→` the level, and `Enter` applies. The list holds Pi's scoped models when you configured any, else every model Pi can use, at most 60. The panel says **From the next turn**, or while the agent works **For the rest of this run**; Pi may use the new model for the turns left. A model without credentials, or a level it lacks, is refused with the reason, and nothing changes. The readout shows the new values after the next heartbeat. A subagent's readout shows its model as plain text.
- **Subagents:** tap `↳N` on the readout, or **SUB** in the summary (also when every subagent is done), for the session's own subagents, at most 24: **RUNNING** and **OTHER**, which is folded while any subagent runs, each with its state word (**Working**, **Waiting**, **Idle**, **Stopped**…), step, age and task; the list's micro rows and **SUB** use the same words. `↳N` counts every running subagent below the session, including nested ones; a nested subagent is not listed and cannot be opened in the web app. Tap one to read it: the band shows `Parent / child`, the child's own readout and conversation, and **Read only** with **Open parent** where the reply box would be. Nothing on that screen can change the subagent, and its summary has no actions. A subagent shows only what its producer publishes, often only its state and task. Its conversation needs the Hub package loaded in the child's Pi; otherwise the screen shows its summary and **Conversation not available**. In the list, subagents are micro rows under their parent, never rows of their own. Subagents of an archived session are not opened: `↳N` and **SUB** still show their count, but do not open the list.
- **Mark read** clears only the request the card shows.
- Back returns to the list where you left it.
- Each send shows **Submitting**, then **Accepted**, **Rejected**, or **Delivery unknown**. Nothing is sent twice on its own. A send to a session that restarted since the page loaded is rejected. An answer goes only to the question shown, and Mark read only clears the request shown.
- After 10 seconds without data the page shows **Reconnecting** and disables sending.
- The bell subscribes the device to a notification for each new request. Tapping a notification opens that session.
- The top bar stays one row on any phone. Under it, the **fleet meter** shows one mark per session in the dashboard's tier order and shapes: `●` needs you, `×` health, `◉` new, `◐` active, `·` quiet; a tier with more than ten shows its mark and count, such as `◐14`. Tap a group to jump to its tier; a folded tier opens first. At the right it says how many sessions there are, such as **5 sessions**. While filters hide rows, the groups count only the listed rows, the right side says **N/M · K hidden**, and the applied filters follow as chips; tap a chip's **×** to remove it.
- **Reply area:** the reply box and its Send (or Stop, or Steer and Queue), plus at most one strip of chips above it, only when it has something: **Mark read** first, then **Next** and the shortcuts, then the workflow steps. The strip never wraps; it scrolls sideways and fades at its end. The skill list floats above and adds no row.
- **Next step and shortcuts:** when a workflow step is complete and Pi is idle, the chat dock offers **Next: /review**, the same as `>` in the dashboard. Each configured `dashboard.shortcuts` entry is a chip, enabled on the same terms as its dashboard key.
- **Resume:** a stopped or failed session shows **Resume** in the dock, which restarts it like `Enter` on a stopped row; the summary offers **Restart…** instead. The composer returns once Pi is live.
- **New session:** **+** starts a session in a repository the dashboard already knows (recent and current sessions, without Hub-owned worktrees) and a group, then opens its chat. While the list is filtered to exactly one group, the form starts with that group. Paths that name one directory, such as `/tmp/x` and `/private/tmp/x`, are listed once, under the first of them in the list's order. Until Pi is live the chat says **Session is starting…**; then type the first prompt. Worktrees and multi-repo sessions stay in the terminal dashboard.
- **Limits:** with a usage producer such as pi-accounts, the band shows the tightest quota left, in the warning color at 25% or less. Tap it to open **Usage**.
- **Usage** (`u`, the quota in the band, or **Usage** in the palette's **Go**) is the dashboard's `u` as one scrolling column. Period keys in the band (**24h**, **7 days**, **30 days**, **90 days**, **All**; on a phone they take a row under the title) change Spend, Models and Projects; Limits ignore them. **Limits:** each account window with its eight-cell meter, percent left, reset time and pace (**on pace**, **fast** or **room to spare**). **Spend:** the estimated API cost and the cache savings on the heading line, then one strip of bars by hour, day or week. **Models:** messages, input, output, cache and cost; a model without a price shows `—`. **Projects:** sessions, tokens and cost; usage snapshots have no projects per hour, so **24h** says **Not available for 24h**. The last line says when the snapshot was updated and by which producer. The numbers are the dashboard's, at most 12 models and 12 projects. Without usage data the screen says so and links to the setup. `Esc`, **‹**, Back or `u` again returns to the screen you came from.
- **Board** (`S`, or **Board** in the palette's **Go**, from 760 points): the dashboard's workflow board, read only. One lane per step of the Active sessions' workflow, then **OTHER ACTIVE** when other Active sessions exist; each lane heading shows the step's short name and how many sessions are on it, and a step with none keeps its heading (among the first 12 steps). With no Active session on a workflow, the board says so. From 1200 points the lanes are columns across the whole width and the list hides; an empty lane is half as wide. From 760 to 1199 the lanes stack and each card ends its title line with the printed workflow rail, such as `✓PL ●EX ·RV`. Cards are the list's rows without the step, under muted group subheadings; subagents are not cards. The list's filters apply to the cards: the applied filters show as chips on a row under the board's band keys, where **×** removes one, and a lane they thin counts as shown/total, such as `EX 1/2`. Tap a card, or a session in the palette, to open it; Back returns to the board, and so does **‹** in the band, which screen readers name **Back to board**; it shows also beside the list, where a session opened from the list has none. `Esc`, **✕**, Back or `S` again returns to the screen you came from, with its draft. On a phone the palette lists **Board** as unavailable, "Needs a wider screen", and a `#/board` link shows the list.
- **Group by repo** (`v`, or **Group by repo** in the palette's **Filter**): the list under repository headings instead of tiers, each with its count of requests (`?N`) and errors (`×N`); inside a repository rows keep their tier order, and Backlog and Archived stay at the end. A **By repo** chip in the meter row removes it. Filters and search still apply. It lasts for the visit.
- **Details:** the last row of the session summary, folded at rest. Tap it, or press `i` while the summary is open, for one muted line with the dashboard's `i` facts: the heartbeat's age and Pi state, the read state, whether the tmux session is present, and where the session is placed, such as **heartbeat fresh · 9s old · Pi state waiting · latest agent result was read · tmux session present · placed: quiet**. It shows only for a session with live evidence and lasts for the visit.
- **All actions** (`⌘K`, `:` or `/`, `Ctrl+K` off Apple devices; **⌕** in the list's or the chat's band; **All actions** in the summary) is the dashboard's `:` palette. From 760 points it is a centred panel; below, a full-height sheet with the field at the top. It replaces any open sheet or panel. With a session open it lists that session's actions first, under its title, with the dashboard's keys where the web has them (a configured shortcut's key is a terminal key, so it shows none): **Answer** while a question waits (opens the conversation at its form), **Reply**, **Next: /skill**, the configured shortcuts, **Rename…**, **Move group…**, **Restart…**, **Fork…**, **Fork and compact…**, **Mark read**, **Archive…**, **Backlog**, **Restore active**, **Compact**, **Reload Pi**, **Undo: …** while there is something to undo, and last, under a rule and in red, **Delete…**. Then **Go** (**Next request**, **Board**, **Usage**, **Help**), then **Filter** (with **Group by repo**), and, once you type, **Sessions**, ranked first. Typing narrows every group; `↑` / `↓` move, `Enter` runs, `Esc` closes. An action that cannot run stays in place, muted, with its reason, the dashboard's or the web's own, such as **session already active**; `Enter` on it repeats the reason and does nothing else. A session opens as a tap on its row does. **Archive…** shows its three outcomes inside the palette.
- **Filters:** the palette's **Status:**, **Lifecycle:** and **Group:** entries toggle, with the dashboard's names. Different kinds combine (Waiting *and* beta); several of one kind widen (beta *or* gamma). `Enter` on **Search for “…”** turns typed text into a text filter: title, group, ticket, subtitle, step or request text, and a subagent's name and text, whose parent then shows the matching micro rows without changing its fold. Applied filters show as chips in the palette's field and in the meter row, in the order applied; `Backspace` in an empty field removes the last one. A filter opens folded tiers, and **Lifecycle: Backlog** or **Archived** opens that section. Filters last for the visit.
- **Next request:** `]` opens the next session with a request after the open one, in list order, and wraps; with none, a short line says so. In the chat band, **?N ›** in the warning color shows while other sessions have requests and does the same; `]` does nothing in a subagent's view, and below 760 points that view leaves **?N ›** out so both names fit; **Next request** in **All actions** still works there. Both count only the rows the list shows, after filters and folded tiers, as the dashboard's next request counts visible rows.
- **Archived:** the 20 newest archived sessions sit in a folded **ARCHIVED** section at the end. Backlogged sessions sit in a folded **BACKLOG** section before it; they are not counted as requests.
- **Archive, Backlog, Restore:** the summary's lifecycle key is **Archive…** for an Active session and **Restore** otherwise; **Backlog** is in the palette. **Archive…** asks for **Done**, **Abandoned** or **Archive only** in the palette, like `A`. **Restore** returns an archived or backlogged session to Active and clears its outcome, like `U`. None of them stop tmux or Pi. If the session is pinned in the terminal dashboard, its pin closes at the dashboard's next refresh. **Undo** reverses the last of them for a short time; see **Undo** below.
- **Session actions,** in the palette, bound to the session they were opened for:
  - **Rename…** (`R`) sets the Pi session name in one field; Enter renames, Esc returns to the list. It needs a live session and is refused while a linked ticket owns the name. When Pi does not confirm within 5 seconds the receipt reads **Delivery unknown**.
  - **Move group…** (`g`) takes a group name, with the fleet's other groups as choices under the field.
  - **Restart…** (`r`) offers **Resume conversation** and **New conversation**. Restarting a working session ends its turn. A session restarted from the web cannot be restarted again for a minute. **Restart all active** stays in the dashboard.
  - **Fork…** (`f`) and **Fork and compact…** (`F`) take the fork's group and open the new session if you are still on the source's conversation when the server confirms the fork; if you moved on, the receipt waits on both sessions and the page stays where you are. If the compaction fails or is slow, the fork still exists: the receipt says which step did not finish.
  - **Delete…** (`d`) asks first: it names the session and says "Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk." Only its red **Delete** key deletes; **Keep** closes. The page then returns to the list. A worktree session is refused: finish or discard it in the dashboard.
  - Each one is refused when the session changed after the page showed it: a new conversation, a rename before a delete, or a start from another place. A refusal is checked before Pi is stopped or a session is created, but a restart that another place changes during its stop may stop Pi and then refuse to start it again.
- **Undo:** after **Archive**, **Backlog**, **Restore**, **Mark read** or a group move, the receipt reads, for example, **Backlog · Undo**; its **Undo** key fades after 8 seconds. `z` and the palette's **Undo: …** stay for ten minutes, as long as the server keeps the change, or until another undoable change replaces it. Each undoes that change once; a refusal shows the server's reason. From another session, the palette's entry names the session, and `z` shows the result with its title in a short line. A reload or another tab has no undo. An undo is refused when the change no longer applies: it restores the recorded fields only while they and the session's conversation are unchanged, and it does not detect every other edit to the session.
- **Skills:** type `/` in the reply box to pick one of the session's loaded skills, or Pi's `/compact` and `/reload` while it is idle; `/review the card` sends Pi's `/skill:review the card`. With a mouse or trackpad, while the list shows, `↑` / `↓` move the highlight, `Tab` or `Enter` completes `/name ` and closes the list, and the next `Enter` sends; `Esc` closes the list and keeps the text. A tap completes too.
- **Step chips:** while the reply box is empty and has focus, the workflow steps join the strip above it, the next step filled (else the current one). With a mouse or trackpad `←` / `→` move the pick and `Enter` sends it as its skill; a line under the box names what `Enter` sends. A tap on a chip fills the box and never sends by itself.
- **Clear and busy:** `Ctrl+U` clears the reply box; on touch a **×** inside the box clears it while it has text. While the agent works the box reads **Steer now, or Queue for later**.
- **List rows** are the dashboard's module. The title line holds the state glyph, the bold title and the muted group (when sessions sit in more than one group, or the row has a request), then at the right `↳N` in green while subagents run, the model's short tag such as `haiku4.5` (from 760 points; on a phone the readout shows it), the step's short name and the age. As the list narrows the model tag goes first, then the step, the group and the age, so the title keeps at least 12 characters. Under it, one status line, picked as the dashboard picks it: the request (`ASK`, `RDY` or `BLK`, in the warning color, with **Recommends:** under it), `ERR` in the error color, the step's own steps under the step's name (the title then leaves the step's short name out), `DOING`, `NEXT` while the agent rests, else `DONE`, `NOW` with the live tool call in green, `SUB` with a running subagent, `SAID` with a handoff you read, or `TASK`. The label sits in a fixed column. While the workflow reports progress, a line that does not show the step's own steps ends with the eight-cell task meter and its count, such as `▰▰▰▱▱▱▱▱ 3/8`, when it fits. Tier headings show their count in the warning color for **NEEDS YOU** and the error color for **HEALTH**.
- **Subagent rows:** a parent with subagents has `▸` before its glyph; tap it to unfold up to eight of them, running first, and **+ N more** for the rest, which opens the subagents panel. Each is one line: its state, name, step and its DOING, else its task. Tap one to read it. Subagents start folded; the fold lasts for the visit. While a search shows a parent's matching subagents, `▾` folds them for that search only. A subagent never changes its parent's tier, glyph or stripe, and never has a plate, even when it waits.
- **Look:** neutral aluminium (light) or anthracite (dark), following the device setting, with a petrol color for anything you can press. Buttons and chips are low keycaps; data has no border. A request row has an amber stripe, an error row a red one, and in the wide layout the open session a petrol one unless it already has one of those.
- **List beside the session:** from 900 points wide, the open session is marked in the list, and choosing another one switches without leaving the list. The button beside **Hub** hides the list, and the same button in the session header brings it back; the choice is kept on that device. Sheets open as centered dialogs from 700 points, and a click outside one closes it.
- **Keys**, with a hardware keyboard: `j` / `k` open the next or previous session, `⌘K`, `:` or `/` opens the palette, `]` the next request, `n` starts a session, `i` opens or closes the session summary (in the margin it moves focus to the summary; while the summary is open it folds **Details**), `S` the board, `u` usage, `v` group by repo, from 900 points `⌘B` (`Ctrl+B` off Apple devices) hides or shows the list, and `?` opens **Help**. On the open session, as in the dashboard: `p` Reply (straight to the reply box when it shows), `>` Next skill, `a` Mark read, `A` Archive…, `B` Backlog, `U` Restore, `R` Rename…, `g` Move group…, `r` Restart…, `f` Fork…, `F` Fork and compact…, `d` Delete…; each other key checks first and, when the action cannot run, shows why in a short line. `z` undoes while an **Undo** is offered and otherwise does nothing. From 1200 points with a mouse or trackpad, the list ends in a key footer, **] Next request · n New · ⌘K All actions · ? Help**; a click does what the key does. With a mouse or trackpad, `Enter` sends the reply (**Steer** while the agent works) and `Shift+Enter` adds a line; on a touch keyboard `Enter` adds a line and `⌘Enter` sends. Single-key shortcuts never fire while you type in a text box.
- **Help** is a static reference grouped as the dashboard's (Find, Session, Answer, Views, Model, Reply), keys at the right. As in the dashboard, Stop turn and Compact are listed without a key, with where to find them, and so are opening a subagent and the model on the readout. On touch it lists the controls to tap instead, including the session actions in **All actions** and Undo. Besides `?`, **Help** at the bottom of the bell's sheet opens it.

From the dashboard, **Phone inbox: Off** in the `:` palette starts `pi-hub web` in its own tmux session, `pi-hub-web`, so it keeps running after the dashboard quits. **Phone inbox: On** stops it, including a server you started by hand. While it runs, the header ends with a muted `web`; it is the first header signal to drop when the header is narrow. **Start phone inbox with dashboard** saves `dashboard.webAutostart`. Publishing the page with Tailscale Serve stays a manual step.

Click `web`, or choose **Phone inbox address** in the `:` palette, to open the address dialog. It copies the address the phone can use (on macOS), draws a black-on-white QR code to scan with the phone camera, and `o` opens the address in the desktop browser. The QR code appears only for a Tailscale address; for `127.0.0.1` the dialog shows the command that publishes the page instead. It also stays hidden with `NO_COLOR`, or when the window is too small, which the dialog says. Neither the dialog nor its click ever stops the server.

**Limits.** The web app has no pinning or panes beside the conversation, and no terminal. It cannot reply to, stop or manage a subagent, and it ends Pi or tmux only through **Resume**, **Restart…** and **Delete…**. It cannot create, finish or discard a worktree, nor fork or delete a worktree session. Undo covers only the page's last undoable change and is lost when the web server restarts. It shows no pane output, tool output or diffs. The board, repo grouping and usage are read only and store nothing. Replies and reading need a live Hub bridge in the session. Model changes and a subagent's conversation need a session started or reloaded with this version of Hub. Answering a question also needs `rpiv-ask-user-question` 2.15 or later, as in the dashboard. See [Web app setup](CONFIG.md#web-app).

## Return shortcuts

| Key inside a managed session | Action |
| --- | --- |
| `Ctrl+Q` | Return to the dashboard; with tmux 3.4+ and mouse on, a tap on the status-bar return hint also works |
| `Alt+Q` | Pi message editing; Hub does not intercept it |
| `Alt+R` | Open Hub's rename dialog, then return to the session after saving |
| `Alt+W` | Open the top session that needs you, other than this one |

## New session form

Press `n` to create a session.

| Field | Default |
| --- | --- |
| Primary cwd | Selected session's working directory, or the dashboard directory |
| Extra repos | Selected session's extra repos, if any |
| Group | Primary directory's folder name |

| Key in the form | Action |
| --- | --- |
| `Enter` | Create from a text field; activate the selected picker, toggle, or action |
| `Ctrl+Y` | Create the session from anywhere in the form |
| `Ctrl+F` | Open named directory favorites |
| `Ctrl+S` | Save the current directory set as a favorite |
| `Ctrl+R` | Add another directory row |
| `Ctrl+X` | Remove the focused additional directory |
| `Ctrl+N` / `Ctrl+P` | Cycle known directory suggestions |
| `Ctrl+O` | Open the recent-directory picker |
| `Ctrl+G` | Expand options and focus Group |
| `Ctrl+T` | Toggle worktree mode |
| `Ctrl+L` | Expand options, enable worktree mode, and focus Branch |

Bracketed directory and option values are editable fields, `▾` marks a picker, and actions are listed separately. The focused control changes the help/error area near the bottom; the footer controls stay fixed.

A favorite stores a name and an ordered set of directories, with Primary first. Applying one replaces the draft directories and seeds the editable Group from the favorite name. It does not change the worktree choice or branch and never starts a session. In the favorites picker, use `Ctrl+U` to start updating from the current draft, `Ctrl+R` to rename, and `Ctrl+X` to start removal. Update and removal show a confirmation screen; press `Enter` to confirm.

The recent-directory picker uses known paths, not filesystem scanning. Additional directories become links in a runtime workspace. The primary directory owns skills and MCP configuration.

When worktree mode is on, enter a branch name. Hub creates the same branch in every selected repo. The branch does not control the session name. Worktree mode starts off unless `worktree-default` is configured.

## Session names

New sessions and fresh-conversation restarts use `New · <repository>`. Forks use `Fork · <source session name>`. Duplicate defaults gain ` · 2`, ` · 3`, and so on. Worktree sessions use the source repo's folder name.

These are Hub titles, not Pi names. New conversations start unnamed in Pi so a producer such as Rules can name them from the first request. Forks pass their title to Pi as `--name`, because Pi copies the source session's name into the fork. Manual or agent naming can replace an unlinked session's name; resuming a saved conversation preserves it. `R` renames a live session, and `N` syncs from Pi's saved name.

With Rules installed, a linked ticket owns the name. It identifies the task, not the workflow stage. Hub disables Rename while ticket context is present. In Pi, use `/wf-ticket clear` to unlink the ticket while keeping workflow progress, or `/wf-clear` to clear both. Both stop Focus continuation and release name protection without changing the current name or ticket files. Dismissing only the completed workflow indicator keeps the ticket linked.

Normal Hub forks retain the ticket. Native Pi forks clear it in the child. See [Fork and compact](#fork-and-compact) for the verified reset and failure behavior.

## Groups and session actions

Groups are labels, not project records. `g` moves a session to a label, creating it if needed; `Ctrl+N` / `Ctrl+P` cycles known groups in the dialog. `G` renames the group for every session using it.

Within Status sections, errors and unread waits come first across all groups; every other session follows by last interaction, newest-first, whatever its runtime status. Your own open, pin focus, answer, or send counts as interaction. `K` / `J` breaks exact priority/activity ties only, and is unavailable while filtering or in Repo/board views. Archived always uses archive time.

Backlog and Archive do not stop tmux or Pi. Archiving closes the session's pin; Backlog does not. An archive from the phone page closes the pin at the dashboard's next refresh; a pin you open on an archived session afterwards stays. Children follow their parent's lifecycle and cannot move independently.

After `B`, `A`, `U`, `a`, or `g`, the footer names the change, such as `z Undo · Backlog → Checkout flow`. `z` reverses only the most recent of these changes, for the session and its children, then selects and reveals the session without opening it. It stays available until the next such change or a dashboard restart, and is never saved. If the session changed since, now runs a different Pi conversation, or was removed, `z` changes nothing and says so. Undo does not reopen a pin that Archive closed.

Archived shows five recent parent trees by default. Select the older-items row and press `Enter` to show more. After seven days, dashboard cleanup can forget an archived tree only when every parent/child tmux session is confirmed gone. It removes Hub records and owned symlink workspaces, not Pi conversations or worktrees.

Configured [dashboard shortcuts](CONFIG.md#dashboard-shortcuts) send one-line text such as `/session-name-refresh` to a selected live session without opening it. They are Pi commands, not shell macros. Configured commands require an idle session with no queued messages, blocking prompt, or editor draft. They use Pi's input pipeline; `p` opens the card Reply editor instead.

### Session closure

Press `A` on an open parent to choose `d` **Done**, `x` **Abandoned**, or `a` **Archive only**; `Esc` cancels. Every choice archives the session and closes its pin without stopping Pi or running children. It does not complete the workflow, edit the ticket, or delete conversations or worktrees. Archive only records no outcome, and workflow completion never closes a session. On an open archived parent, `A` can still record Done or Abandoned; Archive only changes nothing.

Press `U` on a closed parent to clear its outcome and return it to Active. `A` and `B` are unavailable until you reopen, so changing an outcome means Reopen, then Archive again. Closure survives dashboard restart and refresh. Opening or resuming the conversation keeps it closed; choosing a new conversation in Restart choices clears the old outcome but keeps its bucket. Archive and Reopen are also available in the command palette and selected-session controls.

Archived rows keep their runtime icon on the left. The right-side meaning is separate:

| Right-side marker | Meaning |
| --- | --- |
| `EX ◉` | Open session, currently at Execute |
| `CM ✓` | Open session, Commit complete |
| `✓` | Explicitly closed as Done |
| `⊘` | Explicitly closed as Abandoned |
| None | No explicit closure and no workflow reported |

Step names come from the workflow producer. Closed rows show only the outcome marker; selected-session controls retain the last workflow position, runtime status, and running-child count. A narrow row drops age before the marker and omits a workflow label and marker together if they cannot fit. Existing archives have no guessed outcome.

## Project-scoped Skills and MCP

Skills and MCP selections belong to the primary repo:

```text
<project>/.pi/sessions/skills.json
<project>/.pi/sessions/mcp.json
```

Press `s` for the configured skill pools or `m` for the MCP catalog. `←` / `→` switches between Enabled and Available, `↑` / `↓` moves within the selected list, and `Space` toggles an item. `Tab` also switches lists. At 40–60 columns, only the selected list is shown; wider layouts show both columns. In the skills picker, `Alt+E` edits the pool path.

With no selected session, the pickers use the dashboard directory. Multi-repo sessions attach capabilities only to the primary repo. Restart after changing skills or MCP so Pi reloads tools. See [Configuration](CONFIG.md) for pools and catalogs.

## Multi-repo model

Extra repos are symlinked into a per-session workspace:

```text
<PI_AGENT_HUB_DIR>/workspaces/<session-id>/
  primary-repo -> /path/to/primary
  extra-repo   -> /path/to/extra
  .pi          -> /path/to/primary/.pi
```

Source repos are not moved, cloned, or owned by Hub. Pi starts from the workspace; the selected primary repo remains the project for capabilities and metadata.

At start/restart, Hub combines available `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, or `CLAUDE.MD` instructions from the selected repo roots into a labeled workspace `AGENTS.md`.

Managed parent launches export `PI_AGENT_HUB_PRIMARY_CWD` so compatible extensions can find project-local files even when Pi starts from a workspace or forked conversation.

## Worktree model

Hub-owned worktrees live under:

```text
<PI_AGENT_HUB_DIR>/worktrees/<repo-name>/<session-id-prefix>-<branch-slug>/
```

Enable Worktree with `Ctrl+T`, or focus its row and press `Space`, then enter a branch. To make it the default:

```bash
pi-hub config set worktree-default true
```

Multi-repo sessions create one worktree per repo using the same branch name. Workspace `.pi` points at the primary source repo's `.pi`, so project configuration does not dirty the worktree.

Hub tells managed agents which worktree maps to which source repo. Compatible subagents receive the same guidance. Task changes belong in the worktree. Agents may inspect the source for required local setup files, but must not modify it for task setup or copy secrets unless the task requires them.

| Action | Result |
| --- | --- |
| Normal `d` delete | Stop the session, remove Hub records and workspace; keep worktree files and branches. Confirm with a second `d` after a short pause; a fast `dd` or any other key cancels |
| `w` finish | Merge into recorded base branches, verify worktree cleanup, then retain a stopped Archived parent |
| `d`, then `D` discard | Remove clean worktrees without merging, then retain a stopped Archived parent |

Finish/discard checks Git cleanliness before stopping parent and child sessions. Both require clean worktrees; finish also requires clean base repos. Multi-repo operations process additional repos before the primary repo. Successful closeout removes obsolete child rows, workspaces, and heartbeats, but keeps the parent ID, title, conversation metadata, workflow, source roots, and per-repo merged/discarded evidence. A retained branch is reported separately from directory cleanup. Normal delete remains separate and never removes Pi conversation files or source repos.

## Non-goals

Hub stays local and Pi-native. It has no cloud service, custom agent runtime, repo filesystem scanning, or general Git manager. It displays extension-provided workflow data without becoming the workflow engine.
