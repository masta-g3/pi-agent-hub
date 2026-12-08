# Audit epic

Goal: fix the ten high-impact problems found by the quality audit of 2026-12-06, without changing what Hub is.

Inputs: `agent-work/quality-audit/report.md` (the ten changes) and `agent-work/quality-audit/lenses/*.md` (evidence with file and line references, repro notes and fix sketches). Line numbers there are from commit `3dd614e`; re-locate before editing. A fix sketch is a suggestion, not a contract; the plan's acceptance criteria are the contract.

## Acceptance criteria

- Each ticket's acceptance criteria pass, each with a test or check that fails without the fix.
- `npm test` passes on the integration branch. `npm run test:web` passes for the two web tickets.
- No new dependency. `pi-tmux-subagents` is not changed. No Pi conversation file is read or deleted.
- User-facing docs (`docs/FEATURES.md`, `docs/CONFIG.md`, `docs/WEB.md`, in-app Help) and `docs/STRUCTURE.md` / `AGENTS.md` contracts agree with the new behaviour.

## Decisions (maintainer, 2026-12-06)

- **Hung Pi** (pane alive, heartbeat stale): the row keeps its last known state and shows a muted "not reporting <age>" marker. It never becomes `waiting` because of staleness.
- **Failed launch:** on a non-zero exit the tmux pane stays, shows the output and "Press Enter to close", and the row reads "Pi exited with status N". Enter opens the pane. A clean quit still closes the session. Hub never reads pane text. This is done in the launch command's shell, not with a tmux option, so it works on tmux 3.1+.
- **tmux session gone** (quit, reboot, kill): the row is `stopped` with "Restart to continue", not an error. A single failed tmux query keeps the previous state.
- **Dead subagents:** archiving a parent ends the tmux sessions of its subagents in `error` or `stopped` state. Running subagents are left alone.
- **Orphan files:** about once an hour a dashboard process removes heartbeat, socket and `.tmp` files that have no registry row and are older than one day, and removes the retired `session-summary/` directory once. Registry backups, workspaces, worktrees and Pi conversations are never touched.
- **Registry lock:** Hub returns to `<state>/registry.lock`, the name `pi-tmux-subagents` uses. Hub takes over a lock only when its owner is a dead Hub process; a lock without an owner (the sibling's) is never removed, and the dashboard shows the failure with the lock path.
- **Render speed:** `audit-007` must prove less work per frame with identical output and report measured times; 2× at 200 rows is a target, not a gate. Skipping the redraw on unchanged ticks is not planned.
- **`K`/`J` reorder:** removed from keys, Help, palette and docs. Saved order stays only as a tie-breaker.
- **Coaching:** ends on the first open-and-return of any session, or by a dismiss key shown on the coaching block.
- **Palette "Status:" and "Group:" filters:** exact `status:` and `group:` filter tokens.
- **Not in this epic:** tailnet login allowlist (`web-033`), answer form after "Delivery unknown" (`inbox-010`), `worktree-finish-001`, `lifecycle-001`, `NO_COLOR` in tmux chrome, Skills/MCP target for multi-repo worktree sessions.

## Test seams

- Each worktree needs `npm ci` once. `npm test` builds that worktree's own `dist`; it does not touch the installed Hub. Do not run `npm test` and `npm run package:check` at once in one checkout.
- Tests already isolate state through `test/setup-env.ts`. Any hand-run script must set a temp `PI_AGENT_HUB_DIR`, and a temp `TMUX_TMPDIR` if it starts tmux, so it never reaches the live Hub, registry or tmux server.
- Existing seams: `SessionsController` and `SessionsView` tests with fake tmux exec, the command catalog (`buildDashboardCommands`), `test/web-server.test.ts`, `test/web-inbox.test.ts`, `scripts/web-check.mjs` (real page in Chrome), and the disposable Hub recipe in `docs/DEVELOPMENT.md`.

## Tickets

| Ticket | Title | Blocked by |
|---|---|---|
| `audit-001` | Unread request rule | – |
| `audit-002` | Registry write safety | – |
| `audit-004` | Extension fault safety | – |
| `audit-006` | Pin return keys | – |
| `audit-008` | Web list drafts | – |
| `audit-003` | Truthful row states | 001 |
| `audit-009` | Web chat pushes | 008 |
| `audit-005` | Dashboard friction | 001, 003 |
| `audit-010` | State cleanup | 002, 003 |
| `audit-007` | Idle cost | 002, 003, 005, 006, 010 |

"Blocked by" means those tickets are merged into `audit-integration` first. Tickets without a common blocker run at once, at most three children at a time.
