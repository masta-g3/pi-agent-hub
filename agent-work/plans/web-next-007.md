# Session feedback

**Feature:** web-next-007 → Session feedback
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-007`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

1. **Your last prompt in the terminal.** The selected card shows `YOU` with your last prompt, two lines at most, between GOAL and the work fields. The web overview has this already. It hides when it repeats the goal or title. It takes only rows the card has spare, after SAID and the request and before RECENT. The bridge already sends it (`lastPrompt`).
2. **Your last prompt on the web, also at rest.** Check that the overview shows it for a session at rest and for one that asks something, when it adds information; fix gaps. Do not push a request down.
3. **Compact (web-016).** After Compact is accepted, both surfaces say `Compacting…` while it runs, then `Compacted` with the size before and after when known, or why it failed. A compaction Pi starts by itself shows the same live state. Reload says `Reloaded` when the new bridge answers.
4. **Context after compaction (web-026).** The context reading stays after a compaction: the new size when Pi knows it, else no number and `after compaction`, not the old number.
5. **Stop with queued messages (web-018).** When you stop an agent that had messages waiting, the web says what happened to them, and offers to put them back in the reply box. It never sends them again by itself.
6. **Loading crash (web-nav-001).** An update that lands while Back loads a conversation never breaks the page. web-polish-015 fixed one form of it: check, add the missing test, and close it.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **Replies during Compact are lost today:** the page offers Steer and Queue, the bridge says accepted, and Pi throws. While a manual compaction runs, the extension refuses `send-message` and `send-images` with a reason; a refusal keeps the draft. Automatic compaction during a run queues normally.
- **Stop:** Pi moves every queued message, also ones typed in the terminal, into its own editor, and drops queued pictures. In the `stop` handler compare `getEditorText()` before and after `abort()` and return the restored text. The receipt says it is in Pi's editor. Taking it back into the reply box clears it from Pi's editor, only if it is unchanged, so it cannot be sent twice. Do not infer it from `state.sent`.
- **Reload** changes the `instanceId`, and `connect()` then sends the reader to the list. Keep the preview or conversation when this page asked for the reload and `piSessionId` is the same.
- **Failed compaction:** handle `session_compact_failed` and remove `compactionWatchdog`, which shows Waiting beside Compacting after 60 seconds.
- **Size after:** `session_compact` has only `tokensBefore`. `estimatedTokensAfter` reaches only `compact()`'s `onComplete`. Use it for Hub's own Compact; for an automatic one show the size before. Publish an explicit "after compaction" fact, since the heartbeat only omits `contextUsage`.
- **Owns:** `write()`, receipts, `connect()`, stop and send in `handle()`. In `syncPreview()` change only the prompt part.

## Decisions

- `compacting` is a transient fact in the heartbeat's existing activity area, ended by `session_compact`, `session_compact_failed` or shutdown. It is not a run state, attention or workflow state. Every surface treats a stale heartbeat as not compacting.
- What Pi does with queued messages on abort: read Pi's own behaviour first (`docs/` and the abort code). The page knows only what it queued itself; say only what is certain.
- The receipt line is the place for all of this. No new banner.
- The prompt on the card uses `promptHeadline()`'s label and the web's repeat rule: one shared function for the comparison.

## Context files

**Core:** `src/extension/index.ts`, `src/core/heartbeat.ts`, `src/core/types.ts`, `src/core/session-interaction.ts`, `src/tui/layout.ts` (`selectedCard`), `src/tui/render-model.ts`, `src/tui/sessions-view.ts`, `src/web/inbox.ts`, `src/web/server.ts`, `web/app.js` (receipts, `write`, stop, `syncPreview`, `renderDetail`), tests, `scripts/web-check.mjs`.
**Reference:** `agent-work/history/20261223_web-polish-014_overview_context.md` for the prompt and the row budget; `src/extension/fork-compact.ts`; Pi's `docs/extensions.md` on compaction.

## Implementation Phases

### Phase 1: Prompt
- [ ] Add failing tests for the card with a prompt: spare rows, short windows, repeats, reply open.
- [ ] Show the prompt on the terminal card, and fix web gaps at rest.

### Phase 2: Compaction
- [ ] Add failing tests for start, end, failure, automatic compaction and a stale heartbeat.
- [ ] Publish and show the live state, the result and the context reading.

### Phase 3: Stop and Back
- [ ] Add failing checks for Stop with queued messages and for an update during Back.
- [ ] Say what happened to queued messages and offer them back.

### Phase 4: Finish
- [ ] Update the docs and Help. Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] The terminal card shows the last prompt when rows are spare and never at the cost of the message, request or reply.
- [ ] Compact and Reload end with a truthful result on both surfaces; no old context number shows after a compaction.
- [ ] Stop never hides that queued messages were not sent, and nothing is sent twice.
- [ ] An update during Back never breaks the page.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
