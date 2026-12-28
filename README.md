# pi-agent-hub

Pi-native tmux hub for long-running coding-agent sessions, skills, and MCP.

Use `pi-hub` to watch your agents, answer their questions, and reply to them from one session list. Open Pi only when you need to work inside a session.

New here? [Features](docs/FEATURES.md) has the daily workflow and the full key map.

![pi-agent-hub dashboard](assets/pi-agent-hub-dashboard.png)

*The dashboard at 150 columns, with example sessions and [Nerd Font icons](#icons). Every agent gets a line on the left. The selected agent's card is on the right. Tickets, requests, plans, and workflow steps come from optional Pi extensions.*

## Why pi-agent-hub?

Pi runs the agents. tmux keeps them alive. Hub adds one keyboard-driven dashboard and replaces neither.

| Feature | What you get |
| --- | --- |
| Attention-first dashboard | Requests, errors, running work, and quiet sessions each get their own section. |
| Repository view | Group sessions by their source repo, including worktrees and multi-repo sessions. |
| Pinned live sessions | Keep up to four Pi sessions beside the dashboard and focus them by number. |
| Actions and search | Find a session, send a message, or run an action from the dashboard. |
| Live agent card | See the selected agent's plan checklist, current and recent tool calls, and latest message without opening it. |
| Card answers and replies | Answer supported questions with `Tab`, or write a reply with `p`. |
| Conversation | Read messages, question/answer history and each turn's tool calls below the fleet. |
| Web app | Answer, reply, change model, and read and steer subagents from a phone, tablet or desktop browser with `pi-hub web`, with optional push notifications for new requests. |
| Optional workflow board | See workflow position, task progress, and nested subagents from [Rules](#integrations) or a compatible extension. |
| Usage and account quotas | Press `u` for token and cost history and account limits from [pi-accounts](#integrations). |
| Project skills and MCP | Choose capabilities for the selected session's primary repo. |
| Multi-repo workspaces | Give one session access to several repos without moving the source folders. |
| Hub-owned worktrees | Start a session on its own branch, then finish, forget, or discard it. |
| Local and recoverable | No cloud service, no custom agent runtime, no repo scanning. Sessions stay normal tmux sessions. |

Some features need another Pi package. See [Integrations](#integrations).

## Quick start

Requirements: Pi 1.11.0+, Node.js 22.19+, and tmux 3.1+.

```bash
npm install -g pi-agent-hub
pi-hub doctor
pi-hub
```

Press `n` to create a session. Use `]` for the next request, `Tab` Answer or `p` Reply, then `]` to move on.

![The daily loop: next request, answer on the card, next request](assets/pi-agent-hub-daily-loop.gif)

Use `Enter` to open Pi, `Ctrl+Q` to return, and `i` for Details. Inside Pi, `Alt+W` opens the next request.

| Key | Action |
| --- | --- |
| `n` | Create a Pi session |
| `Enter` | Open/switch to the selected session, or restart it if stopped or failed |
| `Ctrl+Q` | Return from a managed session or live pin |
| `o` | Turn follow view on or off |
| `1`–`4` / `P` | Pin into an exact free slot / the first free slot |
| `Alt+1`–`Alt+4` | Focus an occupied pin |
| `x` | Close the selected session's pin without stopping Pi |
| `/` / `:` | Filter sessions / search actions, sessions, and filters |
| `]` / `Tab` | Select the next request / answer a supported question on its card |
| `V` | Review a handoff’s file diff or open its website without marking it read |
| `p` | Reply on the selected live parent's card, using Send, Steer, or Queue |
| `c` | Show or hide the selected live session's Conversation panel |
| `i` | Toggle Details inside the selected card |
| `v` / `S` | Switch Status/Repo view / visit the workflow board |
| `←` / `→` | Collapse / expand a subagent tree; use `Shift+←` / `Shift+→` for all trees |
| `r` / `R` | Restart choices / rename |
| `f` / `F` | Fork / fork and compact |
| `g` / `G` | Move a session to a group / rename its group |
| `A` / `B` / `U` | Archive as Done, Abandoned, or archive only / move to Backlog / restore or reopen |
| `z` | Undo the last Backlog, Archive, Restore, Mark read, or group move |
| `s` / `m` | Pick project skills / MCP servers |
| `t` | Choose a theme |
| `u` | Open Usage: Cost, Tokens, and Limits |
| `?` / `q` | Help / quit the dashboard |

See [Dashboard keys](docs/FEATURES.md#dashboard-keys) for all controls.

The Status view sorts sessions into sections. `FOR YOU` holds explicit requests, `HEALTH` errors, `NEW` sessions you have not opened, `WORKING` running work, and `RESTING` the other non-archived sessions. A waiting agent is not a request. Requests come from an extension that reports them. See [Status vocabulary](docs/FEATURES.md#status-vocabulary).

Request rows lead with the outcome, then the session and the next action. Working rows show one status. Resting rows usually need only a title. The selected agent's card shows the full request, plan checklist, recent tool calls, and latest message. The card sits beside the list, or below it under 100 columns. Pinning keeps the same list. The card never shows pane output or tool output. See [Details](docs/FEATURES.md#details).

Groups, Backlog, and Archive sort sessions but never stop Pi or a running subagent. Archiving also closes the session's pin and ends its failed or stopped subagents. `v` groups sessions by repository instead of status. `A` archives a session as Done, Abandoned, or with no outcome. `U` reopens it, and `z` undoes the last move. See [Groups and session actions](docs/FEATURES.md#groups-and-session-actions).

Pins and follow view are opt-in. `P` keeps a live session beside the list, and `o` opens one pane that follows the selection. Hub never replaces a pin you already have. See [Sidebar workspace](docs/FEATURES.md#sidebar-workspace).

## Web app

`pi-hub web` serves the same fleet to a browser on your phone, tablet, or desktop. Select an Inbox row to preview the request, inspect evidence or answer a question. Choose **Conversation** for the full chat. Previewing alone does not mark a request read. In a conversation, open a finished turn to see its tool calls and their output, watch the agent's message as it writes, and see your answers and pictures in place. You can also check the files a session changed, read finished subagents, and start a session from a favorite, any folder or a new worktree.

![The pi-hub web app on a desktop and a phone](assets/pi-agent-hub-web.png)

*Desktop at 1280 points: a conversation with an opened turn and an answered question, beside the list. Phone at 390 points: the Inbox with a question to answer.*

The server listens on `127.0.0.1` only. Publish it to your devices with Tailscale Serve. See [Web app](docs/WEB.md) for the page and [Web app setup](docs/CONFIG.md#web-app) for publishing and notifications.

## Integrations

Hub owns its actions and formats. Packages plug in by publishing to them. Hub also works without any of them.

| Package | Role | What Hub shows | Install |
| --- | --- | --- | --- |
| [pi-tmux-subagents](https://github.com/masta-g3/pi-tmux-subagents) | Paired companion | Child agents under their parent, with their status, task and open question | `pi install npm:pi-tmux-subagents` |
| [Rules](https://github.com/masta-g3/rules) | Default workflow | Tickets, requests (`ASKS`, `READY`, `BLOCKED`), session goals, the workflow step, the plan checklist, and the `S` board | [Clone and run its sync script](docs/CONFIG.md#rules-workflow) |
| [pi-accounts](https://github.com/masta-g3/pi-accounts) | Default usage | Quota bars in the header and the `u` Usage view: cost, tokens, and limits | `pi install git:github.com/masta-g3/pi-accounts` |
| [rpiv-ask-user-question](https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question) 2.15.0+ | Supported | An agent's question, answered on its card with `Tab` | `pi install npm:@juicesharp/rpiv-ask-user-question` |

Run `/reload` in open Pi sessions after you install one. Rules' sync also installs pi-tmux-subagents. Install pi-accounts from git, because the npm package with that name belongs to a different project. Its cost figures are API-equivalent estimates, not your bill.

### Use something else

- **Workflow:** publish [steps](docs/CONFIG.md#workflow-heartbeat-bridge), and [tickets and requests](docs/CONFIG.md#generic-session-context), from a Pi extension. For example, [Matt Pocock's skills](https://github.com/mattpocock/skills) would need a small Pi extension; none exists yet.
- **Usage:** write the same [JSON files](docs/CONFIG.md#usage-snapshot). Hub reads only those files for usage, never your conversations or credentials.
- **Subagents:** not replaceable today. Hub needs each child in its own tmux session.

[Your own integrations](docs/CONFIG.md#your-own-integrations) lists the limits a replacement meets. Hub has no plugin loader, and it never runs or advances a workflow. For your own keys, [dashboard shortcuts](docs/CONFIG.md#dashboard-shortcuts) send Pi commands to the selected session.

## Install

The npm package is `pi-agent-hub`. It exposes `pi-hub` for daily use and `pi-agent-hub` as an alias.

```bash
npm install -g pi-agent-hub
```

`pi install npm:pi-agent-hub` keeps a second copy under `~/.pi/agent/npm/node_modules/pi-agent-hub`. If an older global `pi-hub` comes first on `PATH`, it still starts the old dashboard. After each install or update, run `pi-hub doctor` and check for a `cli package` warning.

To fix the order in a POSIX shell:

```bash
mkdir -p ~/.local/bin
ln -sf ~/.pi/agent/npm/node_modules/.bin/pi-hub ~/.local/bin/pi-hub
# Put ~/.local/bin before the global npm bin in PATH.
```

On Windows PowerShell, the Pi package bin directory is:

```powershell
$PiBin = "$env:USERPROFILE\.pi\agent\npm\node_modules\.bin"
# Put $PiBin before the global npm prefix in your user PATH.
# Or run: & "$PiBin\pi-hub.cmd" doctor
```

Hub still needs tmux and a compatible shell. For local development, see [Development](docs/DEVELOPMENT.md).

### Icons

The screenshots use [Nerd Font](https://www.nerdfonts.com) icons. To turn them on, use a Nerd Font 3.4 or later in your terminal and add this to your shell profile:

```bash
export PI_AGENT_HUB_GLYPHS=nerd
```

Without it, Hub uses plain Unicode symbols that work in any font. Set `PI_AGENT_HUB_GLYPHS=ascii` for ASCII only. See [Plain terminals](docs/CONFIG.md#plain-terminals) for every icon.

## Common commands

```bash
pi-hub              # create, attach, or switch to the dashboard
pi-hub tui          # run directly in the current terminal
pi-hub doctor
pi-hub list
pi-hub explain <session-id-or-unique-prefix>
pi-hub send <session-id-or-unique-prefix> "Read TASK.md and start"
pi-hub add . -g default
pi-hub add ./api --add-cwd ../web --add-cwd ../shared
pi-hub start|stop|restart|delete <session-id>
pi-hub fork <session-id> [-g group]
pi-hub mcp-pool      # run the pooled MCP socket daemon
pi-hub web [--port N]  # serve the web app on 127.0.0.1 (default 4747)
pi-hub config get
pi-hub config set session-prelude '<shell snippet>'
pi-hub config unset session-prelude
pi-hub config set worktree-default true|false
pi-hub config unset worktree-default
```

`explain` shows why a session has its status and section, then the agent's latest message (up to 2,000 characters). It changes nothing.

`send` gives a session one message, as Reply does, and prints `accepted` once Pi takes it. It waits up to 30 seconds for a session that is still starting, so a script can start one with a task:

```bash
id=$(pi-hub add . -g default)
pi-hub send "$id" < TASK.md
pi-hub send "$id" --queue "Then run the tests"
```

While the agent works, choose `--steer` to send now or `--queue` to send when it finishes. An unsent draft in Pi stays as it is. A message sent from inside a Hub session starts with a line naming that session, and cannot be a Pi command such as `/reload`. For agents that ask each other questions and wait for answers, use an extension such as [pi-intercom](https://github.com/nicobailon/pi-intercom).

`web` serves the [web app](#web-app) on localhost.

`doctor` checks the install, the registry and its lock, and counts rows whose tmux session is gone and leftover state files. It does not repair, unlock, or remove anything.

`add --add-cwd` gives one session several repos through a folder of links. Skills and MCP stay with the primary repo.

For work on its own branch, press `Ctrl+T` in the new-session form and enter a branch name. `w` merges a clean worktree session into its base branch and removes the worktrees. `d`, then `D`, discards clean worktrees and branches without merging. Both need clean worktrees, and `w` also needs clean base repos.

`delete` stops the session and removes Hub's records and its link folder. It keeps Pi conversations, source repos, and worktree folders. See [Worktree model](docs/FEATURES.md#worktree-model) for the safety rules.

## Troubleshooting

Hub turns on tmux mouse mode while the dashboard runs and restores your setting when it quits. Over SSH, the remote tmux server handles the mouse.

If your tmux supports it, turn on extended keys for better handling of keys with `Alt`, `Ctrl`, or `Shift`:

```tmux
set -g extended-keys on
```

Use `Alt+1`–`Alt+4` to focus pins. `Alt+←` and `Alt+→` also move between pins, but many terminals use them to jump between words. Hub leaves `Alt+↑` and `Alt+↓` to Pi, which uses `Alt+↑` to edit queued messages. If arrows conflict, use `Alt+1`–`Alt+4` or the tmux prefix with arrows.

## Documentation

- [Features](docs/FEATURES.md): daily workflow, keys, session organization, pins, and worktrees.
- [Web app](docs/WEB.md): the `pi-hub web` page for phone, tablet, and desktop.
- [Configuration](docs/CONFIG.md): optional integrations, global config, themes, skills, MCP, and state paths.
- [Development](docs/DEVELOPMENT.md): local setup, tests, package checks, and release workflow.
- [Structure](docs/STRUCTURE.md): project layout and architecture for contributors.
- [Changelog](CHANGELOG.md): release changes.

## Acknowledgements

Thanks to [Ashesh Goplani](https://github.com/asheshgoplani) for [Agent Deck](https://github.com/asheshgoplani/agent-deck). Hub takes its session-dashboard idea and rebuilds it as a smaller Pi extension. It is not affiliated with Agent Deck. See `LICENSE` for the Agent Deck MIT notice.
