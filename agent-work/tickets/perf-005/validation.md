# perf-005 validation

## How Pi changes the branch (pi-coding-agent 0.99.2, `node_modules/@earendil-works/pi-coding-agent/dist/core`)

- `session-manager.js` `getBranch()` (l.1062) walks `byId` from `leafId` to the root and returns a **new array** of the stored entry objects.
- Every write is `_appendEntry()` (l.814): a **new entry object** with a fresh id (`generateId()` l.21 skips ids already in `byId`), pushed to `fileEntries`, `leafId` moved to it. Messages (`appendMessage` l.827), compaction (`appendCompaction`), labels, context edits, custom entries, model/thinking changes and `branchWithSummary` all go through it.
- The class contract (l.1103): "The session is append-only … Entries cannot be modified or deleted." No code in `agent-session.js`, `pi-agent-core/dist/agent*.js` assigns `.content`, `.stopReason`, etc. on a stored message.
- Streaming never touches the session: `agent-loop.js` `streamAssistantResponse()` (l.260) keeps partials in `context.messages` only. `agent-session.js` l.732–744 appends the message on `message_end`, **after** `_emitExtensionEvent()` (l.729), so the only in-place rewrite (`_replaceMessageInPlace`, l.844/912, an extension's `message_end` replacement) and the `nestedCalls`/`usage` additions (l.697–699, on `message_start`) happen before the entry exists. Pi core never sets `stopReason: "pending"` (only `pi-agent-core` proxy/harness, which this Pi does not persist).
- Branch switch: `branch()`, `resetLeaf()`, `branchWithSummary()` (l.1159–1200) move `leafId`; Hub also gets `session_tree` → `branchChanged()` → new `branchId`.
- Session replacement (`newSession`, `setSessionFile`, `createBranchedSession`) rebuilds `byId` with new objects and changes the Pi session id, which closes the bridge (`check()`).

**Review finding (overrides the key below):** stored message objects are shared by reference and can change in place after the append (`agent_end` handlers get them, `agent-session.js` l.864–866; `tool_call` handlers may mutate input, `docs/extensions.md` l.105; `prepareArguments` mutates arguments, `tools/edit.js` l.43–58). An earlier entry can change with the same leaf object and length, so the memo was **removed**.

~~**Key chosen:**~~ (superseded) bridge `branchId` generation + leaf entry **object identity** + branch length + request `tools` and `limit`. Any append, compaction, label or branch move gives a different leaf object; a session reload gives new objects. Only the newest page (no `before`) is memoised; one slot per bridge, cleared on `branchChanged()` and `close()`.

## Benchmark (synthetic 8,000-entry branch via `SessionManager.inMemory`, through the real socket; Node 26, M-series)

Script: throwaway `/tmp/perf005/bench.mjs` (not kept). Per call, mean of 40 after 5 warm-up.

Memo numbers below are from the removed memo and are kept only for the record.

| Call | Before wall / CPU / heap | After (memo, removed) wall / CPU / heap |
|---|---|---|
| `read` notes-only | 10.2 ms / 11.1 ms / 6.7 MB | 0.39 ms / 0.57 ms / 0.3 MB |
| `read since=<current>` notes-only | 10.0 ms / 13.1 ms / 6.5 MB | 0.38 ms / 0.54 ms / 0.3 MB |
| `read tools:true` | 14.4 ms / 15.4 ms / 9.1 MB | 0.38 ms / 0.53 ms / 0.3 MB |
| `read since=<current> tools:true` | 13.5 ms / 14.3 ms / 9.1 MB | 0.31 ms / 0.46 ms / 0.3 MB |
| `state` (socket floor + 1 `getBranch`) | 0.33 ms / 0.52 ms / 0.3 MB | 0.34 ms / 0.51 ms / 0.3 MB |
| `getBranch()` alone | 0.21 ms | 0.23 ms |

Times include the client side of the socket in the same process; the repeated reads hit the memo, so they now cost the same as `state`. The first read after a branch change still projects in full (10–14 ms). This happens once per new entry, not once per poll.

Heartbeat build: `getBranch()` calls per heartbeat went from 2 (`sessionContextSnapshot`, `workflowEntryData`) to 1. Branch work on 8,000 entries went from 0.316 ms to 0.167 ms per heartbeat (`/tmp/perf005/hb.mjs`, throwaway). `resumedAt()` runs only at session start and is not part of the heartbeat build.

Shipped item 2 without the memo. Dashboard side (client decode and validation against a stub socket): a full 20-item page (~19 KB) costs 0.103 ms wall / 0.155 ms CPU per poll; an unchanged answer costs 0.052 ms / 0.079 ms. Inside Pi the projection still runs (about 26 ms on an 8,000-entry branch with 750-char notes, both ends in one process). `since` saves only the page serialisation and the transfer.

TUI: the Conversation view now sends `since` on newest-page polls, so an unchanged poll carries no items (about 27–31 KB less per second on a large branch) and leaves the view untouched.

## Checks

- `npm run typecheck`: pass.
- Execute: `npm test` 2225/2225. Review, after removing the memo and restoring the context boundary: `npm run typecheck` passes and `npm test` passes 2225/2225. One earlier review run hit a flaky, unrelated `json-store` lock-contention test, which then passed 5 of 5 isolated reruns and the next full run.
