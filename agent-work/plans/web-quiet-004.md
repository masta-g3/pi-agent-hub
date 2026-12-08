**Feature:** web-quiet-004 → Turn summary
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-004-73d2525b322f/pi-agent-hub`, branch `web-quiet-004`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Turn summary

Epic doc: `agent-work/plans/web-quiet-000.md` (its Decisions are binding; read them first). Mockups: `agent-work/decks/web-quiet-instrument.html`. Approved by the parent orchestrator for the maintainer, who is away.

## Outcome

Mockup: proposal section 3 (session pane).

```text
                                        install it so I can test
Worked 6m · 41 tools · 8 notes ▸ ─────────────────────────────
<final answer, full size>
┃ Ready for you
┃ Recommends: press q in the dashboard, run pi-hub, then /reload…
┃ Evidence …/agent-work/workflow-display-install.md  Copy
┃ [Use as reply] [Mark read]
┌ Reply ───────────────────────────────────────────────┐
│ / Skills   Next: /review   refresh name       [Send] │
└──────────────────────────────────────────────────────┘
```

Unfolded, the turn line lists notes and tool lines in time order: `bash  npm test`, `note  Tests pass; building the package.`, …, `37 more ›`.

## Context files

Core:
- `src/core/conversation.ts`: `ConversationItem` (9–20), `readConversation()` (~160–225: `interim` at 184–186; page bounds 20 items / 240 KiB; revision hash), `item()`.
- `src/core/session-interaction.ts`: the `read` response check (~201–206) lists the accepted item fields.
- `src/web/server.ts:117–118`: the item fields the route passes on. `src/core/transcript.ts:31`: item equality for merges.
- `src/extension/index.ts`: `actionDetail()` (~519–538), `TOOL_LABELS`, `PATH_TOOLS`, `ACTION_DETAIL_MAX`; `src/extension/session-interaction.ts:179–186` (the bridge's `read`).
- `web/app.js`: transcript grouping and the notes fold (~1933–1971), the live activity line (~1984–1990), `requestBlock()` (~1442–1482), `readChip()`/strip (~1698, ~2030–2045), `composer()` (~1600–1690), the summary card host and placement (~1906–1920), `fitReadout()`; `web/app.css` container query for the margin summary (~667–692).
- Tests: `test/web-chat.test.ts` (calls `readConversation()`), `test/web-server.test.ts:195–260`, `test/session-interaction.test.ts:~562`; `scripts/web-check.mjs` (`say()` stub helper, notes checks, request card checks, strip and composer checks).
- Docs: `docs/STRUCTURE.md` (the web entry's transcript and bridge sentences, line ~97; Web page look), `docs/WEB.md`, `AGENTS.md` (TUI Rules sentence on the heartbeat `activity`).

Reference: `agent-work/web-ux-research/scout-session.md`, `03-session-screen.md` (F1, F3, F5; O1, O3, O5, O7, O9).

## Reuse

- `actionDetail()` and `TOOL_LABELS` are the one rule for "a tool's name and one short argument, never its output". Move them to `src/core` (for example beside the heartbeat bounds) so `readConversation()` and the extension share them; do not write a second summarizer.
- The existing `interim` flag, the notes fold's keyed parts and scroll handling, the live activity line.
- The `read` request, its `since` revision and page memory: tool lines travel inside the items, so no new route, store or cache.
- `markRead()`, `write()` receipts, shortcut and `next` writes: only their place on the screen changes.

## Approach

1. **Tool lines in the read.** The terminal's `c` view reads the same projection, so tool lines are opt-in: the `read` request gains an optional flag (`tools: true`), set only by the web's reads and paging. Without the flag a new bridge answers exactly as today (no text-less items, no new fields). An extension already running in a session ignores the unknown flag and answers a notes-only page; the web must work with that without a reload. With the flag: a conversation item may carry `tools?: { tool: string; detail?: string }[]`: the non-question tool calls the agent made from this item up to its next text, in order, each named and bounded as the heartbeat's actions are (`ACTION_DETAIL_MAX`), at most 30 per item with `moreTools?: number` counting the calls whose lines were not sent. A run of tool calls with no text before it yields one `interim` item with empty text that carries them (allow an empty-text item only in this case, and only under the flag). Keep the assistant message's block order: text and tool calls come out in the order the blocks have, with stable item ids (`<entryId>` for the first text as today, `<entryId>:t<n>` for later parts), so a fold never shows a tool before the note that preceded it. Never include arguments beyond the one short detail, results, or output. Bound: an item's tool lines count toward its page bytes as any field does. `ask_user_question` and `hand_off` calls stay out (they are conversation, not work).
2. **Compatibility.** The request check accepts the optional flag. The response check accepts the two new optional fields and rejects wrong shapes. `conversationPage()` in `src/web/server.ts` copies only `tool` and `detail` of each tool line, explicitly. The revision hash covers the tool lines, so a tool-only change invalidates a held `since` token. A page from an extension that predates them has no `tools`: the page then shows the turn line without a tool count. `src/web/server.ts` passes the fields on; `transcript.ts` equality includes them.
3. **Turn line.** In `web/app.js`, each run of interim items before a final reply folds into one line: `Worked <duration> · <N> tools · <N> notes`, parts omitted when zero or unknown (duration from the first interim item's `at`, else the preceding user item's, to the final reply's `at`; at least `1m` granularity, `<1m` below it). Closed by default; opening shows notes and tool lines in order (mono tool name muted, detail in text), capped at 12 lines with `N more ›`, which reveals only lines the page holds; calls the server did not send (`moreTools`) are reported as a plain `and N more tool calls` line, not a key. When the turn's first item lies outside the loaded pages (the page starts mid-turn), the line reads `Worked … · 41+ tools` and says `earlier steps above` until `Earlier messages` loads them; never present a partial total as complete. the fold keeps today's scroll and focus behaviour. A turn with no interim items shows no line. While the agent works, the live run shows the same line in running form (`Working 1m · 13 tools`, with the dots and current tool as today) and keeps its newest note readable below it.
4. **Request card as footer.** `requestBlock()` head words: `Ready for you`, `Asks you`, `Blocked` (glyph per the epic doc). The request text is left out when the final reply shown directly above contains it (compare normalized text; when unsure, show it). `Recommends` and `Evidence` are muted labels; Evidence shows the path shortened in the middle to its last two segments with the full value in `title`, a `Copy` key, and as a link only when it is `http(s)`. `Use as reply` and `Mark read` sit in one row at the card's end; Mark read shows under the same condition and with the same write, receipt and Undo as the strip's chip today. A session that is unread with no request, pending question or fault has no request card today (`requestBlock()` returns nothing, `web/app.js:~1442–1445`): give it a footer with only the `Mark read` row, keyed to the displayed Pi session and request id as the chip is.
5. **Composer row.** The strip above the composer is removed. Inside the composer, under the box: a quiet row with `Next: /skill` (outlined accent text, same condition and write as today) and the configured shortcut chips as muted text keys, then the send buttons at the right. Hit boxes stay 44px. The existing rule that step chips show only while the box has focus applies to this row as it did to the strip if it still exists; keep `keepDockFocus`.
6. **Summary on demand.** The summary card sits in the margin beside the transcript only when the stage is at least as wide as it is at a 1440 window with the list shown; below that it opens from the readout as it does at 760–900 today. Keep the existing container fit check and add a 1440px viewport floor (hiding the list makes `#stage` wide enough below 1440, `web/app.css:~681–700`); do not add a second placement path.
7. **Prose measure.** Cap agent prose at about 70 characters (`--measure`), code blocks and tables may use the full column.
8. **Docs.** Ticket 002 runs in parallel and also edits the Web page look entry; ticket 001 split it into per-topic sub-bullets. Edit only the transcript, request card, composer and summary sub-bullets, never the list-row or glyph ones, and leave the ready glyph (`⚑`) to ticket 002: do not change `KIND_GLYPHS`. Update the transcript, bridge and look sentences that change, including the `AGENTS.md` sentence that tool names live only in the heartbeat's `activity`: tool names and one short argument now also travel in the conversation read, in page memory only, never tool output.

Scope limits: no tool output, no diff or file list, no new route, no persistence of transcript data, no change to the subagent read-only rule (a subagent's view gets the turn line through the same read).

## Implementation Phases

### Phase 1: Read

- [ ] Failing unit tests on `readConversation()`: tool calls after a note attach to it in order with name and bounded detail; a text-less tool run yields one interim item; `ask_user_question`/`hand_off` excluded; cap of 30 with `moreTools`; no result text anywhere in the page (assert a marker string from a tool result is absent); revision changes when a tool call is added. Response-check tests: new fields accepted, wrong shapes rejected, a page without them accepted. Server route test passes the fields.
- [ ] Extend the real socket fixture in `test/session-interaction.test.ts:~562–607`: a page of maximum escaped tool metadata fits the 240 KiB page and the 256 KiB frame; a tool-only change answers a held `since` with a new page; a read without the flag is byte-identical to today's; a sentinel string placed in a tool result never appears in the HTTP page.
- [ ] Move `actionDetail()` to core; implement; `npm test`.

### Phase 2: Turn

- [ ] Extend the checks' `say()` stub to carry `tools`. Failing web checks: (a) a finished turn with 8 notes and 41 tools shows `Worked 6m · 41 tools · 8 notes`, closed; opening lists notes and tool lines in order and `N more ›` reveals the rest; (b) a turn from a page without `tools` shows `Worked 6m · 8 notes`; a turn without interim items shows no line; (c) a running turn shows the running form and its newest note.
- [ ] Implement the turn line. Existing notes checks updated to the new line, intent kept.

### Phase 3: Footer

- [ ] Failing web checks: (d) a ready request whose text equals the final reply shows head, Recommends, Evidence and the two keys, and not the text again; with different text it shows it; (e) Evidence shows a shortened path, `Copy` writes the full path (stub the clipboard); (f) `Mark read` on the card sends the same write as before and shows Undo; no strip exists; (g) `Next: /review` and a configured shortcut render inside the composer and send their writes; (h) at 1200 the summary opens from the readout and is not beside the transcript, also with the list hidden (`⌘B`); at 1440 it is beside it; (i) an unread session without a request shows a footer with only `Mark read`, and it works.
- [ ] Implement 4–7. `npm run test:web` whole.

### Phase 4: Look

- [ ] Screenshots, both schemes, 390 and 1440: finished turn closed and open, running turn, ready request footer, composer idle and running. Compare with the proposal section 3; fix. Save at most 8 at 1x in `agent-work/tickets/web-quiet-004/shots/`.
- [ ] Docs (8). `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] A finished turn shows one line with time worked, tool count and note count, and unfolds to notes and tool names with one short argument each, in order. (a)
- [ ] No tool output or result reaches the page. (Phase 1 test)
- [ ] A session with an older bridge still shows the turn line without a tool count. (b)
- [ ] The request card does not repeat the final reply, shows a shortened copyable Evidence path, and holds Mark read. (d, e, f)
- [ ] The strip above the composer is gone; Next and shortcuts work from inside the composer. (f, g)
- [ ] Below 1440 the summary opens from the readout. (h)
- [ ] `npm test` and `npm run test:web` pass.

## Discovered Work

## Reflection Candidates

- `AGENTS.md` TUI Rules sentence on what the heartbeat `activity` and the conversation read carry; `docs/STRUCTURE.md` web entry and Web page look; `docs/WEB.md`.
