# Web app

`pi-hub web` shows your agents in a browser on a phone, tablet, or desktop. You can answer, reply, read what they do, and start sessions. It shares sessions, order, and theme with the [terminal dashboard](FEATURES.md).

To set it up, reach it from your phone, and turn on notifications, see [Web app setup](CONFIG.md#web-app).

- **Use it:** [The list](#the-list) · [Preview](#preview) · [Answer](#answer-a-question) · [Conversation](#chat) · [Reply](#reply-box)
- **Manage sessions:** [New session](#new-session) · [Actions](#palette-and-session-actions) · [Edit a message](#edit-an-earlier-message) · [Model](#model-and-effort) · [Subagents](#subagents)
- **More:** [Board and Usage](#usage-board-and-repo-view) · [Phone](#on-a-phone) · [Keys](#keys-and-help) · [Theme](#look) · [Limits](#not-in-the-web-app)

Sessions that were already open when you updated Hub need `/reload` in Pi before every feature works here.

## The list

The **Inbox** lists sessions in the dashboard's order: **For you**, **Health**, **New**, **Working**, **Resting**, then **Backlog** and **Archived**. See [Status](FEATURES.md#status-vocabulary) for what each holds. Replies you have not read are in **For you**, under the requests; they send no notification, and **Next request** passes them. Backlog and Archived show the 20 newest.

- A request starts with **Asks**, **Blocked**, or **Ready**, then its headline.
- Other rows show the session's title in bold under a quieter project name, then what the agent does.
- A green dot means the agent works. An envelope means it finished a turn you have not read.
- `▸` unfolds a session's subagents.

Select a session to preview it. On a wide screen the preview opens beside the list, and with nothing selected it shows the first request.

**Next request** (`]`) goes to the next session that needs you.

## Preview

A preview shows what the session wants, what the agent last said, and what it does now. **It does not mark anything read.**

- **A question** shows its form. See [Answer a question](#answer-a-question).
- **Ready** shows the result, the evidence, and the agent's advice. **Mark read** clears it, and **Later…** hides it [until a later time](FEATURES.md#requests-and-notifications). **Use as reply** puts the agent's suggested reply in the reply box without sending it.
- **An error** shows the reason. **Resume** restarts a stopped session. After **Turn failed** or **Interrupted**, reply to continue.
- **Without a request**, it reads in order: **Goal**, **You**, [visuals](#interactive-visuals), **Agent**, **Now**, an orchestrator's tickets, the workflow step, **Tasks**, and **Queued** messages.

Under a request or an unfinished turn, what was said shows in the same way, below it. **3 earlier messages** lists what the agent wrote before its latest message, with the [visuals](#interactive-visuals) it made and the questions you answered. Tap one to open it there: a question shows your answer first, then all its options. **Show full message** opens a long one, whole up to 64 KB.

The evidence key says what it opens: **Review diff**, **Open file**, **View PR #42**, or **Open** with the site's name. A website opens on the device you use. See [Inspect a handoff](FEATURES.md#inspect-a-handoff) and [Changed files](FEATURES.md#changed-files) for what Hub can show, and what it hides because it may be secret.

For a session that runs several tickets, **View ticket map** shows each ticket's step, time, and blocker. **Open runner** opens the subagent that works on it.

**Conversation** opens the full chat and counts as opening the session.

## Answer a question

- Choose an option, or use **Type an answer** for your own words. **Add a note** sends a note with that answer.
- **Next question** goes on, and **Back** goes back. **Send answers** sends them all, once every question has one.
- If options have previews, **Compare** shows them together. Looking at a preview does not choose it.
- While the form shows, the reply box is hidden: the agent waits for its answer, so a message would reach it only afterwards.
- If a question arrives while you write a reply, your text stays. **Answer instead** goes to the question. A message you send then also takes you there and waits until you answer.

After you send answers or mark a request read, Hub shows the next request if you came through **Next request**. If you picked the session yourself, you stay there.

If the question closes first, for example because you answered it in Pi, what you typed stays above the reply box with **Copy** and **Clear**.

## Chat

- Your messages are on the right, and the agent writes on the left.
- While the agent works, you see its notes, its tool calls grouped between them, and what it does now.
- A finished turn folds to one line, such as **Worked 6m** · 41 tools · 8 notes. Tap it to read the turn. A tool call with no other beside it is its own line, and a skill the agent loaded shows by name.
- Tap a tool call to see its command and output, its diff, or its result, up to 64 KB for each text. The agent's thinking is never shown.
- Pictures you sent show as thumbnails. Tap one to enlarge it.
- [Interactive visuals](#interactive-visuals) the agent made show between its work and its reply.
- **Earlier messages** loads older ones. **Jump to turn…** in **All actions** lists your prompts.
- When you scroll up, the page stays there. **New messages ↓** goes to the end.

The line under the title shows the state, the workflow step, tasks, how full the context is, subagents, and the model. Tap the title for the **session summary**: the ticket or goal, recent tool calls, the repository and branch, and the main actions.

If the page loses its connection, it says **Reconnecting** and turns off sending.

### Interactive visuals

The agent can answer with a chart, a diagram or a small tool. Ask for one, such as "show me how the queue works, with a slider for the workers". It shows in the chat, and its sliders and buttons work. The key in its corner opens it full screen, where it starts afresh. The preview shows the newest three until you write or answer a question. Until you write, the others stay in its list of earlier messages. The conversation keeps them all.

- In the terminal you see its title and a link. In Pi, the link shows under the title. On the dashboard, open the call in Conversation (`c`).
- The session must be running. If a visual cannot load, it says why and offers **Retry**.
- Subagents cannot make them. Run `/reload` in sessions that were open before you updated Hub.

A visual runs code that the agent wrote, in a frame that cannot read or control Hub. Normal internet access is blocked, but code written on purpose to get around that could still send out what the visual contains and your IP address.

## Reply box

| The agent is | Keys |
| --- | --- |
| Idle | **Send** |
| Working, box empty | **Stop** interrupts the turn. Pi stays open |
| Working, with text | **Steer** sends it before the agent's next step. **Queue** sends it when the agent finishes |

- **Skills.** Type `/` at the start of a message for all of the session's skills, project skills first, and for `/compact` and `/reload` while the agent is idle. When a workflow step is complete, a key offers the next one, such as `/review`. Tapping that key sends it.
- **Shortcuts.** Your [dashboard shortcuts](CONFIG.md#dashboard-shortcuts) are keys here too.
- **Earlier messages of yours.** With a keyboard, `↑` at the start of the box brings them back.
- **After Stop,** messages that waited are not sent. **Put in reply box** brings their text back. Their pictures are lost.

A message shows when it goes in, such as **Waiting · goes in after this step**. Until then, `⋯` beside it lets you edit it, change when it goes in, or delete it. This works for messages sent from Hub, not ones typed in Pi.

The result reads **Accepted**, **Rejected**, or **Delivery unknown**. Hub never sends twice by itself. After **Delivery unknown**, check the session before you send again.

Your draft and unsent answers survive a reload of the tab.

### Images

**Image** adds up to four PNG, JPEG, or WebP pictures. On a desktop you can also paste or drop them. The key shows only when the session's model accepts images.

- A message with images needs some text.
- Large pictures are made smaller before they are sent. A picture that already fits is sent unchanged, **with its metadata, such as a photo's location**.
- Hub keeps no copy. Pi keeps the picture in its conversation.
- Unsent images are lost when you reload the page.

## New session

Press **+**. Choose a favorite or a repository, check the group, and choose **Start session**.

- **+ Add** gives the session more repositories. The first is marked **main** and owns the skills and MCP servers.
- **Choose folder…** opens any folder on the computer that runs Hub.
- **New worktree** starts the session on its own branch. Finish or discard it in the terminal dashboard.
- **Save as favorite…** keeps the set of repositories. Change or remove favorites in the terminal dashboard.

If the page says **Delivery unknown**, choose **Check again**. It does not start a second session.

## Palette and session actions

**All actions** (`⌘K`, or `Ctrl+K` off Apple devices) finds actions, sessions, and filters. Type to search. In a conversation it also finds your own prompts.

| Action | What it does |
| --- | --- |
| **Archive…** | Done, Abandoned, or archive only. Does not stop Pi |
| **Backlog** / **Restore active** | Move the session out of the way / bring it back |
| **Rename…**, **Move group…** | Change the name or group |
| **Compact**, **Reload Pi** | Run `/compact` or `/reload`, while the agent is idle |
| **Restart…** | Keep the conversation, or start a new one. Stops the current turn |
| **Fork…**, **Fork and compact…** | Copy the whole conversation into a new session |
| **Changed files** | List what changed in the session's repositories |
| **Delete…** | Stop the session and its subagents and remove them from Hub. Pi conversations stay on disk |

**Undo** (`z`) reverses your last archive, backlog, restore, mark read, group move, or removal of subagents, for up to ten minutes.

If the session moved to another conversation since the page showed it, Hub refuses the action and says why. It does not notice every change made on another device.

To filter the list, type in **All actions** and choose a **Status:**, **Lifecycle:**, or **Group:** entry, or **Filter sessions by “…”**. Tap a filter under the tabs to remove it. Filters are part of the page's address, so you can bookmark them.

## Edit an earlier message

Change a message you sent and continue from there, in the same session or in a new one.

1. Open **Conversation**, tap one of your messages, then its pencil. You can also search **Edit or fork from message…** in **All actions**.
2. Edit the text in the reply box.
3. Choose **Send here** or **Send in new session**. `⌘Enter` or `Ctrl+Enter` means Send here when it is offered, else a new session.

**Pause** goes back to your reply and keeps the edit. **Resume edit** returns to it.

Hub does not undo any file changes, whichever way you send it. Commands, skills, prompts with images, and prompts over 64 KiB cannot be edited.

### Send here

The agent continues from before that message, with your edit in its place. The later messages are kept in the earlier version: `‹ 1/2 ›` under the message switches between versions. Your next reply continues the version on screen, and the workflow step and ticket follow it.

Send here and the version arrows are off while the agent works, compacts, has an open question or has messages waiting. If the edit may already have been sent, Hub says so and does not send it again. Check the conversation first.

If you see only **Send in new session**, run `/reload` in Pi. In a Hub worktree you see only **Send here**, because those sessions cannot be forked.

### Send in new session

The new session has only the history before that message, and no linked ticket. If the agent can name sessions, it is asked for a new name on the first turn. The original keeps working, and **both sessions can change the same files.**

If you see **Not sent** or an uncertain result, use **Check for my fork** or **Open fork**. Neither sends the text again. If the new session stays pending, resume it in the terminal dashboard.

The original's name beside **From** in the new session's summary leads back. In the original, **1 fork ›** under the prompt leads to the new session.

## Model and effort

Tap the model name to change the model or thinking level, then choose **Apply**. The search looks through all models. The short list has the current model and the ones you used most in the last 30 days.

If the agent works, the change covers the rest of the run.

## Subagents

Tap **Subagents** under the title, or `▸` in the list, to see the subagents of a session. Tap one to open its page. A preview names two running ones; **Show 4 more** lists the rest there, with nested ones under the subagent that started them. One that asks you something comes first, with its question.

- **While it runs**, you can send, steer, and queue messages, stop its turn, change its model, and answer its questions. Its parent sees the result, but not that you wrote.
- **When it ends**, its page shows its final answer, or how it ended. `×` takes it off the list, and **Remove all** takes off every finished one. No files are deleted, and **Undo** brings them back.

Hub remembers the 20 newest finished subagents of each session until the web server restarts. The dashboard keeps its own list.

A subagent's page says **Conversation not available** if Hub is not loaded in its Pi.

## Usage, board, and repo view

- **Usage** (`u`) shows account limits, estimated cost, and tokens by model and project, as [in the dashboard](FEATURES.md#usage). A limit with 25% or less left also shows above the list.
- **Board** (`S`) shows Active sessions by workflow step. It only shows where work is; nothing on it moves a session. Tap a card to preview it.
- **Group by repo** (`v`) lists sessions by repository.

## On a phone

- The bottom bar of the list has **Next request** and new. Search is at the top.
- In a conversation, **Next request** at the top right goes to another session. **Next question** at the bottom stays in this one.
- The browser's Back closes an open sheet first. You can also drag a sheet down to close it.
- `Enter` adds a line. Use **Send** to send.

## Notifications

Tap the bell to choose what this device tells you about: **All requests**, **Questions and blockers**, or **Off**. Each device has its own choice.

Tapping a notification previews the request. If someone already handled it, the page says so.

## Keys and help

Press `?` for the full list. The main keys with a keyboard:

| Key | Action |
| --- | --- |
| `⌘K`, `:` or `/` | All actions |
| `]` | Next request |
| `j` / `k` | Next / previous session |
| `Enter` | Open the conversation of the selected session |
| `p` | Reply, or type an answer while a question shows |
| `Enter` / `Shift+Enter` | In the reply box: send / add a line |
| `⌘Enter` | Send the reply or the answers from anywhere in a session |
| `1`–`9`, `←` `→` | In a question: choose an option, change question |
| `n` | New session. In a question: add a note |
| `i` | Session summary |
| `K` / `J` | In a conversation: previous / next prompt of yours |
| `a` `A` `B` `U` `z` | Mark read, Archive, Backlog, Restore, Undo |
| `⌘B` | Hide or show the list |
| `S` `u` `v` `t` | Board, Usage, group by repo, theme |

Use `Ctrl` in place of `⌘` off Apple devices.

## Look

The page uses the theme of your dashboard. Choose another with **Theme…** (`t`). The choice shows on this page first; **Use theme** saves it for the dashboard and every device. With **Same theme in Pi and all sessions** checked, Pi changes too.

Pi's built-in `dark` and `light` themes, and themes that would be hard to read, use the page's own colors.

Two switches in the same sheet change the lists on every device:

- **Project colors** (on) gives each project a small colored tile with its initials. Tiles show once you have two or more projects, and a project keeps its color.
- **Model icons** (off) marks each session with the maker of its model.

## Start from the dashboard

In the terminal dashboard, choose **Web app: Off** in `:` to start the server, and **Web app: On** to stop it. It keeps running after you quit the dashboard. To start it with the dashboard every time, turn on **Start web app with dashboard**.

While it runs, the dashboard's header shows `web`. Click it for the address and, once you publish the page with Tailscale, a QR code for your phone.

## Not in the web app

- Pins, terminal panes, and opening Pi itself.
- Finishing or discarding a worktree. You also cannot fork or delete a worktree session here.
- Choosing skills and MCP servers.
- Editing favorites.
- Restarting all sessions at once.

Answering needs the [question package](CONFIG.md#inline-questions), as in the dashboard.
