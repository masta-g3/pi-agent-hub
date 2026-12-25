# Work details

**Feature:** web-next-009 → Work details
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-009`
**Start branch:** web-next-integration
**PR target:** web-next-integration

Starts after web-next-003 is merged: both change the transcript. Requested by the maintainer on 2026-12-24: the conversation stays the focus, and a reader who wants every detail can see it, in a form that is pleasant to read.

## Behaviour

Closed, a turn's work stays one quiet line, as today (`Worked · 12 tools · 3m`). Opened, it is a timeline instead of a plain list:

```text
▾ Worked · 12 tools · 3m

  I'll check the two entry points.                       10:41
  │ read   src/web/server.ts
  │ read   src/app/fork.ts
  │ bash   npm run typecheck                     ✓ 4s  ›
  │
  The types pass. One test still fails.                  10:43
  │ edit   src/app/fork.ts                     +12 −3  ›
  │ bash   npm test -- fork                      ✗ 9s  ›
```

- Notes read as text in a quieter tone than the final answer; tool calls sit under the note they followed, on one thin line, with aligned columns: tool, what it worked on, result, time.
- A failed call is marked with a word or sign and the fault tone, not with colour alone.
- **A call opens in place.** `bash`: the full command and its output. `edit` and `write`: the change as a diff. `read`: the path, the lines read and the start of the text. Other tools: their arguments and result as readable text. Long content scrolls inside its own box with a line count, `Show all` up to the size cap, and Copy.
- Several calls can be open. Opening or closing keeps the reader's place, also while the agent works. Live calls join at the end, as today.
- `Open all` and `Close all` for a turn from 760 wide; on a phone in the turn's line when it is open.
- The live line (`Working · bash npm test`) keeps its place and opens the same way.
- Calls past the first 30 after a note, which are only counted today, can be loaded with `12 more`.
- **Terminal:** the read-only Conversation (`c`) gets the same facts in its own form: a turn's work folded to one line, a key to unfold it, `Enter` on a call to see its command and output.

## Decisions

- **This reverses a rule on purpose:** Hub never sent tool output to a page. The new limits: only when the reader opens one call, by exact session, conversation, bridge and tool call; from the live bridge's active branch; at most 64 KB each side (start and end kept, the middle cut and counted); control text stripped; page memory only. Never in the heartbeat, registry, browser storage or a log. The page and the server never read Pi's session files.
- The list itself carries only small facts more than today: call ID, whether it failed, how long it took, and lines added and removed for an edit when Pi's stored result has them. Bounded like today's tool lines.
- The agent's thoughts stay out.
- Pictures in tool results show as `Picture` with a size, not as the image.
- A helper's read-only conversation allows the same read: it changes nothing.
- An older bridge shows today's list without the open key.
- The edit's diff uses the diff colours of web-next-006 if they are merged, else plain signs; the later of the two tickets joins them.
- One element per call, keyed by its ID, so live updates never close an open call or lose a text selection.

## Context files

**Core:** `src/core/conversation.ts` (`addTools`, `ToolLine`), `src/core/tool-action.ts`, `src/core/transcript.ts`, `src/core/session-interaction.ts`, `src/extension/session-interaction.ts` (a read kind of its own), `src/app/session-interaction.ts`, `src/web/server.ts`, `web/app.js` (`turnLine`, `turnLines`, `groupLines`, `toolRun`, the turn block in `renderDetail`), `web/app.css`, `src/tui/conversation.ts`, tests, `scripts/web-check.mjs`.
**Reference:** `agent-work/history/20261222_web-polish-004_live_activity.md` (reader position rules); Pi's stored `toolCall` and `toolResult` messages; the picture read of web-next-003, which has the same shape.

## Implementation Phases

### Phase 1: Read
- [ ] Add failing tests for the small facts and for the detail read.
  Success, failure, running, cut output, control text, a picture, a call on another branch, an unknown call, a replaced session, an older bridge.
- [ ] Add the facts to the list and the bounded detail read to bridge and server.

### Phase 2: Web
- [ ] Add failing checks: timeline order, open and close, live arrival with an open call, reader's place.
- [ ] Build the timeline and the opened call for commands, edits, reads and other tools.
- [ ] Check a turn with 100 calls stays quick to open and scroll.

### Phase 3: Terminal
- [ ] Fold and unfold work in Conversation, and show one call's command and output.

### Phase 4: Finish
- [ ] Check 390, 820 and 1440, both themes, enlarged text, keyboard and screen reader names.
- [ ] Update `docs/WEB.md`, `docs/STRUCTURE.md`, Help and the tool output rule in `AGENTS.md`.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] Closed turns look as calm as today, and the final answer stays the most prominent text.
- [ ] An opened turn reads as notes with their calls, in order, with result and time, and failures are easy to find.
- [ ] Every call since the last reload of the session opens to its full command and output within the cap, on the web and in the terminal.
- [ ] Opening, closing and live updates never move the line the reader looks at.
- [ ] No tool output travels before the reader asks, and none is stored.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
