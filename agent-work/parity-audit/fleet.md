# Fleet list / row / tier parity: terminal vs web

Scope: tier partition, row title signals, status line, child counts, micro rows, repo grouping, filters, fleet meter, sort.
Read-only audit. Sources: `src/tui/layout.ts`, `src/tui/render-model.ts`, `src/core/row-lead.ts`, `src/core/dashboard-filter.ts`, `src/web/inbox.ts`, `src/web/server.ts`, `web/app.js`, `web/app.css`, `docs/STRUCTURE.md` (line 86 = ordering/NEW, line 91 = fleet rules, line 96 = web entry, line 97 = Web page look).

## What already matches

- Tier classification and order: web uses `buildDashboardProjection().cockpitTierById` (`src/web/inbox.ts:159-183`). It is the same `cockpitPlacementFor()` as the terminal (`src/tui/render-model.ts:515-545`). Order is NEEDS YOU, HEALTH, NEW, ACTIVE, QUIET. The source order inside a tier comes from `projection.visible`, which is `session-order.ts` order.
- The NEW tier reaches the web, and NEEDS YOU and NEW never fold on either side (`web/app.js:914,1040`; `render-model.ts:552-554`). The web also has no ` new` row badge under the NEW heading, same as the terminal (`render-model.ts:663-674`).
- Status-line precedence uses `rowLead()` on both sides (`inbox.ts:293-318`, `layout.ts:2596-2608`). The labels match: ASK/RDY/BLK, ERR, DOING, NEXT, DONE, NOW, SUB, SAID, TASK.
- Stepper and lens run come from `fitStepper()`/`fitRun()` on both sides (`inbox.ts:279-290`).
- `↳N` counts starting/running descendants on both sides (`inbox.ts:472`; `render-model.ts:1075-1081`). Model tag shows on live rows only (`inbox.ts:460`; `render-model.ts:1143`).
- Fleet meter glyphs and order match (`web/app.js:28` vs `layout.ts:695-702`).
- Closure reaches the web (`inbox.ts:444`). Archived rows show "Done"/"Abandoned" (`web/app.js:478`).

## (A) Unjustified drift, ranked by user impact

1. **Opening a session on the web does not touch it, so NEW never clears and recency order goes stale.**
   - Terminal: `touchSession` runs on open, pin focus, answer, send and shortcut (`src/app/run-tui.ts:554-587`; STRUCTURE.md:86). That touch clears `unopened` (`src/core/status.ts:123`) and stamps `lastActivityAt`.
   - Web: the session detail GET does no touch (`src/web/server.ts:280-283`). Only writes touch: reply, answer, next, shortcut, stop, model, resume, restart, rename (`server.ts:352-480`).
   - Effect: a phone user opens and reads a NEW session, and it stays in NEW, both on the web and on the desktop TUI. Reading does not move it up in recency order either.
   - The docs mention only "every acknowledge, touch … through createRegistryMutator()" (STRUCTURE.md:96). No line says open is excluded on purpose.
   - Possible fix: touch once per real open (route change), not on poll. That needs a POST, because GETs must stay side-effect free under the Origin guard.
2. **No worktree marker or orchestration marker on web rows.**
   - Terminal: `titleMarkers()` puts `⎇`/`⇡`/warning `⚠` after every parent title, then `⊛` (`layout.ts:2858-2861`; STRUCTURE.md:91). AGENTS.md says "All parent title rows place the worktree marker after the title".
   - Web: `InboxSession` has no worktree field (`inbox.ts:29-72`). The card has only `branch` (`inbox.ts:370,391`).
   - Effect: the web refuses Delete for a worktree session ("Finish or discard its worktree in the dashboard first", STRUCTURE.md:96), but the row gives no sign that the session is a worktree. Cleanup state (`⚠`) is invisible.
3. **Unopened (` new`) badge is missing outside the Status tiers.**
   - Terminal: rows show accent ` new` everywhere except under the Status NEW heading, so also in Repo grouping, pins and the board (`render-model.ts:663-674,1177`; `layout.ts:2851-2855`).
   - Web: the row has no `unopened` flag. The only signal is tier membership. Under `state.byRepo` (`web/app.js:917-929`) and on board cards, a NEW session looks like any other row.
4. **Active workflow mode is missing from rows.**
   - Terminal: `rosterStep()` shows the mode short in `accent` in place of the step short. A mode short stays even when the stepper line names the step (`layout.ts:2553-2560`, `2138`; AGENTS.md: "Mode labels stay in row metadata").
   - Web: rows carry only `stepShort` (`inbox.ts:442`). The mode is only on the card (`inbox.ts:385`). When the stepper leads the row, `titleFacts()` hides the step entirely (`web/app.js:478`), so a mode never shows in the list.
5. **Subagent micro rows lack child attention and the orchestrated ticket id.**
   - Terminal: a micro row's state slot shows the child's `?`/`✓`/`!` request glyph (`layout.ts:2774-2776`). A runner child shows `⊛ <ticket-id>` whole in place of its name (`layout.ts:2789-2790`; STRUCTURE.md:91).
   - Web: `InboxListChild` is `{id,name,status,step,text}` only (`inbox.ts:80,261-265`). `microRow()` shows the status glyph only (`web/app.js:554-566`).
   - Effect: after unfolding a parent with `?2 child`, the user cannot see which child is asking.
6. **Repo grouping rows lose their tier label and Backlog placement.**
   - Terminal: in Repo grouping the row tail names the tier (`NEEDS YOU`, `ACTIVE` …) in tier tone, plus `backlog` (`layout.ts:2117-2120`; `cardIdentity` `2325-2330`). Backlog rows stay inside their repo (STRUCTURE.md:91: "Backlog metadata").
   - Web: repo sections hold rows without a tier name (`web/app.js:1029-1037`). Backlog stays a separate trailing section (`web/app.js:928`).
   - Repo headings differ too. Terminal shows `·N` or `n/N`, `N needs you`, `?N child` (`layout.ts:1126-1132`). Web shows `?asks ×faults` (`web/app.js:1031-1035`). The web counts only row attention, not hidden child requests.
7. **Tier headings lack the hidden-child and unread signals.**
   - Terminal: `?N child`, plus `◐ N unread` on a collapsed ACTIVE/QUIET (`layout.ts:2284-2296`; STRUCTURE.md:91).
   - Web: the heading shows only the label and count (`web/app.js:1043`). The web folds QUIET by default (`web/app.js:54`), so a waiting QUIET owner is hidden with no cue.
8. **Multi-repo count `⧉N` is missing.**
   - Terminal: `cardMarkers()` puts it after the title (`layout.ts:2318-2322`). Single-line rows put it after the title too (`2823`).
   - Web: `InboxSession` has no repo count, and the card's `repo` is the primary basename only (`inbox.ts:390`).
9. **Text search covers fewer fields.**
   - Terminal: `searchableValues()` covers cwd and extra-repo basenames, status, lifecycle, agent name, task preview, ticket description, workflow ticketId, attention kind, workflow activity label, lens doing and stage labels (`src/core/dashboard-filter.ts:89-111`).
   - Web: `matches()` covers title, group, ticketId, subtitle, step and attention text, plus child name/text (`web/app.js:809-812`).
   - Effect: a search for a repo name or a DOING phrase finds a row in the TUI but not on the web.
10. **Title-line drop order and signal order differ.**
    - Terminal: tail order is `?N`, model, step, age, with `↳N` beside the title (`layout.ts:2133-2145`, `2318-2322`). It drops model, then group, then age, then step (STRUCTURE.md:91).
    - Web: tail order is `↳N`, `?N child`, model, step, age (`web/app.js:476-486`). `fitRows()` drops tag, step, group, age (`web/app.js:621-640`; STRUCTURE.md:97 records the web order). So the step goes before the group and the age.
    - The row label also differs: `?N child` on the web vs `?N` on terminal rows.
11. **Completed-step check is missing.** Terminal `rosterStep()` appends `✓` when `currentStepComplete` (`layout.ts:2559`). Web `stepShort` has no completion flag on the title (`inbox.ts:442`). The `steps[]` array carries it, but rows do not use it.
12. **Archived row age uses the wrong clock.** Terminal archived rows show `archivedAge`, time since archive (`layout.ts:2108`; `render-model.ts:1181-1186`). Web shows `age` from `lastActivityAt` (`inbox.ts:438`).
13. **SUB lead ignores the fold, and status tones differ slightly.**
    - Terminal suppresses SUB when the tree is expanded (`layout.ts:2602`). The web server cannot know the fold (`inbox.ts:304`), so an unfolded web row repeats SUB above its micro rows. This could be done client-side.
    - Tone differences:
      - Terminal colors the label (ASK in warning, NOW/SUB/live DOING in live) and keeps the value in `text`. Web colors the value (`web/app.css:297-299`) and never gives DOING or SUB the live tone.
      - The task meter shows on error rows on the web (`web/app.js:540`). The terminal hides it (`layout.ts:2563`).
      - Backlog and archived glyphs are muted on the terminal (`layout.ts:2776`) and in full status color on the web (`web/app.js:576`).
    - Low impact.

## (B) Justified differences

- **Backlog is a separate, uncounted section on the web.** On the terminal it is row metadata inside the tiers. Documented: "The snapshot's `backlog` lists up to 20 backlogged parents apart from the tiers, newest first, never counted or announced" (STRUCTURE.md:96; `inbox.ts:174-178,186`). Risk to note: a backlogged session with a request appears in NEEDS YOU on the TUI but sits silently in the folded Backlog section on the web.
- **Archived is capped at 20 newest, with no older-cascade disclosure.** Documented in STRUCTURE.md:96 and `INBOX_ARCHIVED_LIMIT` (`inbox.ts:146`).
- **The fleet meter excludes Backlog and Archived.** Documented (STRUCTURE.md:97). The terminal includes ARCHIVED (`layout.ts:744`).
- **Micro rows show direct children only, at most 8, plus "+N more".** Documented (STRUCTURE.md:96; `inbox.ts:136,466-467`). The terminal nests deeper levels and has no cap.
- **Collapse state is page memory, and QUIET/Backlog/Archived fold by default.** The terminal persists its folds and starts unfolded (`run-tui.ts:181-183`). Fold memory is documented as page memory. The QUIET default suits a phone screen, but see A7: there is no unread cue.
- **Group shows only with attention or when there is more than one group** (`web/app.js:472,591`). The terminal shows the group whenever it fits. The comment calls this "as on the dashboard"; it is a mild screen-space choice.
- **No pin markers, no running animation, no ctx% on rows.** There are no pins on the web (STRUCTURE.md:96: "does not add … pins or panes"). ctx% lives in the readout on the web and on the selected card in the terminal, never on rows on either side.
- **Web-only extras.** The web adds a "Thinking" NOW status when the session works with no lead (`web/app.js:539`), a fixed 28-cell row stepper (`inbox.ts:131`), and question rows clamped to 2 lines with an Answer key. All suit the browser layout and touch.
- **Requests and SAID use `attention.text` on the web, not `title`** (`inbox.ts:312-314`). The terminal's one-line rung uses `title ?? text` (`layout.ts:2632`). A web row wraps to 2 lines, which is closer to the terminal's `whole` rung. Acceptable.
- **The earliest-created running child names SUB on the web** (`inbox.ts:294`). The terminal uses the first in registry traversal (`render-model.ts:1080`). Documented for the web (STRUCTURE.md:96). This is an ordering nuance only.
- **`hiddenChildRequests` counts every attentive descendant on the web.** The terminal subtracts the visible ones. This is correct, because web micro rows never show child requests.
