**Feature:** audit-004 → Extension fault safety
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-004`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Extension fault safety

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/tmux-panes.md` findings 2, 3 and 6.

## Problem

- Heartbeat timers call `heartbeat()` without a catch (`src/extension/index.ts`: the interval, the activity timer, the settled timers, startup timers, the theme-command chain). A write error (full disk, unwritable directory) becomes an unhandled rejection, and Pi exits.
- For a parent session `startInteraction()` is awaited before `startHeartbeat()` and is not caught. If the bridge cannot start (socket path over 103 bytes, or an old socket still answering), the heartbeat never starts and Hub never sees the session.
- `startMcp()` is awaited inside `session_start` with no timeout. A failing server leaks the servers connected before it; `McpPoolClient` has no request timeout and an unguarded `JSON.parse` in a socket handler; a missing pool gives a raw `ENOENT`.

## Approach

- Catch at every fire-and-forget boundary: the timers, and also the compaction watchdog and the deferred fork completion and failure callbacks. Awaited lifecycle calls and the fork-reset contract keep rejecting, because Pi reports those as extension errors without exiting. No notice spam.
- The start order stays (bridge, then heartbeat), so the first heartbeat still carries the bridge identity. A parent's bridge failure is caught like a child's: one Pi notice naming the reason, and the session continues without card answers and replies.
- The heartbeat interval is armed independently of the first write: today `startHeartbeat()` installs no timer if its first write fails.
- MCP starts without blocking `session_start`, as the fork-compact path already does. Each server connects in its own try, using the MCP SDK's own initialization and tool-list deadlines rather than an outer timeout, which cannot close a transport that is still initializing. Failed transports and timed-out pool sockets are closed. The existing startup-generation guard stops tools from registering after `session_shutdown`. Failures produce one notice naming the servers; cleanup is always returned for the ones that connected. Pool `JSON.parse` is guarded, pool requests time out, and `ENOENT`/`ECONNREFUSED` on the pool socket says "run `pi-hub mcp-pool`".

Out of scope: shortening the socket path; Skills/MCP target for multi-repo worktree sessions.

## Context files

- **Core:** `src/extension/index.ts`, `src/extension/session-interaction.ts`, `src/mcp/register-tools.ts`, `src/mcp/pool-client.ts`.
- **Reference:** `test/fork-compact-startup.test.ts`, `test/extension.test.ts`, `test/mcp-register-tools.test.ts`, `test/mcp-pool.test.ts`, `test/fake-mcp-server.ts`, the fork-compact deferred MCP start.

## Reuse

The child-bridge `.catch` pattern; the fork-compact deferred MCP path; Pi's `notify`. No new module.

## Implementation Phases

### Phase 1: Heartbeat
- [ ] Failing test: load the extension, run `session_start`, make the heartbeat directory unwritable, advance the timers → no unhandled rejection (assert with a `process.on("unhandledRejection")` probe), and writes resume when the directory is writable again.
- [ ] Failing test: `PI_AGENT_HUB_DIR` long enough to break the socket path → `session_start` does not throw, a heartbeat file is written, one notice is shown.
- [ ] Failing tests: the first heartbeat write fails → later ticks still write once the directory is writable; a failing deferred fork callback (`test/fork-compact-startup.test.ts`) raises no unhandled rejection.
- [ ] Implement. `npm test`.

### Phase 2: MCP
- [ ] Failing tests: a server that never answers does not delay `session_start`; a server that connects but never answers `listTools`, followed by shutdown, registers nothing and leaves no process; with servers A (ok) and B (fails), A's tools register, the notice names B, and shutdown cleans up A; a missing pool socket yields the `pi-hub mcp-pool` hint; malformed pool data rejects the request instead of throwing.
- [ ] Implement. `npm test`.
- [ ] Update `docs/CONFIG.md` MCP section if startup timing or messages are described there.

## Acceptance Criteria

- [ ] A failing heartbeat write never ends the Pi process, and heartbeats resume when writes work again. (Phase 1 test)
- [ ] A parent session whose interaction bridge cannot start still appears in Hub with a live heartbeat, and Pi shows one notice explaining that card answers and replies are unavailable. (Phase 1 test)
- [ ] A hanging or failing MCP server does not delay session start, does not leak servers that did connect, and is named in one notice. (Phase 2 tests)
- [ ] A missing MCP pool tells the user to run `pi-hub mcp-pool`. (Phase 2 test)

## Reflection Candidates

`AGENTS.md` Tmux and Extension Behavior (fire-and-forget rule), `docs/STRUCTURE.md` extension start order, `docs/CONFIG.md` MCP.
