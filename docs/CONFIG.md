# pi-agent-hub Configuration

Hub works without any configuration. This page covers optional packages and settings first, then [the formats for package authors](#your-own-integrations). For daily use, see [Features](FEATURES.md).

- **Packages:** [Rules](#rules-workflow) · [Subagents](#tmux-subagents) · [Questions](#inline-questions) · [Usage](#account-quotas-and-usage)
- **Settings:** [Config file](#global-config) · [Shortcuts](#dashboard-shortcuts) · [Notifications](#desktop-notifications) · [Themes](#theme-behavior) · [Icons and plain terminals](#plain-terminals)
- **Web app:** [Setup and safety](#web-app)
- **Sessions:** [Worktree default](#new-session-worktree-default) · [Prelude](#session-prelude) · [Skills](#skills-configuration) · [MCP](#mcp-configuration)
- **Help:** [Two installed copies](#two-installed-copies) · [Where Hub keeps its files](#runtime-state)
- **Package authors:** [Your own integrations](#your-own-integrations) · [Usage snapshot](#usage-snapshot) · [Session context](#generic-session-context) · [Workflow data](#workflow-heartbeat-bridge)

## Optional integrations

Install the packages whose features you want. After you install one, run `/reload` in open Pi sessions.

### Rules workflow

[Rules](https://github.com/masta-g3/rules) adds workflow skills. It reports tickets, requests, workflow steps, and plan progress, which Hub shows on cards and on the `S` board.

**Before you run its script:** it changes your agent setup. It replaces your global instructions for Claude (`CLAUDE.md`), Codex and Pi (`AGENTS.md`) without a backup. It also installs shared skills in `~/.agents/skills`, copies its prompts and agents into the Claude, Cursor, Codex, and Pi folders, and updates Pi's settings. Read the [setup instructions](https://github.com/masta-g3/rules#setup) and back up your agent configuration. It always uses `~/.pi/agent`, not a custom `PI_CODING_AGENT_DIR`.

You need Bash 4.3+ (macOS comes with 3.2, which is too old), `rsync`, `jq`, and [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/masta-g3/rules.git
cd rules
bash ./sync-prompts.sh
```

To try it, start a new session and run `/skill:plan-md` with a task. Return with `Ctrl+Q` and press `S` to see it on the board. For tracked tickets, see [Work with a backlog](https://github.com/masta-g3/rules#work-with-a-backlog).

### Tmux subagents

[pi-tmux-subagents](https://github.com/masta-g3/pi-tmux-subagents) runs subagents in tmux. Hub lists them [under the session that started them](FEATURES.md#subagents).

```bash
pi install npm:pi-tmux-subagents
```

Its built-in `scout`, `supervisor` and `worker` agents work with an OpenAI Codex or a Claude login in Pi. With neither, [choose other models](https://github.com/masta-g3/pi-tmux-subagents#choose-models).

Rules installs this package too, so you need only one of the two. Subagents that already run keep their old version until they are started again.

### Inline questions

To answer an agent's questions from Hub, you need `rpiv-ask-user-question` 2.15.0 or later:

```bash
pi install npm:@juicesharp/rpiv-ask-user-question
```

If Hub says that a question can only be answered in Pi, choose **Open in Pi**. See [Answer from a card](FEATURES.md#answer-from-a-card).

Hub adds a short note to each session it starts, which asks the agent to use its question and handoff tools. You cannot turn this off. Subagents and Pi sessions outside Hub do not get it.

### Account quotas and usage

[pi-accounts](https://github.com/masta-g3/pi-accounts) reports Codex and Claude limits, tokens, and estimated cost. Hub shows them in the header and under `u`.

```bash
pi install git:github.com/masta-g3/pi-accounts
```

Install it from git: the npm package named `pi-accounts` is a different project. Start Hub once before you use it, because it only writes data for Hub when Hub's state folder exists.

## Global config

Settings are in `config.json` in [Hub's state folder](#runtime-state), normally `~/.pi/agent/pi-agent-hub/config.json`. You do not need this file. If you create it, include `"version": 1`; every other setting is optional.

```json
{
  "version": 1,
  "skills": {
    "poolDirs": ["~/.pi/agent/skills"]
  },
  "mcp": {
    "catalogPath": "~/.pi/agent/pi-agent-hub/mcp.json"
  },
  "session": {
    "prelude": "eval \"$(ssh-agent -s)\" >/dev/null",
    "worktreeDefault": false
  },
  "dashboard": {
    "themeSync": true,
    "attentionBell": false,
    "attentionNotify": false,
    "followDefault": false,
    "siteLinks": false,
    "webAutostart": false,
    "webProjectColors": true,
    "webModelIcons": false,
    "stallMinutes": { "EX": 45 },
    "shortcuts": [
      { "key": "C-n", "label": "refresh name", "send": "/session-name-refresh" }
    ]
  }
}
```

| Setting | Default | What it does | Change it with |
| --- | --- | --- | --- |
| `dashboard.themeSync` | `true` | [Uses one theme](#theme-behavior) for Hub and Pi | `t` |
| `dashboard.attentionBell` | `false` | [Rings the terminal bell](#attention-bell) for a new request | `:` |
| `dashboard.attentionNotify` | `false` | [Desktop notifications](#desktop-notifications) for new requests | the file |
| `dashboard.followDefault` | `false` | [Opens follow view](#follow-view-default) at startup | `:` |
| `dashboard.siteLinks` | `false` | [Shows a link](#open-handoff-sites-over-ssh) instead of opening a browser | the file |
| `dashboard.webAutostart` | `false` | Starts the [web app](#web-app) with the dashboard | `:` |
| `dashboard.webProjectColors` | `true` | Shows [project colors](WEB.md#look) in the web app | the web app's **Theme…** |
| `dashboard.webModelIcons` | `false` | Shows [model icons](WEB.md#look) in the web app | the web app's **Theme…** |
| `dashboard.stallMinutes` | [see below](#slow-ticket-limits) | When a ticket counts as slow | the file |
| `dashboard.shortcuts` | none | [Your own keys](#dashboard-shortcuts) | the file |
| `session.worktreeDefault` | `false` | [Starts new sessions](#new-session-worktree-default) in worktree mode | `pi-hub config` |
| `session.prelude` | none | [A command to run](#session-prelude) before Pi starts | `pi-hub config` |
| `skills.poolDirs` | `<state folder>/skills/pool` | [Where skills come from](#skills-configuration) | `s`, then `Alt+E` |
| `mcp.catalogPath` | `<state folder>/mcp.json` | [Your list of MCP servers](#mcp-configuration) | the file |

Restart the dashboard after you edit the file. `pi-hub config get` prints the current settings.

### Attention bell

Choose **Attention bell: Off** in `:` to turn it on and ring the terminal bell for a new request. It stays silent while a terminal already shows Hub or the session that asks.

### Desktop notifications

Set `dashboard.attentionNotify` to `true` for a desktop notification with each new request. This works in Ghostty, iTerm2, WezTerm, and kitty. A terminal that already shows Hub or that session gets none. Some terminals also hide notifications while their window is in front.

### Follow view default

Choose **Follow view by default: Off** in `:` to turn it on. Hub then opens [follow view](FEATURES.md#follow-view) at startup, and reopens it after you archive, stop, or delete the session it shows. If you close it with `o`, it stays closed until you press `o` again.

### Slow-ticket limits

`dashboard.stallMinutes` sets how many minutes a [ticket](FEATURES.md#ticket-runs) can stay in one step before Hub marks it as slow. The defaults are `PL` 30, `EX` 45, `RV` 45, `RF` 30, and `CM` 15. Use the short step names your workflow reports. Each value must be a whole number above 0.

### Open handoff sites over SSH

`V` opens a website on the computer that runs Hub. If you use Hub over SSH, set `dashboard.siteLinks` to `true` there. `V` then shows a link to open in your own terminal, for example with Cmd-click in Ghostty. The terminal and tmux must support links.

If the address is `127.0.0.1` on the remote computer, forward its port first and keep this running:

```bash
ssh -N -L 127.0.0.1:4747:127.0.0.1:4747 user@host
```

### Dashboard view state

Hub saves your view, filter, and folded sections in `ui-state.json`. Folded repositories and unfolded subagents reset when the dashboard closes.

## Web app

`pi-hub web [--port N]` serves the [web app](WEB.md) at `127.0.0.1`, on port 4747 by default. Only this computer can reach it.

To use it from your phone, publish it on your tailnet with [Tailscale Serve](https://tailscale.com/kb/1312/serve):

```bash
pi-hub web                    # keep this running, for example in a tmux window
tailscale serve --bg 4747     # prints https://<machine>.<tailnet>.ts.net
tailscale serve reset         # stop sharing
```

**Keep the page private.** Hub has no login. Anyone who can open the page can read your conversations and pictures, make your agents act, see folder names, and start sessions in any folder on this computer. If you share your tailnet with other people, check that its access rules let only your devices reach this computer. Do not use Tailscale Funnel or a public tunnel.

You can also [start it from the dashboard](WEB.md#start-from-the-dashboard).

### Notifications on your phone

On an iPhone:

1. Open the `https://…ts.net` address in Safari.
2. Choose **Share → Add to Home Screen**.
3. Open Hub from the Home Screen and tap the bell.

Other browsers can subscribe from a normal tab. Notification text is encrypted, so the push service cannot read it. Delivery is not guaranteed.

To forget all devices, delete `web-push.json` in Hub's state folder.

### If the web app does not start or connect

- **Start refuses because `pi-hub-web` exists.** Run `tmux attach -t pi-hub-web` to see why the last server stopped.
- **The address dialog shows only `127.0.0.1`.** Hub looks for a Tailscale Serve address over HTTPS that points at the server from the root path, `/`.
- **The page is refused.** Hub accepts only loopback and `.ts.net` addresses.

### If a visual's link does not open

- **You see `Run pi-hub web to see it`.** The web app was not running when the agent made the visual. Start it and open the session there.
- **The link starts with `127.0.0.1` and you are on another computer.** Publish the web app with Tailscale Serve, as above, or [forward its port](#open-handoff-sites-over-ssh). The link keeps the address it was made with.
- **You see the address instead of a link in Pi.** tmux passes links on only if it knows your terminal supports them. Copy the address, or add `set -as terminal-features ',xterm*:hyperlinks'` to your tmux configuration, with your terminal's name in place of `xterm*`. Then attach again and restart the session, because Pi checks this once.

## Dashboard shortcuts

A shortcut sends one line of text to the selected session, such as a Pi command:

```json
{
  "version": 1,
  "dashboard": {
    "shortcuts": [
      { "key": "C-n", "label": "refresh name", "send": "/session-name-refresh" }
    ]
  }
}
```

- Write keys as one character, `C-x` for Ctrl, or `M-x` for Alt.
- A shortcut works when the agent is idle, with no waiting message, open question, or unsent text in Pi. It does not run shell commands and does not work on subagents.
- Shortcuts also appear in `:` and in the web app.
- **Hub does not start if a shortcut uses one of its own keys.** The error names the key. Press `?` for Hub's keys. `E`, `K`, `J`, `h`, and `l` are exceptions: your shortcut takes the key, and Hub's action stays in `:`.

## New-session worktree default

```bash
pi-hub config set worktree-default true
pi-hub config unset worktree-default
```

New-session forms then start in worktree mode. `Ctrl+T` changes it for one session.

## Session prelude

The prelude is a shell command that runs before Pi in every new, restarted, or forked session. Use it to start an SSH agent or load `direnv`. **Do not put secrets in it.**

```bash
pi-hub config set session-prelude 'eval "$(ssh-agent -s)" >/dev/null'
pi-hub config unset session-prelude
```

If the prelude fails, Pi does not start and the row reads `Pi exited with status N`. Press `Enter` on the row to see the output, or `r` to restart. The dashboard itself does not run the prelude.

## Skills configuration

The `s` picker lists skills from a folder that holds one folder per skill, such as `my-skills/prime/SKILL.md`. `Alt+E` changes that folder. If you set several in `skills.poolDirs`, saving from the picker replaces them with one.

Your selection is saved in `<project>/.pi/sessions/skills.json`. With several repos, the project is the main one.

## MCP configuration

List your MCP servers in `<state folder>/mcp.json`, or the file set in `mcp.catalogPath`:

```json
{
  "version": 1,
  "servers": {
    "filesystem": {
      "type": "stdio",
      "command": "mcp-filesystem",
      "args": ["."],
      "pool": false
    }
  }
}
```

Then press `m` to choose servers for a project. The selection is saved in `<project>/.pi/sessions/mcp.json`:

```json
{
  "version": 1,
  "enabledServers": ["filesystem"]
}
```

Servers connect one at a time after the session starts. One that fails, or does not answer within 60 seconds, is skipped, and Pi shows a notice.

To share servers between sessions, set `"pool": true` and keep this running:

```bash
pi-hub mcp-pool
```

## Theme behavior

Press `t` to choose a theme. The list has Pi's `dark` and `light` themes and the ones you installed for all projects. Themes that belong to one project are left out.

- **Sync to Pi on** (the default): Hub uses Pi's theme. Choosing one here changes it in Pi and in all running sessions.
- **Sync to Pi off**: Hub keeps its own theme and leaves Pi alone.
- **Automatic**: a light and a dark theme. On macOS, Hub follows the system setting. Elsewhere it uses the terminal's `COLORFGBG` value, or dark.

If a theme is missing or broken, Hub uses its own dark colors and keeps your setting. The web app uses the same theme.

## Plain terminals

| Variable | Effect |
| --- | --- |
| `PI_AGENT_HUB_GLYPHS=nerd` | Icons, as in the screenshots. Needs a [Nerd Font](https://www.nerdfonts.com) 3.4 or later on every device that shows the dashboard |
| `PI_AGENT_HUB_GLYPHS=ascii` | ASCII symbols and borders only |
| `NO_COLOR=1` | No colors. This also turns off the theme picker |
| `PI_AGENT_HUB_REDUCED_MOTION=1` | No short emphasis when a message is accepted |

Hub reads them when the dashboard starts:

```bash
NO_COLOR=1 PI_AGENT_HUB_GLYPHS=ascii pi-hub
```

They change only the dashboard, not your Pi sessions or the text your agents write. Without them, Hub uses plain Unicode symbols that work in any font.

## Two installed copies

Hub can be installed twice: by `npm install -g pi-agent-hub`, and by `pi install npm:pi-agent-hub`, which keeps its own copy in `~/.pi/agent/npm/`. If the older one comes first on your `PATH`, `pi-hub` opens the old version.

After each install or update, run `pi-hub doctor` and look for a `cli package` warning. To always use Pi's copy:

```bash
mkdir -p ~/.local/bin
ln -sf ~/.pi/agent/npm/node_modules/.bin/pi-hub ~/.local/bin/pi-hub
# Put ~/.local/bin before the global npm bin folder in PATH.
```

In Windows PowerShell, Pi's copy is in this folder:

```powershell
$PiBin = "$env:USERPROFILE\.pi\agent\npm\node_modules\.bin"
# Put $PiBin before the global npm prefix in your user PATH.
# Or run: & "$PiBin\pi-hub.cmd" doctor
```

Hub still needs tmux and a compatible shell there.

## Runtime state

Hub keeps its files in one state folder: `PI_AGENT_HUB_DIR` if you set it, otherwise `<PI_CODING_AGENT_DIR>/pi-agent-hub`, normally `~/.pi/agent/pi-agent-hub`.

| Path | Holds |
| --- | --- |
| `config.json` | Your settings |
| `mcp.json`, `skills/pool/` | Default places for MCP servers and skills |
| `registry.json`, `registry.json.prev` | The session list, and the copy from before the last change |
| `registry.lock` | The lock on the session list, shared with `pi-tmux-subagents` |
| `session-favorites.json`, `repo-history.json` | Favorites and recent folders |
| `ui-state.json` | View, filter, and folded sections |
| `project-colors.json` | The color of each project in the web app |
| `worktrees/<repo>/<session>-<branch>` | Git worktrees that Hub made |
| `workspaces/<session-id>` | Folders of links for sessions with several repos |
| `heartbeats/`, `interactions/` | Live status and connections of running sessions |
| `usage/*.json` | Usage data, written by another package |
| `web/`, `web-push.json` | Running web servers; notification keys and devices |
| `theme-command.json`, `return-key/`, `pool/pool.sock` | Short-lived theme, key, and MCP pool state |

In each project, `.pi/sessions/skills.json` and `.pi/sessions/mcp.json` hold your choices, and `.pi/skills` holds the attached skills.

The dashboard's tmux session is `pi-agent-hub`. Your agents' tmux sessions start with `pi-agent-hub-`.

### Check and repair

`pi-hub doctor` checks the setup. It reports the session list and its lock, sessions whose tmux session is gone, and leftover files. It does not repair or delete anything.

- **`registry.json` cannot be read.** Look at `registry.json.prev`, the copy from before the last change. Hub does not restore it for you.
- **Writes time out on the lock.** Hub takes over the lock of a process that ended. Only an older version of Hub or `pi-tmux-subagents` can leave one without an owner. Stop the sessions that still run that version, then remove `registry.lock`.

### Automatic cleanup

The dashboard and the web app clean up at start and at most once an hour. They remove only these files, and only when they are more than a day old:

- A heartbeat or connection socket whose ID is not in the session list. A heartbeat stays unless tmux answers and has no session for it. A socket stays if something still answers on it.
- An unfinished `*.tmp` write in the state folder or `heartbeats/`, unless its process still runs.

Cleanup never follows a linked `heartbeats/` or `interactions/` folder, and never touches Pi conversations, backups, `workspaces/`, `worktrees/`, `usage/`, `web/`, or anything outside the state folder. The unused `session-metadata/` and `session-summary/` folders are removed at start.

Hub also [forgets archived sessions](FEATURES.md#backlog-and-archive) after seven days.

## Your own integrations

This part is for people who write Pi extensions. Hub reads three things:

- [Session context](#generic-session-context): tickets and requests.
- [Workflow data](#workflow-heartbeat-bridge): steps, progress, and ticket runs.
- [Usage snapshots](#usage-snapshot): JSON files with limits, tokens, and cost.

Hub has no plugin loader, and it never runs or advances a workflow. Agents can show an [interactive visual](WEB.md#interactive-visuals) in the web app with Hub's `show_widget` tool, but a package cannot add its own panels.

A replacement package meets these limits:

- **Board:** the `S` board takes its columns from the step sequence that most Active sessions share. Sessions with another sequence, or none, appear in `OTHER ACTIVE`.
- **Multi-ticket runs:** use any ticket IDs of up to 80 characters, such as `#42` or `ENG-1234`. A blank or repeated ID makes Hub ignore the whole `orchestration` field; the step and `lens` still show.
- **Answering on a card:** the question package must use the `rpiv:ask-user:*` events (`prompt`, `blocked`, `answer` and `answer-result`) as rpiv-ask-user-question 2.15.0+ does. Other packages can still raise a request through the session context.
- **Fork and compact:** once a conversation holds ticket or workflow data, or a loaded package sets the marker below, the workflow package must confirm within five seconds that the fork is clear. Otherwise Hub reports an error and does not compact. See [Reset receipt](#reset-receipt). Normal Fork keeps the data and needs no reset.
- **Fork from message:** if the copied history holds ticket or workflow data, Hub asks the workflow package for a separate reset before it saves the copy, through the `pi-agent-hub:fork-reset` event. Only Rules answers it today. A reset of `worktree` data must carry the same `producer` as the note it clears.
- **Subagents:** each child needs its own tmux session. Hub removes a child's row from the session list once that tmux session is gone.

#### Reset receipt

For Fork and compact, Hub starts the fork with a token in `PI_AGENT_HUB_FORK_COMPACT`. Read it while your extension loads, because Hub removes it when the session starts. In your `session_start` handler, append three custom entries, in this order:

1. `pi-agent-hub-context` with `version: 1` and `updatedAt`, without `ticket` or `attention`.
2. `workflow-runtime` with `updatedAt`, without a ticket, position, lens, run or any other work state. `steps` can stay.
3. `workflow-runtime-reset` with `{ "version": 1, "id": "<token>", "status": "ready" }`.

Do this for every start with a token, even when there is nothing to clear. Hub checks again after compaction, so publish no ticket, request, position or run until it ends. To make Hub always wait for your receipt, set `globalThis[Symbol.for("pi-agent-hub.workflow-reset.v1")]` while your extension loads, and delete it on `session_shutdown`.

### Usage snapshot

Press `u` for account limits and usage analytics; the web app's **Usage** screen shows the same numbers from the same snapshots, through `GET /api/usage`, and stores nothing. `pi-accounts` is the first producer; Hub has no package dependency on it. A producer writes complete JSON snapshots atomically (temporary file, then rename) under `<PI_AGENT_HUB_DIR>/usage/`, or `<PI_CODING_AGENT_DIR>/pi-agent-hub/usage/` when no Hub directory is set. Hub never reads conversations, credentials, or provider quota endpoints for Usage. The producer owns indexing, backfill, prices, and quota fetching.

#### Version 1

Each file has this envelope. `accounts` and `history` are optional and validated independently. Producers can split them across files, such as `pi-accounts-limits.json` and `pi-accounts-history.json`.

```json
{
  "version": 1,
  "producer": "pi-accounts",
  "updatedAt": 1793620800000,
  "accounts": [
    {
      "id": "codex-1",
      "provider": "Codex",
      "label": "Codex 1",
      "plan": "pro",
      "checkedAt": 1793620800000,
      "fetchedAt": 1793620680000,
      "resetCredits": 2,
      "windows": [
        { "id": "5h", "label": "5h", "remainingPercent": 72, "resetAt": 1793626200000, "durationMs": 18000000 }
      ]
    }
  ],
  "history": {
    "generatedAt": 1793620800000,
    "source": "pi-sessions:/Users/example/.pi/agent/sessions",
    "timeZone": "America/Los_Angeles",
    "firstDay": "2026-08-05",
    "providers": [{ "id": "claude", "label": "Claude" }],
    "daily": [
      { "day": "2026-11-02", "provider": "claude", "model": "claude-model", "messages": 120,
        "input": 1000, "output": 2000, "cacheRead": 90000, "cacheWrite": 8000,
        "cost": 0, "estimatedCost": 41.2, "cacheSavings": 120.5 }
    ],
    "hourly": [
      { "hour": 1793620800000, "provider": "claude", "model": "claude-model", "messages": 4,
        "input": 10, "output": 20, "cacheRead": 900, "cacheWrite": 80, "cost": 0, "estimatedCost": 0.4 }
    ],
    "projects": [
      { "day": "2026-11-02", "project": "/Users/example/Code/app", "sessions": 3,
        "messages": 40, "tokens": 120000, "cost": 0, "estimatedCost": 9.1 }
    ]
  }
}
```

- The envelope requires `version: 1`, a nonblank producer, and `updatedAt`. Unknown fields are ignored. Bad envelopes are ignored; bad sections and rows do not hide valid siblings.
- Account `id`, `provider`, and `label` are required. `plan`, `checkedAt`, `fetchedAt`, `resetCredits`, and `error` are optional. Use labels such as `Codex 1`, not account emails. Window `id`, `label`, and `remainingPercent` are required; `resetAt` and `durationMs` are optional. Positive `durationMs` enables pace; zero or invalid duration omits it.
- History requires `source`, `generatedAt`, and an IANA `timeZone` accepted by `Intl.DateTimeFormat`. `source` identifies the indexed input, not the producer, so independent indexers of the same logs use the same source identity. `firstDay` and provider display labels are optional. Rollup collections can be absent. Daily/hourly rows require all fields shown except `cacheSavings`. Project rows require all fields shown.
- Every displayed string passes through `plainTerminalText`, then is trimmed and bounded: IDs and labels 80 characters; provider IDs and model names 120; plan 40; error 150; project/source 1,024. Empty required strings drop their row. Control sequences never reach the terminal.
- Numbers must be finite and nonnegative. Remaining percentages are capped at 100. Timestamps use epoch milliseconds and must fall between 2000-01-01 and now + 400 days. Days must be real `YYYY-MM-DD` dates in that range. Hourly timestamps must fall on an epoch-hour boundary. Producers should send only the last seven days of hourly rows.
- `estimatedCost` is a dollar amount or `null` for unpriced models. Optional `cacheSavings` is dollars avoided because cache reads cost less than normal input; the producer calculates it. It can also be `null`. Hub has no price table.
- Per-file caps: 32 accounts, eight windows per account, 50,000 daily rows, 10,000 hourly rows, 20,000 project rows, and 64 provider labels. Excess input rows are dropped. Keep each producer file at or below 16 MiB.

#### Reading and merging

Hub reads at most 16 `.json` files in filename order, skips dot-prefixed names and files larger than 32 MiB, and parses a file again only when its modification time or size changes. Missing directories are normal. Usage stays in memory; it never enters `registry.json`, heartbeats, or `ui-state.json`.

Accounts deduplicate by producer + account ID, keeping the newest `fetchedAt`, then `checkedAt`. Their display order stays stable. History deduplicates by `source`, keeping the newest `generatedAt`; it never double-counts two snapshots of the same logs. Distinct sources combine only when their time zones match the newest history section. Other time zones are hidden with a note. Provider labels merge first-wins.

#### Calculations and freshness

- Tokens = input + output + cache read + cache write. Cache hit = cache read / (input + cache read + cache write).
- Estimated cost uses `estimatedCost` when priced, otherwise the recorded `cost`. Recorded cost is summed separately. Unpriced models still contribute tokens and are marked in Cost tables. Estimates are not a bill.
- `24h` uses hourly rows for the current hour and preceding 23 hours. `7d`, `30d`, and `90d` include today in the producer's time zone. All uses weekly chart buckets. Prior-period change compares the preceding equal interval; it is absent without a positive prior total. Projects use daily data and are unavailable at `24h`.
- A quota reading is stale when `fetchedAt` is missing or older than 15 minutes. An account error also makes retained windows stale. `checkedAt` does not refresh cached readings. Expired windows show `?????` until the producer publishes a new reading. Errors remain visible in Limits even with cached windows.
- Pace compares elapsed fraction `e = 1 - (resetAt - now) / durationMs` with used fraction `u = 1 - remainingPercent / 100`. More than five percentage points ahead warns about fast use and projects exhaustion when it falls before reset; five points under means room to spare. The bar's `┃` (`|` in ASCII) marks expected remaining capacity at even pace. Local reset times are display-only; the producer time zone defines history days.

### Generic session context

A Pi extension can append a custom entry with `customType: "pi-agent-hub-context"`. Each entry is a complete snapshot. Version 1 requires `version: 1` and a finite `updatedAt` timestamp. Ticket and attention are optional:

```json
{
  "type": "custom",
  "customType": "pi-agent-hub-context",
  "data": {
    "version": 1,
    "updatedAt": 1765060000000,
    "ticket": {
      "id": "auth-001",
      "subtitle": "Validate email before account creation"
    },
    "attention": {
      "kind": "question",
      "text": "Which sign-in provider should we use?",
      "requestId": "auth-001-provider-choice"
    }
  }
}
```

Ticket IDs allow up to 80 characters, subtitles 64, and descriptions 240. Attention requires `kind` of `ready`, `question`, or `blocked` and nonblank `text` of up to 150 characters. An optional `title` of up to 80 characters names the request on one line: fleet rows show it in place of the text, and the selected card still shows the text. A malformed `title` is dropped without hiding the request. A handoff can add an optional `recommendation` of up to 150 characters, an optional `reply` of up to 150 characters in the user's own words that Reply can start with (ignored on a `question`), and an optional `artifact`: a file path or URL of up to 1,024 characters. Hub keeps the artifact's internal whitespace and drops it if it contains control characters. A malformed optional field is omitted without hiding the request. Hub displays and copies the artifact text but never reads the file. Publish a fresh snapshot without `attention` to clear a request.

The optional producer-neutral `worktree` field is independently validated. It contains `version: 1`, a stable `recordId`, a producer/owner string, monotonic `revision`, `updatedAt`, and one to 16 repository items. Each item supplies `sourcePath`, `worktreePath`, `branch`, `role` (`primary` or `additional`), and state (`active`, `awaiting-merge`, `cleanup-pending`, `check-needed`, or `cleaned`). Terminal items can add `outcome` (`merged` or `discarded`) and `verifiedAt`; a bounded `issue` explains incomplete verification. A tombstone uses the same identity and revision with `cleared: true` and no repository list. Malformed worktree data is omitted without hiding valid ticket or attention data.

Hub retains only this normalized lifecycle snapshot, not the full generic context. It accepts newer revisions only from the matching Pi conversation and rejects the outgoing identity during restart-new. Hub-owned worktree mappings remain authoritative: producer metadata cannot claim ownership or enable Finish/Discard.

The optional `progress` object requires a nonblank `goal` (the session's intended outcome, up to 80 characters) and a finite `updatedAt`. Hub ignores `done` and `next`. Invalid progress does not hide a ticket or request.

The optional `remaining` list says what is left to do after the work. It holds one to 16 items, each with a `label` of up to 16 characters, such as `Merge`, and an optional `detail` of up to 80. Rows show the labels, counted once one repeats; the card adds the details. Hub gives labels no meaning. A malformed list hides only itself. Publish a snapshot without it to clear it.

Attention can include an optional nonblank `requestId` of at most 64 characters. The producer owns this identity: attention remains visible without it, but only an unseen session/request ID pair is eligible for transient delivery. Unknown fields are ignored. Hub copies the latest valid snapshot into its heartbeat. It does not read producer files or persist context in `registry.json`.

Pi's native session name is the canonical title and is sent separately as `heartbeat.piSessionName`; Hub caches each nonblank heartbeat name. See [Session names](FEATURES.md#session-names) for initial names and ticket ownership. `R` renames an unlinked live session without submitting its editor contents. `N` reads the saved Pi name from `session_info`; it does not generate a new name.

If generic context and workflow runtime contain different ticket ids, Hub keeps the workflow ticket id and suppresses context subtitle/description. Attention stays independent and appears only on waiting/idle rows, except a running subagent's question.

### Workflow heartbeat bridge

Hub's extension can also display workflow state from a compatible producer, such as Rules' `workflow-runtime` extension. On every heartbeat tick it reads the Pi session branch via `sessionManager.getBranch()` and takes the latest custom entry of this shape:

```json
{
  "type": "custom",
  "customType": "workflow-runtime",
  "data": {
    "activeStep": "execute",
    "ticketId": "workflow-board-001",
    "updatedAt": 1765060000000,
    "activeMode": {
      "id": "focus",
      "short": "FOC",
      "label": "Focus",
      "detail": "turn 4"
    },
    "activity": {
      "id": "implementation-review",
      "label": "Reviewing implementation",
      "pass": 2
    },
    "lens": {
      "doing": "Validate the dashboard",
      "stages": [
        { "label": "Parser", "state": "done", "progress": { "completed": 4, "total": 4 } },
        { "label": "Bridge context", "state": "active", "progress": { "completed": 4, "total": 7 } },
        { "label": "accept", "state": "pending", "progress": { "completed": 0, "total": 3 }, "gate": true }
      ],
      "progress": { "completed": 8, "total": 11, "unit": "tasks" },
      "list": {
        "label": "TASKS",
        "items": [{ "state": "done", "text": "Parse the lens" }, { "state": "active", "text": "Validate the dashboard" }],
        "before": 3,
        "after": 2,
        "progress": { "completed": 4, "total": 7 }
      }
    },
    "steps": [
      { "id": "plan-md", "short": "PL", "label": "Plan" },
      { "id": "execute", "short": "EX", "label": "Execute" },
      { "id": "review", "short": "RV", "label": "Review" },
      { "id": "reflect", "short": "RF", "label": "Reflect" },
      { "id": "commit", "short": "CM", "label": "Commit" }
    ]
  }
}
```

The producer owns step order, ids, short codes, and optional labels. `activeStep`, finite `updatedAt`, and a nonempty `steps` array are required; each step needs a unique nonblank `id` and nonblank `short`, while `label` and `ticketId` are optional. `updatedAt` is the producer's state-change timestamp, so it can advance during one workflow step, such as when a focus turn completes, independently of heartbeat cadence. Missing or malformed base workflow metadata silently removes the rail and canonical lane placement without affecting process state; an Active session still appears in `OTHER ACTIVE`. A producer must publish `steps` and `updatedAt` for workflow lanes. Hub has no built-in step list.

`activity` and `lens` are independent optional producer projections. A valid activity (`id`, `label`, optional positive `pass`) names the work on a board card that has no stages, live call or `doing` to show. Hub does not read a producer's `plan` field: position inside a step comes from the lens. Counts are nonnegative integers up to 10,000 with `completed` at most `total`. Malformed optional projections are omitted without hiding a valid base rail.

`lens` fills the selected fleet card and the roster status line; Hub draws it under any step id. Every field is optional and validates on its own, so one malformed field is dropped without hiding the rest or the rail:

- `doing`: one line, up to 160 characters. The card shows it as `DOING`. The roster gives requests, faults, stale status and the stepper priority over it.
- `stages`: 1–32 `{ label, state, progress?, gate? }`, the nodes of the current step. The label is up to 24 characters; the state is `done`, `active` or `pending`; `progress` is the node's own `{ completed, total }`; `gate: true` marks a check that ends the step. A malformed `progress` or `gate` is dropped without hiding its node. For a session with a workflow position Hub draws them as the stepper: one line labelled with the active step's `label` in capitals (else its `short`), on the card and as the roster status line. A done node is `✓`, the active one `◉`, a pending one `·`; a gate is `◆`, `◈` or `◇`. Narrow widths shorten it, labels first and the active node's count last; [Structure](STRUCTURE.md) has the order. A lens-only session has no step to name, so its stages follow the count on `WHERE`.
- `progress`: `{ completed, total, unit? }`, unit up to 16 characters. `WHERE` shows its meter and count. The roster line shows them at its right edge unless that line is the stepper, which carries its own counts. A board card shows them at the right of its line.
- `pass`: an integer of 2 or more, shown as `pass N` after the stepper's active node, or on `WHERE` for a lens-only session.
- `summary`: one line, up to 80 characters, shown after the count on `WHERE`, such as `2 running · 1 parked`. It is the first part dropped on narrow widths. A session that shows a stepper shows no summary.
- `run`: `{ label, nodes }`, an orchestrator's tickets as a stepper. The label is up to 16 characters; 1–32 nodes, each `{ label, state, gate? }` with a label up to 24 characters and state `done`, `active`, `pending` or `attention`; `gate: true` marks the pull request, which may only be the last node. Any malformed node, or a second or earlier gate, drops the whole `run` and nothing else. Hub draws it only for a session without a positioned stepper: under its own label, `✓` done, `◉` active, `·` pending, `!` attention in bold text, a gate `◆`, `◈` or `◇`. A list row never draws it: a session with ticket ids shows its committed count in words. The terminal's selected card shows the run summary for a session with ticket ids, else every node with its label, wrapped, after `WHERE`. The web board wraps server-fitted nodes. With a `run`, `WHERE` keeps the count and its unit and shows no stages, `summary` or `pass`. An older Hub ignores `run`, and a Hub extension older than the dashboard drops it when it re-validates the lens for its heartbeat, so that session shows its `summary` until it reloads. Rules publishes one for an epic orchestrator.
- `list`: `{ label, head?, items, before, after, progress? }`. The label is at most 6 display cells; `head` and each item `text` are up to 120 characters; 1–12 items, each with state `done`, `active`, `pending`, `attention` or `skipped`; `before`/`after` count items left out. The card shows it under its label with `✓ ◉ · ! –` marks. With `progress` (the count of the whole list) the head is a meter and `completed/total`, then `head` in muted text: one cell per item when the items are the whole list, else the eight-cell meter.

The web app draws the same stepper, fitted by the server: a list row leads with it under the step's name and leaves the step out of its title, and the summary shows the fitted nodes above DOING, wrapping between nodes; a lens without a workflow position keeps its stages on the summary's WHERE, and a lens `run` takes the stepper's place in the summary, with every node. The summary folds `LOG` behind a key.

The producer chooses the node and list wording; Hub draws any label the same way. Rules, for example, publishes Execute's plan phases as nodes and the active phase's tasks as `TASKS`; Plan's plan facts and questions as `DRAFT`, with the critic pass as the stepper's `pass`; Review's findings as `FOUND` and Reflect's candidates as `CANDS` (both reported by the agent); and a completed Commit keeps its closeout list:

```json
"lens": {
  "doing": "Commit complete",
  "stages": [{ "label": "archive", "state": "done" }, { "label": "record", "state": "done" }],
  "list": {
    "label": "CLOSE",
    "head": "2 commits",
    "items": [
      { "state": "done", "text": "Plan archived" },
      { "state": "done", "text": "pi-agent-hub 3f9c2e1 Add step lens contract" },
      { "state": "done", "text": "rules a1b2c3d Publish the workflow lens" }
    ],
    "before": 0,
    "after": 0
  }
}
```

Unlike the mode, the lens is work state: `registry.json` keeps it with the base workflow, so a stale or stopped session keeps its card. A workflow without a lens still shows its position in `WHERE`.

An entry without `activeStep` but with a valid `lens` is a lens-only snapshot, such as an orchestrator's run: Hub carries it as the heartbeat's and the session's top-level `lens`, beside an absent workflow, and keeps it in `registry.json` the same way. The card shows its DOING, a `WHERE` line without a rail (stages, a count naming its `unit`, such as `2/6 committed`, then the summary), and its list, when supplied. Hub invents no step position: the session has no rail, no workflow lane, and stays in `OTHER ACTIVE` on the board. Rules publishes this shape from `set_orchestration`.

An entry can also carry `orchestration: { goal?, tickets: [{ id, … }] }`, with or without `activeStep`. The optional goal describes the whole run (up to 120 characters). An invalid goal is ignored. Hub reads the ticket ids: 1–24 unique ids of any form, such as `web-002` or `#42`, each at most 80 characters, shown as written and compared without case; any malformed or repeated id drops the whole field without touching the workflow or lens. The heartbeat carries `orchestration: { ticketIds, goal? }`, and `registry.json` keeps it like the lens until a fresh heartbeat omits it. A session with ticket ids reads `ORCH` on its status line, else gets the `⊛` title badge; a direct subagent child whose workflow `ticketId` is one of them shows `⊛ <ticket-id>` in place of its agent name.

The web preview shows the session goal, ticket subtitle or description, or orchestrator’s run goal. A run shows the ticket count instead of the last linked ticket ID. Without a run goal, the goal stays blank.

In the split Inbox, a **Ready** handoff leads with the result. If there’s a goal or ticket description, it appears in **Details**. When available, **Run /skill** sends the next workflow step immediately. In an interactive session, **Use as reply** copies the agent's suggested reply into the reply box without sending it.

See [Preview](WEB.md#preview) for what the web preview shows of it. For runs with ticket data, one list shows the tickets, their stages and the committed count. The active worker count comes from live subagents, not ticket states.

The lens `run` may also carry `tickets` (1–32 entries of `{ id, state, since, title?, step?, blocker?, commit? }`, with `state` one of `queued`, `running`, `gated`, `parked`, `committed`, `since` a millisecond time, and `step` a step short of at most 16 characters) and `pr: { label, state? }` with `state` one of `open`, `checks-failed`, `merged`. When a lens-only entry also carries `steps`, Hub keeps their shorts as the run's `stepOrder`: it orders STEPS and the gauge by it, sorts steps outside it last, and treats a runner as ahead only when both steps are in it. Hub keeps no list of step names of its own. Any malformed ticket drops `tickets` but keeps the nodes. With them, the badge and row count committed tickets, and the card and ticket map show each ticket's step, time and blocker; without them Hub reads the same facts from the nodes and the ticket ids, with no times. A direct runner child whose workflow reports a later step than the ticket's overrides the step, and a runner in error marks its ticket failed.

Optional `currentStepComplete: true` marks the current workflow position complete. Earlier positions also show checks; later ones stay pending. These markers show position, not proof that each step ran. Completion does not change runtime status or move the session to another lane.

`activeMode` is an optional producer-owned display modifier. It requires nonblank bounded `id` and `short`; `label` and `detail` are optional and bounded. A mode needs a workflow position: Hub ignores it on an entry without a valid `activeStep`. A malformed mode does not discard a valid workflow. Hub does not interpret Rules' private focus execution state. The mode is runtime-only: the controller exposes it only from a fresh, non-shutdown heartbeat with confirmed tmux presence and never writes it to `registry.json`. Stale, missing, shutdown, or stopped sessions retain the base workflow snapshot but lose the transient mode decoration.

Hub's own extension adds `activity` to the heartbeat: the tool call in progress (`current`) and up to six finished ones (`recent`), each `{ tool, detail?, script?, at }`. `script: true` marks a shell command whose whole text cannot be read at a glance. `eventAt` is when something last happened in the session: a tool call started or ended, a message was recorded or its text was written. It is never the heartbeat's own time. The card shows the live call as `NOW`; the finished ones appear as `LOG` under `i` Details. `tool` is the tool's name (up to 40 characters) and `detail` one short argument (up to 100): a path relative to the session directory for `read`/`edit`/`write`, the first line of a `bash` command without a leading `cd <dir> &&`, otherwise the first short text argument. `ask_user_question` and `hand_off` are not logged: they already appear as the session's request. Tool output, results and message text are never included. Terminal escapes are stripped. A tool start or end schedules one heartbeat 750 ms later. Activity is runtime-only: shown from a fresh heartbeat with confirmed tmux presence, never written to `registry.json`.

Compaction is separate from mode, workflow and attention. `activity.compaction` is `{ phase, at, before?, after?, error? }`: `phase` is `running`, `done`, `cancelled` or `failed`, `at` the time that phase began, the sizes are tokens, and `error` is at most 240 characters. `after` is Pi's estimate and known only for a compaction Hub started. The last result stays until the next compaction, a move to another branch or the end of the Pi process. A helper's heartbeat belongs to its producer, so Hub's extension in the helper keeps a running compaction in its own file, `heartbeats/<session-id>.compaction.json`, only while it runs; it changes no state. Like the rest of `activity` it shows only from a fresh heartbeat and never enters `registry.json`. `contextUsage` is `{ tokens?, window, afterCompaction? }`: from a compaction until the next response `afterCompaction` is `true` and `tokens` is that estimate, or absent when nobody knows it, never the size before. `extension` is a number that Hub raises when sessions must reload Pi to report something new; a live parent with a lower one, or none, says in Details that it runs an older Hub. The heartbeat's `operation` belongs only to **Fork and compact** (`kind: "fork-compact"`).

The snapshot drives the per-session rail and canonical lanes in the read-only `S` workflow board. Modes change the active step's display only; pipeline identity and lane placement continue to use the ordered base step ids. When visible Active parents report different ordered-id pipelines, Hub deterministically selects the most prevalent pipeline, treats label/short-only versions as compatible, and uses the newest compatible vocabulary. Incompatible and workflowless Active parent trees render once in synthetic `OTHER ACTIVE`; Backlog/Archived stay off the board. Heartbeats fire when an agent run starts and when it settles, after any retries, and every 15 seconds. Final context is immediate; other producer changes still have the periodic fallback.
