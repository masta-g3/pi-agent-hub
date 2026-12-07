# Parity audit: selected-session card, requests, actions, header

Scope: TUI selected card / action workspace and catalog vs. the web session screen (readout, summary `syncCard`, chat, answer forms, palette `WEB_ACTIONS`, receipts/undo) and header. Read-only. I made no source edits.

Key: **A** = drift with no stated reason; it should be mirrored. **B** = justified by the terminal/browser difference or by a documented rule.

## A. Drift with no stated reason, ranked by user impact

1. **Answer form ignores `(Recommended)` markers and catch-all co-location.** (impact: high. Users see this on every questionnaire.)
   - TUI: `displayOption()` removes the `(Recommended)`/`[Recommended]` marker and shows an accent `[Recommended]` badge. `coLocateCatchAll()` merges a trailing "Other / Tell me what to change" option into the typed answer (`src/tui/question-dialog.ts:172-184, 225-234`). This is a contract: "Only explicit `(Recommended)`/`[Recommended]` markers become badges. Catch-all co-location…" (`docs/STRUCTURE.md:87`; AGENTS.md "badges require explicit Recommended markers").
   - Web: the server only formats question text (`src/web/server.ts:551-555`). The page prints `option.label` raw (`web/app.js:1139`; list stepper `web/app.js:764`). Result: the raw "(Recommended)" text shows with no badge, and a catch-all "Other" option sits next to the "Or type an answer" field.
   - Fix: export `displayOption` and `coLocateCatchAll` and apply them in the server's `pending` projection (label, description, `recommended`, `catchAll`). The page then draws a badge. Keep the option indexes as they are.

2. **The palette's Compact/Stop turn are separate from the catalog.** (impact: medium. The wording drifts, and palette search for "stop" finds nothing.)
   - The catalog now has keyless `stop-turn` and `compact` (`src/tui/dashboard-commands.ts:167-168`, availability at `:677-688`, added in `bffdd47`). That commit came after the web's own `web:compact`/`web:reload` (`5fcf94b`).
   - Web: `WEB_ACTIONS` has neither catalog name. It keeps `web:compact` with its own label and reason ("Pi is busy; wait until the agent is idle") instead of the catalog's "Pi is busy" (`src/web/commands.ts:31-48, 56-59, 132-135`). The web already has a Stop route and button (`web/app.js:1373`; `src/web/server.ts:457`), but the palette has no Stop turn entry.
   - Conflict: AGENTS.md says the web offers catalog actions "only through `WEB_ACTIONS` … matched on exact catalog names".
   - Fix: add `{ name: "stop-turn", bridge: true }` and `{ name: "compact", bridge: true }`, remove `web:compact`, and keep `web:reload`, which has no catalog equivalent. Update the doc line 96 list.

3. **The Mark read chip uses its own eligibility rule.** (impact: medium-low.)
   - TUI: `markReadAvailability()` requires *unacknowledged* waiting status or unread attention (`src/tui/dashboard-commands.ts:734-741`).
   - Web: the chip shows when `Boolean(session.attention) || session.status === "waiting"` (`web/app.js:1704, 1720`). The snapshot has no acknowledgement fact, so an already-read waiting session still offers Mark read. The palette entry (from `/api/commands`) correctly says it is unavailable. So the chip and the palette disagree.
   - Fix: send a boolean (for example `unread`) from the same predicate, or base the chip on the commands route.

4. **The summary shows DONE/NEXT next to an open request.** (impact: low-medium. It repeats information and breaks "each fact once".)
   - TUI: DONE is hidden under a ready handoff, and NEXT is hidden while any request is open (`src/tui/layout.ts:2697-2703`).
   - Web: `cardBody` shows both whenever there is no DOING (`web/app.js:2193-2198`).
   - Fix: apply the same two conditions, using `live.attention?.kind`.

5. **Worktree state is not visible on the web.** (impact: low-medium. Delete refuses worktree sessions, but the page barely shows that a session is one.)
   - TUI: the title marker (`⎇`/`⇡`/`⚠`) is reserved, the branch label adds `merge`/`check` (`src/tui/layout.ts:2858-2875, 863-890`), and the workspace lists the worktree owner and per-repo lifecycle rows (`src/tui/layout.ts:1702, 1727-1732`).
   - Web: the card shows only `⎇ <branch>` in WHERE (`src/web/inbox.ts:370, 393-394`; `web/app.js:2208`). It has no marker and no merge, check or cleanup-pending warning.
   - The documented exclusion covers worktree *management* (`docs/STRUCTURE.md:96`, "does not add worktree creation, finish or discard"), not display.
   - Fix: send the marker kind and show the word next to the branch.

6. **The fault text is cut at 240 characters.** (impact: low-medium.)
   - TUI: the ERR field wraps the whole error (`src/tui/layout.ts:2687-2688`).
   - Web: the conversation fault block uses `session.line.text` (`web/app.js:1173-1174`), which is bounded by `LINE_CHARS = 240` (`src/web/inbox.ts:127, 318`).
   - Fix: send `error` in the detail/card with the `TEXT_CHARS`/`CARD_CHARS` bound and use it in the fault block.

7. **The summary NOW field never says "Thinking…".** (impact: low.)
   - TUI: a running parent with no tool call shows `NOW Thinking…` (`src/tui/layout.ts:2723-2726`).
   - Web: NOW appears only when `card.now` is set (`src/web/inbox.ts:388`; `web/app.js:2200`). The doc keeps NOW in the summary for a reader whose chat is scrolled away (`docs/STRUCTURE.md:97` "Each fact once … NOW field is the one named exception"). The same reason applies to Thinking.

8. **Details leaves out the workflow-provenance fact and the runtime reason.** (impact: low.)
   - TUI LIVE DETAILS: tmux, heartbeat, read, **workflow** ("retained from last fresh heartbeat"), then a result line that joins `runtimeReason` and placement (`src/tui/status-evidence.ts:24-37, 74-86`; `src/tui/layout.ts:1806-1822`).
   - Web `inboxDetails`: tmux, heartbeat, read, and placement only (`src/web/inbox.ts:220-235`; `web/app.js:2093`).
   - The doc describes only the four web fields (`docs/STRUCTURE.md:96`), but it also says the wording "never drifts". Adding the workflow fact and the runtime reason is cheap and helps explain stopped sessions that keep a lane.

9. **The artifact path has no copy option.** (impact: low. Selecting a long path on a phone is awkward.)
   - TUI: `y` Copy path (`src/tui/dashboard-commands.ts:161, 743-746`).
   - Web: the path is plain text (`web/app.js:1171`).
   - Fix: a "Copy" chip using `navigator.clipboard`. This is page-only; it needs no route.

10. **Some catalog actions are absent with no documented reason: Rename group (`G`), Sync Pi name (`N`), Skills (`s`), MCP (`m`), Move up/down (`K`/`J`), Dismiss result.** (impact: low. This needs a scope decision, not necessarily code.)
    - `WEB_ACTIONS` (`src/web/commands.ts:31-48`) leaves them out. The doc's exclusion list names only worktree flows, arbitrary-path creation, pins/panes, subagent writes, login, and non-loopback bind (`docs/STRUCTURE.md:96`).
    - Either add these to the exclusion sentence or add `rename-group` and `sync-name`, which are registry-only and cheap.

11. **The multi-repo count is missing from the card.** (impact: low.)
    - TUI: `⧉ N` on the card title or metadata (`src/tui/layout.ts:1693, 1946-1948`).
    - Web: the card names only the primary repo's basename (`src/web/inbox.ts:393`).

12. **Small items.** (impact: trivial.)
    - The quiet card says "No live detail from this session yet." with no age (`web/app.js:2251`). The TUI says "Idle 3h · nothing reported yet" (`src/tui/layout.ts:2764-2768`).
    - `listView` computes `count` but never uses it (`web/app.js:1008`). The comment at `:1013` refers to a number that is no longer drawn. This is dead code; the fleet meter already shows NEEDS YOU.

## B. Justified differences

- **SAID / latest message is not in the summary.** The conversation owns it (`docs/STRUCTURE.md:96` "the summary has no SAID"; `:97` each fact once).
- **The request is in the conversation, not the summary.** The TUI card leads with the bold request, recommendation and artifact (`src/tui/layout.ts:2676-2685`). The web's `requestBlock` puts the same facts in the chat, with "Recommends", "Use as reply" and "Evidence" (`web/app.js:1155-1174`). This is documented in `:97`. The web shows more here: the Use-as-reply chip versus the TUI's automatic prefill of a ready draft (`docs/STRUCTURE.md:85`). Requiring a tap is a reasonable choice for touch.
- **The readout owns state, step place, tasks, ctx and model.** TUI: `ctx N%` on the card metadata, warning from 80 (`src/tui/layout.ts:1952-1958`). Web: `syncReadout` CTX meter, warning from 80 (`web/app.js:37, 1502-1549`). Both use one `contextPercent()`. This matches.
- **The WHERE rail and stages print in the summary**, with no summary text under a stepper, the same as `inboxCard` (`src/web/inbox.ts:381-385`). Documented in `:97`.
- **Request title vs text.** The TUI uses the producer `title` only on the `line` rung (`src/tui/layout.ts:2629, 2639`). The web row always has two lines (`clamp2`), so it uses the text. SAID uses `title ?? text` on both sides (`src/web/inbox.ts:316`). The web snapshot leaving out `title` for requests is consistent with that.
- **All request kinds use the warning tone.** This matches the panel palette (AGENTS.md "In the panel `warning` means a request of any kind"; `web/app.js:33, 1159`). Full words (Question/Ready/Blocked) in the chat and ASK/RDY/BLK in rows are a wording choice for the browser.
- **Notes.** Both cap at 8,192, and Enter/Esc keep notes, not answers (`web/app.js:714-719`; `docs/STRUCTURE.md:87`). This matches.
- **Choices commit at once on the web**, while the dashboard stages them until Enter. Documented in `:96`.
- **No `O` Original toggle and no `C` Context fold.** The web shows the ask, conditions and context expanded. A page has room for them, and `formatQuestionText` keeps ambiguous text whole.
- **The summary has three keys plus All actions**, while the TUI card has a full keycap row. Documented in `:96`.
- **Not on the web: Open in Pi, pins, follow, Finish worktree, Restart all.** Documented in `:96`; `src/web/commands.ts:51-53`.
- **Undo and receipts.** The web uses tokens instead of process undo `z`. Documented in `:96`.
- **Details is a fold in the summary**, where the TUI uses `i`. Documented. LOG folds on both sides.
- **SUB.** The TUI shows the first running subagent plus "+N more". The web shows up to three running direct children by name, opening the Subagents sheet. Documented in `:96` (direct children only).
- **Header quota.** The web's `quotaChip` shows the tightest window and opens Usage (`web/app.js:872-878`). The TUI fits per-account chips and opens Limits (`src/tui/layout.ts:676-693`). The narrow chip suits phones, and the Usage page shows Limits first. The TUI's `web` signal advertises the web server itself, so it has no web counterpart.
