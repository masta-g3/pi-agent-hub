<img src="assets/pi-agent-hub-logo.png" alt="" width="72">

# pi-agent-hub

Run many [Pi](https://github.com/earendil-works/pi) coding agents at once and manage them from one list, in your browser or your terminal.

Hub shows which agents need you, lets you answer without opening them, and keeps every session alive in tmux.

It is an app with its own Pi extension, which loads by itself in the sessions you start from Hub.

[Quick start](#quick-start) · [Web app](#web-app) · [Terminal dashboard](#terminal-dashboard) · [Integrations](#integrations) · [Documentation](#documentation)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-web-loop-dark.gif">
  <img src="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-web-loop.gif" alt="The pi-hub web app: open the next request, answer an agent's question, then reply to another agent">
</picture>

*The web app: go to the next request, answer it, and the one after it opens. The sessions are examples.*

## The idea

With one agent, you can read along. With ten, you can't, and you shouldn't have to.

- **Let agents come to you.** When an agent asks a question, reports a blocker, or hands off finished work, it appears under **For you**.
- **Get what you need to decide.** Compare the options, or review the result and any advice from the agent. Answer or reply, then go to the next request.
- **Follow the goal, not every message.** See what the agent is trying to achieve, how far along it is, and what it's working on now. Open the conversation when you need more detail.

Questions, blockers, handoffs, goals, and plan progress come from optional Pi packages. Without them, Hub still shows your sessions, their status, and the agent's latest message. See [Integrations](#integrations).

## Quick start

You need [Pi](https://github.com/earendil-works/pi#readme) 1.11.0+, Node.js 22.19+, and tmux 3.1+. New to Pi? Run `pi` and use `/login` first.

```bash
npm install -g pi-agent-hub
pi-hub doctor   # check the setup
```

Then open Hub in your browser, your terminal, or both. They show the same sessions.

| | Web app | Terminal dashboard |
| --- | --- | --- |
| Open it | Run `pi-hub web`, then go to `http://127.0.0.1:4747` | Run `pi-hub` |
| Start a session | **+** | `n` |
| Go to the next request | **Next request** | `]` |
| Answer or reply | Use the form or the reply box | `Tab` to answer, `p` to reply |
| Best for | Reading, images, your phone, notifications | Working inside Pi, live sessions side by side |

## What you get

- **Interactive visuals.** Your agent can answer with a chart, a diagram or a small tool you can use, right [in the web conversation](#interactive-visuals).
- **On your phone too.** Get a notification when an agent needs you, and answer it there.
- **Live terminals side by side.** In the dashboard, pin up to four sessions beside the list.
- **Several repos or a separate branch.** Give one session access to several repos, or start it in its own Git worktrees.
- **Skills and MCP per project.** Pick them in the terminal dashboard.
- **Workflow board, subagents, and usage.** Available with the packages below.
- **Local.** No cloud service. Pi runs the agents, and tmux keeps them running when you close Hub.

## Web app

```bash
pi-hub web      # http://127.0.0.1:4747
```

The server listens on your computer only and has no login. To open it on your phone, publish it on your private network with Tailscale Serve. **Do not put it on the public internet**: anyone who can open it can control your agents.

Follow an agent's work on your computer, and answer another one from your phone:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-web-dark.png">
  <img src="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-web.png" alt="The pi-hub web app: the list and a conversation on a desktop, and a question being answered on a phone">
</picture>

See [Web app setup](docs/CONFIG.md#web-app) and [how to use it](docs/WEB.md).

### Interactive visuals

Some answers are easier to see than to read. Your agent can put a chart, a diagram or a small tool with working controls right in the conversation. Ask for one, such as "show me how the queue grows with fewer workers":

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-visual-dark.gif">
  <img src="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-visual.gif" width="600" alt="An agent's answer in the web app: a chart of waiting jobs that changes as a slider sets the number of workers">
</picture>

They need no extra package. See [how to use them](docs/WEB.md#interactive-visuals).

## Terminal dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-dashboard-dark.png">
  <img src="https://raw.githubusercontent.com/masta-g3/pi-agent-hub/main/assets/pi-agent-hub-dashboard.png" alt="The pi-hub dashboard in a terminal">
</picture>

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

## Integrations

Hub works without these packages. Each one adds something to it. Start with the first two. Add Rules if you want its ticket workflow, and pi-accounts to track usage.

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

- [Web app](docs/WEB.md): how to use Hub in a browser
- [Terminal dashboard](docs/FEATURES.md): daily use, all keys, pins, and worktrees
- [Configuration](docs/CONFIG.md): settings, themes, skills, MCP, and integrations
- [Changelog](CHANGELOG.md)
- For contributors: [Development](docs/DEVELOPMENT.md) and [Structure](docs/STRUCTURE.md)

---

Inspired by [Agent Deck](https://github.com/asheshgoplani/agent-deck).
