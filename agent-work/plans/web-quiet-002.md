**Feature:** web-quiet-002 → Rows in words
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-002-8e734ff0dd12/pi-agent-hub`, branch `web-quiet-002`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Rows in words

Epic doc: `agent-work/plans/web-quiet-000.md` (its Decisions are binding; read them first). Mockups: `agent-work/decks/web-quiet-instrument.html`. Approved by the parent orchestrator for the maintainer, who is away.

## Outcome

Mockup: proposal section 1 (list pane) and section 4 (phone list).

```text
Logistics Prospect Search  plaza                    ● 4m
Asks  11 of 13 tickets are merged in draft PR #31; should the
      shipping-policy ticket be built…
Data Quality Review  plaza                       Plan · 4m
Ready  All 8 tickets are in PR 30. Two features stay off…
Recommends: Read the "Rollout" and "Questions" sections of PR 30
Fork · Terminal Parity  pi-agent-hub                ● now
Working  bash mkdir -p /tmp/…
```

Band: `Hub   Inbox  Board  Usage      [search] [new] [bell]`, then `6 need you · 1 working · 2 quiet        Codex 91% left`.

The inline answer card in the list is **not** touched here (ticket 003 replaces it).

## Context files

Core:
- `web/app.js`: `rowParts()` (~739), `titleFacts()` (~593), title markers (~600–640), `statusRow()` and `TEXT_LABELS` (~643–681), `fitRows()` (~804), `KIND_GLYPHS`/`STATUS_GLYPHS`/`FLEET_MARKS` (22–40), `fleetMeter()` (~1221), the list band (~1255–1270), tier headings in `syncListView()` (~1280–1320), board cards (`listRow(…, board = true)`), the summary's Where field (~2527), view routing (`#/board`, `#/usage`, ~3040).
- `web/app.css`: `.head`, `.row-label`, `--label-col`, `.fleet-*`, title-drop classes (~291–307).
- `src/web/inbox.ts`: `statusLine()` (~351) sends `line: { label, text, tone }`; `InboxSession` (~38–90).
- `scripts/web-check.mjs`: many checks read `.row-label` text (17 uses), `.fleet-group` (7), glyphs; the `rowOf` helper.
- `test/web-inbox.test.ts`; `docs/STRUCTURE.md` Web page look; `docs/WEB.md` (The list).

Reference: `agent-work/web-ux-research/scout-list.md`, `04-fleet-navigation.md`; `src/core/row-lead.ts` (the one precedence; do not change it).

## Reuse

- `rowLead()` and the server's `statusLine()` keep choosing the lead. Add a `kind` to `line` (`request-ready`, `request-question`, `request-blocked`, `error`, `stale`, `doing`, `next`, `done`, `now`, `sub`, `said`, `task`) so the page words it; keep `label` as sent (the dashboard's code) for compatibility until the page no longer reads it, then drop it if no test or consumer needs it.
- `fitRows()` and its drop order, with the dropped classes reduced to what the row still has.
- The existing `unread` and `runningSubagents` row fields; the existing live pulse style.
- The tokens and `icon()` helper from ticket 001. No new colours or sizes.

## Approach

1. **State words.** One table in `web/app.js` maps `line.kind` to the epic doc's words and tone. The status line is one paragraph: `<span class="state-word …">Ready</span> value…`, no label column (`--label-col` and `.row-label` go from list rows; the summary card keeps its own label column). Requests clamp at two lines, others at one. `Recommends:` stays a muted one-line paragraph under a request. A stepper line is unchanged (step name in accent, nodes).
2. **Title line.** Order: title, `new` marker, muted group, fill, `↳N`, hidden child requests, step word, state dot, age. Step word: the producer's step label (`session.step`), else the short; a live mode keeps its short in `--accent`; `✓` when complete; none when the row draws a stepper without a mode (as today). Remove from parent list rows: the left state glyph, the model tag, `⧉N`, the worktree mark, `⊛`. Show those four in the summary's Where line (it already prints repo, `⧉N` and the worktree branch; add the model only if the readout is not visible, which is never, so do not add it; add `⊛ orchestrator` there when set). Keep the disclosure gutter and micro rows as they are.
3. **State dot.** Before the age: `--success` with the existing pulse while `running`/`starting`; `--text` while `unread`; none otherwise; `title`/accessible name `Working` / `Unread`.
4. **Ready glyph.** `KIND_GLYPHS.ready` becomes `⚑` (micro rows, readout state, request card head, board cards). `✓` remains only for completed steps and list marks.
5. **Fleet counts.** Replace `fleetMeter()`'s marks with labelled counts in tier order, zero counts hidden: `N need you` (warning number), `N faults` (error number), `N new`, `N working` (success number), `N quiet`; each still jumps to its tier and unfolds it (same handlers and `data-*` hooks where checks rely on them). While filters hide rows the right side still reads `N/M · K hidden` and chips follow. The quota reading sits at the right of this line.
6. **Tabs.** In the list band after `Hub`: `Inbox`, `Board` (from 760 only), `Usage` as flat text keys with `aria-current` on the active view. Each tab has one explicit destination (`#/`, `#/board`, `#/usage`): do not reuse `openView()`'s toggle; the current tab is inert; a tab press from a view replaces the view's history entry rather than stacking entries, and Back, `Esc`, `S` and `u` behave as they do today (`web/app.js:3028–3049`). The Board and Usage screens show the same tabs in their band; their existing close/back control stays. Where the band cannot hold the tabs with 44px targets (the 340px split sidebar, the phone Usage band with its period keys), the tabs take their own row under the band's first row; no sideways scroll at 340.
7. **Board cards** use the same state words and glyph rule; lane structure and the headings (restyled in 001) are unchanged. The inline answer card that still exists in the list until ticket 003 is an explicit exception: its row keeps suppressing the status line as today.
8. **Checks.** Update every check that reads `RDY`/`ASK`/`BLK`/`DOING`… from a row, the fleet marks or a parent row glyph to the new words and structure, keeping its intent. Keep one helper for "the row's state word".
9. **Docs.** Update the row anatomy, words, glyph, fleet line and navigation sentences in `docs/STRUCTURE.md` Web page look and `docs/WEB.md`. Change the STRUCTURE/AGENTS wording that says the web "shares the dashboard's words" to say it shares the dashboard's facts and precedence and words them in plain language. Keep `AGENTS.md` edits to the one sentence that is now false.

Scope limits: no change to `rowLead()`, to tier membership or order, to the list answer card, to the terminal, or to `src/tui`.

## Implementation Phases

### Phase 1: Checks

- [x] Failing web checks over a fixed fleet (question, blocker, ready with recommendation, error, working with a tool call, stepper row with and without a mode, done, unread quiet row): (a) each row's state word and tone, with `Asks` checked on a compact question row (one with the Answer key, not the inline card); (b) request value text is `--text`, word is `--warning`; (c) parent rows have no `.glyph`, no model tag, no `⧉`, no worktree mark; the title keeps its readable width (reuse the rendered-width assertion at `scripts/web-check.mjs:~4419–4427`, and assert the title's rendered width at 390 is larger than before the change for the same fixture); (d) the dot: live, unread, none; (e) fleet line text `1 need you`… and a tap jumps to and unfolds the tier; (f) tabs: Inbox/Board/Usage present from 760, Inbox/Usage below, `aria-current` follows the view, tabs show on Board and Usage; (g) a ready micro row and the readout show `⚑`, a completed step shows `✓`.
- [x] `test/web-inbox.test.ts`: `line.kind` for each lead kind.

### Phase 2: Rows

- [x] Server `line.kind`; page state words, title line, dot, glyph (steps 1–4). Checks a–d, g pass.
- [x] `fitRows()` reduced to the new parts; no sideways scroll at 340–430.

### Phase 3: Band

- [x] Fleet counts and tabs (5–6); board cards and headings (7). Checks e–f pass.
- [x] Update the remaining checks (8). `npm run test:web` passes whole.

### Phase 4: Look

- [x] Screenshots in both schemes at 390 and 1440 for the list and a session, and at 760 and 1440 for the board (a phone has no board); compare with the proposal; fix. Save at most 8 at 1x in `agent-work/tickets/web-quiet-002/shots/`.
- [x] Docs (9). `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [x] Every list row (except the inline answer card that ticket 003 removes) and board card states its lead as a word (Ready, Asks, Blocked, Error, Working, Stale, Doing, Next, Done, Subagent, Said, Task) and no row shows `RDY`, `ASK` or `BLK`. (a)
- [x] On a request row amber is only the stripe and the state word. (b)
- [x] Parent rows carry no state glyph, model tag, repo count or worktree mark, and a long title keeps more room than before. (c)
- [x] A ready request's glyph is `⚑` wherever a glyph shows; `✓` only marks a completed step or item. (g)
- [x] The band shows labelled counts that jump to their tier, and Inbox / Board / Usage tabs that show the current view. (e, f)
- [x] `npm test` and `npm run test:web` pass.

## Execution notes (deviations, all within scope)

- `line.label` is dropped, not kept: the server sends `line: { kind, text, tone }` and nothing else read `label` (page, tests, docs updated). The terminal is untouched.
- The row's `step` field is now only the producer's label (the id only when the step has no short), so the title's step word reads `Plan`/`Execute` and falls back to the short (`EX`) for producers without labels. Search matches `step` and `stepShort`; a short-only step no longer matches its raw id (e.g. `execute`).
- Board cards keep their state glyph before the title (epic: "board cards … keep glyphs") and draw no state dot; Inbox parent rows lose the glyph. Found by code-critic.
- The row gutter is now the disclosure key's full 44px hit box (title starts at about the same x as before, where the glyph column was), so a tap on a title's start opens the session instead of folding subagents. Found by code-critic.
- The ready-request dot rule: a request row draws no unread dot (its stripe and word already say it); the mockup shows none.
- Every status value reads `--text` after its word except a tool call, which stays muted mono after green `Working` (mockup: `Working` + muted mono command).
- The quota reading is `<account> N% left`; the account name shortens first. Where the counts and the reading cannot share one line (the 340px split sidebar, a 320 phone) the reading wraps under the counts, whole; no sideways scroll.
- Tabs: the Board and Usage bands show `Hub` as their heading (the view's name is in the tabs and in a screen-reader suffix). Below 360 and in the split sidebar the tabs take their own row. The Inbox tab always lands on `#/` (one history step back when the list opened the view, else a replace), never back on a conversation.
- The app's own `stepSession()` scrolled to `#side [aria-current="page"]`, which the Inbox tab now also matches; it now targets `.row-main[aria-current="page"]` (checks updated the same way).
- One merged check instead of a duplicate: the new fleet assertions (tones, hit boxes, long account name at 390/320) live in the existing fleet check. `npm run test:web` now has 200 checks.

## Discovered Work

- None blocking. Possible follow-up (not logged as a ticket): searching a short-only workflow step by its raw id (`execute`) no longer matches on the web list; it still matches by short (`EX`). Low impact.

## Reflection Candidates

- Checks that locate the open row with `[aria-current="page"]` break as soon as any other control on the page carries `aria-current` (here the tabs). Scoping to `.row-main[aria-current="page"]` is the fix; worth a note in the check helpers.

- `AGENTS.md` TUI Rules sentence on the web sharing "the dashboard's words, glyphs and color roles"; `docs/STRUCTURE.md` Web page look; `docs/WEB.md` The list.
