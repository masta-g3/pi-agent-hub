# Changelog

Release notes for `pi-agent-hub` npm and GitHub releases.

## Unreleased

Use this section while developing. Move entries into a versioned section before publishing.

## 2.0.0 - 2027-01-01

Hub now has a web app, and both it and the dashboard bring you the agents that need you.

### Highlights

- **Web app.** Run `pi-hub web` to follow your agents, answer them and start new ones from a browser or your phone, with a notification when one needs you.
- **For you.** Agents that ask, are blocked or hand off finished work are at the top of the list, and plain replies you have not read come right below. Answer or reply there, without opening the session.
- **Interactive visuals.** Your agent can answer with a chart, a diagram or a small tool with working controls, right in the web conversation.
- **Follow the work.** Each session shows its goal, step, tasks and what the agent does now. Read the conversation, tool calls and changed files when you need more.
- **Live terminals.** Pin up to four sessions beside the dashboard's list, or let one pane follow your selection.
- **Subagents, workflow board and usage.** They come with the [optional packages](README.md#integrations).
- **Safer state.** Hub and `pi-tmux-subagents` no longer lose sessions when both write at once, and a crash no longer blocks the list.

### Upgrade from 1.2

- Update Pi to 1.11.0 or later and Node.js to 22.19 or later first.
- `K` / `J` no longer reorder rows. Hub sorts them by what needs you, then by last interaction. In Conversation, these keys now go to your previous or next prompt.
- If you use Rules, update it before Hub.
- After the update, quit and reopen every dashboard, and run `/reload` in open Pi sessions. If you use `pi-tmux-subagents`, update it to 0.3.0 too.
- If you import the package in code, see the removed exports under **Changed**.

### Added

- Ask an agent for an interactive visual: a chart, diagram or small tool with working controls shows in the web conversation and the session preview, on desktop and phone, with a full-screen view. Older ones stay in the preview's list of earlier messages. In Pi and on the dashboard you see its title and a link. Run `/reload` in open sessions first.
- See what is left after a commit: a session's row says `Merge`, `Clean up` or `Check` until the agent records it as done, in the terminal and on the web. Needs the matching Rules version; run `/reload` in open sessions.
- Ask an agent to archive its own session, such as "merged, clean up and archive". It can also park or restore it.
- Give a session a message from a script with `pi-hub send`: it waits for a new session to start and confirms that Pi took the message. `pi-hub explain` now ends with the agent's latest message.
- Keep every session when an agent runs a tmux cleanup that would close the live server: Hub blocks the command and tells the agent to name its own test socket. Run `/reload` in open sessions to turn it on there.
- A skill the agent loads itself reads as `skill commit` in the conversation, in both apps, instead of a file it read. A tool call with no other beside it shows as its own line, so one tap opens it. Run `/reload` in open sessions first.
- Edit an earlier message in the web app and continue in the same session with **Send here**. `‹ 1/2 ›` under the message switches between its versions, and the workflow step follows. **Send in new session** is still there. Run `/reload` in open sessions first, and update Rules before Hub if you use it.
- A session made by editing an earlier message asks its agent for a new name on the first turn, if the agent can name sessions (Rules adds this).
- Inspect an orchestration from its preview in the terminal or on the web. It lists every ticket with its step, time and blocker; **View ticket map** follows individual tickets across the workflow steps.
- Mark orchestrators: a session running a Rules orchestration shows `⊛` after its title on fleet rows, its card and board rows, and each ticket runner it launched shows `⊛` with its ticket id.
- Reply with skills: `/` in Reply completes the agent's loaded skills and sends Pi's `/skill:<name>`, including Steer and Queue while busy. Workflow steps appear as chips with the next step picked, and `>` sends the next step's skill from the card.
- Add optional header quota bars and `u` Usage with Cost, Tokens, and Limits, provider charts, model/provider/project breakdowns, and pace markers. Producers publish a versioned JSON snapshot; Hub reads no conversations, credentials, or quota endpoints for usage analytics. API-equivalent cost estimates are labeled separately from recorded cost.
- Add an attention-first Status view, repository grouping with `v`, and a read-only workflow board with `S`.
- Name Usage projects by repository in the terminal and the web app: ticket worktrees, subfolders and multi-repo workspaces add up to one row per project instead of one per folder.
- Rebuild the workflow board in the terminal and the web app: one steady column per step, cards that show the request, fault or live work in words, a `✓` and `Done · next <step>` for completed steps, counts in each lane heading, and `h`/`l` to move between lanes. The selected session's card opens beside or below the board, so you can read and answer without leaving it, and phones get the board too.
- Add selected-session task context and actions, live status evidence with `i`, and `pi-hub explain`.
- Add read-only Conversation with completed messages, question/answer history, and a working indicator.
- Open a turn's work as a timeline in the web app and in Conversation (`c`), and open any tool call to its command and output, diff, or arguments and result. Reload running sessions to use it.
- Start from a reply the agent suggests: a hand-off can carry a `reply` in your words. The request shows it, **Use as reply** in the web app puts it in the reply box, and `p` on the dashboard starts with it. The recommendation is no longer pasted as your reply. Needs updated Rules and sessions started or reloaded with this version.
- Bring back a message you sent earlier: `↑` at the start of the reply box goes back through this session's messages, `↓` forward and then to your unsent draft, in the web app with a mouse and keyboard and in the dashboard's Reply. A skill returns as its command, and nothing is sent until you send it.
- Write a reply of several lines on the dashboard: `Ctrl+J` starts a new line, pasted text keeps its lines, and `↑` / `↓` move between them.
- Go to your previous or next prompt with `K` / `J` in the dashboard's Conversation, also past the loaded messages. A shortcut you configured on either key keeps it.
- See the question of a running subagent on its parent's card, and first in the web app's Subagents list.
- Add `:` search for actions, sessions, and filters, plus notifications for fresh explicit requests.
- Add up to four live session pins with stable slots, `Alt+1`–`Alt+4` focus, and `x` to close the selected session's pin.
- Add opt-in follow view with `o`: one pane beside the list that shows the selected session; `Enter` types into it. **Follow view by default** in `:` enables startup and reopening after archive, stop, or delete via `dashboard.followDefault`.
- Add producer-owned workflow progress, completion markers, and optional focus-mode display.
- Add dashboard theme preview and Pi theme synchronization.
- Add `pi-hub web`, a web app served on localhost for Tailscale Serve: answer questions, reply with Send/Steer/Queue, mark requests read, and receive a Web Push notification for each new request. The session screen is a live chat with Markdown rendering, earlier-message paging, and sent replies shown at once. Your messages show as bubbles, `/skill` and `@file` prompts fold to a chip, and Back keeps the list's place. While the agent works, the chat shows the live tool or Thinking, the run's tool count and its time; messages written on the way to a tool call are muted. List question cards step through every question and send all answers together.
- Phone chat folds the agent's notes between tool calls into one line per turn, keeping the final reply and, while it works, the newest note in view.
- Phone controls: the `pi-hub web` chat offers **Next: /<skill>** when a step is complete and your `dashboard.shortcuts` as chips, resumes stopped sessions, and **+** starts a session from a favorite, recent repositories or any folder, also in a new worktree. The band shows the tightest quota with a Limits sheet, **⌕** searches the list, and a folded **ARCHIVED** section lists the 20 newest archived sessions.
- Phone power tools: tap the `pi-hub web` chat header for the session card (DOING, workflow steps, progress and checklist, live and recent tool calls, subagents, model). Archive (Done, Abandoned, archive only), Backlog and Restore from the card; a phone archive closes the session's dashboard pin at the next refresh. `/` in the reply box completes loaded skills and step chips fill the next step. List rows add a progress line, and backlogged sessions get a folded **BACKLOG** section.
- Add a live agent card beside the fleet roster: request, progress note, workflow step, plan checklist, live and recent tool calls, subagents, and the agent's latest message.
- Say what happened after **Compact**, **Reload** and **Stop**, on the dashboard and the web: a live **Compacting…** with the size before and after, or why it failed; **Reloaded**; and that Stop left queued messages in Pi's editor, which the web can move into the reply box. Messages sent while Pi compacts are refused instead of lost, and the context reading stays after a compaction. Needs sessions started or reloaded with this version.
- Read the web overview in the order things happened: **Goal**, **You**, **Agent**, **Now**, then **Queued**, with the age of each message. The dashboard card shows the same ages and order, with a message from before yours above it. Reload running sessions to use it.
- Skim what an agent wrote before its latest message, one line for each: **15 earlier messages** on the web overview and on a subagent's page, and `E` on the dashboard card, which shows the count. Open one to read it whole in place. On the web they show in the same way under a question, a handoff or a failed turn, and the questions you answered are listed among them with your answer. A shortcut you configured on `E` keeps its key; the action is then in `:`. Reload running sessions to use it.
- Read a subagent's page in the same format as a session's preview on the web: the task it was given, under the name of the agent that started it and with its age, then **Agent**, **Now**, its step and its tasks. Both pages show the step's own steps and the task list without opening a fold; **Show 2 more** opens the rest in place, and a finished list takes no space. **All tasks** is gone.
- Stay on the session after a reply in the web app. **Mark read** and answers still move on to the next request.
- Show the agent's message while it writes it, in the web conversation and overview and on the dashboard's card. The text grows about once a second, and the finished message takes its place without moving the page. Reload running sessions to use it.
- Tell a model that thinks from one that has not answered yet: **Now** reads **Thinking…** between **Waiting for the model** and **Writing…**, on the web and in the terminal. What the model thinks is never read. Reload running sessions to use it.
- Show messages that wait while the agent works, on the web preview and conversation and on the dashboard's card, with when each is sent, also when typed in the terminal. Reload running sessions to use it.
- Read the dashboard card as a conversation: the request, `YOU` and `AGENT`, then the work. A long message folds while the agent works so `NOW` stays in view, and `C` opens it. Labels are words: `READY`, `ASKS`, `BLOCKED` and `ERROR`; an orchestrator's blocked tickets read `STUCK`.
- See the folder, branch and model of a new session on its dashboard card.
- Follow the agent's message while it writes it in the dashboard's Conversation (`c`), without losing your place.
- Work with a running subagent on its web page as with a session: send, steer and queue messages, change what waits, stop its turn, change its model and answer its questions. Text you had not sent when it ends stays there to copy. Run `/reload` in running subagents to use it.
- Read finished subagents: one that ended stays under its parent with how it ended and its last saved answer, on the dashboard (`c` or `Enter`) and the web. A subagent's card and web page also show its whole task, agent, model, run time, cost and latest calls, and the web steps to the next or previous helper. The whole task needs children started since the update.
- See, open and work with a subagent of a subagent in the web app: it is listed under the one that started it, at any depth, and its page links there. Remove and **Remove all** take nested ones too.
- See what a subagent asks: while it waits for an answer, its row shows `?` and the question on the dashboard and the web, and a folded parent counts it. Needs an updated `pi-tmux-subagents` and subagents started or reloaded with it; the inline question tool must be 2.15 or later.
- Remove finished subagents from the list: `d` on one, or on the line that counts them for all, and `z` to undo; in the web app `×`, **Remove** and **Remove all** with **Undo**. Saved answers and conversations stay on disk. The dashboard and the web app each keep their own list.
- A finished turn's closed line names its failed tool calls, Review diff says how many other files changed, and an answer form's keys work without focus in it.
- Show your latest prompt as `YOU` on the selected card when it has rows to spare.
- Add `z` to undo the last Backlog, Archive, Restore, Mark read, or group move; the footer names the moved session.
- Document optional Rules and subagent setup, the role of each package around Hub and what a replacement needs, and refresh the dashboard image.
- Add `X` to close the selected session's idle subagents (waiting, idle, error or stopped); **Close idle subagents (all sessions)** in `:` does the same across the fleet. Running and starting subagents keep going.
- `pi-hub doctor` reports registry health, the registry lock, rows with no tmux session, and leftover state files, as counts, and exits non-zero on an unreadable registry. It does not repair, unlock, or remove anything.
- Add a README section and image for the web app, and redraw every README image with larger text, in light and dark.
- Tell projects apart in the web app: with two or more projects, each has a small colored tile that keeps its color. **Theme…** has a switch for it, and one for icons of each session's model maker.
- Choose the theme in the web app with **Theme…** (`t`): it previews on that page only, then saves the dashboard's setting, also for Pi and its sessions.
- Add **Changed files** to `:` and to the web app: the files changed in a session's repositories with line counts and diffs, for a Hub worktree since its base branch. Diffs now use the Pi theme's added and removed colors, also in diff blocks in web messages.
- Change a message you sent to a working agent until Pi takes it: edit it, choose when it goes in, or delete it with **Undo**, from `⋯` on the web or `:` on the dashboard. A message from another extension can go before an older one of yours. Reload running sessions to use it.

### Changed

- Web: the sidebar marks the subagent you have open, not only its session.
- Web: a page beside the list no longer repeats its Search key, and an always-visible scrollbar no longer pushes the bell onto a second line.
- Web: the New session choices all have one height. A long path shortens from its start, so its folder name stays in view.
- Changed files folds new files left from before the session under one line, and a handoff's count of other changed files leaves them out.
- Use any workflow package more freely: a multi-ticket run accepts any ticket IDs, such as `#42` or `ENG-1234`, and shows them as written, and **Fork from message** accepts a worktree reset from the package that recorded the worktree. Fork errors no longer name Rules.
- Restart on the dashboard says when the agent works, since resuming or starting anew stops its turn, and how many working sessions `a` would restart.
- Name a handoff's website the same on the row, on the card and in `:`, such as **View PR #42** instead of **Open site**.
- Web overview: **Show 4 more** under **Subagents** lists every running subagent in place, with nested ones under the one that started them.
- Answer an open question in one place: `p` goes to the typed answer, on the dashboard and the web. A reply sent over a question only reached the agent after the answer.
- Web app: clearer request and command keys. Commands go by their own name with the next step brighter, evidence comes before the advice, and keys that move on say **& next**. **Restart…** names the session and warns when it stops a turn, and Board headings count questions, blockers and handoffs apart.
- Web app: read or compare option previews without choosing an answer. Questions show how many are left, and the conversation puts your answers and notes first, with the options one tap away.
- Web app: the model panel opens with its search ready over every model, and lists the current model first, then the ones you used most in the last 30 days.
- Fold finished subagents under one line, such as `18 finished`, in the web list and the dashboard. Running, waiting and failed ones stay in view.
- Redesign the web app on phone and desktop: one raised reading sheet for previews and conversations, a calmer Inbox, and matching dialogs, Board and Usage. State colours keep the Pi theme's hue. After an answer you stay in a session you picked, while **Next request** still moves through the queue. Search finds your prompts in the open conversation, rotation keeps your place, **Actions** and **Subagents** are named. Previews show your last prompt and have the model picker.
- Read the web app faster: session titles lead their rows, the open session stands out in every theme, tool calls form one block, answer choices are full-width outlined rows, and each board step is one column of joined rows.
- Show an answered question as one block, with your choice and note, in the web app and the terminal's Conversation. The web chat shows the pictures you sent as thumbnails that open large, and opens a long last answer at its first line. Run `/reload` in existing idle Pi sessions to get the blocks and pictures.
- Give web actions one quiet outline and put **Conversation** in reach on every preview. In the desktop list a double-click, or `Enter` on the previewed row, opens the conversation; `⌘Enter` (`Ctrl+Enter`) sends the reply or the answers from anywhere in a session. **Next request** and shortcut keys say what they do, and **Rename…** is in the summary.
- Name the last three finished tool calls under **Now** in the web overview, and as `RECENT` on the agent card where it has spare rows; Details lists the rest.
- Put the project first, in bold, on every row and card in the terminal, and rework the web preview: the agent's message, the running command, tasks, subagents, your prompt and waiting messages are open, with how long ago the session last did something. Compactions show on every surface, also for subagents. Run `/reload` in existing Pi sessions to get this.
- Read a running turn in the order it happened, on the web and in the terminal's Conversation: each note, the tool calls between notes as one closed line such as `4 tools, 18s`, and what happens now as the last line. The words you read stay in place; a finished turn is one line from your next visit. Reload running sessions to see the times.
- Give a subagent's web page the preview's look: its task, latest words and running call, or its final answer first, with Conversation and Details folded. The terminal's subagent card follows the same order.
- Say on an orchestrator's row what it does and how far the run is, such as `ORCH  Planning · 2 of 7 done`, in place of ticket marks. With updated Rules its card shows the run from the start, also while it plans or runs one ticket.
- Make list rows say something useful, on the web and in the terminal. A command that does not read at a glance gives way to the session's goal or ticket, a call that runs for ten minutes shows its age (`· 38m`), and a subagent's row says what it does now rather than its launch task. An orchestrator's row reads `ORCH` also while it waits, such as `ORCH  Waiting for 2 subagents · 1 of 4 done`; `⊛` marks it by the title only where the row has no `ORCH`, now also in the web list. The **Working** heading counts the running subagents under it (`↳14`).
- Web preview of an orchestrator: the tickets follow **Goal**, **You** and **Agent**, as on the dashboard card, and a long latest message is cut also at rest, with **Show full message**, so they stay near the top.
- Tell direct from nested subagents on the card, such as `2 direct, 1 nested running`.
- Show how long each running tool call has run in an opened group, such as `Running 1m 12s`, also when several run together, on the web and in the dashboard's Conversation. Reload running sessions to see it.
- Say when a session whose turn ended waits for its subagents, such as `Waiting for 3 subagents`, in the same words with or without a workflow, on rows, cards, previews and conversations, instead of `Idle`. The tool is named `subagent` instead of `agent`, and the web says **Subagents** where it said **Helpers**. Rows and board cards name a handoff's link, such as `View PR #42`.
- Start fleet and board subagent trees collapsed; use arrow keys for one tree and Shift with arrows for all trees.
- Replace the framed dashboard and tier navigator with painted header and footer bands, ruled tier headings, a clickable fleet meter, and keycap footer controls.
- Size session rows to the available space and show each parent's group, alongside worktree and multi-repo indicators.
- Use `Ctrl+Q` to return to the dashboard; leave `Alt+Q` available for Pi message editing.
- Draw a producer-owned step lens on the agent card and roster: `DOING` says what the workflow step is doing, one `WHERE` line shows the rail with the step's stages, progress and review pass, and the step's list replaces the plan checklist. Hub draws it under any step name and keeps it for stopped sessions. `NOW` shows only live tool calls. The STEP/TASK/PHASE readout is gone.
- Show Plan's question counts, plan facts and critic pass, and Commit's closeout list with one line per commit, on the agent card; a completed Commit keeps its list.
- Show Review's findings as `FOUND` and Reflect's candidates as `CANDS` on the agent card, with `DOING` naming the item in progress; both keep their final list after the step completes.
- Show an orchestrator's run on its agent card: for an epic, committed progress, running/parked/queued counts and a `TIX` ticket list without a step rail; for one ticket, its step rail and accepted gates. A parked ticket raises a `BLOCKED` request on the orchestrator until it is no longer parked. Hub accepts a producer lens without a workflow position and a lens `summary` on `WHERE`.
- Show a workflow subagent's step and `DOING` on its micro row, and its own `DOING`, `WHERE`, list and tool calls when selected, without a plate. Needs `pi-tmux-subagents` with workflow heartbeats.
- Reserve `u` for Usage. Move any configured `u` shortcut to a free key before starting the dashboard.
- Reserve `o` for follow view. Move any configured `o` dashboard shortcut to a free key, such as `O` or `L`, before starting the dashboard.
- Keep pin assignment non-destructive and preserve existing pins when the terminal shrinks.
- Use an inbox-first loop: `]` Next request, `Tab` Answer through stock rpiv 2.15+ events, or `p` Reply with Send/Steer/Queue and retained drafts. The fleet is a roster with one status line per agent, and the selected agent's card sits beside it (docked below under 100 columns) with task, request, delivery feedback, and `i` Details; `Enter` opens Pi and `Alt+W` opens the next request from inside Pi. Managed parents receive dashboard guidance. Only the board keeps a side/full-width workspace.
- Use distinct initial session/fork names and preserve linked ticket titles.
- Keep the dashboard responsive while compact forks prepare; expose retry and cancellation for failed preparation.
- Send configured commands through Pi's guarded input pipeline instead of simulated keystrokes.
- Require Pi 1.11.0 or later; the dashboard uses pi-tui `TuiMainScreen`.
- Remove `K`/`J` and `Shift+↑`/`Shift+↓` manual row reordering; rows sort by priority and activity alone. These keys are no longer reserved, so configured dashboard shortcuts may use them.
- Rank `:` palette results by name: a name that starts with the search, then a name word, then other matches, so `stop` finds **Stop turn** and `comp` finds **Compact** first.
- The palette's **Status:** and **Group:** filters apply exact `status:` and `group:` tokens (quote a group with spaces: `group:"my api"`), which combine with text and `lifecycle:` and are saved with the filter.
- First-run coaching ends after the first open and return of any session, or with the `GETTING STARTED` cue's `Enter Dismiss`; the daily-loop cue follows.
- An unavailable key's reason shows in the footer for about four seconds or until the selection moves, and footer keys stay tappable while any message shows. The first `Esc` dismisses a message; the next clears the filter. Choosing a filtered-out session from `:` clears and saves the filter and says so.
- Help explains the five Status tiers, the header meter and request kinds in plain words.
- Show truthful row states: a gone tmux session reads **Stopped** ("Restart to continue"), not an error; a stale heartbeat keeps the last state with a muted `STALE not reporting <age>`; a Pi or prelude that exits non-zero keeps its pane and reads "Pi exited with status N".
- Archive ends the parent's failed and stopped subagents; running ones keep going. Dashboard processes remove orphan heartbeats, sockets, and interrupted writes older than a day.
- Hub heartbeat, interaction-bridge, and MCP failures show a notice and never stop Pi. MCP servers start in the background.
- The dashboard uses fewer resources while idle and opens sessions faster.
- Web app: less on screen. A question's form and the reply box show one at a time (answer in your own words with **Type an answer**), **All actions** lists only what can be done now until you type, the fleet counts and row **Answer** keys are gone, a quota shows only at 25% or less, Help is shorter, and filters and repo grouping stay in the address through a reload.
- Conversation (`c`) scrolls and refreshes without wrapping every loaded message again, so long, formatted conversations respond at once.
- With Hub installed by `npm install -g`, managed sessions start faster and each uses about 75 MB less memory: the extension reuses the running Pi instead of loading the copy installed beside Hub.
- An open conversation, on the web or with `c`, no longer makes Pi work through the whole conversation at each check, so a session with thousands of messages stays responsive. Run `/reload` in existing sessions to use it.
- Delete and Archive finish faster for a session with many subagents: their tmux sessions end together instead of one by one.
- An open web page uses far less data on a larger fleet, from about 30 sessions with full details: a change sends only what changed instead of almost the whole list.
- Removed public exports: `buildPiCommand`, `capturePane`, `CapturePaneOptions`, `currentTmuxClient`, `mcpCatalogPath`, `McpTool`, `PiToolDefinition`, `retainSelectionAfterRefresh`, `saveRegistry`, `sendTextToSession`, `sessionDir`, `StatusCounts`, `TMUX_ACTIVE_MS`, `tmuxMissing`, and `TmuxState`.

### Fixed

- Web app: the empty part of a progress meter shows on the selected row, in every theme.
- Read a handoff's file or diff in a window over the page in the web app, closed with `Esc` or **Close**. It opened inside the page, with no way to close it.
- Open a new file a handoff names, such as a plan, also in a separate worktree of the session's repository: a document has **Open file** and shows formatted. It said "Diff unavailable for this file". When a file cannot open, Hub now says why.
- Read an agent's whole latest message in the web preview, on a running subagent's page and with `C` on the dashboard card. It stopped at 2,000 characters, even with **Show full message**.
- **New session** no longer suggests folders made for one ticket or session, such as worktrees and multi-repo workspaces, in the web app or in the terminal's recent folders.
- Web app: a double tap on **Steer** no longer stops the turn, and a second Enter no longer sends the next step. While comparing option previews no key can send another choice, and text that a choice or **Use as reply** replaced comes back with **Undo**.
- Web app: a preview shows what a subagent asks with a link to it, **Resume** and **Restart…** keep you on the session, and typing a command's whole name in **All actions** picks it before sessions that mention it.
- `pi-hub restart`, and `stop` then `start`, resume the conversation of a session that ran without a dashboard or the web app, instead of starting a new one.
- `pi-hub explain` with the ID of a subagent or an older archived session explains that session, not the first one in the list.
- Keep the text of an answer in the web app when its question closes before you send it: it stays above the reply box with **Copy** and **Clear**, and is never sent by itself.
- Keep answers, notes and replies you typed in the dashboard when their question closes or Pi reloads, stops or starts another conversation. They stay on the card as `KEPT`, and `:` puts them in the reply box or clears them. A key typed as that happens no longer acts on the session list.
- Web app: the preview of a new session shows the folder, branch and model it will work with, in place of **Waiting**, **Mark read** and **Idle · nothing reported yet**.
- Find search at the top of the phone's inbox, as on the Board, Usage and in a conversation. **Next request** and **New session** stay at the bottom.
- Say when a main agent's turn did not finish, on the dashboard and the web. One that died on a provider, credit or token error moves to HEALTH as `Turn failed` with the reason. One cut off by a crash or restart reads `Interrupted · question not answered` or `Interrupted · turn did not finish`. The conversation ends with the same news, and a reply continues. A session stays running while Pi retries. Reload running sessions to use it.
- Answer and reply from Hub again after restarting a session that had a question open. The new Pi gave up because the old one still held the connection for a few seconds; it now takes over once the old one is gone.
- Web app: the model panel lists every model Pi offers. It stopped at 60 without saying so, which hid newer OpenAI models and the whole `openai-codex` provider. Restart `pi-hub web` and reload running sessions to use it.
- Refuse a branch shorthand such as `@{-1}` for a new worktree: a failed start could delete the branch it stands for.
- Web app: keep live text in place while the agent works, never redraw an answered question as unanswered, keep notes typed during a send, and keep a second open question visible after you answer the first.
- Stop intercepting `Alt+↑`/`Alt+↓` while pins are open, so Pi's `Alt+↑` edits the last queued message again. Spatial focus keeps `Alt+←`/`Alt+→`.
- Resolve pin focus through live pane identity instead of stale slot targets.
- Keep pin and return keys working after a full-screen open and across several tmux clients.
- A fork whose launch fails leaves no row or workspace behind.
- A fork that is still compacting no longer shows or announces the request copied from its original session.
- **Fork and compact** no longer holds up the dashboard or the web app until its compaction ends: the new session is listed at once as **Compacting…**, and the dashboard selects it at the end only if you have done nothing since.
- **Fork and compact** (`F`) works without Rules when the conversation holds no ticket or workflow data.
- A failed **Fork and compact** keeps its reason on the session's row; the next refresh used to drop it.
- Web app: a new worktree no longer holds up other actions and live updates until its Git checkout ends.
- Web app: while the agent works, new notes and tool calls stay in view without the page jumping, also with the tool list open, and the overview shows the live tool call beside **Doing**.
- Web app: after a dropped connection the page updates as soon as the browser is back online and Hub answers, instead of showing old data for up to 10 seconds.
- Web app: status labels and controls keep your Pi theme's colours instead of fading to grey when Hub adjusts contrast.
- Keep fresh attention requests visible after earlier requests were acknowledged. The dashboard, row order and web app now agree on which requests are unread.
- Stop losing registry rows when Hub and `pi-tmux-subagents` write at once: both lock `registry.lock` again. A lock left by a crashed Hub process no longer blocks writes, a failing refresh shows `Refresh failed: …` in the dashboard, and an unreadable `registry.json` names itself and its `registry.json.prev` copy. After upgrading, restart every dashboard and `pi-hub web`.
- Large results from pooled MCP servers (`pool: true`) take far less CPU in Pi: the client no longer searches the whole result again for each piece that arrives. A call whose connection to `pi-hub mcp-pool` drops before the answer now fails at once instead of never finishing.
- A Hub killed while taking or releasing `registry.lock` no longer blocks every later write and start, and two processes can no longer both take over a dead process's lock. Update `pi-tmux-subagents` too, then restart running sessions: older builds can still leave a lock without an owner.

## 1.2.0 - 2026-05-26

### Added

- Render nested subagent rows recursively with depth-aware indentation.
- Keep ancestor context visible when filtering for nested subagents.

### Changed

- Simplify dashboard shortcuts: `r` opens restart choices, `R` renames, `N` syncs the Pi name, and `q` quits.
- Improve restart/new-conversation flows and two-column picker keyboard navigation.

### Fixed

- Prune stale subagent rows when their tmux sessions no longer exist.

## 1.1.1 - 2026-05-21

### Fixed

- Clarify README and feature docs so multi-repo workspaces and hub-owned worktrees are presented as separate features.

## 1.1.0 - 2026-05-21

### Added

- Add hub-owned Git worktree sessions with TUI creation via `Ctrl+T`.
- Add explicit worktree finish, forget, and discard flows.
- Show worktree markers and metadata in dashboard rows/details.

### Changed

- Use the worktree branch name as the session title in worktree mode.
- Exclude hub-owned worktree paths from new-session repo suggestions and cycling.

### Fixed

- Keep worktree tmux sessions alive when finish preflight fails because the base repo is dirty.

## 1.0.4 - 2026-05-20

Current published version when this changelog was introduced. Earlier release notes were tracked through Git history and npm package versions.
