# Web parity epic

Goal: The web app does what the terminal dashboard does, reads as its sister, and shows each fact once; each front end keeps what its medium does best.

Inputs: `agent-work/tickets/web-parity/parity-map.md` (what is wrong and missing), `design-spec.md` (the designer's spec), `notes.md` (maintainer feedback), `inventory.md` and `hunt-*.md` (evidence). Approved mockups: `agent-work/decks/web-parity-mockups.html`. Where a plan and the mockups differ on a visual value, the mockups win; where the design spec and a plan differ on behaviour, the plan wins.

## Acceptance criteria

- Every "fix" row of the parity map (A1 to A17) is fixed, each with a check that fails without the fix.
- The web app has the dashboard's answer and reply keys, its row anatomy and subagent tree, its `:` palette on `⌘K`, session management (rename, group, restart, fork, delete, undo), next request, a read-only board, repo grouping, usage, and live details.
- In a session's pane, state, step position, task count, context and model each have one owner, the readout; the summary repeats none of them.
- The dashboard can stop the running turn, shows context use on the selected card, and offers Compact.
- Side-by-side testers complete every story in both front ends at phone, tablet and desktop sizes, and two blind judges prefer the new build on the matched screens, or each exception is fixed or listed.

## Decisions

- Model and effort are one control: accent text at the right of the readout, opening a short panel. No model control in the reply area.
- The readout owns state, step, tasks, context and model, and shows at every width, also beside the margin summary. The summary shows none of them and has no SAID.
- An answer choice commits at once on the web, as a tap does; the dashboard stages it and Enter commits. Browser Tab order stays native.
- List rows use the dashboard's words for the status line: the request label, `ERR`, `DOING`, `NOW`, `DONE`. The server chooses label and value with the dashboard's precedence; the page does not re-derive it.
- Subagents are folded micro rows under their parent, read-only. Subagent writes stay out.
- One open question card in the list; later requests are rows with an `Answer` key.
- `⌘K`, `:` and `/` open one palette: sessions, actions, filters. `src/web/commands.ts` is the web's allowlist over the dashboard's command catalog; the palette and each write route share one guard, so reasons never drift. A new catalog action is not a web action until it is added there.
- Web writes keep the exact-target rule and the Submitting, Accepted, Rejected, Delivery unknown receipts. Restart, fork and delete carry the displayed target into the app function, which checks it again as its last step before any effect; no Hub-wide lock (a millisecond gap remains, as in the dashboard today). Delete needs a confirm step and refuses worktree sessions.
- Undo is the dashboard's all-or-nothing undo, offered for 8 seconds after a lifecycle, group or read change and from the palette.
- Enter completes a highlighted skill and a second Enter sends, as in the dashboard. This reverses the earlier "Enter sends exactly what is typed" for the case where a completion list is showing.
- Tablet step stays 760. Board needs 760 or more; a phone has no board.
- The dashboard's Stop turn and Compact have no direct key: reserving `!` would break a configuration that uses it for a shortcut.
- Dashboard-only, by decision: pins, follow view, open in Pi, theme picker, Skills and MCP pickers, worktree creation, finish and discard, arbitrary directories, row reordering, rename a group for all, sync Pi name, server start and stop.
- Web-only, by decision: model and effort.
- No new dependency. `pi-tmux-subagents` is not changed. CSP stays `default-src 'self'`.

## Test seams

- `scripts/web-check.mjs`: one browser check per page behaviour at 390, 760, 1180 and 1440; buttons that must survive a finger use `press()`.
- `test/web-server.test.ts`, `test/web-inbox.test.ts`, `test/session-interaction.test.ts` (through `requestSessionInteraction`) for routes, projection and bridge.
- Dashboard catalog, view and layout tests for the dashboard ticket.
- A disposable Hub with real Pi sessions (recipe in `docs/DEVELOPMENT.md`) for side-by-side stories.

## Tickets

- `web-parity-001` Answer reply keys: works when answers, skills and step chips follow the dashboard's keys and the help sheet lists them.
- `web-parity-002` Readout and summary: works when model and effort change from the readout and no fact repeats on a session screen. Blocked by 001.
- `web-parity-003` Dashboard list rows: works when rows carry the labelled status line and model, subagents fold under parents, and one question card is open. Blocked by 002.
- `web-parity-004` Action palette: works when `⌘K` lists actions, sessions and filters, and next request, the three summary keys and the desktop footer work; no new write. Blocked by 003.
- `web-parity-008` Session actions: works when rename, group, restart, fork, delete and undo work with receipts and refuse a changed session. Blocked by 004.
- `web-parity-005` Board and usage: works when board, repo grouping, usage and live details show the dashboard's data. Blocked by 004; runs after 008.
- `web-parity-006` Dashboard turn controls: works when the dashboard stops a turn, shows context use and compacts. Blocked by 004.
- `web-parity-007` Test and judge: works when stories pass side by side and the blind judges' exceptions are fixed or listed. Blocked by 005, 006 and 008.

Run order: 001, 002, 003, 004, 008, 005, 006, 007.

## Second wave (2026-12-06): parity audit gaps

Input: `agent-work/parity-audit/summary.md` (ranked), with evidence in `workflow.md`, `fleet.md`, `card.md`. Integration branch `web-parity-integration` from `main`, one draft PR to `main`, tickets run one at a time.

- `web-parity-009` Web step detail: activity with pass, active mode, finished-step check; wider web search.
- `web-parity-010` Web open stamp: opening a session on the web touches it once (NEW clears, recency updates).
- `web-parity-011` Answers and markers: Recommended badge and catch-all on web answers; worktree, orchestrated ticket, repo count and child request marks on rows.
- `web-parity-012` Board and summary: board recap fidelity, summary consistency, heading request cues.

Run order: 009, 010, 011, 012.

Covered elsewhere, not in this wave: Mark read chip rule (`audit-001`), catalog Stop turn/Compact on the web (`web-032`), list rebuild (`audit-008`).

### Second-wave decisions

- New row facts are live-only snapshot fields where the dashboard treats them as live (mode), bounded through `boundedText()`/`plainTerminalText()`, and never persisted.
- Each fact once still holds: a fact the readout owns is not repeated in the summary.

## Not yet specified

- Model and effort in the dashboard. Replies to subagents. A live "compacting" or "reloaded" state (`web-016`).
- Still pending from the last epic: `web-013`, `web-014`, `web-016`, `web-018`, `web-019`. Superseded here: `web-015`, `web-017`, `web-020`.
