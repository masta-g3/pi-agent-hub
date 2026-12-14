**Feature:** perf-005 → Bridge reads
**Session:** 01a27572-50e7-7064-86b5-6925e4818d43
**Worktree:** set by the orchestrator per ticket (branch `perf-005`, based on `perf-integration`)
**Start branch:** perf-integration
**PR target:** perf-integration (integration PR targets `main`)
**Epic doc:** agent-work/plans/perf-000.md (read it first; its limits bind this plan)

# perf-005: unchanged conversation reads stop costing the watched Pi

Evidence: `agent-work/tickets/perf-assessment/tmux-extension.md` findings 4 and 8, `web-server.md` finding 5. This code runs inside every managed Pi session. Depends on perf-001 (already merged; it changed `sessions-view.ts`).

## Approach

1. **Projection memo in the extension** (`src/extension/session-interaction.ts` read handler, `src/core/conversation.ts`): today every `read` copies the branch, projects all entries and hashes the result, even for a `since` request that answers "unchanged" (10–13 ms and 15 MB of garbage per call on a large branch, once a second while a conversation is open). Keep the last projection result and its token keyed by a cheap branch identity, and reuse it when the identity is unchanged. **First establish from the Pi package source (`node_modules/@earendil-works/pi-coding-agent`) how the branch changes**: appended entries, in-place edits of the leaf during streaming, branch switches, compaction. The key must change in every one of those cases. If no cheap key is provably safe, do not add the memo; report that and stop this item.
2. **TUI sends `since`** (`src/tui/sessions-view.ts` conversation polling near `refreshInteraction`): send the reader's current token on newest-page polls so an unchanged read returns no page. The server path already supports it (the web page uses it). The displayed conversation must be identical.
3. **One branch read per heartbeat** (`src/extension/index.ts` heartbeat build): call `getBranch()` once and pass it to the three consumers.

Memory: the memo holds one projection per session (bounded by the existing page/byte caps). Clear it on `session_shutdown` and on branch change.

## Plan review amendments (binding; they override the Approach where they differ)

- Item 1: memoize only the bounded **newest page**, keyed by the verified branch identity **and** the output options (tools flag, limit). Older pages (cursor reads) stay uncached. The sub-1 ms criterion applies only if a safe key is proven; otherwise the item is skipped and reported.
- Item 2: the TUI reader can evict the newest items a `since` token names; clear the reader's revision/token whenever newest items are evicted so the next poll fetches a full page.

## Reuse

- `conversationToken`, `readConversation` in `src/core/conversation.ts`; the `since` handling in `src/core/session-interaction.ts` / `src/app/session-interaction.ts`; fixtures in `test/session-interaction.test.ts`, `test/conversation.test.ts`, `test/extension.test.ts`.

## Context Files

- Core: `src/extension/session-interaction.ts`, `src/extension/index.ts`, `src/core/conversation.ts`, `src/tui/sessions-view.ts`
- Reference: `docs/DEVELOPMENT.md` (bridge round-trip test rule), `docs/STRUCTURE.md` (interaction bridge), `src/tui/conversation.ts`

## Implementation Phases

### Phase 1: Baseline
- [ ] Throwaway benchmark with a large synthetic branch (8k entries): ms and heap per `read`, per `read since=<current>`, and per heartbeat build. Record in `agent-work/tickets/perf-005/validation.md`.
- [ ] Write down, with file references, how Pi mutates the branch; decide the memo key or decide to skip item 1.

### Phase 2: Memo
- [ ] Failing tests through `requestSessionInteraction` (the round-trip fixture): repeated reads of an unchanged branch project once; an appended entry, a changed leaf, a branch switch and a shutdown each invalidate; results equal the unmemoized path for every case.
- [ ] Implement.

### Phase 3: Callers
- [ ] Failing test: the TUI conversation poll sends `since` and an unchanged reply leaves the view untouched; a changed reply updates it.
- [ ] Implement items 2 and 3.
- [ ] Verify: `npm test`, `npm run typecheck`; record after-numbers.

## Acceptance Criteria

- [ ] A `read since=<current token>` on an unchanged large branch costs under 1 ms and does not project the branch (was 10–13 ms).
- [ ] Read results are identical to the unmemoized path after appends, leaf changes, branch switches and compaction.
- [ ] The TUI conversation view shows the same content as before and updates within one poll of a new message.
- [ ] A heartbeat build reads the branch once.
- [ ] `npm test` and `npm run typecheck` pass.

## Reflection Candidates

- `docs/STRUCTURE.md` interaction bridge paragraph, if it describes read cost or caching.

## Discovered Work
