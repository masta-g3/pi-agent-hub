# Workflow expressiveness parity: TUI vs web (read-only audit)

Scope: every workflow fact the TUI draws (fleet modules, selected card field grid, board cards and lane
headings, subagent micro rows, filter) against what `src/web/inbox.ts` exports and `web/app.js` draws.
No source edits were made.

Legend: **A** = unjustified drift, mirror it. **B** = justified by a terminal/browser difference or a documented rule.

## Already at parity (no action)

- Stepper nodes (positioned workflow): shared `fitStepper()`. Row uses compact form at 28 cells (`inbox.ts:425`, `ROW_STEPPER_CELLS` `inbox.ts:133`), card uses full form at 72 (`inbox.ts:372`). Web draws them in `stepperNodes()` (`app.js:~511`), `statusRow()` (`app.js:536-538`), `cardBody()` (`app.js:2193`). TUI: `rosterLines()` `layout.ts:2585`, `detailFieldSections()` `layout.ts:~2706`.
- Lens run: `fitRun()` on the row, `runParts()` on the card (`inbox.ts:280-286`) = TUI `stepperLine()`/`runFieldLines()` (`layout.ts:2387-2429`).
- Pass inside the stepper (`fitStepper` pass rung, `stepper.ts:88`) travels in the parts. Lens-only `pass`, `stages`, `summary` go to card WHERE (`inbox.ts:380-384`, `app.js:2203-2206`) = TUI `whereLine()` `layout.ts:2441-2448`.
- Row status precedence: both call `rowLead()` (`inbox.ts:295-307`, `layout.ts:2600-2612`).
- Lens DOING, DONE/NEXT, lens list window, NOW, LOG, SUB, GOAL-without-ticket: `inboxCard()` `inbox.ts:375-390` → `cardBody()` `app.js:2191-2236`.
- Lens progress meter on non-stepper rows: `inbox.ts:443` → `statusRow()` `app.js:540`; TUI `rosterProgress()` `layout.ts:2562`.
- Positional completion on the step list: `steps[].state` honours `currentStepComplete` (`inbox.ts:445-450`) → card WHERE rail (`app.js:2204`) and stacked-board rail (`app.js:595`).
- Micro-row child step + DOING-else-task: `listChild()` `inbox.ts:261-265` → `microRow()` `app.js:554-564`; TUI `layout.ts:2783-2801`.
- Ticket subtitle on session screen: `app.js:1677`, card context `app.js:2247`.

## Gaps classified A (ranked by user impact)

### A1. Active mode never reaches the list, readout, board or micro rows — HIGH
- TUI: the mode short replaces the step short wherever the step is named, in `accent`: fleet title tail `rosterStep()` `layout.ts:2553-2559` (kept even when the stepper names the step, `layout.ts:2136`), compact/full rails `railCompact()`/`railFull()` `layout.ts:1887-1893, 2163-2171`, board `modeLabel` before the grid `layout.ts:2095-2099`, subagent micro rows `layout.ts:2784`, WHERE `layout.ts:2466`. Doc: STRUCTURE.md line 92 ("the mode short in `accent`"; "a mode short stays").
- Web: snapshot rows carry only base `stepShort`/`step` (`inbox.ts:441-442`); mode exists only in `card.mode` (`inbox.ts:385`), drawn as plain text at the end of card WHERE (`app.js:2206`). `titleFacts()` `app.js:478`, readout `stepPosition()` `app.js:1490-1494`, board cards and `microRow()` `app.js:562` never show it. `listChild()` `inbox.ts:262` also drops it.
- Fix: export `mode` short (live only, as `activeWorkflowMode()` `layout.ts:1882`) on `InboxSession`/`InboxListChild`; prefer it over `stepShort` in `titleFacts`, `stepPosition` and micro rows, styled accent; keep it on the title even when the stepper line is drawn.

### A2. `workflow.activity` (label + pass) is never exported — MEDIUM-HIGH (known lead, confirmed)
- TUI: board card recap falls back to `activityLabel()` when the producer publishes no nodes: `layout.ts:1599`, `layout.ts:1637-1639` ("Writing plan (pass 2)"). Filter haystack includes it: `dashboard-filter.ts:107`. It is retained work state (only `activeMode` is stripped, `status.ts:155-159`).
- Web: `inbox.ts` passes `row.activity` (the tool-call activity, a different field) into `rowLead` only (`inbox.ts:300`); `workflow.activity` appears nowhere in `src/web` or `web/`. A board card or row for a producer without stages shows no "what inside the step" text at all; pass > 1 is invisible.
- Fix: export bounded `activity` (`label`, `pass`) on the row; draw it on board cards (and arguably on rows) when no stepper, exactly as TUI's `stepperLine() || activityLabel()`; add it to `matches()`.

### A3. Step-complete check (`✓`) missing next to the step short — MEDIUM
- TUI: `rosterStep()` appends `glyphs.ready` when `currentStepComplete` (`layout.ts:2558`); fleet title rows and micro rows. Doc STRUCTURE.md line 92 ("checked when complete").
- Web: `titleFacts()` prints `stepShort` bare (`app.js:478-484`); readout `stepPosition()` prints name + `n/m` with no check (`app.js:1490-1494, 1532`). Data is present (`steps[active].state === "done"`, `inbox.ts:448`), so this is page-only.
- Fix: in `titleFacts`/readout/micro rows append `✓` when the active entry of `steps` is `done` (micro rows need a `complete` flag in `listChild`).

### A4. Web search misses workflow text the TUI filter matches — MEDIUM
- TUI `filterHaystack` `dashboard-filter.ts:92-111`: lens `doing`, every stage label, `workflow.activity.label`, ticket description, agent name/task, cwd basenames.
- Web `matches()` `app.js:809-812`: title, group, ticketId, subtitle, step, attention text only (children: name/text). Typing "Writing plan" or a stage name finds nothing on the web.
- Fix: include the row's `line.text`, stepper label/part text, activity label (A2) in `matches()`; optionally a bounded `search` string from the server mirroring `filterHaystack`.

### A5. Orchestrated ticket identity on child micro rows and orchestrator marker — MEDIUM (for run users)
- TUI: a run's ticket runner is named `⊛ <ticket>` kept whole instead of agent name (`layout.ts:2789-2790`, `render-model.ts:1209-1213`); orchestrator parents get a muted `⊛` after the title (`layout.ts:2857-2861`).
- Web: `listChild()` names `agentName ?? title` (`inbox.ts:264`); `inboxChildRow()` same (`inbox.ts:332`); no orchestrator flag. Several runners read as identical "worker" rows.
- Fix: export `orchestratedTicket` on children and `orchestrator` on rows; use it as the micro-row name.

### A6. Board card loses ticket context, overall progress and full stepper labels — MEDIUM-LOW
- TUI board card (≥100 cols) `adaptiveCardLines(board)` `layout.ts:1585-1602`: line 1 `ticketId · subtitle`; line 2 stepper in **full** form + `· ▪▪▪▫ 3/8 unit` square progress bar (`boardProgressBar()` `layout.ts:1629-1635`).
- Web board card = `listRow(…, board)` (`app.js:578-596`) → `statusRow()`: the snapshot's row stepper, fitted **compact** at 28 cells (`inbox.ts:425`) and merely wrapped (`app.js:538`); with a stepper the progress meter is omitted (`app.js:536` returns before `progress`); no ticket/subtitle line.
- Partly B: the web board card shows the request/fault line where TUI shows the recap — web is richer there. Square bars are documented board-only for TUI (AGENTS.md "Keep square progress bars board-only") — the web may use its own meter, but the count itself should not vanish.
- Fix: send a full-form board stepper (or the card-form parts) for board use, keep the progress count beside it, add the ticket context line.

### A7. Lens progress unit dropped — LOW-MEDIUM
- TUI: lens-only WHERE count names its unit (`2/6 committed`, `layout.ts:2444-2445`; doc STRUCTURE.md line 94 "its count names the progress unit"); board bar adds unit (`layout.ts:1633-1634`).
- Web: `progress` strips `unit` (`inbox.ts:443`, type `inbox.ts:45`); readout `taskCount()` `app.js:497` and row meter print bare `n/m`.
- Fix: carry bounded `unit`; append in the readout tasks segment when there is no workflow rail.

### A8. Lane heading shows the short code, TUI shows the step name — LOW
- TUI lane title = `(step.label ?? step.id).toUpperCase()` (`render-model.ts:854-856`), e.g. `EXECUTE 3`.
- Web: `lane.short ?? lane.title` (`app.js:2768`) → `EX 3`; the name survives only in `aria-label`. Not documented. Columns (1200+) have room for the name; at least use it there or as the title attribute.

### A9. Run on a board card in a canonical lane loses its label — LOW (edge case)
- TUI: a run "names itself, since nothing else does" (`layout.ts:2384-2392`, inline label when `run && !labelled`).
- Web: `board === true` omits the label for every stepper (`app.js:537-538`); only OTHER ACTIVE (`"unnamed"`) prints it. Doc STRUCTURE.md line 97 describes exactly this, but it was written for step steppers; a session with workflow steps but no stages and a `lens.run` lands in a canonical lane and shows unlabeled ticket nodes.
- Fix: send whether the stepper is a run (`kind: "run"`) and always label runs.

### A10. Card shows DONE/NEXT beside an open request — LOW
- TUI hides DONE under a ready handoff and NEXT under any request (`layout.ts:~2691-2696`; doc line 94).
- Web `cardBody()` shows both whenever no DOING (`app.js:2194-2198`). The conversation owns the request, so NEXT repeats it.

### A11. Archived row without closure: no step marker — LOW
- TUI `archivedMeaning()` `layout.ts:2147-2153`: step short + positional marker. Web `titleFacts()` prints `stepShort` only (`app.js:478`).

## Gaps classified B (justified)

- **Board positional grid under lane headers** (`layout.ts:2072-2099`, `1136-1152`): web columns *are* the place; stacked lanes print a rail (`app.js:595`). Documented STRUCTURE.md line 97 ("stacked lanes … add the printed step rail, columns … ").
- **Readout owns step position / tasks; summary repeats none** (`app.js:2186-2189`): documented "Each fact once" (STRUCTURE.md line 97). The card WHERE rail still prints steps (`app.js:2204`) — consistent with "WHERE's rail and stages are printed text".
- **No SAID on the summary; no "Thinking…" in card NOW**: the conversation and its activity line show them (`app.js:1688-1694`); documented line 96 ("the summary has no SAID").
- **Model tag on micro rows** (`layout.ts:2786-2792`): TUI spare-room only; web keeps micro rows lean. Low value.
- **List window 12 vs 7 items, "Show more" fold** (`inbox.ts:120-122`, `app.js:2215-2221`): web has scroll + tap; fine.
- **Card mode text uses `label ?? short`** (`inbox.ts:385`) vs TUI short: web has room; richer, not a regression (but see A1 for everywhere else).
- **Status-evidence `workflow` fact** (`status-evidence.ts:37, 74-84`, "producer step 2/5 · fresh") not in web `details`: `inboxDetails()` deliberately takes only tmux/heartbeat/read (`inbox.ts:215-227`); step position is the readout's fact. Arguably the "retained from last fresh heartbeat" freshness is lost — borderline, low.
- **Wide fleet rails at ≥120 (`railFull`)**: used only for lifecycle (non-module) rows; web uses one row shape.
- **Web board card shows request/fault line instead of the recap**: web choice is more actionable on touch; TUI board relies on the title-row glyph.

## Suggested order
1. A1 mode + A3 check (one change set: step label everywhere = mode short ?? step short, + ✓).
2. A2 activity (row + board + search) with A4 search widening.
3. A5 orchestrated identity.
4. A6/A7 board recap fidelity and unit.
5. A8–A11 polish.
