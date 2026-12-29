# pi-agent-hub

Run many [Pi](https://github.com/earendil-works/pi) coding agents at once and manage them from one list, in your terminal or a browser.

Hub shows which agents need you, lets you answer without opening them, and keeps every session alive in tmux.

![pi-agent-hub dashboard](assets/pi-agent-hub-dashboard.png)

*Your agents are on the left. The selected agent's card is on the right. The sessions are examples.*

## Quick start

You need Pi 1.11.0+, Node.js 22.19+, and tmux 3.1+.

```bash
npm install -g pi-agent-hub
pi-hub doctor   # check the setup
pi-hub          # open the dashboard
```

1. Press `n` to create a session.
2. Press `Enter` to open it in Pi, and `Ctrl+Q` to come back.
3. When agents ask for you, press `]` for the next request, then `Tab` to answer or `p` to reply.

![The daily loop: next request, answer on the card, next request](assets/pi-agent-hub-daily-loop.gif)

Questions and handoffs come from optional Pi packages. See [Integrations](#integrations).

## What you get

- **Requests first.** Agents that need you are at the top, then errors, running work, and quiet sessions.
- **Answer and reply in place.** Read the agent's latest message, answer its question, or send a new instruction from its card.
- **Live sessions beside the list.** Pin up to four, or let one pane follow your selection.
- **Web app.** Do the same from a phone, tablet, or desktop browser, with notifications.
- **Several repos or a separate branch.** Give one session access to several repos, or start it in its own Git worktrees.
- **Skills and MCP per project.** Pick them from the dashboard.
- **Workflow board, subagents, and usage.** Available with the packages below.
- **Local.** No cloud service. Pi runs the agents, and tmux keeps them running when you close Hub.

## Main keys

| Key | Action |
| --- | --- |
| `n` | New session |
| `Enter` | Open the session, or restart it if it stopped |
| `Ctrl+Q` | Return to the dashboard |
| `]` | Next request |
| `Tab` / `p` | Answer a question / write a reply |
| `c` | Read the conversation |
| `o` / `P` | Follow the selection in a pane / pin the session |
| `/` / `:` | Filter sessions / search every action |
| `A` / `z` | Archive / undo |
| `?` / `q` | Help / quit the dashboard; agents keep running |

See [all keys](docs/FEATURES.md#dashboard-keys).

## Web app

```bash
pi-hub web      # http://127.0.0.1:4747
```

![The pi-hub web app on a desktop and a phone](assets/pi-agent-hub-web.png)

The server listens on your computer only and has no login. To open it on your phone, publish it on your private network with Tailscale Serve. **Do not put it on the public internet**: anyone who can open it can control your agents. See [Web app setup](docs/CONFIG.md#web-app) and [how to use it](docs/WEB.md).

## Integrations

Hub works without these packages. Each one adds something to it:

| Package | Adds | Install |
| --- | --- | --- |
| [rpiv-ask-user-question](https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question) 2.15.0+ | Agent questions you can answer from Hub | `pi install npm:@juicesharp/rpiv-ask-user-question` |
| [pi-tmux-subagents](https://github.com/masta-g3/pi-tmux-subagents) | Subagents, listed under their parent | `pi install npm:pi-tmux-subagents` |
| [Rules](https://github.com/masta-g3/rules) | Tickets, handoffs, plan progress, and the workflow board (`S`) | [Clone it and run its sync script](docs/CONFIG.md#rules-workflow) |
| [pi-accounts](https://github.com/masta-g3/pi-accounts) | Account limits, tokens, and estimated cost (`u`) | `pi install git:github.com/masta-g3/pi-accounts` |

Run `/reload` in open Pi sessions after you install one. Install pi-accounts from git: the npm package with that name is a different project.

To connect your own workflow or usage tool, see [Your own integrations](docs/CONFIG.md#your-own-integrations).

## Command line

```bash
pi-hub list                     # sessions and their IDs
pi-hub add . -g my-project      # create a session; prints its ID
pi-hub send <id> "Fix the bug"  # send a message; reads stdin without one
pi-hub explain <id>             # status, and the agent's latest message
pi-hub --help                   # all commands
```

See [Scripts](docs/FEATURES.md#scripts) to start a session with a task.

## Troubleshooting

**The old version still opens after an update.** You may have two copies: one from `npm install -g`, one from `pi install`. Run `pi-hub doctor` and look for a `cli package` warning. See [Two installed copies](docs/CONFIG.md#two-installed-copies).

**Icons look different from the screenshots.** They need a [Nerd Font](https://www.nerdfonts.com) 3.4 or later in your terminal, and this in your shell profile:

```bash
export PI_AGENT_HUB_GLYPHS=nerd
```

**Some `Alt`, `Ctrl`, or `Shift` keys do nothing.** Add this to `~/.tmux.conf`:

```tmux
set -g extended-keys on
```

## Documentation

- [Features](docs/FEATURES.md): daily use, all keys, pins, and worktrees
- [Web app](docs/WEB.md): the browser version
- [Configuration](docs/CONFIG.md): settings, themes, skills, MCP, and integrations
- [Changelog](CHANGELOG.md)
- For contributors: [Development](docs/DEVELOPMENT.md) and [Structure](docs/STRUCTURE.md)

## Acknowledgements

Hub takes its session-dashboard idea from [Agent Deck](https://github.com/asheshgoplani/agent-deck) by [Ashesh Goplani](https://github.com/asheshgoplani). It is not affiliated with Agent Deck. See `LICENSE` for its MIT notice.
