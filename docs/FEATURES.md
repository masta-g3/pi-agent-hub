# pi-agent-hub Features

`pi-agent-hub` keeps Pi agents alive in tmux. You watch them and reply to them from one session list.

## Daily loop

Start `pi-hub` and press `n` to create a session. Then work from the list:

```text
] Next request → Tab Answer or p Reply → ] Next request
```

The top band shows `pi hub`, the view name, and a fleet meter with one dot per agent. The bottom band shows keys you can press or tap. Each section starts with a ruled heading; **Working** adds the running subagents of its agents after its count, such as `WORKING 8 ↳14`.

Requests lead with the outcome. Resting agents normally take one line. Working agents show a status below the title, labelled with the workflow step, `ORCH` for a session that runs tickets, or a word such as `DOING` or `WAITING`. If the step reports progress, `EXECUTE ✓✓ ◉ Render 3/7 ·` reads two plan phases done, the third at 3 of 7 tasks, and one to come. Archived agents take one line. In a short window every agent drops to one line.

The selected agent has a shaded row and a colored stripe on its left edge. Yellow means it needs you, red means an error, and the accent color is used otherwise.

Colors keep one meaning everywhere. Yellow is your move, for every request kind, including `READY` and `BLOCKED`. Red is a fault. Green is work in progress. The accent color marks things you can press. The theme you pick with `t` sets the actual colors.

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
| Explainable status | `i` or `pi-hub explain <id-or-prefix>` shows the evidence behind status and placement. The command also prints the agent's latest message. |
| Reply | `p` edits a reply on the card: Send while idle, or Steer/Queue while busy. `pi-hub send <id-or-prefix> "message"` does the same from a script. `/` completes the agent's skills; workflow steps appear as chips. |
| Next skill | `>` sends the next workflow step's skill once the current step is complete. |
| Stop turn and Compact | **Stop turn** interrupts a working agent's turn and leaves Pi open; **Compact** sends `/compact` to an idle agent and shows when it ends. Both are in `:` and Help, with no key; **Stop turn** can also appear on a working parent's card. |
| Web app | `pi-hub web` serves a web app for phone, tablet and desktop: answer, reply with skills, read the session summary, change model and effort, read and steer subagents, find actions, sessions and filters with `⌘K`, compact or reload, advance workflows, archive or backlog, resume or start sessions, and get notifications. Start or stop it from the dashboard's `:` palette; the header shows `web` while it runs. |
| Custom shortcuts | Configure keys that send Pi commands to a live session. |
| Themes | `t` previews Pi themes and saves a global or Hub-only choice. |
| Usage and quotas | `u` shows Cost, Tokens, and Limits from an optional usage producer. |
| Multi-repo sessions | `Ctrl+R` adds a repo in the new-session form. |
| Isolated worktrees | `Ctrl+T` enables a branch session; `w` finishes it. |
| Project skills and MCP | `s` and `m` choose capabilities for the primary repo. |
| Optional subagents | `pi-tmux-subagents` reports child agents under their parent. A child's row shows its step, what it does and how long it works or took; its card shows its task, model, time, cost and latest message. One that ended stays under its parent with its last answer. |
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
| `C` | Show or fold the whole message on the selected card (`AGENT`) and all of `KEPT`, also while the agent writes it |
| `E` | List what the agent wrote before its latest message since yours: `↑` / `↓` choose, `Enter` reads one in place, `PgUp` / `PgDn` scroll, `Esc` goes back. Also on a live subagent. A shortcut you configured on `E` keeps the key; use `:` then |
| `i` | Toggle Details in the selected card or pinned strip |
| `↑↓` / `j` / `k` | Move selection |
| `←` / `→` | Collapse / expand the selected subagent tree; `→` again shows its finished subagents |
| `Shift+←` / `Shift+→` | Collapse / expand all trees in the current view |
| `Space` | Toggle the selected tree on the workflow board |
| `h` / `l` | On the workflow board, select the first card of the previous / next step with cards |
| `r` | Restart choices: `r` resume selected, `n` new conversation, `a` restart all Active parents |
| `R` | Rename the selected live, unlinked session |
| `d` | Delete or forget the selected session; in the dialog, `s` closes only its subagents, running ones included. On a subagent that ended, or on the line that counts them, it removes them from the list at once |
| `X` | Close the selected session's idle subagents (waiting, idle, error or stopped); running and starting ones stay. **Close idle subagents (all sessions)** in `:` does the same across the fleet |
| `f` | Fork the selected session through the group-selection form |
| `F` | Choose a group, fork, clear inherited ticket/workflow metadata, and compact |
| `a` | Mark the selected session read; this also clears an open question or blocker from `FOR YOU` |
| `V` | [Review diff or Open site](#inspect-a-handoff) for the selected ready handoff |
| `y` | Copy the selected handoff's evidence path or URL |
| `A` / `B` / `U` | Archive (Done, Abandoned, or archive only) / move to Backlog / restore or reopen to Active |
| `z` | Undo the last Backlog, Archive, Restore/Reopen, Mark read, Move group, or removal of finished subagents |
| `w` | Finish the selected hub-owned worktree session |
| `N` | Sync the Hub title from Pi's saved name |
| `g` / `G` | Move a session to a group / rename its group |
| `s` / `m` | Pick project skills / MCP servers |
| `Alt+E` | Edit the skill pool path inside the skills picker |
| `t` | Preview and configure the dashboard theme |
| `u` | Open Usage; clicking a header quota bar opens Limits |
| `v` | Toggle Status / Repo fleet grouping |
| `S` | Visit the workflow board or return to the chosen fleet grouping |
| Click / double-click | Select / open a session; double-click folds a section header. In dialogs, click selects, double-click confirms, and footer hints are tappable; Delete and Finish choices need keys |

Session actions apply to the exact selected row. Section headers are not sessions. Unavailable actions appear with a reason in `:`. A key whose action is unavailable shows that reason in the footer for about four seconds, or until you move the selection; real failures stay until the next command or `Esc`. Footer keys that still fit stay tappable while a message shows.

**Stop turn** and **Compact** have no key; use `:`. **Stop turn** can also appear on a working parent's card, after **Reply**. It interrupts the agent's turn without stopping Pi or tmux and needs no confirmation; it is unavailable with "Pi is not working" while the agent is idle. **Compact** sends `/compact` while the agent is idle and is unavailable with "Pi is busy" while it works. When you stop an agent that had messages waiting, Pi moves them, also ones you typed there, into its own editor and drops queued pictures; the receipt says so and nothing is sent. Compact's receipt reads **Compacting…**, then **Compacted** with the size before and after when known, or why it failed. Both show the card's receipt, and a refusal from Pi shows as **Rejected** with Pi's reason. Both are disabled for subagents.

**Edit waiting message…**, **Change when a message is sent…** and **Delete waiting message…** are in `:` too, with no key, while a message you sent from Hub waits for a working agent. Hub keeps such a message in the session's Pi process, in memory only, until the moment Pi would take it; a change that comes later says **Already sent to the agent** and keeps your words for Reply. Pi's own terminal does not list it until then. They differ from messages typed in Pi in a few ways:
- `Alt+↑` in Pi does not take them; change them in Hub.
- A message from another extension, such as a subagent's result or an intercom message, goes before an older one from Hub, which then reaches the agent one step later.
- After **Stop**, messages typed in Pi and sent from Hub can stand in another order in Pi's editor, and a skill stands there as `/skill:name`. `/new` and a typed `/compact` also put them there.
- Quitting or losing Pi loses them, as it does Pi's own queue.
- When another extension holds a message up for long in its `input` handler and you stop the agent in that moment, the message can start a new turn, as any message an extension sends in Pi can.

Press `?` for a static reference grouped into Session actions, Pins, Views, and Filters, followed by the Status view tiers with their header-meter dots and request kinds, the row status legend, navigation, return keys, choice dialogs, the new-session form, pickers, and views. Help uses base action names and primary keys even when no session is selected; it does not show availability. Keys stay aligned on the right. At 160+ columns, sections use two columns. Palette-only filters have no key and share the note `via : palette`. Use `↑` / `↓` or `PgUp` / `PgDn` to scroll, and `Esc` to return.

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

Cost shows an API-equivalent estimate, recorded cost separately, cache hit rate, producer-computed cache savings, and change from the prior equal period. Estimates are not your bill. Unpriced models still count tokens. Tokens shows the input/output/cache split; long periods on taller terminals also show weekday activity and the current streak. Breakdowns sort by the active metric. Row details show a sparkline and token/cache/cost figures; project details show only project totals and session counts. Projects are named by repository: subfolders and ticket worktrees count for theirs, a multi-repo session for its primary one while Hub lists it, then for **Hub workspaces**, and temporary folders for **scratch**.

Limits shows plan, reset credits, remaining capacity, local reset times, and pace. `┃` marks even pace (`|` in ASCII). **Room to spare** and **on pace** are neutral; **fast: runs out ≈ …** warns about projected exhaustion. `~` marks stale cached readings. `?????` means a window has expired and needs a fresh reading. Account errors remain visible; Hub does not refresh credentials or quota endpoints itself.

The chart shows the Breakdown row selected with `↑`/`↓` as a solid accent fill (`█`, ASCII `#`) on top of everything else in a light muted fill (`░`, ASCII `.`); its share bar uses the same fill, and the cursor readout gives the day's total and that row's value. Quota colors alone express healthy, low (25% or less), and exhausted capacity. Usage works down to 30 columns and drops the outer frame at 60 columns or less.

## Inspect a handoff

Press `V` when a ready handoff offers evidence. Selection alone does not read files or visit sites. Inspection leaves the request pending. `Esc` returns from the panel.

- **Review diff** compares the file currently on disk in the session's primary working directory with Git `HEAD`. It shows the net changes by anyone, not a separate copy of the staged version. Added and removed lines take the Pi theme's diff colors and keep their `+` and `-`. Scroll with `PgUp` / `PgDn`. Only tracked, regular text files qualify. Hub excludes symlinks, untracked files and paths outside the repository. Each input is limited to 1 MiB and the patch to 256 KiB. Review cannot stage or edit anything. Hunk headings name the lines in words, and a line says how many other files changed. A file that holds secrets, as **Changed files** knows them, is not shown, and a repository whose Git folder **Changed files** refuses is refused here too.
- **Open site** (rows name it, such as `View PR #42` or `Open example.com`) uses the displayed HTTP or HTTPS address. If the address did not fit, `V` first shows it; press `V` again to launch. Over SSH, [enable terminal links](CONFIG.md#open-handoff-sites-over-ssh) to open it on your own computer instead.

## Changed files

Choose **Changed files** in `:` to list what changed in the selected session's repositories, with added and removed line counts. It has no key of its own and also works on a stopped session. `↑↓` / `j` / `k` choose a file, `Enter` opens its diff, `Esc` returns to the list, and `r` reads again; nothing refreshes by itself.

- A session in a Hub worktree lists its whole branch since it left the base branch, commits included, and says `since main`. Any other session lists what is `not committed`, staged or not, including untracked files. Ignored files never show.
- Each of the session's repositories has its own section. The list covers the whole repository, so changes that you or another session made there are in it too.
- A letter names the change: `M` modified, `A` added, `D` deleted, `R` renamed, `T` type changed, `U` in conflict. The first 200 files show, then a count of the rest.
- Binary files, files over 1 MiB, symbolic links and submodules show only a name, and a diff over 256 KiB does not open. Files that hold secrets by convention, such as `.env` and private keys, are listed but their content is never read out. A renamed one stays hidden while Git shows the rename, for a Hub worktree also since its base, or while its content equals the version in the base, the last commit or the index. Otherwise Hub knows secrets by name only. So a secret shows if it sits in any other file, was moved and also edited where Git shows no rename, was moved in an earlier commit (in a Hub worktree only if the base never held it, or the base is gone), or is stored encrypted through a Git filter and then moved.
- Hub only reads. It runs no filter, hook or other program that the repository configures. A repository whose Git folder belongs to or borrows from another one is refused, such as a `git clone --shared` or `--separate-git-dir`; linked worktrees and submodules work.

## Conversation

Press `c` to read the selected session's completed messages below the fleet. Close pinned panes or leave follow view first. `YOU` and `PI` headings separate messages. An answered question is one block under `PI · QUESTION`: the question, your choice or words after `✓`, your note, and the names of the other options. A message with pictures shows how many. `PgUp` / `PgDn` scroll history; `End` returns to the latest messages. A working indicator appears while Pi runs.

Conversation is read-only. For a subagent it shows the live conversation, or the last answer it saved once it ended. It shows completed text, the text so far of the message being written, validated question/answer history and the agent's work, never thinking. The text being written grows about once a second as the turn's last note; the finished message takes its place, and neither moves you when you have scrolled up. While Pi works, its turn reads in order: each note, the calls between two notes as one line such as `4 tools, 18s`, and last what happens now, such as `Running npm test, 12s`. A turn that is already long shows its latest five notes under one line for the earlier ones, and stays as it is when it ends. When you open Conversation again, a finished turn is one line, such as `Worked 6m · 41 tools · 8 notes`, or `1 failed` in place of the notes when calls failed. Press `←` / `→` to choose a line or call and `Enter` to open or close it, or click it. `↑` / `↓` scroll. An opened turn has the same order, with the notes' times. A call that still runs shows its own time, such as `Running 1m 12s`, also when several run together; when Hub did not see it start, only `Running`. An opened call shows its command and output, diff, or arguments and result, read from the live session at that moment and limited to 64 KB for each text. It reads the live bridge without saving a second transcript or searching messages. Opening or hiding it neither answers nor cancels a request. Stopped parent sessions require Restart. After updating Hub, reopen the dashboard and run `/reload` in existing idle Pi sessions if their extension changed.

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

Press `p` to edit a reply on the selected live parent's card. `Enter` sends; `Esc` leaves focus and keeps the draft in dashboard memory. `Ctrl+U` clears it. Reopening restores the draft for the exact Pi conversation and bridge instance. After a reload, restart or replacement it stays on the card as [kept text](#kept-text). A new draft for a ready or blocked handoff starts with the reply the agent suggested, if it gave one, and is empty otherwise. Until you edit it, that text follows the request: a new request replaces or removes it, and if one arrives just as you press `Enter`, nothing is sent and Reply asks you to check the text. Nothing sends until you press `Enter`.

### Kept text

What you typed is not lost when it can no longer be sent. When a question closes before you answer it, or Pi reloads, stops or starts another conversation, your answer, note or reply stays on the card:

```text
KEPT     Answer · Use the second CDN, the first one has no EU region
         Note · ask Ana first
         : Put in reply or clear
```

Hub never sends this text by itself and never moves it to another question. In `:`, **Put kept text in reply** moves it to the reply box, where `Enter` sends it, and **Clear kept text** drops it. `C` opens long kept text; in pins, `i` does. It lives in dashboard memory only: quitting `pi-hub` or deleting the session drops it.

`↑` at the start of the text brings back the messages you sent in this session, newest first, up to 100; elsewhere it moves to the start. `↓` goes to newer ones and then to your draft. A skill returns as its command, such as `/review the card`, and a message with files or pictures as its words; a message Hub cannot show whole is left out. A message of several lines shows on one line. Edit a message to make it your draft. If you send it unedited, or leave with `Esc`, your own draft stays for the next `p`. While the skill list shows or delivery has focus, the arrows work on those.

Idle Pi offers **Send**. Busy Pi starts with **Steer now**, which delivers before its next model call after current tool calls finish. Press `Tab` to focus delivery and `←` / `→` to choose **Queue for later**, which delivers after the run. Press `Tab` back to the text and `Enter` to submit. If idle Pi becomes busy before submission, Hub rejects the send without losing text and exposes the busy choices.

### Skills in Reply

Type `/` to list the skills loaded in that Pi session, with their descriptions. Keep typing to filter, use `↑` / `↓` to choose, and `Tab` or `Enter` to complete the name. Type `/review` or `/skill:review`; Hub sends Pi's `/skill:review` with any words after it. A skill that an extension command of the same name hides is not listed.

```text
REPLY · Subagent lens · Send
█
plan-md execute review [reflect] commit
 Enter Send /reflect   ←/→ Step   Esc Keep draft
```

When the session reports workflow steps that are all loaded skills, an empty Reply shows them as chips. The next step is picked: the one after a completed step, or the current step. `←` / `→` move the pick, and `Enter` sends it. Typing hides the chips. With chips, a handoff's draft starts empty; its recommendation and suggested reply stay above the editor. While **Delivery** has focus, `←` / `→` still choose Steer or Queue.

`>` sends the next step's skill without opening Reply. It works only when the current step is complete, the next step is a loaded skill, and Pi is idle. Otherwise the card says why. The card shows it as `> Next: /reflect`.

`/compact`, with optional instructions after it, and `/reload` run Pi's own commands from a reply, here and in the [web app](WEB.md). A compaction, whoever started it, leaves a **Context compacted** line in the conversation with the size it started from; the summary itself is not shown. They run only while Pi is idle; a busy session rejects them and says so. While a compaction you asked for runs, a message is refused with the reason and stays in the reply box; during one Pi starts by itself in a turn, messages queue as usual. After any compaction the context reading is the new size when Pi knows it, else **after compaction**, until the next response. When Pi refuses a compaction at once, such as **Nothing to compact (session too small)**, the reply is rejected with Pi's reason. After `/reload` the card or page reconnects by itself within a few seconds and says **Reloaded**; the web page stays on the preview or conversation you sent it from. An extension command with the same name takes their place.

Replies use Pi's exact-session bridge without changing its editor draft. Idle Send expands commands and prompt templates; busy Steer/Queue send literal text, except a loaded skill, which still runs as that skill in the chosen queue. Card feedback uses **Submitting**, **Accepted**, **Rejected**, or **Delivery unknown**. Accepted means dispatch, not task completion. Unknown delivery never retries automatically; check Pi before retrying. Use `]` to move on.

## Repo grouping

`v` groups complete parent/child trees alphabetically by repository: errors and unanswered requests first, then other trees by last interaction, newest-first. Open, focus, answer and send count as interaction. Archived stays separate, newest-first. The group is the project: it starts each title in bold, such as `map · Trail`, unless it only repeats the repository heading above it. Backlog and Archived rows show it as `[group]`.

Repository identity comes from the primary source path. Hub-owned worktrees stay with their source repo; multi-repo sessions appear once under their primary repo. Different folders with the same name remain separate. The selected card shows repository context.

Select a repo header and press `Enter`, or double-click it, to fold the section. Header counts show parent sessions and requests; hidden child requests have a separate count. Filters temporarily reveal matching repos. Hub saves the Status/Repo choice, but repo folds reset on dashboard launch.

`S` visits the workflow board and returns to your chosen fleet view. `v` is unavailable on the board.

## Fork and compact

`F` creates a child with the default fork name. With Rules loaded, or ticket or workflow data anywhere in the copied history, Rules must first confirm that the child's inherited ticket and workflow are cleared. Otherwise Hub compacts at once and Rules is not needed. Hub reports success only after compaction finishes and the child still has no linked task. The dashboard stays usable meanwhile: the child is listed at once and its row says **Compacting…**. It refuses replies until the compaction ends. When it ends, Hub selects the child if you have done nothing since; otherwise your place, form and filter stay, and a line in the footer says how it went. You can open, archive, delete or restart the child, fork the source again, or quit; the child keeps compacting unless you restart or delete it. The source conversation and project files stay unchanged; the child retains compacted discussion context.

When a reset is needed, use matching updated Hub and Rules extensions. If Rules is missing, disabled, or cannot confirm it, Hub reports an error and does not start compaction. The child stays available for inspection. Enable or update Rules, then retry Fork and compact from the original session. Compaction errors and timeouts also leave the child available; a timeout does not mean compaction succeeded or stopped.

Normal `f` forks retain ticket ownership and do not request this reset.

## Fork from message

Change an earlier prompt and send it in a new session. Select a live, saved parent session, press `:` and choose **Fork from message…**. It has no direct key. Hub-owned worktree sessions cannot be forked. For the web app, see [Fork from message](WEB.md#fork-from-message).

1. Pick a prompt. Type to search, use `↑` / `↓` to move and `Enter` to edit. **Earlier prompts** loads older ones. Commands, skills, images and prompts over 64 KiB are not listed.
2. Edit the text. `Enter` sends it in a new session, `Ctrl+J` adds a line, `Ctrl+X` discards the edit and `Esc` closes the editor. Hub sends the text literally.

The new session keeps only the history before that prompt; later messages are left out. It starts without the original's task tracking. **Both sessions can change the same files**, and no files are rewound. The original can keep working.

A changed edit lasts until the dashboard exits. Choose the action again to resume it. If the original stopped or changed, the edit is read-only: copy it with `Ctrl+Y` (macOS) or discard it.

- **Not sent**: the new session was saved, but the edit did not reach it.
- **Not confirmed**: Hub cannot tell whether the edit arrived. Check the new session before you send the text again.

In both cases Hub keeps the edit and never sends it again. When it can identify the new session, `Enter` selects it.

The fork's card names its original on `FROM`. Press `:` and choose **Go to original**, or **Go to fork** on the original; with several forks, **Go to fork…** opens a list, oldest first. Both only select the session. The link goes away when either session is deleted or starts a new conversation. Forks made with `f` or `F` have none.

## Intent palette

Press `:` to search built-in actions, configured shortcuts, current sessions, and named filters. Session search includes names, repos, groups, tasks, tickets, requests, and workflow context. It never searches raw pane output or Pi conversation content. Names that start with your search come first. Next come names with a word that starts with it. Other matches come last. So `stop` puts **Stop turn** first and `comp` puts **Compact** first.

Selecting a session result reveals and selects it in Hub. It does not open, restart, or mark it read. Press `Enter` afterward to open it. If the current filter hides that session, Hub clears the filter, says `Filter cleared to show <name>`, and saves the cleared filter. Disabled actions stay visible with a reason. `Esc` closes the palette without clearing the dashboard filter.

## Session filters

Use `/` for a live text filter. The `FILTERING` bar above results shows input focus. `Enter` applies the draft and returns to navigation; an empty draft clears the filter. `Esc` cancels editing and restores the filter that was active before the edit.

Applied filters show a `FILTERED` bar, including filters restored on launch. When space allows, `N hidden` counts owner trees excluded by the filter, not folded or offscreen rows; the workflow board counts only Active trees. Use `/` to edit or `Esc` to clear from the normal dashboard. If a command message shows in the footer, the first `Esc` dismisses it and the next one clears the filter. A refresh error stays until a refresh succeeds. With no registered sessions, a restored filter offers only `Esc` to clear.

Named filters share the same filter state. For example, `lifecycle:archived,backlog release` finds matching text in either lifecycle bucket. `status:error` matches the runtime status exactly, and `group:api` matches the group name exactly; quote a group with spaces, as in `group:"my api"`. The palette's **Status:** and **Group:** filters apply these tokens, and the `FILTERED` bar shows them. Tokens combine with each other and with free text. Lowercase `b` changes Backlog visibility and keeps the other tokens; uppercase `B` moves the session to Backlog. Hub saves the text, lifecycle, status and group filter.

## Status vocabulary

```text
● running or starting (only the selected row animates)
◐ waiting
○ idle/read
× error
- stopped
```

Status describes runtime state, not workflow completion or a request for input. Pi prompts report waiting while open; compaction reports running while in progress.

- **Stopped** means the tmux session is gone: you quit Pi, killed the session, or the machine rebooted. The card says "Restart to continue", and `Enter` resumes the same conversation. Stopped sessions stay out of HEALTH.
- **Error** means Pi reported an error, or Pi (or `session.prelude`) exited with a non-zero status. When Pi or the prelude exits non-zero, the tmux pane stays open with its output and "Press Enter to close". The row reads "Pi exited with status N", `Enter` opens that pane, and `r` restarts.
- **Turn failed** means the last turn ended in an error, such as low credit or an overloaded provider, while Pi itself still runs. The row reads `Turn failed · <reason>` in HEALTH, and Conversation ends with the same reason. Reply to try again. While Pi retries or compacts to recover, the session shows as running. A turn you stopped is not a failure.
- **Interrupted** means Pi ended in the middle of a turn, for example in a crash or a restart. The row reads `Interrupted · question not answered` or `Interrupted · turn did not finish` and stays in its usual section. Conversation ends with **Not answered** or **Interrupted**. The old question can no longer be answered, and nothing resumes by itself: reply to continue.
- Both marks stay until the next turn starts; opening the session does not clear them. They cover main agents only, and sessions started before this version need `/reload`.
- **Not reporting** (`STALE not reporting 3m`, muted): the pane lives, but Pi has not written a heartbeat for over a minute. The row keeps its last state; staleness never makes a session `waiting`. The web list shows the same line.
- If Hub cannot query tmux, every row keeps its previous state and the dashboard shows the tmux error until a refresh succeeds.

Status view groups complete session trees into these sections:

| Section | What belongs here |
| --- | --- |
| FOR YOU | A waiting/idle parent with an explicit request from a Pi extension |
| HEALTH | A parent with a runtime error, or whose last turn failed |
| NEW | A new or forked parent you have not opened, focused, answered, or sent to yet |
| WORKING | A running/starting parent or child |
| RESTING | Other non-archived sessions, not necessarily finished |
| ARCHIVED | Archived trees, newest-first |

Click a group of dots in the Status header's fleet meter to select that tier's first session and reveal the section without opening or marking it read. Each tier has its own dot (Nerd Font mode uses the tier icons instead): `●` FOR YOU, `×` HEALTH, `◉` NEW, `◐` WORKING, and `·` for RESTING, then ARCHIVED. Zero counts are hidden; narrow headers show `·15` for big groups, then every group, then plain counts, then fewer tiers. Repo, board, and pinned summaries have no tier-chip targets. Their optional quota bars still open Usage → Limits.

Inside `FOR YOU`, questions and blockers come first, then finished handoffs (ready), each kind in its usual order; `]` follows the same order.

A waiting session alone does not enter `FOR YOU`. A running child can put its tree in `WORKING`, but a child's request or error does not become the parent's state. Hidden child requests show as `?N` on the parent and a child-request count on the section. Expand the tree to inspect them. A subagent that asks a question keeps running until it gets an answer: its row shows `?` and the question in place of its task, its parent does not change, and nothing notifies you.

`FOR YOU` and `NEW` stay expanded. Other Status sections can fold, and Hub saves those preferences. A folded `WORKING` or `RESTING` header shows `◐ N unread` when it hides parents with an unread finished reply (the yellow `◐`). Filters reveal matching rows without changing their classification.

From 100 columns the fleet is a 50-column sidebar list beside the selected agent's card, like a chat app's conversation list. Pinning or following a session keeps the same list: only the right side changes. An agent with nothing to report shows its title line alone, and an unfolded tree lists its subagents under it.

The title line starts with the project (the session's group) in bold, then the title, its markers, `↳N` and `⧉N` for multiple repos, and at the right the mode (such as `FOC`) and age. The project stays whole while about ten cells of the title fit; then the title is cut first. A request row shows the project and title under its headline. The workflow step appears only on the status line. If that line is hidden, the step stays off the title.

A request leads with its headline, then the session and group. The next line shows the file, website or recommendation when space allows. Short windows drop this cue first. If only one line fits, the session name stays visible. Select the row for the full request and task.

Resting rows normally show only the session identity. `ERROR` and `STALE not reporting 3m` take priority over work. A workflow step shows its progress or current activity under its name. A check marks a completed step. A session whose turn ended while its own subagents work shows `WAITING` in place of its step: `for critic · reading the diff`, or `for 3 subagents`; an orchestrator keeps `ORCH`. Without a workflow or run, `DOING` shows an activity note or live tool call, `LAST` the last finished call between two calls, `SUB` identifies a running child in a collapsed tree, and `TASK` shows the ticket subtitle or description, otherwise the session goal. A command that does not read at a glance, or only names a path, gives its place to that `TASK`, if there is one. A call that has run for ten minutes ends the line with its age, such as `· 38m`, unless the title row's age says the same. A subagent row says what it does now when that reads at a glance, else its task. Step progress replaces the task meter. Short windows drop quiet notes before live work, and live work before requests and errors. When an ordinary workflow row reports progress without its steps, such as tasks done during Execute, the status line ends with a meter and count such as `▰▰▰▱▱▱▱▱ 6/15`. Selecting an agent never changes its rows. The pinned sidebar shows the same rows, with no workflow step grid.

A parent you have not opened yet shows a `new` badge after its title until your first open, pin focus, answer, or send; Status omits it under the `NEW` heading, and Repo, board, and pinned views keep it.

The worktree marker is one cell after the title, before any `new` badge: `⎇` means the session works in a worktree, `⇡` means its branch is ready to merge (`w` finishes it), and a warning-colored `⚠` means cleanup is pending or unverified. Verified cleanup shows no marker. The selected card repeats the marker with a word, such as `⇡ merge feat/x`. When worktree lifecycle evidence is present, selected-session controls show owner, branch, source and worktree paths, per-repository state, outcome, and verification. A cleared marker does not by itself mean changes were merged. `↳N` counts running/starting descendants. Backlog and Archived rows stay single-line.

Live sessions show a short model tag from their heartbeat, such as `opus4.5`, `son4.5`, `gpt5.1c`, or `gem2.5p`. Fleet and pinned title rows put it before the mode and age. Subagent rows put it after the agent name. It fills only spare room: rows drop it before shortening the title or any other signal. The selected card adds the thinking level and provider, such as `opus4.5 · medium · claude-code`, then the context window used, such as `· ctx 43%`, in the warning color from 80 percent. While the agent works the line ends with `last activity 12s ago`: the last tool call, recorded message or written text, never a warning. It shows only when Pi reported it and the line has room. Last activity and context use are the first parts of that line to drop when it does not fit. Context use is absent while unknown (a stopped session, or just after a compaction). Stopped sessions show no model, and Hub never saves it. With `PI_AGENT_HUB_GLYPHS=nerd` a vendor icon comes before the tag (see [Plain terminals](CONFIG.md#plain-terminals) for every icon).

### Details

A session in which nothing was said shows where it will work: `FOLDER`, `BRANCH` and `MODEL`.

A subagent's card at 100+ columns follows its web page: its task, latest words, `NOW`, then its facts; one that ended starts with its answer, or with how it ended when it failed or was stopped.

The selected agent's card sits beside the list at 100+ columns and in a fixed strip below it on narrower windows. A card 100 columns wide or more sets its fields in columns: the conversation, then the work, and from 150 a request or fault first in a column of its own. From top to bottom it reads as a conversation: the request, what you and the agent said, then the work. Each field shows only when there is something to show. The request is bold, and sentences wrap at 76 columns however wide the pane is. When the narrow strip shows the steps within a workflow step, it puts `WHERE` after `NOW`. A stopped agent keeps its last `DOING`, `WHERE` and list. While the agent works, a long message folds after four lines (one on the narrow strip), or earlier, so that `NOW` stays in view; at rest it takes up to 14 lines, or its whole column. With an answer or reply open it keeps four lines, and the question sits under its own `── ASKS ───` rule.

| Field | Meaning |
|---|---|
| `ASKS` / `READY` / `BLOCKED` | The request in full, with its `→` recommendation, suggested `Reply:` and `▤` evidence path |
| `KEPT` | Text you typed for a question or conversation that is gone; see [Kept text](#kept-text) |
| `ERROR` | The runtime error, or why the last turn failed |
| `GOAL` | The intended outcome when there is no ticket subtitle or description. Hidden while answering or replying |
| `YOU` | Your latest prompt with its age, two lines at most, when the card has rows to spare |
| `AGENT` | What the agent has said since your last message, with its age and its bold text kept, also the text so far of a message it is still writing, with a cursor after the last word. When you wrote last, the message from before yours, or the handoff you read before it, stands above `YOU`. `C` shows it whole or folds it, `c` opens the whole conversation. `15 earlier` counts the messages it wrote before this one since yours, and `E` lists them; a session with an older extension shows no count until `/reload` |
| `WHERE` | Workflow position (`PL✓ EX◉ RV·`), the task meter and count, and any mode. Narrow windows drop the mode, meter and count in that order |
| `FROM` | The session this one was forked from with [Fork from message](#fork-from-message) |
| `EXECUTE`, `REVIEW`, … | The steps inside the current workflow step, under that step's name: `✓` done, `◉` underway with its count, `·` to come, and a diamond (`◇` waiting, `◈` underway, `◆` passed) for the check that ends the step. Execute shows the plan's phases. Review shows `audit`, `fix` with the settled findings, and `accept` when the plan has acceptance criteria. `pass N` follows the step underway. Narrow cards drop names before counts |
| `DOING` | What the workflow step is doing: during Execute the first open task, during Review and Reflect the finding or candidate being worked on, otherwise the current activity such as `Fixing findings`; for an orchestrator, the parent's own work, not its workers' tasks |
| `TASKS` / `ACCEPT` / `DRAFT` / `FOUND` / `CANDS` / `CLOSE` | The step's list, named by the workflow. A list that can be counted starts with a meter, one cell per line, and its count. During Execute, `TASKS` with the current phase's tasks; during Plan, `DRAFT` with the plan's phase, task and criteria counts and answered and waiting questions (the critic pass shows once, on the stepper); during Review, `FOUND` with one line per finding, then `ACCEPT` while it checks the acceptance criteria; during Reflect, `CANDS` with one line per candidate; Review and Reflect keep their final list after the step completes; during Commit, `CLOSE` with the archived plan, the finished ticket and one line per commit (repo, short hash, subject), kept after the workflow completes; for an orchestrator with one ticket, `TIX` with that ticket (id, title, step or state, commit). Marks: `✓` done, `◉` underway, `·` to do, `!` needs attention, `–` skipped |
| `NOW` | The tool call in progress, with how long it has run in front; between tool calls, `Writing…` while a running agent writes a message, `Thinking…` while its model thinks, else `waiting for the model`: nothing has come back yet. `Waiting for critic` when its turn ended while a subagent of its own works. `Compacting…` during a compaction, also for a subagent |
| `SUB` | A collapsed tree's running subagent, and `2 direct, 1 nested running` while both direct and nested subagents are active, also beside a run |
| `QUEUED` | Messages waiting in Pi, typed there or sent from Hub, until Pi takes them, each with when that is: `after this step` or `when the agent finishes`. Two at most, then a count; the first to go when rows run short. `:` changes the ones sent from Hub |

An orchestrator running tickets through Rules' `workflow-orchestrator` gets its own row and card.

- **Title badge.** `⊛4/10` after the title (and any worktree marker) says the session runs tickets and how many are committed. It shows on cards, board rows and every list row without an `ORCH` line: one-line, resting and archived rows, and those that ask, failed or stopped reporting. A row never shows both. It reads `⊛` alone where the count is unknown, for one ticket, and on a board card whose status line already says the count. A red `×N` beside it counts subagents in the tree that failed, also on board rows; it is a count only and never moves the row to another tier. `↳N` counts its running subagents, as on any row. The row's age is the time since the last ticket move, not since the agent last started running or you last opened it.
- **ORCH line.** What the orchestrator does, then its committed tickets: `ORCH  Planning · 2 of 7 done`. It shows the orchestrator's own note, else `Planning` while it plans, else its tool call, and between calls the goal of the run. A narrow row cuts the text and keeps the count, written `2/7` where a long call's age needs the room. A run of one ticket has no count. While its turn is over and subagents work, the line reads `ORCH  Waiting for 3 subagents · 2 of 7 done`. One-line rows name the ticket that needs a look on the title line instead, such as `▲ 003 50m`.
- **Card.** The run shows from the moment the orchestrator declares it, also while it plans (needs updated Rules). `RUN` shows committed tickets and the pull request state. Committed does not mean merged. `STUCK` lists each ticket's blocker, and `TICKETS` gives every ticket a row in the orchestrator's order: its title, step, time in step and what its runner does. A slow ticket is not a request for you. `DOING` describes the orchestrator's work, not its runners'.
- **Ticket map.** Choose `View ticket map` in `:` All actions. Each ticket keeps its place in the orchestrator's order. The mark shows its current step, not a history of steps completed. Narrow windows show the step next to the ticket instead. Use `j`/`k` to move, `n` for the next problem and `Enter` on Queued or Committed to expand the group. `c` reads the selected ticket runner's conversation when available. `Esc` returns to the map, then to the parent.
- **Board.** The card's line, and the pinned strip, show `RUN`, a gauge with one square per ticket, the count, the steps with tickets and one named ticket: a parked one, else a failed runner, else the one longest over its step's limit (`▲ 003 RV 36m`), else the slowest. Limits come from `dashboard.stallMinutes` (see [Slow-ticket limits](CONFIG.md#slow-ticket-limits)).

When a ticket runner's own heartbeat reports a step that comes later in the orchestrator's own step order than it last published, the card, board and ticket map show the runner's step; its time in that step stays blank until the orchestrator publishes the move. For one ticket, `WHERE` shows that ticket's step rail and the gates the orchestrator accepted, such as `PL✓ EX✓ RV◉ RF· CM· │ 2 gates ✓`. A parked ticket with a question publishes a `BLOCKED` request until it leaves parked; until you mark it read, it places the waiting or idle orchestrator in `FOR YOU`.

Each ticket runner it launched names its ticket, such as `⊛ web-002`, in place of `ticket-runner`, without the model tag its siblings would repeat. A stopped orchestrator and its runners keep the marker; it clears once the live session no longer publishes a run. With `PI_AGENT_HUB_GLYPHS=ascii` the marker is `%`, a stalled ticket `^` and a failure `x`.

`NOW` and `LOG` show a tool's name and one short argument, such as a file path or the first line of a command, never its output. `GOAL`, `DOING`, the step's own steps and the list come from [Rules](CONFIG.md#workflow-heartbeat-bridge); `AGENT` is read live from the selected session only. The narrow strip keeps the list head with the current item. `p` replies and `Tab` answers inside the card, also while the agent is working; the request and the agent's message stay above your draft. The card adds whole `key Label` actions that fit the width. A collapsed question leads with its asking sentence. A guidance line appears only for a concrete obstacle such as reloading Pi. Under a section header that names the steps, the card's title row carries the progress markers, and a branch with no repo name beside it follows the group. Worktree paths appear in Details. **All actions** opens `:`. `Enter` and double-click open, switch, or restart Pi at every width. Action items also accept a single click.

Press `i` to toggle `LIVE DETAILS` inside the card. Details show tmux presence, heartbeat, read state, the evidence behind runtime status and placement, and `LOG`: the finished tool calls, each with how long ago it ran. The CLI equivalent is `pi-hub explain <exact-id-or-unique-prefix>`; it observes the fleet without updating the registry. Neither view captures pane tails or searches conversations.

Pinned strip actions put labels first and keys on the right; an accent `▌` and bold label mark the primary action. They retain identity, closure, request, task, workflow, and available actions when present. During a workflow step they add that step's own steps, the task bar and what the agent is doing.

### Requests and notifications

Optional extension attention uses `⚑` for a ready handoff (`R` with ASCII glyphs), `?` for a question, and `!` for a blocker. Hub displays it in place of the runtime glyph on waiting/idle rows, and for a running subagent's question. Runtime status remains separate in Details. A handoff can add a recommendation (`→`) and an evidence path or URL (`▤`) below the request; press `y` or choose **Copy path** to copy that path on macOS. On other systems, copy the visible path manually. Rules publishes `⚑` and `!` only when the agent calls its `hand_off` tool. For supported pending questionnaires, **Tab Answer** opens the card panel. Other questions and subagents offer **Open in Pi**. Selecting, reading, or marking a handoff read never approves it; a reply approves only what it says.

While you work inside a managed session, its bottom bar shows `⚑ N need you · alt+w next` when other sessions need you. `Alt+W` opens the top one, the same way `Enter` does from the dashboard.

Opening or explicitly focusing a waiting session marks it read. Pin creation, search results, and opening details do not. Use `a` to mark it read manually; it works on any session with a request you have not read, even one you opened before. Reading does not answer: an open question or blocker stays in `FOR YOU` until you answer it, the agent moves on, or you press `a`. A read handoff leaves `FOR YOU`. A request stays read while the agent keeps publishing it; a new request shows again. A session whose turn ended since you last opened it sorts with the other unread rows.

**Later…** in `:` (also on a request card, when it fits) defers one request that has a producer ID: **30 minutes**, **2 hours** or **Tomorrow at 9 AM**. Hub computes the deadline once on its host: tomorrow means 9 AM the next calendar day on the Hub host, also across a daylight-saving change. Until then the session leaves `FOR YOU`, request counts and `]`, keeps its ordinary tier and stays unread; its row shows `Later 14:30` in place of its age. The terminal uses the host's time zone; the web app uses the device's. **Later · N** under Filter in `:` finds deferred sessions. **Wake** shows the request again at once, silently. Reading or answering it ends the deferral, and a new request from the session shows at once. Subagents and requests without an ID cannot be deferred.

A running dashboard or `pi-hub web` that saw a request deferred can remind once when the deferral ends, by its usual delivery rules; the web app follows each device's notification choice. The refresh that first sees the request due must reach tmux and use a still-fresh heartbeat that shows the same open request, with no failed refresh since the one before. If that check fails, or Hub starts after the deadline, the request comes back without a reminder; there is no catch-up.

Fresh requests with producer-supplied IDs can show a six-second notification band and a tmux message when you are elsewhere. Click the band or choose **Locate newest request** in `:` to reveal the session without opening it. **Attention bell** and desktop notifications (`dashboard.attentionNotify`, see [Configuration](CONFIG.md#desktop-notifications)) are optional and off by default. Requests already present when Hub starts do not announce themselves again.

Managed parent sessions always receive a dashboard agent note that asks them to use `ask_user_question` and `hand_off` when available, with context, a recommendation, and handoff evidence.

An empty first-run dashboard teaches create, open, and return with `Ctrl+Q`, with a `GETTING STARTED` cue. Coaching ends after you open a session with `Enter` and return with `Ctrl+Q`, or when you select the cue and press `Enter` to dismiss it. Hub counts a successful full-screen switch inside tmux, or, for a pinned question, a switch to its pin. A failed open does not count. If you attach from outside tmux, use Dismiss. The dismissible daily-loop cue then teaches `Tab`, `p`, `Enter`, safe `Esc`, and `Alt+W`.

### Workflow board

Press `S` to see Active sessions by workflow step, one column per step. A compatible Pi extension supplies the steps and current position. Empty steps keep their column, so nothing moves when a step fills or empties. Sessions without compatible workflow data are in `OTHER ACTIVE` below the columns; Backlog and Archived sessions are not on the board.

Each heading shows the step's sessions, then what needs you: `?` requests, `×` errors, `✓` finished steps and `●` working sessions.

| Card | Shows |
| --- | --- |
| Asks, is blocked or is ready | The request first, over two or three lines, then the project and title |
| Error | The error first, then the project and title |
| Working | Project, title and what it does now, with the task count when known |
| Step finished | `✓` after the title; at rest also `Done · next Review`, or `Done · last step` |

`?1 child` counts requests from subagents you have not unfolded. The selected session's card is the fleet's: beside the board when every column still fits (from 163 columns with five steps), else below it. `Tab`, `p`, `i`, `Enter`, `]` and `PgUp`/`PgDn` work as in the fleet.

`j`/`k` go through every card, and `h`/`l` jump to the first card of the previous or next step with cards. If you configured a shortcut on `h` or `l`, it keeps that key; **Previous lane** and **Next lane** stay in `:`. The mouse wheel moves inside the step under the pointer. A full column says `↑ N above` and `↓ N below`.

Columns need 22 cells each, so five steps fit from 118 columns. In a narrower window, or beside pins, the steps stack in one list and empty ones share an `Empty:` line.

Rules supplies Plan → Execute → Review → Reflect → Commit. Other producers can supply their own ordered steps. Hub's board is read-only: it does not dispatch skills, advance stages, or infer completion from an idle agent. A `✓` means the producer reported the current step complete, not that the session may move on. A stopped session can retain its last workflow position.

Subagent trees start collapsed in both fleet and board; see [Dashboard keys](#dashboard-keys) to unfold them. A selected subagent's card shows `TASK`, `FOR` (its parent), `RUN` (how long it works, or how and when it ended), `AGENT` (its definition, model and context), `USED` (cost and tokens as its producer counts them) and `IN` (repository and branch), each only when known. A subagent that ended stays under its parent, marked `✓` finished, `×` failed or `-` stopped; it never changes the parent's tier or counts. In an unfolded tree the finished and stopped ones share one line, such as `▸ 18 finished`: press `→` again or click it to list them, `←` to fold them. `↑`/`↓` reach that line too, where `Enter` opens or folds it and `d` removes all it counts; `d` on one that ended, also a failed one, removes only that one. Neither asks, `z` brings back what the last `d` took, and no file is deleted. A removed one shows again if it runs again. The web app keeps a list of its own. Failed ones and the selected one stay in view, and a filter shows every match. `Enter` or `c` reads its last saved answer. Hub keeps the 20 newest for each parent in memory, and any with a subagent of its own still open, until the parent or this dashboard goes. Filtering reveals matching child context without changing saved section preferences. Each visible child remains independently selectable.

## Dashboard themes

Press `t` to choose a built-in or globally available Pi theme. Moving between fixed choices previews immediately. Automatic offers separate light/dark choices; use `←` / `→` to change them. `Space` toggles **Sync to Pi**, `Enter` applies, and `Esc` restores the opening theme.

Sync is on by default. Confirmation updates Pi's global default and applies it to current managed sessions, including subagents. Turn sync off for a Hub-only theme. Opening differently themed sessions does not recolor the dashboard. The web app has the same choice under [**Theme…**](WEB.md). See [Theme behavior](CONFIG.md#theme-behavior) for details.

## Dashboard tmux behavior

`pi-hub` uses one tmux session named `pi-agent-hub`. Outside tmux, it creates or attaches to that session. Inside tmux, it switches the current client to it. `pi-hub tui` runs directly without that wrapper.

`Enter` switches to the selected live session and shows the equivalent tmux command. A stopped or error session restarts instead, except after a non-zero exit: `Enter` opens the kept pane. Opening a waiting session marks it read. `q` quits the dashboard, not its managed agents.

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
- `Enter` on a stopped or error row restarts it, as usual; an error row that kept its pane after Pi exited non-zero opens that pane instead. The pane keeps the last live session, and its title names the selected row's state.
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

In that shared window, keys typed at typing speed are ignored. If a second letter arrives within 150 ms of a shortcut, Hub drops it, closes whatever the first key opened, and shows `Typing in the dashboard — keys ignored`. Keys stay ignored until you pause for 0.6 s. Held `j`/`k`/`+`/`-` keep repeating, and typing into an open text field is never affected. The first key of a burst still runs; Delete and Finish also cancel when confirmed within 0.5 s or on any other key.

Shrinking the terminal preserves pins and slot numbers. Hub blocks new pins and resizing when the layout is too small; closing pins still works. Pin creation keeps dashboard focus and does not mark a request read. Explicit focus does.

Pins are live tmux attaches, not copied output. Closing a pin leaves its Pi session running. If the dashboard tmux session is missing, the managed-session return binding recreates it before switching back.

### Phone and small terminals

A phone and a desktop can attach to the same dashboard. tmux sizes the shared window to the client you used last.

- Below 100 columns, Hub hides open pins and gives the dashboard the whole window. Pins keep running. Rows keep their `▢N` markers, and the header shows `N pins hidden`.
- `Enter` or `Alt+1`–`Alt+4` opens a hidden pin full screen. Back on a desktop-size window, Hub restores the pin layout.
- Below 100 columns the card docks under the roster. Selection does not expand list rows or move the footer: the docked card has a fixed height for the window size and scrolls with PgUp/PgDn when longer. An overflowing list still scrolls to keep the selection visible. An Answer or Reply panel, or Details, grows the dock only as far as it needs. The footer starts with the `]` Next request, `p` Reply, `:` All actions and `?` Help keycaps, or Next, Reply and Actions below 40; it adds New, Filter, Backlog, Group and Board at 140+. It leaves out any key the selected card already shows. Trailing items drop whole; tap to run their key. Card keys stay on one line: **Later…** leaves first, then long labels shorten (`P Pin`, `: Actions`, `Enter Open`), then keys drop from the right. The primary key and `: Actions` always stay; dropped keys still work and are listed under `:`.
- Cards show a plain workflow step on `WHERE` below 80 columns. The dashboard works down to 30 columns, including answering and replying.
- Below 100 columns and 20 rows, unselected fleet neighbors use one line. The selected card keeps task/request content. Focused Answer/Reply panels reserve identity and local keys while their body scrolls. If no body row fits, use **Open in Pi**.
- Inside a session, tap `ctrl+q return` (or `⌂ hub` on narrow clients) in the status bar to return. Tapping needs tmux 3.4+ and `set -g mouse on`; Hub does not change mouse handling inside Pi sessions.

### Web app

`pi-hub web` serves a web app for phone, tablet, and desktop browsers. See [Web app](WEB.md) for the page and [Web app setup](CONFIG.md#web-app) to publish it.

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

A favorite stores a name and an ordered set of directories, with Primary first. Applying one replaces the draft directories and seeds the editable Group from the favorite name. It does not change the worktree choice or branch and never starts a session. In the favorites picker, use `Ctrl+U` to start updating from the current draft, `Ctrl+R` to edit the name or workspace instructions, and `Ctrl+X` to start removal. Update and removal show a confirmation screen; press `Enter` to confirm. Updating directories preserves the saved instructions.

In Save or Edit, press `Tab` to reach **Workspace instructions**. Paste multiple lines or use `Ctrl+J` for a new line. `Ctrl+U` clears the field. Press `Enter` to save, then apply the favorite. For multi-repo sessions, Hub copies the instructions into the generated workspace `AGENTS.md` before the repository sections. They are context, not a prompt. Editing a favorite does not change existing sessions, even after restart. Single-directory sessions do not use workspace instructions.

The recent-directory picker uses known paths, not filesystem scanning. Additional directories become links in a runtime workspace. The primary directory owns skills and MCP configuration.

When worktree mode is on, enter a branch name. Hub creates the same branch in every selected repo. The branch does not control the session name. Worktree mode starts off unless `worktree-default` is configured.

## Session names

New sessions and fresh-conversation restarts use `New · <repository>`. Forks use `Fork · <source session name>`. Duplicate defaults gain ` · 2`, ` · 3`, and so on. Worktree sessions use the source repo's folder name.

These are Hub titles, not Pi names. New conversations start unnamed in Pi. Rules asks the agent to name them once the subject is clear, even for a question. Forks pass their title to Pi as `--name`, because Pi copies the source session's name into the fork. Manual or agent naming can replace an unlinked session's name; resuming a saved conversation preserves it. `R` renames a live session, and `N` syncs from Pi's saved name.

With Rules installed, a linked ticket owns the name. It identifies the task, not the workflow stage. Hub disables Rename while ticket context is present. In Pi, use `/wf-ticket clear` to unlink the ticket while keeping workflow progress, or `/wf-clear` to clear both. Both stop Focus continuation and release name protection without changing the current name or ticket files. Dismissing only the completed workflow indicator keeps the ticket linked.

Normal Hub forks retain the ticket. Native Pi forks clear it in the child. See [Fork and compact](#fork-and-compact) for the verified reset and failure behavior.

## Groups and session actions

Groups are labels, not project records. `g` moves a session to a label, creating it if needed; `Ctrl+N` / `Ctrl+P` cycles known groups in the dialog. `G` renames the group for every session using it.

Within Status sections, errors and unread waits come first across all groups; every other session follows by last interaction, newest-first, whatever its runtime status. Your own open, pin focus, answer, or send counts as interaction. Rows cannot be reordered by hand. Archived always uses archive time.

Backlog and Archive do not stop Pi. Archive closes the tmux sessions of the parent's failed and stopped subagents, skipping any that started working again; running ones keep going, and Undo does not restart the closed ones. Archiving closes the session's pin; Backlog does not. An archive from the phone page closes the pin at the dashboard's next refresh; a pin you open on an archived session afterwards stays. Children follow their parent's lifecycle and cannot move independently.

After `B`, `A`, `U`, `a`, `g`, or `d` on an ended subagent or the line that counts them, the footer names the change, such as `z Undo · Backlog → Checkout flow`. `z` reverses only the most recent of these changes, for the session and its children, then selects and reveals the session without opening it. It stays available until the next such change or a dashboard restart, and is never saved. If the session changed since, now runs a different Pi conversation, or was removed, `z` changes nothing and says so. For removed subagents it brings back those it can and says how many it could not. Undo does not reopen a pin that Archive closed.

Archived shows five recent parent trees by default. Select the older-items row and press `Enter` to show more. A lifecycle-only filter keeps this preview; a text, status or group filter shows every archived match. After seven days, dashboard cleanup can forget an archived tree only when every parent/child tmux session is confirmed gone. It removes Hub records and owned symlink workspaces, not Pi conversations or worktrees.

Configured [dashboard shortcuts](CONFIG.md#dashboard-shortcuts) send one-line text such as `/session-name-refresh` to a selected live session without opening it. They are Pi commands, not shell macros. Configured commands require an idle session with no queued messages, blocking prompt, or editor draft. They use Pi's input pipeline; `p` opens the card Reply editor instead.

### Session closure

Press `A` on an open parent to choose `d` **Done**, `x` **Abandoned**, or `a` **Archive only**; `Esc` cancels. Every choice archives the session, closes its pin and ends its failed and stopped subagents, without stopping Pi or running children. It does not complete the workflow, edit the ticket, or delete conversations or worktrees. Archive only records no outcome, and workflow completion never closes a session. On an open archived parent, `A` can still record Done or Abandoned; Archive only changes nothing.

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
