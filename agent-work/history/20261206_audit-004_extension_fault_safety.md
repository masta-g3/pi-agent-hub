**Feature:** audit-004 → Extension fault safety
**Branch:** `audit-004` → `audit-integration` (epic `audit-000`)

# Extension fault safety

## Problem

- Heartbeat timers called `heartbeat()` without a catch. A write error (full disk, unwritable directory) became an unhandled rejection, and Pi exited.
- A parent awaited `startInteraction()` uncaught before `startHeartbeat()`. If the bridge could not start (socket path over 103 bytes, old socket still answering), the heartbeat never started and Hub never saw the session.
- `startMcp()` was awaited inside `session_start` with no deadline. A failing server leaked the servers connected before it. `McpPoolClient` had no request timeout and an unguarded `JSON.parse`, and a missing pool gave a raw `ENOENT`.

## What was built

- `src/extension/index.ts`:
  - `background()` catches every timer and every Pi callback the extension does not await: the interval, command, startup, settled and activity timers, the compaction watchdog, and the fork `onComplete`/`fail` callbacks.
  - `heartbeat()` shows one Pi warning per write outage, resets it after the next good write, and warns again on a new outage.
  - The heartbeat interval and the other timers are armed before the first write. Re-arming clears earlier timers.
  - A parent's bridge failure shows one notice ("Hub card answers and replies are unavailable: …"), and the heartbeat still starts. The order stays bridge, then heartbeat.
  - MCP starts in the background. Shutdown aborts it through an `AbortSignal`.
- `src/mcp/register-tools.ts`: servers connect one at a time, each in its own `try`. A failure skips only that server. One notice names every failed server, including one missing from the catalog, which no longer throws. Servers that connected are closed at cleanup.
- `src/mcp/direct-client.ts`: passes the signal to the SDK's `connect` and `listTools`, which apply their 60 s deadlines. A failed connect closes its transport.
- `src/mcp/pool-client.ts`: 60 s request timeout, a guarded `JSON.parse`, and on `ENOENT`/`ECONNREFUSED` the message "MCP pool is not running; run `pi-hub mcp-pool`".

## Verification

- New tests:
  - an unwritable heartbeat directory: no unhandled rejection, writes resume, one notice per outage
  - a failed first write
  - a socket path over 103 bytes
  - MCP does not block `session_start`, and shutdown aborts it
  - fork callbacks with a failed write
  - servers A/B/C with B failing
  - a server stuck on `listTools` leaves no process (`test/fake-mcp-hang-server.ts`)
  - a missing pool, and a malformed or silent pool reply
- Each new test failed on the old source.
- Final `npm test`: 2099/2099.
- Review: code-critic (claude-opus-5-5) findings fixed: a fixed sleep replaced by a `tools/list` marker, the duplicated test setup removed, `throwIfAborted()` used.

## Discovered Work

- Fork-compact start path: a bridge or MCP failure still fails the fork compaction, while a normal start continues with a notice. The maintainer kept this behaviour; the parent logs a ticket. `test/fork-compact-startup.test.ts` "failed … startup does not block Rules" pins it.

## Docs

- `docs/STRUCTURE.md`: the extension bullet now states the fault rules.
- `docs/CONFIG.md`: MCP startup timing, the failure notice, and the pool hint.
