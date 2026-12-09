### 1. Conversation read path and returned data

- `src/web/server.ts:294–296` serves session detail and passes the optional `since` token to `detail()`.
- `src/web/server.ts:304–319` serves older transcript pages at `GET /api/sessions/:id/conversation`; it validates the cursor, resolves the exact interaction target, then calls `deps.loadConversation(target, { before, branchId })`. Child history uses the parallel route at `src/web/server.ts:239–262`.
- `src/extension/session-interaction.ts:179–186` handles `read`: it gets Pi’s current branch, calls `readConversation(branch, { branchId: generation, before, limit })`, and returns either the page or `{ branchId, revision, unchanged: true }` when `since` matches.
- `src/core/conversation.ts:9–25` defines the response shapes. One item is `{ id, role, text, truncated?, toolCallId?, interim?, at? }`; a page is `{ branchId, revision, items, before? }`. Example item: `{ id: "m1", role: "assistant", text: "..." }`.
- Bounds: `src/core/conversation.ts:43–45, 69–75` caps each item at 64 KiB UTF-8 and adds a truncation marker. `src/core/conversation.ts:210–225` caps pages at 20 items and 240 KiB, and uses a SHA-256-derived 24-character revision.
- Tool calls: the transcript does **not** return general tool names, arguments, results, or counts. `src/core/conversation.ts:177–201` extracts user/assistant text and only materializes `ask_user_question` calls and their answers. Tool-call activity names/counts are separate heartbeat data (see below).
- Interim assistant notes are marked server-side: `src/core/conversation.ts:184–186` sets `interim: true` on assistant text in messages containing a non-question tool call. `web/app.js:1942–1971` groups those items for display. Compaction is a separate `compaction` role, with short marker text, not the summarized content (`src/core/conversation.ts:3–5, 167–171`).
- Revision/caching: `src/core/conversation.ts:28–41` defines `since` behavior and token format `branchId:revision`; `src/core/transcript.ts:9–13, 34–68` keeps transcript pages in memory, merges them, and only retains a revision when the page was accepted whole. `docs/STRUCTURE.md:97` says the page transcript is memory-only, not registry/heartbeat/push/UI state; polls use `since`, and unchanged reads omit items.

### 2. Heartbeat activity

- `src/core/types.ts:95–108`: `SessionAction` is `{ tool: string; detail?: string; at: number }`; `SessionActivity` has optional `current`, `recent`, and `calls`.
- `src/extension/index.ts:220–224` writes these transient fields into heartbeat. `src/extension/index.ts:422–435` increments the run call count, records current tool actions at start, and moves completed actions into bounded recent history at end.
- `src/web/inbox.ts:451` maps recent actions to summary LOG entries. `web/app.js:1984–1986` renders the live activity line; `src/web/inbox.ts:451` and `web/app.js:2543–2547` render the summary LOG. The `N tools · 1m` wording is formatted in the activity/readout helpers; inspect `web/app.js` around lines 1984–1988 and the helper definitions if exact text formatting is needed.

### 3. Web chat renderer and controls

- Transcript turns, timestamp spacing, interim-note folds, and compaction marker: `web/app.js:1933–1971` groups messages and folds interim runs; `src/core/conversation.ts:167–171` creates compaction entries. Transcript patches begin at `web/app.js:1976`.
- The fold label is dynamically `N note(s) ›` or `N earlier note(s) ›` (`web/app.js:1955–1969`). Open-fold behavior reveals notes in place and preserves scroll position.
- Skill/file chips: `web/chat.js:28–60` parses Pi’s skill and `@file` prompt expansions; `test/web-chat.test.ts:80–105` covers those shapes. The rendering path uses the parsed prompt in the chat turn renderer.
- Request card: `web/app.js:1448–1458` renders Ready/Question/Blocked heading, recommendation and “Use as reply” control; `web/app.js:1457–1458` renders evidence. `web/app.css:408–412` styles `.block`.
- Mark read: strip button is `web/app.js:1698–1700`; it calls `markRead(session)`. Strip synchronization is at `web/app.js:2035–2043`; it conditionally adds the Mark read, Next, and configured-shortcut chips.
- Quick-reply strip and shortcuts: `web/app.js:1497–1499` documents ordering; `web/app.js:2035–2043` builds chips, including `Next: /…` and configured shortcuts.
- Composer states: `web/app.js:1669–1673` renders Queue, Steer, Stop while busy, and Send while idle.
- Tests: `test/web-server.test.ts:195–260` covers session transcript detail, since/unchanged behavior, and earlier-page cursor. `test/web-chat.test.ts` covers chat helper behavior and prompt chips; it does not contain transcript-renderer DOM tests. `scripts/web-check.mjs` is the web-check script, but I did not locate named checks for notes folding or the request card in that script.

### 4. Summary card and layout

- Summary fields: `web/app.js:2496–2530` builds GOAL, stepper, DOING/DONE/NEXT, NOW, and WHERE; `web/app.js:2532–2565` adds list, LOG, SUB, and Details. `web/app.js:2583+` builds contextual, lifecycle, and All actions buttons.
- Card placement: `web/app.js:1906–1920` manages one card host. Its documented placement contract is `docs/STRUCTURE.md:97`: below 760 px it is a sheet; from 760 px it is under the readout or in the margin when room allows. The `@container stage` placement is described there too.
- Breakpoints: `docs/STRUCTURE.md:97–98` identifies 760 px (`pad`/`TABLET`) and 900 px (`roomy` split). The 1200 px breakpoint controls the list footer (`docs/STRUCTURE.md:98`). CSS also has container queries (`web/app.css:667–692`).
- `fitReadout()` at `web/app.js:1849–1856` measures the readout at full width, then applies `READOUT_DROPS` in order until it fits.

### 5. Conversation/tool-data constraints

- `docs/STRUCTURE.md:97`: “The session screen's transcript comes only from the live-branch `read` interaction request, newest page first and earlier pages by cursor through `GET /api/sessions/:id/conversation`; it lives in page memory and never enters the registry, heartbeats, push payloads, or UI state.”
- `docs/STRUCTURE.md:97`: “The heartbeat's `activity` carries tool names, one short argument and the run's tool-call count only, never tool output, and stays out of the registry.”
- `src/core/types.ts:95`: “One tool call an agent made: the tool's name and a short argument, never its output.”
- `src/core/conversation.ts:148`: question arguments are “Exact typed tool-call arguments from the supplied live branch, not a conversation search.”
- `docs/STRUCTURE.md:97` also says web transcripts are page-memory-only and `web/markdown.js` must construct DOM nodes rather than assign message text as HTML.

### 6. Older bridge handling

- `src/core/conversation.ts:28–30` states older extensions predating `since` return the page instead of the unchanged response.
- `docs/STRUCTURE.md:97`: “An extension that predates `since` ignores it and returns the page, which the page merges as before.”
- `src/web/server.ts:251–255` protects child reads from silently switching to a replacement bridge; changed identity returns 409.
- The explicit “old bridges need `/reload`” note appears in project instructions and interaction handling; `src/extension/index.ts:72` documents Hub’s `/reload` command. The bridge read compatibility itself is handled by the `since` behavior above.

### 7. Tests

- Bridge reader behavior: `test/web-server.test.ts:195–260` tests newest conversation page, since/unchanged response, and cursor paging through the server’s bridge loader. `test/session-interaction.test.ts:562` tests conversation-reader item shapes passing the request path. Core reader coverage is also in `test/web-chat.test.ts`, which calls `readConversation()` directly.
- Web transcript route: `test/web-server.test.ts:195–260` and `261+` (older-page behavior).
- Web-check: script is `scripts/web-check.mjs`. I found no named note-fold/request-card checks by targeted search, so their presence there is unconfirmed.
- Related chat tests: `test/web-chat.test.ts:80–105` covers prompt skill/file chips; it does not test the rendered notes fold or request-card DOM.
