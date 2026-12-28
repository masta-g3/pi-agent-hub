# pi-agent-hub Configuration

This page covers optional integrations (Rules, tmux subagents, inline questions, and account quotas), runtime state, global config, themes, skills, and MCP. For dashboard usage, see [Features](FEATURES.md).

## Optional integrations

Hub manages sessions without any of these packages. Install the ones whose features you want. The [README](../README.md#integrations) lists the role of each package and what can replace it.

### Rules workflow

[Rules](https://github.com/masta-g3/rules) supplies workflow skills and the `workflow-runtime` Pi extension. It reports linked tickets, explicit requests, workflow position, and plan progress. Hub displays those facts on session cards and the `S` board. Rules owns workflow execution; Hub does not advance steps.

Rules currently deploys through a repository sync script, not a Hub plugin installer. Before running it, review its [setup instructions](https://github.com/masta-g3/rules#setup) and back up your agent configuration. The script installs shared skills in `~/.agents/skills`; copies global instructions, prompts, and agents into Claude, Cursor, Codex, and Pi directories, and extensions into Pi; prunes the assets it installed earlier; and updates Pi settings. It targets `~/.pi/agent`, not a custom `PI_CODING_AGENT_DIR`.

The sync script requires Bash 4.3+, `rsync`, `jq`, and [uv](https://docs.astral.sh/uv/). The workflow's backlog helpers also use uv. On macOS, the bundled Bash 3.2 is too old; use a newer Bash on `PATH`.

```bash
git clone https://github.com/masta-g3/rules.git
cd rules
bash ./sync-prompts.sh
```

Start a new Pi session, or run `/reload` in an existing one. In a Hub-managed session, try `/skill:plan-md` with a task. Once the workflow starts, return with `Ctrl+Q` and press `S` to see its lane. For tracked work, initialize the project with `/skill:project-init`, then use the ticket workflow described in Rules.

Rules reads tickets and plans from project files. The main agent names sessions and raises requests explicitly, without a separate model call. A waiting session alone is not a request.

### Tmux subagents

[pi-tmux-subagents](https://github.com/masta-g3/pi-tmux-subagents) runs child Pi agents in tmux and adds them to Hub's session list under their parent.

```bash
pi install npm:pi-tmux-subagents
```

Reload or restart the parent Pi session after installation. When a managed parent launches a child, expand its Hub row with `→`. Children keep their own status and task text. Hub also reads the agent definition (`agentType`), the usage totals (`lifetimeUsage`, else `usage`) and the result path from a child's heartbeat. It shows the totals as they are and never stores them. When you open or select a child that ended, or whose live conversation cannot be read, Hub reads that child's own result file, up to 64 KB, and keeps no copy. Running children keep their loaded code until relaunched.

Rules' sync also adds this package to Pi settings. You do not need a second installation for the same setup.

### Inline questions

Read-only Conversation needs no extra question package. Answering questionnaires on a card with `Tab` requires stock `@juicesharp/rpiv-ask-user-question` 2.15.0+:

```bash
pi install npm:@juicesharp/rpiv-ask-user-question
```

Reload or restart the managed Pi session after installation. Hub uses the package's official answer events. Rules' attention metadata alone does not enable answering.

Hub shows option labels and descriptions, plus the selected option's preview when the exact pending tool call is available on the live branch. Otherwise **preview in Pi** marks that option; it remains answerable. Older package versions show an update notice. Prompts that cannot accept external answers show **This prompt can only be answered in Pi** and **Open in Pi**.

See [Answer from a card](FEATURES.md#answer-from-a-card) for controls. Conversation remains read-only.

Managed parent sessions always receive a dashboard agent note asking them to use `ask_user_question` and `hand_off` when available, with context, a recommendation, and handoff evidence; it has no off switch and does not apply to subagents or unmanaged Pi.

### Account quotas and usage

[pi-accounts](https://github.com/masta-g3/pi-accounts) shows Codex and Claude quota in Pi's footer and switches accounts with `/accounts`. With Hub installed, it also publishes the quota bars in Hub's header and the data for the `u` Usage view.

```bash
pi install git:github.com/masta-g3/pi-accounts
```

Install from git. The npm package named `pi-accounts` is a different project. Run `/reload` in open Pi sessions, or start a new one. pi-accounts writes snapshots only if Hub's state directory already exists. See [Usage snapshot](#usage-snapshot) for the file format and what Hub reads.

### Your own integrations

Use Pi extensions to publish the [session context](#generic-session-context) and [workflow metadata](#workflow-heartbeat-bridge) below. Hub reads these entries through its heartbeat extension. Producers can also publish [usage snapshots](#usage-snapshot) as JSON files. There is no separate Hub plugin loader or custom-widget API.

For keyboard actions, configure [dashboard shortcuts](#dashboard-shortcuts) that send a one-line Pi command. Skills and MCP remain project-scoped capabilities, not dashboard plugins.

A replacement package meets these limits:

- **Board:** the `S` board takes its columns from the step sequence that most Active sessions share. Sessions with another sequence, or none, appear in `OTHER ACTIVE`.
- **Multi-ticket runs:** ticket IDs must look like `web-002`: a name, a hyphen and three digits. One other ID, such as `#42`, makes Hub ignore the whole `orchestration` field; the step and `lens` still show. A single linked ticket can use any ID of up to 80 characters.
- **Answering on a card:** the question package must use the `rpiv:ask-user:*` events (`prompt`, `blocked`, `answer` and `answer-result`) as rpiv-ask-user-question 2.15.0+ does. Other packages can still raise a request through the session context.
- **Fork and compact:** once a conversation holds ticket or workflow data, or a loaded package sets the marker below, the workflow package must confirm within five seconds that the fork is clear. Otherwise Hub reports an error and does not compact. See [Reset receipt](#reset-receipt). Normal Fork keeps the data and needs no reset.
- **Fork from message:** if the copied history holds ticket or workflow data, Hub asks the workflow package for a separate reset before it saves the copy, through the `pi-agent-hub:fork-reset` event. Only Rules answers it today, and Hub accepts a reset of `worktree` data only from Rules.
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
- Every displayed string passes through `plainTerminalText`, then is trimmed and bounded: IDs and labels 80 characters; provider/model identities 120; plan 40; error 150; project/source 1,024. Empty required strings drop their row. Control sequences never reach the terminal.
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

## Runtime state

- Global state: `PI_AGENT_HUB_DIR` or `<PI_CODING_AGENT_DIR>/pi-agent-hub` or `~/.pi/agent/pi-agent-hub`
- Config: `config.json` (`skills.poolDirs`, `mcp.catalogPath`, optional managed-session `session.prelude`, `session.worktreeDefault`, dashboard theme sync/override, shortcuts, attention bell and notifications, follow view default, and web app autostart)
- Registry: `registry.json`, its lock directory `registry.lock` (shared with `pi-tmux-subagents`), and `registry.json.prev`, the copy Hub keeps before each change. If `registry.json` cannot be read, the error names both files; Hub does not restore the copy for you. The lock names its holder, and the next write takes it over once that process is dead. Only an older build of either package can leave a lock with no owner: if writes time out on one, stop the sessions still running that build, then remove `registry.lock`. `pi-hub doctor` shows the holder. A crash can leave a small `registry.lock.<pid>.…` entry beside it, which blocks nothing.
- Heartbeats: `heartbeats/<session-id>.json`
- Optional usage input: `usage/*.json` (producer-owned; read-only and transient in Hub)
- Latest one-time managed-session theme request: `theme-command.json`
- Multi-repo workspaces: `workspaces/<session-id>`
- Hub-owned Git worktrees: `worktrees/<repo-name>/<first-12-session-id-chars>-<branch-slug>`
- Recent repo history: `repo-history.json`
- Dashboard view preferences: `ui-state.json`
- Running web app servers: `web/<pid>.json`
- Interaction bridge sockets: `interactions/<session-id>.sock`
- Web app push keys and device subscriptions: `web-push.json`
- Named new-session directory favorites: `session-favorites.json`
- Dashboard tmux session: `pi-agent-hub`
- Managed Pi tmux sessions: `pi-agent-hub-<first-12-session-id-chars>`
- Materialized project skills: `<project>/.pi/skills`
- Project skill state: `<project>/.pi/sessions/skills.json`
- Project MCP state: `<project>/.pi/sessions/mcp.json`
- MCP catalog: `<global-state>/mcp.json` by default, configurable in `config.json`
- MCP pool socket: `<global-state>/pool/pool.sock`
- Temporary tmux return binding state: `return-key/active.json` and `return-key/previous.tmux`

A dashboard process (the TUI or `pi-hub web`) cleans the state directory once at start and then at most once an hour. It removes a heartbeat or interaction socket only when it is older than a day and no registry row has its ID. It keeps a heartbeat unless tmux answers and lists no session for it under Hub's or `pi-tmux-subagents`' name (a tmux server that is not running counts as cannot check), and a socket that answers or does not refuse at once. It also removes interrupted `*.tmp` writes older than a day from the state directory and `heartbeats/`, unless the process ID in the file name is still running. It never follows a symlinked `heartbeats/` or `interactions/` directory. It never touches registry backups, `backups/`, `cleanup-backups/`, `workspaces/`, `worktrees/`, `usage/`, `web/`, Pi conversations, or anything outside the state directory. The retired `session-metadata/` and `session-summary/` directories are removed at start. `pi-hub doctor` repairs, unlocks and removes nothing (it only creates the state directory if missing): it prints `registry` (row count, or the read error with a non-zero exit), `lock` (age and whether its owner is alive), `tmux missing` (rows with no tmux session) and `orphans` (what a cleanup would remove now).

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

An entry can also carry `orchestration: { goal?, tickets: [{ id, … }] }`, with or without `activeStep`. The optional goal describes the whole run (up to 120 characters). An invalid goal is ignored. Hub reads the ticket ids: 1–24 unique ids like `web-002`, each at most 80 characters, compared in lowercase; any malformed or repeated id drops the whole field without touching the workflow or lens. The heartbeat carries `orchestration: { ticketIds, goal? }`, and `registry.json` keeps it like the lens until a fresh heartbeat omits it. A session with ticket ids reads `ORCH` on its status line, else gets the `⊛` title badge; a direct subagent child whose workflow `ticketId` is one of them shows `⊛ <ticket-id>` in place of its agent name.

The web preview shows the session goal, ticket subtitle or description, or orchestrator’s run goal. A run shows the ticket count instead of the last linked ticket ID. Without a run goal, the goal stays blank.

In the split Inbox, a **Ready** handoff leads with the result. If there’s a goal or ticket description, it appears in **Details**. When available, **Run /skill** sends the next workflow step immediately. In an interactive session, **Use as reply** copies the agent's suggested reply into the reply box without sending it.

See [Preview](WEB.md#preview) for what the web preview shows of it. For runs with ticket data, one list shows the tickets, their stages and the committed count. The active worker count comes from live subagents, not ticket states.

The lens `run` may also carry `tickets` (1–32 entries of `{ id, state, since, title?, step?, blocker?, commit? }`, with `state` one of `queued`, `running`, `gated`, `parked`, `committed`, `since` a millisecond time, and `step` a step short of at most 16 characters) and `pr: { label, state? }` with `state` one of `open`, `checks-failed`, `merged`. When a lens-only entry also carries `steps`, Hub keeps their shorts as the run's `stepOrder`: it orders STEPS and the gauge by it, sorts steps outside it last, and treats a runner as ahead only when both steps are in it. Hub keeps no list of step names of its own. Any malformed ticket drops `tickets` but keeps the nodes. With them, the badge and row count committed tickets, and the card and ticket map show each ticket's step, time and blocker; without them Hub reads the same facts from the nodes and the ticket ids, with no times. A direct runner child whose workflow reports a later step than the ticket's overrides the step, and a runner in error marks its ticket failed.

Optional `currentStepComplete: true` marks the current workflow position complete. Earlier positions also show checks; later ones stay pending. These markers show position, not proof that each step ran. Completion does not change runtime status or move the session to another lane.

`activeMode` is an optional producer-owned display modifier. It requires nonblank bounded `id` and `short`; `label` and `detail` are optional and bounded. A mode needs a workflow position: Hub ignores it on an entry without a valid `activeStep`. A malformed mode does not discard a valid workflow. Hub does not interpret Rules' private focus execution state. The mode is runtime-only: the controller exposes it only from a fresh, non-shutdown heartbeat with confirmed tmux presence and never writes it to `registry.json`. Stale, missing, shutdown, or stopped sessions retain the base workflow snapshot but lose the transient mode decoration.

Hub's own extension adds `activity` to the heartbeat: the tool call in progress (`current`) and up to six finished ones (`recent`), each `{ tool, detail?, script?, at }`. `script: true` marks a shell command whose whole text cannot be read at a glance. `eventAt` is when something last happened in the session: a tool call started or ended, a message was recorded or its text was written. It is never the heartbeat's own time. The card shows the live call as `NOW`; the finished ones appear as `LOG` under `i` Details. `tool` is the tool's name (up to 40 characters) and `detail` one short argument (up to 100): a path relative to the session directory for `read`/`edit`/`write`, the first line of a `bash` command without a leading `cd <dir> &&`, otherwise the first short text argument. `ask_user_question` and `hand_off` are not logged: they already appear as the session's request. Tool output, results and message text are never included. Terminal escapes are stripped. A tool start or end schedules one heartbeat 750 ms later. Activity is runtime-only: shown from a fresh heartbeat with confirmed tmux presence, never written to `registry.json`.

Compaction is separate from mode, workflow and attention. `activity.compaction` is `{ phase, at, before?, after?, error? }`: `phase` is `running`, `done`, `cancelled` or `failed`, `at` the time that phase began, the sizes are tokens, and `error` is at most 240 characters. `after` is Pi's estimate and known only for a compaction Hub started. The last result stays until the next compaction, a move to another branch or the end of the Pi process. A helper's heartbeat belongs to its producer, so Hub's extension in the helper keeps a running compaction in its own file, `heartbeats/<session-id>.compaction.json`, only while it runs; it changes no state. Like the rest of `activity` it shows only from a fresh heartbeat and never enters `registry.json`. `contextUsage` is `{ tokens?, window, afterCompaction? }`: from a compaction until the next response `afterCompaction` is `true` and `tokens` is that estimate, or absent when nobody knows it, never the size before. `extension` is a number that Hub raises when sessions must reload Pi to report something new; a live parent with a lower one, or none, says in Details that it runs an older Hub. The heartbeat's `operation` belongs only to **Fork and compact** (`kind: "fork-compact"`).

The snapshot drives the per-session rail and canonical lanes in the read-only `S` workflow board. Modes change the active step's display only; pipeline identity and lane placement continue to use the ordered base step ids. When visible Active parents report different ordered-id pipelines, Hub deterministically selects the most prevalent pipeline, treats label/short-only versions as compatible, and uses the newest compatible vocabulary. Incompatible and workflowless Active parent trees render once in synthetic `OTHER ACTIVE`; Backlog/Archived stay off the board. Heartbeats fire when an agent run starts and when it settles, after any retries, and every 15 seconds. Final context is immediate; other producer changes still have the periodic fallback.

## Global config

Optional global config lives at `config.json` under the global state directory:

```json
{
  "version": 1,
  "skills": {
    "poolDirs": [
      "~/.pi/agent/skills",
      "~/.pi/agent/pi-agent-hub/skills/pool"
    ]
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
    "stallMinutes": { "EX": 45 },
    "shortcuts": [
      {
        "key": "C-n",
        "label": "refresh name",
        "send": "/session-name-refresh"
      }
    ]
  }
}
```

Use the CLI for common config changes:

```bash
pi-hub config get
pi-hub config set session-prelude '<shell snippet>'
pi-hub config unset session-prelude
pi-hub config set worktree-default true
pi-hub config unset worktree-default
```

### Attention bell

`dashboard.attentionBell` enables a best-effort BEL when a fresh request is delivered externally. It defaults to `false`. Use the unbound **Attention bell: On/Off** action in the `:` palette to persist the setting. BEL remains silent when any attached client is already showing Hub or a request in the fresh batch. Text delivery to other eligible clients still proceeds.

### Slow-ticket limits

`dashboard.stallMinutes` sets how many minutes an orchestrated ticket may stay in one step before the card, board and ticket map mark it slow, by step short. Defaults are `PL` 30, `EX` 45, `RV` 45, `RF` 30 and `CM` 15, set from one observed hour of real runs; a key can be any step short of 1–16 characters that a producer sends (a key no producer sends never matches), and each value must be a whole number above 0, or the config fails to load with an error naming the field. The dashboard and `pi-hub web` read it at start.

### Follow view default

`dashboard.followDefault` opens follow view (`o`) when the dashboard starts and reopens it after the followed session is archived, stopped, or deleted. It defaults to `false`. Use the unbound **Follow view by default: On/Off** action in the `:` palette to persist the setting; the change applies to the running dashboard at once. Pressing `o` to leave follow view keeps it closed until you press `o` again.

### Open handoff sites over SSH

By default, `V` opens a website on the computer running Hub. For a remote dashboard, set `dashboard.siteLinks` to `true` in that computer's Hub config and restart the dashboard. Press `V`, then follow the link in your terminal (Cmd-click in Ghostty on macOS). The terminal and tmux client must support hyperlinks. The URL also appears as text.

A loopback address points to the computer running the browser. For a service on the SSH host, forward its port from your laptop. For example, run `ssh -N -L 127.0.0.1:4747:127.0.0.1:4747 user@host` in a separate terminal and keep it running while you visit `http://127.0.0.1:4747/`. Public sites need no forwarding.

### Desktop notifications

`dashboard.attentionNotify` raises a desktop notification on each attached tmux client that receives a fresh-request message; requests that arrive together share one notification. It defaults to `false`. Hub writes an OSC 9 escape sequence straight to that client's terminal, so it works while the dashboard pane is hidden and needs no tmux passthrough setting. Ghostty, iTerm2, WezTerm and kitty show it; other terminals ignore it. Some terminals or OS settings hide it while the terminal window is in front. The rules that suppress the text message also suppress the notification, so a client already showing Hub, the requesting session or its pin gets none. Restart the dashboard after changing the setting.

### Web app

`pi-hub web [--port N]` serves the [web app](WEB.md) on `127.0.0.1` only (default port 4747). Hub has no login of its own: publish the page to your own devices with [Tailscale Serve](https://tailscale.com/kb/1312/serve), which adds HTTPS and limits access to your tailnet.

```bash
pi-hub web                    # keep this running, for example in a tmux window
tailscale serve --bg 4747     # prints https://<machine>.<tailnet>.ts.net
tailscale serve reset         # stop sharing
```

Anyone who can open the page can read your conversations, with the pictures you sent in them, and can make your agents act, change their model, resume them, archive or backlog them, see the folder names on this computer, and start new sessions in any of its folders, also in new worktrees, so do not publish it with Tailscale Funnel or a public tunnel. The server refuses requests whose `Host` is not a loopback name or a `.ts.net` name, and writes that do not come from the page's own origin.

To get notifications on an iPhone, open the `https://…ts.net` address in Safari, choose **Share → Add to Home Screen**, open Hub from the Home Screen, then tap the bell and choose **All requests** or **Questions and blockers**. iOS offers notifications only to Home Screen web apps. Other browsers can subscribe from a normal tab.

The dashboard can start and stop the server: see [Start from the dashboard](WEB.md#start-from-the-dashboard). It runs `pi-hub web` in the tmux session `pi-hub-web`, from your home directory, with the dashboard's resolved `PI_CODING_AGENT_DIR` and `PI_AGENT_HUB_DIR`, so the server reads the same state. If that tmux session already exists without a running server, Start refuses; attach with `tmux attach -t pi-hub-web` to see why. Stop sends `SIGTERM` to every running server in the state directory and waits for each to exit.

Each running server writes `web/<pid>.json` under the global state directory (`pid`, `port`, a random `instanceId`, `startedAt`) and removes it on shutdown. The dashboard counts a server as running only when the pid is alive and `GET /api/instance` on its port returns the same `instanceId`, so a stale record or a reused pid never reads as running or gets signalled. A record whose pid is dead is deleted on the next read.

The address dialog reads `tailscale serve status --json` and never changes Serve. The page counts as published only through an HTTPS Serve root mount (`/`) that proxies to the port of a running web app server, because it loads root-relative files such as `/app.js`; the dialog then shows `https://<host>`, with `:<port>` when Serve does not use 443. Without Tailscale, or for any other setup, it shows `http://127.0.0.1:<port>` and the command `tailscale serve --bg <port>`.

`dashboard.webAutostart` starts the server once when the dashboard opens, if none runs and tmux is available. It defaults to `false`. Use the unbound **Start web app with dashboard: On/Off** action in the `:` palette to persist it. A server that exits later is not restarted, and a failed start shows a message without blocking the dashboard.

`pi-hub web` runs as a headless dashboard: it refreshes session status and prunes expired archived rows like the terminal dashboard, with or without one open. When it observes a new request with a producer request ID in the inbox's active tiers, it tries to notify each device whose choice includes that kind; requests that existed when it started send none, and changing a choice sends nothing. A deferral (**Later**) it saw can end with one reminder, **Reminder · …**, with the request's own tag and link, to devices whose choice includes that kind; [Requests and notifications](FEATURES.md#requests-and-notifications) has when one is sent. Delivery depends on the server's refresh and the push service, so it is neither instant nor guaranteed. Notification text is encrypted for the device, so the browser's push service cannot read it. Signing keys and device subscriptions (at most 16) with each device's choice live in `web-push.json` under the global state directory; a subscription without a choice gets all requests. Delete the file to forget all devices; a device then chooses again on the bell, which replaces its subscription without a new permission prompt.

### Dashboard view state

`ui-state.json` stores presentation preferences. `grouping` selects the fleet (`project`) or workflow board (`stage`); optional `fleetGrouping` selects `status` or `repo`, with `status` used when absent. `S` retains that fleet choice across board visits. The dashboard filter is saved as JSON-safe data with `text`, an ordered `lifecycle` array, and optional exact `status` and `group` strings. Lifecycle values are `active`, `backlog`, and `archived`; the selected values match with OR semantics. For example, `lifecycle:archived,backlog release` shows matching Archived or Backlog rows narrowed by `release`, and `status:error group:"my api"` shows rows whose status is `error` in the group `my api`. The file also stores independent collapse flags for HEALTH, WORKING, RESTING, and ARCHIVED. FOR YOU and NEW are always expanded. Repo-section folds and individual subagent disclosure last only for the current dashboard process. Filtered reveals, navigator state and card richness are not persisted. Legacy string filters are normalized when loaded; unknown values are ignored.

The lowercase `b` dashboard command toggles Backlog in the saved lifecycle selection. It changes visibility only. Uppercase `B` remains the lifecycle action that moves the selected session to Backlog.

## Dashboard shortcuts

`dashboard.shortcuts` binds extra normal-mode dashboard keys to one-line Pi input for the selected live session. Commands use Pi's input/template pipeline and require an idle session with no queued messages, blocking prompt, or editor draft. There is no tmux-paste fallback; `p` opens the card Reply editor instead. Shortcuts are ignored in filters, forms, pickers, help, and other edit modes. Valid shortcuts also appear in the `:` intent palette for the selected live parent session. They cannot target stopped, error, or subagent rows.

```json
{
  "version": 1,
  "dashboard": {
    "shortcuts": [
      {
        "key": "C-n",
        "label": "refresh name",
        "send": "/session-name-refresh"
      }
    ]
  }
}
```

Supported key spelling includes plain single characters, `C-x`/`ctrl+x`, and `M-x`/`alt+x`. Built-in dashboard and tmux focus/return keys are reserved, including `1`–`4` exact slot assignment, `M-1`–`M-4` (`Alt+1`–`Alt+4`) slot focus, `P` next-free/focus, `o` follow view, `x` selected-pin close, `+`/`-` resize, `M-q` (`Alt+Q`, reserved for Pi message editing), `C-q` return, the intent palette `:`, theme settings `t`, and fleet grouping `v`; conflicting entries are rejected rather than shadowing Hub behavior. `Ctrl+N` is configurable in normal dashboard mode, but forms and the command palette keep precedence for their own cycling/navigation behavior. Every built-in dashboard key is reserved, including `F` (Fork and compact), `S` (workflow board), and `o` (follow view), except `E` (Earlier messages) and the board's `h` / `l`: a shortcut you configure on one of them takes the key, and the action stays in `:`. `O` and `L` are available for explicit configured sends. Move any configured `v`, `o`, or `z` send to a free key before starting the dashboard; `v` is reserved for fleet grouping, `o` for follow view, and `z` for Undo. Shifted digit characters such as `!` are also available. `send` must be one nonblank line; this is not a shell-command or macro facility.

Legacy `syncPiNameAfterMs` values remain readable but schedule no delayed copy. Native Pi name changes trigger an immediate heartbeat. The example uses Rules’ `/session-name-refresh` to reread a linked ticket’s title. To rename an unlinked session, press `R`.

## New-session worktree default

New-session forms open with worktree mode off. Set `session.worktreeDefault` to `true` to start every new form in worktree mode instead. In the form, focus the Worktree row and press `Space`, or use `Ctrl+T` from any field, to toggle it for an individual session. Omitting or unsetting the option restores the normal-session default.

```bash
pi-hub config set worktree-default true
pi-hub config unset worktree-default
```

## Session prelude

`session.prelude` is an optional shell snippet that runs before `pi` starts in every new, restarted, or forked managed session. It is useful for machine-local setup such as starting an SSH agent, unlocking an OS credential store, or loading `direnv`; do not store raw secrets in it.

Configure it without editing JSON manually:

```bash
pi-hub config set session-prelude 'eval "$(ssh-agent -s)" >/dev/null'
pi-hub config unset session-prelude
```

On macOS, a machine-local keychain prelude can be configured the same way when needed.

If the prelude exits non-zero, Pi does not start; the tmux pane stays open with the prelude's output, and the row reads "Pi exited with status N" until you press Enter in that pane (open it with `Enter` on the row) or restart it with `r`.

The dashboard itself and direct `pi-hub tui` runs do not run `session.prelude`.

## Skills configuration

If `skills.poolDirs` is omitted, `pi-agent-hub` uses `<global-state>/skills/pool`. Each pool directory contains skill folders, for example `my-skills/prime/SKILL.md`.

The `s` picker lists skills from these directories, shows the active pool path, and lets you edit it with `Alt+E`. The picker edits one pool directory for simplicity; saving replaces `skills.poolDirs` with that single path. Missing or empty directories are allowed and show an empty picker so you can create or populate the pool later.

Applying the picker writes the final project selection to:

```text
<project>/.pi/sessions/skills.json
```

`<project>` is the selected session's primary cwd, or the TUI/dashboard current working directory when no session is selected.

## MCP configuration

Available MCP servers come from the configured catalog path or `<global-state>/mcp.json` by default.

Example catalog:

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

Enable per project:

```json
{
  "version": 1,
  "enabledServers": ["filesystem"]
}
```

The `m` picker writes project MCP state for the selected session's primary cwd, or the TUI/dashboard current working directory when no session is selected:

```text
<project>/.pi/sessions/mcp.json
```

In multi-repo sessions, Skills/MCP state applies to the primary repo only; the runtime workspace exposes that state through its `.pi` symlink.

Each managed session connects its enabled servers in the background, one at a time, after it starts. A slow server never delays the session, but it delays the servers after it. A server that fails or does not answer within the MCP SDK's 60-second request deadline is skipped, and Pi shows one notice naming every server that failed; the others still register their tools.

Servers with `pool: true` require `pi-hub mcp-pool`; they are not started automatically. Without a running pool, the notice says to run it.

```bash
pi-hub mcp-pool
```

## Plain terminals

Set `NO_COLOR` to any non-empty value to remove dashboard foreground and background colors, including the selection plate, LCD strip and bands. Bold stays available: keycaps become bold words. Field labels, meter glyphs and the LCD's labels-above-values layout carry their meaning without color. The selected session keeps its stripe marker in reverse video. An empty `NO_COLOR` value does not disable color. While color is disabled, Hub skips Pi theme synchronization and disables the dashboard theme picker.

Set `PI_AGENT_HUB_GLYPHS=ascii` to use ASCII dashboard symbols, borders, navigation hints, and truncation marks:

```sh
NO_COLOR=1 PI_AGENT_HUB_GLYPHS=ascii pi-hub
```

Set `PI_AGENT_HUB_REDUCED_MOTION=1` to show the final Accepted receipt without its one-time 600 ms emphasis change. `NO_COLOR` also disables that change. This switch does not change running-session indicators.

Set `PI_AGENT_HUB_GLYPHS=nerd` to draw the dashboard with [Nerd Font](https://www.nerdfonts.com) icons. Use it only with a Nerd Font 3.4 or later, on every device that shows the dashboard; other fonts show empty boxes or question marks.

| Area | What changes |
| --- | --- |
| Session state | Filled dot (running), unread mail (waiting), small ring (idle), filled cross (error), square (stopped). The selected running row shows an arc spinner. |
| Requests | Filled check circle (ready), question circle (question), blocked sign (blocked) on rows, cards and banners. |
| Tiers | An icon before each Status fleet heading: bell (FOR YOU), pulse (HEALTH), sparkle (NEW), play (WORKING), moon (RESTING), archive (ARCHIVED). The header fleet meter uses the same icons. No row state reuses a tier icon. |
| Fields | An icon before each card and row label such as `DOING`, `WHERE`, `NOW`, `LOG` and `AGENT`. Request and error labels (`READY`, `ASKS`, `BLOCKED`, `ERROR`) get none, because the state icon beside the title already shows them. Values start two cells further right. |
| Tool calls | A per-tool icon in `NOW` and `LOG`: terminal, eye, pencil, new file, search, globe, agent, else tools. |
| Workflow | A check for a finished step, a dot circle for the active step, and capped task and quota meters. |
| Markers | Worktree branch, ready to merge, cleanup check, orchestration, repository count, running subagents, artifact, note, favorite, pin, abandoned, ticket, usage warning, and expand and collapse chevrons. |
| Chrome | A pi logo before `pi hub`, a folder before each group name, and rounded pills for keycaps and the mode label. A pill is as wide as the square keycap. Pills need a theme that paints keycaps and are not used with `NO_COLOR`. |
| Model tag | A vendor icon: a star for Claude, a camera iris for OpenAI, the Google logo, or a robot for other vendors. Hub detects the vendor from the model id, then the provider. |

Separators, rules, the selection stripe and dialog frames stay Unicode. Each state keeps its own shape, so rows read without color. Every icon is one cell wide.

The glyph set is selected once when the dashboard process starts. Unset or other values keep the default Unicode symbols without icons. All three variables survive dashboard recreation. They are not saved in `config.json`. ASCII mode covers Hub-owned chrome only. User and producer text is not transliterated. Pi's Markdown message formatting in Conversation stays unchanged, including Unicode quote and table borders. These options do not change managed Pi sessions or tmux chrome.

## Theme behavior

Press `t` to open dashboard theme settings. The list contains Pi's `dark` and `light` themes plus custom/package themes from global Pi resources. Project-local themes are deliberately excluded because a synchronized choice becomes Pi's global default.

Moving through fixed themes previews the dashboard immediately. Selecting Automatic exposes separate light and dark choices; `←`/`→` changes the focused choice. Those choices remain intact when browsing fixed themes and returning to Automatic within the same dialog. `Space` toggles **Sync to Pi**, `Enter` saves, and `Escape` restores the theme active when the dialog opened. Preview updates dashboard ANSI, dashboard status chrome, and sidebar pane borders only. It does not write settings or alter managed Pi sessions.

Synchronization defaults on when `dashboard.themeSync` is absent or `true`. Pi's global `theme` in `<PI_CODING_AGENT_DIR>/settings.json` is then the source of truth; Hub does not mirror it. Confirming saves through Pi's settings manager, clears any detached Hub override, and asks every currently live managed session, including subagents, to apply the resolved concrete theme once. New managed and unmanaged Pi processes inherit the saved global setting normally. A running session may change its own theme afterward because Hub does not continuously enforce the choice.

Set `dashboard.themeSync` to `false` by toggling Sync off in the dialog. Hub snapshots the visible Pi theme setting into `dashboard.theme` and thereafter uses that independent override without writing Pi settings or changing Pi sessions. Re-enabling sync pushes the visible Hub setting to Pi globally. The old `dashboard.themeSessionId` anchor is obsolete and is removed the next time theme preferences are saved.

Pi represents Automatic as `<light-theme>/<dark-theme>`. On macOS, Hub follows system light/dark appearance and rechecks it through the dashboard's theme refresh loop. On other platforms, Hub uses its process's `COLORFGBG` value, or dark when no usable value is available. Appearance changes recolor the dashboard without rewriting the saved pair or sending another theme command to Pi sessions. Saving with sync enabled sends the currently resolved theme once to live managed sessions, including subagents; new or restarted Pi processes use Pi's normal Automatic behavior from the saved pair.

The web app (`pi-hub web`) takes its colours from the same setting: `dashboard.themeSync` and `dashboard.theme` choose its theme as they choose the dashboard's, and it rechecks every 5 seconds. It shows a single theme whatever the browser's light or dark setting, and lets the browser choose from an Automatic pair. Pi's built-in `dark` and `light` leave the page on its own palette. Its **Theme…** picker saves the same two settings as the dashboard's, through the same code. On both surfaces a save that fails changes nothing: Pi's setting is put back when Hub's cannot be written. When only the request to running sessions fails, the theme is saved and a note says that they keep theirs.

The dashboard periodically checks the lightweight effective setting and selected source file. It reads the list of installed themes again when the picker opens and once when a saved theme is not in it. Missing or invalid selected themes render with Hub's bounded dark theme fallback without rewriting the saved setting.

Managed sessions continue publishing their actual `ctx.ui.theme` snapshot through heartbeats for their own tmux footer and chrome. Session entry, panel assignment, selection movement, and heartbeat freshness never choose or recolor the dashboard theme. The dashboard uses `selectedBg` for the selected card, `accent` for focus cues and slot markers, and `border` or `dim` for inactive dialog chrome. It derives the remaining surfaces from the theme: keycaps and the selected agent's LCD strip from `selectedBg`, and the header/footer bands from `statusLineBg` (or `selectedBg` when unset). Themes with a non-hex `selectedBg` show the same layout without painted bands, LCD strip, or keycap backgrounds. The Status and Repo fleet uses `warning` for every request, `error` for faults, `accent` for controls, and `success` only for running work; finished marks and healthy quota bars use `text`.
