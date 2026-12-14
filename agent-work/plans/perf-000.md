# perf epic: optimization pass (TUI first, web second)

User request (2026-12-14): make Hub faster, more responsive, more reliable and lighter **without changing features or how the app works**. Focus on changes the user will notice, not theoretical ones. The user is away; the orchestrator approved these plans inside the limits below.

## Limits (bind every ticket)

- No feature, layout, wording, key, or timing-contract change. Rendered frames and API payload contents stay identical unless a plan names an exception.
- No new dependencies (Node built-ins only). No change to persisted state formats (`registry.json`, `ui-state.json`, heartbeats, lock names).
- No fallbacks or compatibility layers beyond what a plan names.
- Fix a bug only when current behavior clearly contradicts `docs/STRUCTURE.md` or `AGENTS.md`. Log anything ambiguous under the plan's `Discovered Work`.
- Never touch live Hub state (`~/.pi/agent/pi-agent-hub`) or live tmux sessions. Benchmarks use a **copy** of state in `mktemp -d` with `PI_AGENT_HUB_DIR` set, or synthetic fleets. Read-only `tmux list-sessions` is allowed.
- Work only in the ticket worktree. Run `npm ci --ignore-scripts` there once; `npm test` and `npm run test:web` rebuild that worktree's own `dist` only. Never run them concurrently in one checkout.
- Each ticket records before/after numbers in `agent-work/tickets/<id>/validation.md` (one file). An optimization that does not measure better is reverted, not kept.
- If an item turns out riskier than its plan says, or needs a behavior change, skip it, log it under `Discovered Work`, and report it. Do not widen scope.

## Evidence

Assessment reports (measured, with file:line): `agent-work/tickets/perf-assessment/{tui-render,refresh-io,tmux-extension,web-server,web-page}.md`. Line numbers refer to commit `c0d4396`.

## Tickets and order

| Ticket | Area | Depends on | Main files |
|---|---|---|---|
| perf-001 | TUI render path and selected-card responsiveness | – | `src/tui/layout.ts`, `sessions-view.ts`, `conversation.ts`, `theme.ts` |
| perf-002 | tmux spawn batching | – | `src/core/tmux.ts`, `src/app/session-commands.ts`, `run-tui.ts` (attention counts), `side-pane*.ts`, `session-observation.ts` (presence fields) |
| perf-004 | web transfer and page | – | `src/web/server.ts`, `web/app.js` |
| perf-003 | refresh tick and startup | perf-002 | `src/app/session-observation.ts`, `controller.ts`, `refresh-loop.ts`, `run-tui.ts` (startup, web probe), `src/core/heartbeat.ts` |
| perf-005 | bridge reads in the extension | perf-001 | `src/extension/session-interaction.ts`, `src/extension/index.ts`, `src/tui/sessions-view.ts` (`since`) |

## Excluded on purpose (logged for the user, not done)

- Slowing the side-pane presence loop when no pins are open (changes focus-detection timing).
- Painting the first frame in a fallback theme before the catalog loads (visible theme flash, or needs a new persisted cache).
- Reordering Enter so `switch-client` runs before the registry refresh.
- Caching rendered lines to animate only the spinner glyph; mapping only visible rows in `buildRenderModel` (large changes; only matter at 500+ rows).
- Throttling the dashboard's once-a-second web status HTTP probe (changes how fast Phone inbox state is noticed).
- Chaining tmux key unbinds (`unbind-key -q` is missing on tmux 3.1).
- Sending age timestamps to the web page instead of labels (payload contract change).

## Decisions

- perf-005: the extension must not cache conversation reads on branch shape. Pi stores message objects by reference and extensions may change them in place, so no cheap key is safe; the memo was removed in review.
- Benchmarks on copied state must rewrite workspace/worktree paths to the copy (or keep all rows present) so archive pruning never targets live paths.
- Known flake, pre-existing: a lock-contention test in `test/json-store.test.ts` failed once in a full run and passed on rerun (seen in perf-002 and perf-005 runs).
