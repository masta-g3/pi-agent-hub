# pi-agent-hub Features

How to use the `pi-hub` dashboard. For the browser version, see [Web app](WEB.md). For settings, see [Configuration](CONFIG.md).

- **Daily use:** [Daily loop](#daily-loop) · [Dashboard keys](#dashboard-keys) · [Status](#status-vocabulary) · [The card](#details) · [Requests](#requests-and-notifications)
- **Talk to agents:** [Answer](#answer-from-a-card) · [Reply](#reply) · [Conversation](#conversation)
- **Check work:** [Handoffs](#inspect-a-handoff) · [Changed files](#changed-files) · [Usage](#usage)
- **Organize:** [Search and filters](#intent-palette) · [Groups, Backlog, Archive](#groups-and-session-actions) · [Repo view](#repo-grouping) · [Workflow board](#workflow-board)
- **Sessions:** [New session](#new-session-form) · [Forks](#fork-and-compact) · [Several repos](#multi-repo-model) · [Worktrees](#worktree-model) · [Skills and MCP](#project-scoped-skills-and-mcp) · [Scripts](#scripts)
- **Screen:** [Pins and follow view](#sidebar-workspace) · [Small terminals](#phone-and-small-terminals) · [Themes](#dashboard-themes)

## Daily loop

Start `pi-hub` and press `n` to create a session. Then work from the list:

```text
] Next request → Tab Answer or p Reply → ] Next request
```

`Enter` opens the session in Pi, and `Ctrl+Q` returns to the dashboard. Inside Pi, `Alt+W` opens the next request.

Your agents are on the left, and the selected agent's card is on the right. The top band shows one dot per agent. The bottom band shows keys you can press or click.

Colors mean the same thing everywhere:

| Color | Meaning |
| --- | --- |
| Yellow | Needs you: a question, a blocker, or finished work to look at |
| Red | An error |
| Green | Work in progress |
| Accent | Something you can press |

## Dashboard keys

Press `?` in the dashboard for this list. Press `:` to search every action, including those without a key. If a key cannot act on the selected session, the footer says why.

### Every day

| Key | Action |
| --- | --- |
| `n` | Create a session |
| `Enter` | Open the session, or restart it if it stopped |
| `Ctrl+Q` | Return to the dashboard from a session or pin |
| `↑` `↓` / `j` `k` | Move the selection |
| `]` | Select the next session that needs you |
| `Tab` | Answer a question on the card |
| `p` | Reply to the agent |
| `c` | Show or hide the conversation |
| `/` | Filter sessions |
| `:` | Search actions, sessions, and filters |
| `?` / `q` | Help / quit the dashboard (agents keep running) |

### Read and check

| Key | Action |
| --- | --- |
| `C` | Show or fold the agent's whole message |
| `E` | List what the agent wrote before its latest message; `Enter` reads one |
| `i` | Show or hide Details: why the session has its status, and recent tool calls |
| `V` | Review the file diff or open the website of a handoff |
| `y` | Copy a handoff's file path or URL |
| `a` | Mark the session read |
| `>` | Send the next workflow step's skill |
| `K` / `J` | In Conversation: your previous / next prompt |
| `u` | Open Usage |

### Organize

| Key | Action |
| --- | --- |
| `A` | Archive as Done, as Abandoned, or with no outcome |
| `B` / `U` | Move to Backlog / return to Active |
| `z` | Undo the last Archive, Backlog, Restore, Mark read, group move, or removal of finished subagents |
| `g` / `G` | Move the session to a group / rename the group |
| `b` | Show or hide Backlog |
| `v` | Switch between Status and Repo view |
| `S` | Open or leave the workflow board |
| `h` / `l` | On the board: previous / next step with cards |

### Change a session

| Key | Action |
| --- | --- |
| `r` | Restart choices: `r` resume, `n` new conversation, `a` all Active sessions |
| `R` / `N` | Rename / copy the name saved in Pi |
| `f` / `F` | Fork / fork and compact |
| `d` | Delete the session. In the dialog, `s` closes only its subagents |
| `X` | Close the session's idle subagents |
| `w` | Finish the session's worktree |
| `s` / `m` | Pick project skills / MCP servers |
| `t` | Choose a theme |

### Pins and subagents

| Key | Action |
| --- | --- |
| `P` | Pin the session in the first free slot, or focus its pin |
| `1`–`4` | Pin the session in that slot |
| `Alt+1`–`Alt+4` | Focus a pin |
| `x` | Close the session's pin; Pi keeps running |
| `+` / `-` | Resize the pins |
| `o` | Turn follow view on or off |
| `←` / `→` | Fold / unfold subagents; `→` again lists finished ones |
| `Shift+←` / `Shift+→` | Fold / unfold all subagents |
| `Space` | On the board: fold or unfold subagents |

With a mouse, click to select and double-click to open. Footer keys and dialog hints are clickable too.

`E`, `K`, `J`, `h`, and `l` give way to a [shortcut you configured](CONFIG.md#dashboard-shortcuts) on the same key.

### Actions without a key

Find these in `:`.

- **Stop turn** interrupts a working agent. Pi stays open. Messages that were waiting move to Pi's own editor, without their pictures, and are not sent.
- **Compact** shortens an idle agent's conversation to free context. The card shows **Compacting…**, then the size before and after when known.
- **Later…** hides a request [until a later time](#requests-and-notifications).
- **Changed files** lists [what changed in the repositories](#changed-files).
- **Fork from message…** starts a new session [from an earlier prompt](#fork-from-message).
- **Edit waiting message…**, **Change when a message is sent…**, and **Delete waiting message…** change a message you sent from Hub [before the agent takes it](#messages-that-wait).
- **Close idle subagents (all sessions)** does what `X` does, for every session.

## Status vocabulary

```text
● running or starting
◐ waiting
○ idle
× error
- stopped
```

Status view puts each session, with its subagents, in one section:

| Section | What it holds |
| --- | --- |
| FOR YOU | Sessions that asked for you: questions and blockers first, then finished work. Below them, replies you have not read |
| HEALTH | Errors and failed turns |
| NEW | Sessions you have not opened yet |
| WORKING | Sessions that work, or have a subagent that does |
| RESTING | Everything else. The work is not necessarily finished |
| ARCHIVED | Archived sessions, newest first |

Only a request has a tag, a count (`FOR YOU 2 · 3 replies` is two requests and three replies) and a notification. An agent makes one through the [optional packages](CONFIG.md#optional-integrations). A plain reply shows its first line instead, and goes to `RESTING` once you open the session or mark it read. While a subagent still works, its session stays in `WORKING`.

Select a section header and press `Enter`, or double-click it, to fold it. `FOR YOU` and `NEW` always stay open.

### When something goes wrong

| The row says | What happened | What to do |
| --- | --- | --- |
| Stopped | Pi shut down or its tmux session is gone, for example after a reboot | `Enter` resumes the same conversation |
| `ERROR` | Pi reported an error | Press `r` to restart |
| `Pi exited with status N` | Pi, or your [session prelude](CONFIG.md#session-prelude), failed | `Enter` shows the output; `r` restarts |
| `Turn failed` | The last turn ended in an error, such as low credit. Pi still runs | Reply to try again |
| `Interrupted` | A crash or restart cut the turn off | Reply to continue |
| `STALE not reporting 3m` | Pi runs but has not reported for over a minute | Open the session to check |

### What a row shows

The first line has the project (the session's group) in bold, then the title. A second line, when there is something to say, starts with a word:

| Word | Meaning |
| --- | --- |
| A workflow step, such as `EXECUTE` | The step's progress, or what the agent does in it |
| `DOING` / `LAST` | The current / last tool call, or a note on the work |
| `WAITING` | The turn ended, and the agent waits for its subagents |
| `ORCH` | The session runs several [tickets](#ticket-runs) |
| `SUB` | A folded subagent is running |
| `TASK` | The ticket or goal |

Requests lead with the request itself, then the project and title.

| Mark | Meaning |
| --- | --- |
| `⚑` `?` `!` | Finished work to look at, a question, a blocker |
| `↳2` | Two running subagents |
| `⧉2` | Two repos |
| `⎇` / `⇡` / `⚠` | Works in a worktree / ready to merge / worktree cleanup needs a check |
| `⊛4/10` | Runs tickets; 4 of 10 are committed |
| `Merge`, `Clean up`, `Check` | [Left to do](#left-to-do) after the commit |
| `▢1` / `▣1` | Pinned in slot 1 / that pin has the keyboard |

A short model name, such as `opus4.5`, shows when there is room. See [Plain terminals](CONFIG.md#plain-terminals) for ASCII and Nerd Font symbols.

### Left to do

After a commit, a row can say what is still left, at the right of its title: `Merge`, `Clean up`, or `Check` when a cleanup failed. With several repositories it counts them, such as `Merge 1 · Clean up 2`, or `Merge +2` where room is short. The selected session's card and the session's web page list each item with its detail, such as the pull request.

The agent records this, for example through [Rules](CONFIG.md#rules-workflow). **Hub does not check GitHub**, so after you merge there, tell the agent. The label never moves a row or notifies you. No label does not prove that the work was merged.

## Details

The selected agent's card sits beside the list, or below it when the window is under 100 columns. It reads like a conversation: the request, what you and the agent said, then the work. Only fields with something to show appear.

| Field | Meaning |
| --- | --- |
| `ASKS` / `READY` / `BLOCKED` | The full request, with the agent's advice (`→`), suggested reply, and evidence (`▤`) |
| `ERROR` | The error, or why the last turn failed |
| `KEPT` | Text you typed that [could not be sent](#kept-text) |
| `GOAL` | What the session should achieve, when there is no ticket |
| `YOU` / `AGENT` | Your latest prompt / what the agent said since. `C` shows a long message whole |
| `WHERE` | The place in the workflow, such as `PL✓ EX◉ RV·` |
| A step, such as `EXECUTE` | The parts of the current step: `✓` done, `◉` underway, `·` to come, `◇` a check that ends the step |
| `DOING` | What the agent does in this step |
| `TASKS`, `FOUND`, `CANDS`, `CLOSE`, … | The step's list, such as tasks, review findings, or commits |
| `NOW` / `RECENT` | The current tool call / the last finished ones |
| `SUB` | A running subagent, first one that asks: `?` and its question |
| `QUEUED` | Messages that wait for the agent, and when each goes in |
| `FROM` | The session this one was [forked from](#fork-from-message) |

A session you have not written to yet shows its folder, branch, and model.

`NOW` and `RECENT` name the tool and one short argument, never its output. Workflow fields come from [Rules](CONFIG.md#rules-workflow) or another extension.

Press `i` for Details: the evidence behind the status, and a log of tool calls. `pi-hub explain <id>` prints the same evidence.

### Requests and notifications

An agent can raise three kinds of request: a question (`?`), a blocker (`!`), and finished work, called a handoff (`⚑`).

- Opening a session marks it read. Selecting it does not. `a` marks it read by hand.
- A handoff leaves `FOR YOU` once read. A question or blocker stays until you answer, the agent moves on, or you press `a`.
- Marking a handoff read does not approve it.

Inside a session, the bottom bar shows `N need you · alt+w next` when other sessions have requests.

**Later…** in `:` hides a request for **30 minutes**, **2 hours**, or until **Tomorrow at 9 AM**, in the time of the computer that runs Hub. The row shows `Later 14:30`, and the request comes back at that time. **Wake** brings it back at once, and **Later · N** in `:` lists the hidden ones.

A new request shows a short band in the dashboard and a tmux message elsewhere. You can also turn on a [bell](CONFIG.md#attention-bell) or [desktop notifications](CONFIG.md#desktop-notifications).

## Answer from a card

Press `Tab` on a session that asks a question, or `p` to type your own answer at once. This needs the [question package](CONFIG.md#inline-questions).

| Key | Action |
| --- | --- |
| `1`–`9`, `↑` `↓` | Move to an option |
| Number or `Space` | Toggle an option when several are allowed |
| `Enter` | Confirm and go on; on the last question, send all answers |
| `t` | Type your own answer |
| `n` | Add a note to this question. `Enter` saves it |
| `←` / `→` | Previous / next question |
| `C` / `O` | Show the context / the original text |
| `PgUp` / `PgDn` | Scroll |
| `Esc` | Leave without declining. Your choices are kept |

If you answer in both Pi and Hub, the first answer wins. If Hub cannot answer a question, it says why and offers **Open in Pi**.

After sending, the card shows **Accepted**, **Rejected**, or **Delivery unknown**. Hub never sends twice by itself. After **Delivery unknown**, check Pi before you try again.

## Reply

Press `p`, type, and press `Enter` to send. `Ctrl+J` starts a new line, and pasted text keeps its lines. `Esc` leaves and keeps your draft. `Ctrl+U` clears it.

If the agent works, choose when the message goes in. `Tab` moves to the choice, and `←` / `→` change it:

- **Steer now**: before the agent's next step.
- **Queue for later**: when the agent finishes.

If a handoff suggested a reply, the box starts with it. Nothing is sent until you press `Enter`. **Accepted** means Pi took the message, not that the work is done.

`↑` / `↓` move between lines. `↑` at the start of the text brings back your earlier messages, up to 100. `↓` returns to newer ones and then to your draft.

### Skills in Reply

Type `/` at the start of a message to list the session's skills, project skills first. `↑` / `↓` move through the whole list. `Tab` or `Enter` completes a name. You can add words after it, such as `/review the card`.

With a workflow, an empty reply box offers its steps, with the next one picked. `←` / `→` change the pick, and `Enter` sends it. `>` sends the next step's skill without opening the box, once the current step is complete.

`/compact` and `/reload` work here too, while the agent is idle.

### Messages that wait

A message you steer or queue from Hub waits in Hub's part of the Pi process until the agent takes it. Until then you can edit, move, or delete it from `:`.

These messages differ from ones typed in Pi:

- `Alt+↑` in Pi does not bring them back. Change them in Hub.
- A message from another extension can go in before them.
- They are lost if Pi quits, as Pi's own queue is.

### Kept text

If a question closes, or Pi reloads or stops while you type, your text stays on the card as `KEPT`. In `:`, **Put kept text in reply** moves it to the reply box, and **Clear kept text** drops it. Hub never sends it by itself. It is lost when you quit the dashboard.

## Conversation

Press `c` to read the selected session's messages below the list. Close pins or follow view first. It is read-only.

| Key | Action |
| --- | --- |
| `↑` `↓` / `PgUp` `PgDn` | Scroll |
| `K` / `J` | Go to your previous / next prompt. `K` also loads older messages; `J` after your last prompt goes to the newest message |
| `End` | Go to the newest message |
| `←` / `→` | Choose a line of tool calls, or one call |
| `Enter` | Open or close it |

While the agent works, you see its notes, its tool calls grouped between them, and what it does now. A finished turn folds to one line, such as `Worked 6m · 41 tools · 8 notes`. Open a call to see its output, up to 64 KB for each text. The agent's thinking is never shown.

An [interactive visual](WEB.md#interactive-visuals) reads `visual` and its title. Open it for a link to the web app, where it shows.

A stopped session has to be restarted first. A finished subagent shows the last answer it saved.

## Inspect a handoff

Press `V` when a handoff names a file or a website. This does not mark the handoff read.

- **Review diff** compares the file on disk with the last commit. A new file has nothing to compare with, so its text shows. You can only read here, not stage or edit.
- **Open file** is the same key for a Markdown document. On the web both open in a window over the page; `Esc` or **Close** ends it. It shows the changes, or the whole document formatted when it is new or has no changes.
- Both open text files in the session's folders, and in the same folder of any Git worktree of their repositories. Files Git ignores and files that may hold secrets stay closed. A file can be up to 1 MiB; a diff or a whole file up to 256 KiB.
- For a website, the action names what it opens, such as **View PR #42**, and opens it in your browser. If the row could not show the whole address, `V` shows it first; press `V` again to open it. Over SSH, [turn on terminal links](CONFIG.md#open-handoff-sites-over-ssh).

## Changed files

Choose **Changed files** in `:` to see what changed in the session's repositories. `Enter` opens a file's diff, `Esc` goes back, and `r` reads again.

- A Hub worktree lists everything since its branch left the base branch, commits included. Other sessions list uncommitted changes.
- The list covers the whole repository, so it includes changes from you and other sessions.
- New files that were there before the session fold under one line, such as **48 older, from before this session**. Choose it to show them. The totals and a handoff's **other files changed** leave them out. A fork counts as a new session.
- `M` modified, `A` added, `D` deleted, `R` renamed, `T` type changed, `U` conflict.
- The first 200 files show. Binary files, files over 1 MiB, and diffs over 256 KiB do not open.

**Secrets:** Hub does not show the content of files whose names mark them as secret, such as `.env` and private keys. It knows them by name only. A secret stored in another file, or moved and then edited, can show.

Hub only reads, and runs no program from the repository. It refuses a repository that borrows its Git data from another one, such as a `git clone --shared`.

## Usage

Press `u` for cost, tokens, and account limits. The data comes from [pi-accounts](CONFIG.md#account-quotas-and-usage) or another producer. Limits also show in the header when there is room; click them to open Limits.

| Key | Action |
| --- | --- |
| `c` / `t` / `l`, `Tab` | Cost / Tokens / Limits |
| `1`–`5`, `[` / `]` | Period: 24h, 7d, 30d, 90d, All |
| `b` | Group by model, provider, or project |
| `←` / `→` | Read the chart day by day |
| `↑` / `↓`, `Enter` | Choose a row, show its details |
| `PgUp` / `PgDn` | Scroll Limits |
| `Esc`, `q`, or `u` | Close |

- **Cost is an estimate at API prices, not your bill.** Cost that Pi recorded shows separately.
- In Limits, `┃` marks where you would be at an even pace. **fast** warns that the limit may run out before it resets.
- `~` marks an old reading, and `?????` a window that needs a new one.
- Projects have no data for 24h.

## Intent palette

Press `:` and type to find an action, a session, or a filter. Choosing a session selects it without opening it. An action that cannot run now shows the reason. The search does not look inside conversations.

## Session filters

Press `/` and type. `Enter` applies the filter, and `Esc` cancels. In the list, `Esc` clears an applied filter. Hub remembers the filter between launches.

You can combine text with these tokens:

```text
status:error
group:"my api"
lifecycle:archived,backlog
```

## Repo grouping

Press `v` to group sessions by repository. Worktrees stay with their source repo, and a session with several repos appears under its main one. Inside a repository, sessions keep the order of Status view. Press `Enter` on a header to fold it.

## Workflow board

Press `S` to see Active sessions in columns, one per workflow step. The steps come from [Rules](CONFIG.md#rules-workflow) or another extension. Sessions without a workflow are in `OTHER ACTIVE`.

The board only shows where the work is. It does not start or advance steps. A `✓` means the current step is complete.

`j` / `k` go through the cards, and `h` / `l` jump between steps. Answer, reply, and open work as in the list. In a narrow window the steps stack in one list.

### Ticket runs

With Rules, one session can run several tickets through subagents. Its row reads `ORCH`, with what it does and how many tickets are committed, such as `ORCH  Planning · 2 of 7 done`.

The card lists each ticket with its step, time, and blocker. Committed does not mean merged. **View ticket map** in `:` shows the tickets across the steps. There, `n` goes to the next problem, `c` reads the ticket's conversation, and `Esc` goes back.

`▲` marks a ticket that has been in one step for long. You can change [the limits](CONFIG.md#slow-ticket-limits).

## Subagents

With [pi-tmux-subagents](CONFIG.md#tmux-subagents), subagents appear under the session that started them. They start folded; press `→` to unfold.

- A subagent that asks shows `?` and its question. Its parent does not move to `FOR YOU`; a folded parent shows the number of questions.
- `Enter` opens a running subagent in Pi.
- A finished one stays in the list. `Enter` or `c` reads its last answer, and `d` removes it from the list. No files are deleted, and `z` brings it back.
- Hub keeps the 20 newest finished subagents of each session until you quit the dashboard.

## Sidebar workspace

Pins keep live sessions beside the list. Press `P`, or `1`–`4` for an exact slot. Hub never replaces a pin you have. Closing a pin does not stop Pi.

| Window width | Pins |
| --- | --- |
| Under 100 columns | None; open pins hide until the window is wider |
| 100–159 | Two |
| 160 or more | Four |

`Alt+1`–`Alt+4` move the keyboard to a pin, and `Ctrl+Q` returns to the list. `Alt+←` / `Alt+→` also move between pins, but some terminals use them to jump between words.

### Follow view

Press `o` to open one pane that shows whichever session you select. The keyboard stays in the list. `Enter` moves it into the pane, and `Ctrl+Q` moves it back. `o` closes the pane.

Follow view needs 100 columns and does not work together with pins. To open it at startup, choose **Follow view by default** in `:`.

### Which pane has the keyboard

The dashboard fades while another pane has the keyboard.

If you type fast into the dashboard by mistake, Hub ignores the keys and shows `Typing in the dashboard — keys ignored`. The first key still acts. Pause for a moment to use keys again.

### Phone and small terminals

The dashboard works down to 30 columns. Under 100 columns, the card sits below the list and pins hide.

A phone and a desktop can show the same dashboard. tmux sizes it for the one you used last, and the pins come back on the wide one.

With tmux 3.4+ and `set -g mouse on`, you can tap `ctrl+q return` in a session's status bar.

## Return shortcuts

These work inside a session:

| Key | Action |
| --- | --- |
| `Ctrl+Q` | Return to the dashboard |
| `Alt+W` | Open the next session that needs you |
| `Alt+R` | Rename the session |

Hub leaves `Alt+Q`, `Alt+↑`, and `Alt+↓` to Pi.

`pi-hub` runs in a tmux session named `pi-agent-hub`. To run the dashboard in the current terminal instead, use `pi-hub tui`.

## New session form

Press `n`. The form starts with the folder, extra repos, and group of the selected session. Press `Enter` to create the session.

| Key | Action |
| --- | --- |
| `Ctrl+Y` | Create from anywhere in the form |
| `Ctrl+O` | Pick a recent folder |
| `Ctrl+N` / `Ctrl+P` | Go through known folders |
| `Ctrl+R` / `Ctrl+X` | Add / remove an extra repo |
| `Ctrl+T` | Turn worktree mode on or off |
| `Ctrl+L` | Turn worktree mode on and go to Branch |
| `Ctrl+G` | Go to Group |
| `Ctrl+F` / `Ctrl+S` | Open favorites / save the folders as a favorite |

A favorite is a named set of folders. In the favorites list, `Ctrl+U` updates it from the form, `Ctrl+R` edits it, and `Ctrl+X` removes it. Changing a favorite does not change existing sessions.

A favorite can hold **Workspace instructions**. When a session has several repos, Hub puts them in the workspace's `AGENTS.md`.

## Session names

A new session is named `New · <repository>`, and a fork `Fork · <source name>`. With Rules, the agent gives the session a better name once the subject is clear.

`R` renames a live session. A linked ticket sets the name, so you cannot rename while it is linked. In Pi, `/wf-ticket clear` unlinks the ticket and `/wf-clear` clears the workflow too.

## Groups and session actions

A group is a label, such as a project name. Hub sorts sessions by what needs you, then by last interaction. You cannot reorder them by hand.

<a id="session-closure"></a>

### Backlog and Archive

Backlog and Archive move a session out of the way. **They do not stop Pi.** Archive also closes the session's pin and ends its failed and stopped subagents.

Press `A`, then:

- `d` **Done**, shown as `✓`
- `x` **Abandoned**, shown as `⊘`
- `a` **Archive only**, with no outcome

You can also ask the agent, such as "merged, clean up and archive". It can archive, park or restore only its own session, and only when you ask.

`U` returns the session to Active and clears the outcome. `z` undoes the last change, but does not reopen a pin or restart a subagent.

**Hub forgets an archived session after seven days**, once its tmux sessions are gone. Pi conversations and worktrees stay on disk.

### Delete

`d` stops the session and removes it from Hub. Wait a moment, then press `d` again to confirm; a fast `dd` cancels. Pi conversations, repos, and worktree files stay on disk.

## Fork and compact

`f` copies the conversation into a new session. The copy keeps the linked ticket.

`F` copies it, unlinks the ticket and workflow, and compacts the copy. The new session shows **Compacting…** and takes no replies until that ends. If the conversation has a ticket or workflow, the package that added it must be loaded. If the compaction fails, the new session stays and shows the reason.

Neither one changes the original conversation or your files. Sessions in a Hub worktree cannot be forked.

## Fork from message

Change an earlier prompt and send it in a new session. Select a running session and choose **Fork from message…** in `:`.

1. Pick a prompt. Type to search. **Earlier prompts** loads more.
2. Edit the text and press `Enter` to send it. `Ctrl+J` adds a line, `Ctrl+X` discards the edit, and `Esc` closes the editor.

The new session has only the history before that prompt, and no linked ticket. If the agent can name sessions, it is asked for a new name on the first turn. **Both sessions can change the same files, and Hub does not undo any file changes.**

Commands, skills, prompts with images, and prompts over 64 KiB are not listed.

If Hub says **Not sent** or **Not confirmed**, it keeps your edit and does not send it again. Check the new session first. If the original changed meanwhile, you can only copy the edit (`Ctrl+Y` on macOS) or discard it.

**Go to original** and **Go to fork** in `:` move between the two.

To continue in the same session instead, use Pi's own `/tree`, or **Send here** in the [web app](WEB.md#send-here).

## Project-scoped Skills and MCP

Press `s` for skills or `m` for MCP servers. `←` / `→` switch between Enabled and Available, and `Space` moves an item. Restart the session to load the change.

The choice belongs to the project, not the session, and is saved in the project's `.pi/sessions/`. With several repos, it belongs to the main one. `Alt+E` in the skills picker changes the folder it reads. See [Skills](CONFIG.md#skills-configuration) and [MCP](CONFIG.md#mcp-configuration) to set up the lists.

## Multi-repo model

A session with several repos starts in a folder of links:

```text
<PI_AGENT_HUB_DIR>/workspaces/<session-id>/
  primary-repo -> /path/to/primary
  extra-repo   -> /path/to/extra
  .pi          -> /path/to/primary/.pi
```

Your repos are not moved or copied. At each start, Hub joins one instruction file from each repo into the folder's `AGENTS.md`. It uses the first it finds of `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, and `CLAUDE.MD`.

## Worktree model

Worktree mode gives a session its own branch and its own copy of the files. Press `Ctrl+T` in the new-session form and enter a branch name. With several repos, each gets a worktree on that branch.

To turn it on for every new session:

```bash
pi-hub config set worktree-default true
```

When the work is done:

| Action | Result |
| --- | --- |
| `w`, then `w` Finish | Merges into the base branch, removes the worktree, and archives the session |
| `d`, then `D` Discard | Deletes the worktree and its branch without merging, and archives the session |
| `d`, then `d` Delete | Removes the session from Hub. Keeps the worktree and branch |

**Discard deletes the branch even if its commits were never merged.** Push or merge anything you want to keep first.

Finish and Discard stop the session and its subagents. Both need a clean worktree: commit or remove your changes first. Finish also needs a clean base repo.

Read the dialog before you confirm. Hub cancels if you press the second key within half a second.

Worktrees are in `<PI_AGENT_HUB_DIR>/worktrees/`.

## Scripts

`pi-hub add` prints the new session's ID, so a script can start a session with a task:

```bash
id=$(pi-hub add . -g default)
pi-hub send "$id" < TASK.md
pi-hub send "$id" --queue "Then run the tests"
```

- `send` waits up to 30 seconds for a session that is starting, and prints `accepted` when Pi takes the message.
- While the agent works, add `--steer` to send now or `--queue` to send when it finishes.
- `send` and `explain` accept the start of an ID, as long as only one session matches.
- `pi-hub add ./api --add-cwd ../web` gives one session two repos.
- A message sent from inside a Hub session starts with a line that names that session. It cannot be a Pi command such as `/reload`.

For agents that ask each other questions and wait for answers, use an extension such as [pi-intercom](https://github.com/nicobailon/pi-intercom).

## Dashboard themes

Press `t` to choose a Pi theme. Moving through the list previews it, `Enter` applies it, and `Esc` goes back. **Automatic** follows your system's light or dark mode.

**Sync to Pi** is on by default: the theme also applies to Pi and all running sessions. Press `Space` to turn it off and change only Hub. See [Theme behavior](CONFIG.md#theme-behavior).
