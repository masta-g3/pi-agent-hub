# pi-agent-hub Context

## Purpose

`pi-agent-hub` is a small Pi-native dashboard for supervising long-lived coding agents from one session list. It makes the daily agent workflow calm, visible, keyboard-fast, and recoverable while staying close to Pi. Agents ask questions, hand off results, report blockers, and get replies on their cards.

The daily loop is `]` Next request, `V` to inspect a file or website when offered, `Tab` Answer or `p` Reply, then `]` again. Inspecting a handoff is separate from opening the session or marking it read. `Enter` opens Pi, `i` toggles Details, and `Alt+W` opens the next request from inside Pi. Pins and follow view are opt-in for hands-on work. Pi runs the agents; tmux keeps them alive. Hub also organizes sessions and attaches project-local Skills and MCP.

The user follows goals, not transcripts. Agents work alone and come to the user when they need a decision, with what is needed to make it. Between requests, a session shows what it is trying to achieve, how far along it is and what it does now. The full conversation is there to open, never something the user must read to keep up.

## Two sibling surfaces

Hub has two front ends: the terminal dashboard and the web app. The web app started as a small phone inbox. It is now a sibling of the dashboard, not a lesser companion.

- **Shared:** features, philosophy and aesthetic. Both show the same fleet, facts, order and actions, and both stay calm and minimal.
- **Different where the medium calls for it:** each one tries to be the best tool for its medium. The terminal uses the keyboard, tmux and dense text. The web uses touch, pointer, responsive layout, images and push notifications. Features, visuals and concepts may differ when that makes one of them better.
- **New features:** design each one for both surfaces, and give each its own best version. If one surface does not get it, the plan states the reason. Do not copy a pattern across only for symmetry.
- **Current gaps:** pins, panes and opening Pi stay in the terminal because they depend on tmux. Finishing or discarding a worktree and the Skills and MCP pickers are missing from the web only because nobody has needed them there yet. Add them when needed. Replying to, answering and stopping a subagent are on the web only, by choice: the web cannot open Pi, so it needs its own controls, while `Enter` in the terminal opens the subagent's own Pi, which already has them.

## Target user

The primary user is a Pi power user who runs multiple coding-agent sessions at once and wants one place to supervise them, in the terminal or in a browser. In practice, the maintainer is the main user and their workflow should be prioritized.

Secondary users are other Pi users who install the npm/Pi package and want the same tmux-backed session dashboard. External adoption is useful, but the product should not become generic at the expense of the maintainer's daily workflow.

## Project type

This is a TypeScript npm package, CLI/TUI, Pi extension, and local web server (`pi-hub web`). It is local-first tooling that composes with Pi, tmux, project Skills, MCP configuration, and optional Pi extension metadata.

## Project stage

`pi-agent-hub` is a daily-use public package with a small external audience. It should evolve quickly when changes improve the maintainer's real workflow while preserving the project's small Pi-native center.

## Success criteria

The project is successful when:

- The user supervises agents from one list where they ask, hand off results, and get replies without opening each session.
- `pi-hub` is the fastest, most reliable way for the primary user to manage many Pi sessions, from a terminal or a browser.
- Session state is understandable, recoverable, and does not surprise the user.
- Pi remains the agent runtime, and tmux keeps sessions alive.
- Features reduce dashboard friction without adding enterprise-style abstractions.
- Extensibility is available where it naturally fits Pi: extensions, dashboard shortcuts, Skills, MCP, metadata, and workflow-stage signals.
- Multi-repo and worktree support enable agent work without taking broad ownership of source repositories.

## Operating assumptions

- The tool is local-first. It runs on the user's machine, and tmux hosts the sessions for both surfaces.
- Users already have Pi, Node.js, and tmux available.
- Both surfaces should be practical for daily operation. The dashboard stays keyboard-driven.
- Runtime state should be explicit and stored under Hub/Pi state directories, not hidden in source repositories except for project-scoped Pi configuration.
- Source repositories belong to the user. Hub may create explicit hub-owned worktrees and symlink workspaces, but it should not become a general Git manager.
- Groups and lifecycle buckets are organizational labels for dashboard rows, not first-class project-management records.
- Compatibility with Pi concepts matters more than abstract portability to other agent systems.
- Small, clear implementation should win over broad framework/platform design unless the maintainer's workflow clearly needs more structure.

## Packages around Hub

Hub owns its actions and formats. Workflow and usage packages plug in by publishing to those formats, and Hub does not depend on them.

| Role | Package | Owns |
| --- | --- | --- |
| Paired companion | `pi-tmux-subagents` | Child agents. It is the one separate package that may write Hub's session list, so a change to that format is made in both packages together. |
| Default workflow | Rules | Steps, tickets, requests and plan progress. |
| Default usage | `pi-accounts` | Account limits, token history and prices. |
| Supported | `rpiv-ask-user-question` | The question form in Pi. Hub answers it through its events. |

Hub owns the actions that fork a session and compact it. The workflow package clears its own ticket and workflow state in the fork; Hub only checks that it did.

The README lists [what each package adds](README.md#integrations). [Your own integrations](docs/CONFIG.md#your-own-integrations) has the formats and the limits a replacement meets.

## Out of scope

`pi-agent-hub` should not be framed or built as:

- a custom agent runtime or replacement for Pi;
- an Agent Deck clone;
- a broad Git/worktree manager;
- a cloud service or synchronized hosted dashboard;
- an enterprise/team administration platform;
- a generic project-management system.

## Language

Use these terms consistently:

- **Pi session**: the underlying Pi coding-agent conversation/process.
- **Managed session**: a Pi session tracked by Hub and backed by a tmux session.
- **Dashboard**: the `pi-hub` terminal UI for viewing and controlling managed sessions.
- **Request**: an explicit agent question, ready handoff, or blocker.
- **Reply**: text sent from the selected card through Pi's bridge, using Send, Steer, or Queue.
- **Web app**: the `pi-hub web` front end for supervising managed sessions from a phone, tablet, or desktop browser. It is a sibling of the dashboard (see [Two sibling surfaces](#two-sibling-surfaces)). It is served on localhost and published with Tailscale Serve.
- **Registry**: Hub's local record of managed sessions.
- **Heartbeat**: live state reported from the Pi extension into Hub state.
- **Group**: a simple session label used for dashboard organization.
- **Bucket**: an optional dashboard lifecycle section such as Active, Backlog, or Archived.
- **Subagent row**: a child agent shown under its parent, reported by `pi-tmux-subagents`.
- **Project Skills / MCP**: Pi project-local capability configuration attached to the selected session's primary repo.
- **Multi-repo workspace**: a symlink workspace that exposes multiple repos to one session without moving or owning them.
- **Hub-owned worktree**: an explicit worktree created under Hub state for an isolated session branch.
- **Workflow rail / stage lane**: optional display of workflow-stage metadata reported by Pi extensions.

Avoid language that implies Hub is the runtime, an Agent Deck derivative, or a general Git manager. Prefer "Pi-native hub", "dashboard", "managed session", and "tmux-backed" over broader terms such as "agent platform".
