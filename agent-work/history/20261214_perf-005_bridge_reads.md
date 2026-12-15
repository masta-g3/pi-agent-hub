**Feature:** perf-005 → Bridge reads
**Branch:** `perf-005` (based on and targeting `perf-integration`)
**Epic doc:** agent-work/plans/perf-000.md
**Evidence:** `agent-work/tickets/perf-005/validation.md`

# perf-005: lighter conversation reads and heartbeats in the watched Pi

## Outcome

1. **Projection memo in the bridge: skipped (no safe key).** It was built during execute and removed in review. Pi 0.99.2 stores message objects by reference, and they can change in place after the append without a new leaf entry: `agent_end` handlers receive them (`agent-session.js` l.864–866), `tool_call` handlers may mutate input (`docs/extensions.md` l.105), and `prepareArguments` mutates arguments (`tools/edit.js` l.43–58). A key built from branch shape (leaf object, length) can therefore answer "unchanged" for a changed branch. The bridge projects on every read. `docs/STRUCTURE.md` now forbids caching reads on branch shape. A test checks that an earlier entry changed in place is read again.
2. **TUI sends `since`.** Conversation newest-page polls send `ConversationReader.revision` as the token, and an unchanged answer leaves the view untouched. The reader clears its token when it evicts its newest items. The `loadConversation` action type is now `ConversationRead` with `{ since }`, as on the web server. Measured gain is small: 0.10 → 0.05 ms per unchanged poll on the dashboard side, plus the ~19–31 KB page serialisation inside Pi.
3. **One branch read per heartbeat.** `activeBranch(ctx)` runs once, inside the serialized write step, and feeds `sessionContextSnapshot()` and `workflowFields()` through a shared `latestCustomData()` scan. The context parse keeps its error boundary. Branch work on 8,000 entries: 0.32 → 0.17 ms.

## Acceptance

- Sub-1 ms unchanged read: not applicable (item 1 skipped, as the plan amendment allows).
- Reads identical to the unmemoized path: holds; there is no memo.
- TUI shows the same content and updates within one poll: tested.
- Heartbeat reads the branch once: tested.
- `npm run typecheck` and `npm test` (2225/2225) pass.

## Reviews

- code-critic (2 passes): memo unsafe (fixed by removal), heartbeat branch read moved inside the serialized write, context parse error boundary restored. All fixed.
- docs-critic: LGTM on the `docs/STRUCTURE.md` bridge entry.

## Discovered Work

None.
