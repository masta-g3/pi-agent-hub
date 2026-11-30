**Feature:** web-parity-002 → Readout and summary
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** agent-managed, branch `web-parity-002`
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Readout and summary

**Status:** done. Verified with `npm test` (1958 pass) and `npm run test:web` (98 checks, no skip warning). Evidence: `agent-work/tickets/web-parity-002/` (notes and 8 screenshots).

Move model and effort into the readout, make every session screen show each fact once, and cut the phone reply area to two rows. Parity map rows A7 to A10 and A13. Mockup sections 1, 3 and 4; design spec sections 1, 2 and 4.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Behaviour

### Readout: three sibling buttons
- **Summary button:** state glyph and word, step short with position, task meter with count, context, then the chevron (`▾`, `▴` when open) directly after these readings. Opens the summary host for the width.
- **Subagents button:** `↳N` in the live tone, only while a child runs. Opens the subagents panel.
- **Model button:** the model's short tag and the effort word, mono, accent colour, no border, at the right edge. Opens the model panel. Accessible name "Model <tag>, thinking <level>". Hover underlines. In a subagent's view it is plain muted text, not a button.
- A gap separates the three; each has a 44px hit height. Never nested buttons.
- **Stable nodes:** the model button lives in its own keyed slot, rebuilt only when the model or effort changes, never when context, tasks or state update; the panel anchors to it. A heartbeat between press and release must not replace the button under the finger (the F1 class of bug).
- **The readout shows at every width, including the wide layout with the summary in the margin.** This reverses the earlier rule that the margin replaced the readout line: the margin summary no longer carries the instruments, so the readout is their only home, and the model control is always reachable.
- **Context at every width:** percent always; meter cells from 760. At or over 80 percent it takes the warning tone and never drops.
- **Narrow drop order:** the whole task reading (cells and count together), context cells, the `CTX` word, `↳N`, step position. State, context percent and model never drop. A task count never shows without its cells. (Changed in review by parent decision: the approved mockup at 390 shows no task reading and keeps the step position; a bare count beside the step read as its position.)

### Model panel
- From 760: a popover 320px wide, right-aligned under the model button. Below 760: a bottom sheet capped at 60dvh.
- Rows 44px, mono: the current model first, marked; then up to four more in the order the bridge returns; then **All models…**, which swaps the short list for the full list with a filter field. No provider column; a provider subheading only when the visible rows span more than one provider.
- One effort strip under the list: only the chosen model's levels, the selected one filled.
- Footer: the note ("From the next turn"; while the agent works "For the rest of this run") and **Apply**, disabled until something changed. No Cancel: Esc, a tap outside or a swipe down closes.
- Keys: `↑`/`↓` models, `←`/`→` effort, Enter applies.
- The panel shows its own receipt; the receipt keeps the full model id.

### Removed
- The model and effort keys beside the reply box, the phone tool row under it, and the `focus-within` rule that showed it. The reply area is the box and its send buttons.
- From the summary: the title and state line, the instrument grid (STEP, TASKS, CTX, SUB), the model line, the CONTEXT row, and SAID. Remove the detail projection's `lastMessage` and any field nothing reads any more, with their tests.

### Summary: each fact once
Fields, in this order, in all three hosts; a label never shows without a value:
1. Lifecycle line, only when not Active ("Backlog", "Archived · Done").
2. Ticket id and subtitle, when present.
3. No request block: the conversation already shows the request and its answer form or handoff. (The list row and the dashboard card are where a request shows outside the conversation.)
4. GOAL. 5. DOING, else DONE and NEXT. 6. NOW (kept although the conversation's activity line also names the live tool: the summary can be open with the conversation scrolled away; this is the one named exception).
7. WHERE: one printed line, no boxes: the step rail (`✓PL ●EX ·RV`) and the lens stages, then repo and branch; below 400px of card width repo and branch wrap under the rail.
8. The lens list window, as today.
9. LOG: the three entries the server sends, no "Show more".
10. SUB: running children by name, or the count of the others; the label opens the subagents panel.
- Data has no borders: the rail and stages are text. Field labels sit in one fixed column (`--label-col: 6ch`, a new token).
- **Actions** keep today's set (Compact, Reload, Archive… or Restore, Backlog) in this ticket; web-parity-004 reduces them to three keys. The action row is pinned at the bottom of the host.
- **Drop-down host (760 to the margin threshold):** max height 50dvh; the body scrolls; the action row stays visible.

### Phone reply area: one composer row plus at most one chip strip
- The composer row: the box and Send (or Stop, or Queue and Steer).
- One strip above the box, only when it has content: Mark read first, then Next and configured shortcuts, then the workflow steps while the box is empty and focused. It scrolls sideways with a fade at the end; it never wraps to a second row.
- The skill completion list floats above the dock and adds no row.

## Acceptance Criteria

- [x] Model and effort change from the readout at every width, including the wide layout with the summary in the margin; the reply area has no model control. (Phase 1 checks.)
- [x] Tapping the readout's instruments opens the summary and tapping the model opens the model panel, never the other. (Phase 1 checks.)
- [x] The model panel fits without scrolling the page: at most five models at rest, one effort strip, Apply. (Phase 1 checks.)
- [x] In the session pane, state, step position, task count, context and model each have one owner, the readout; the summary repeats none of them, and the last message appears only in the conversation. (Phase 2 checks.)
- [x] LOG shows three entries without a control. (Phase 2 check.)
- [x] At 760 the open summary leaves its actions reachable without scrolling the page. (Phase 2 check.)
- [x] On a phone the reply area is one composer row plus at most one chip strip. (Phase 3 checks.)
- [x] No file under `src/tui/` changes. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md` "Web page look": the each-fact-once rule and who owns which fact. **Resolved:** the entry names the owners (readout: state, step position, task reading, context, model; conversation: request, latest message), NOW as the one exception, the readout's three sibling buttons, the drop order, data without borders and `--label-col`.
- A fixed-value harness answer (`loadModels` returned `thinking: "high"` for every session) made the model panel disagree with the readout in a screenshot. **Resolved:** one sentence in `docs/DEVELOPMENT.md` "Phone inbox checks"; the harness now answers from the session's row.

## Execution Notes

- **Drop order by measure, not container query.** The model's width at the right edge varies, so fixed container breakpoints dropped too much or too little. `fitReadout()` measures the line on each sync and on resize and adds `drop-*` classes in the Behaviour order.
- **Readout is synced, not rebuilt.** The band no longer keys on readings; `syncReadout()` syncs three keyed parts (summary, `↳N`, model) and the summary's own segments, so a heartbeat never replaces the model key under a press.
- **Help gained a Model group** (`↑`/`↓`, `←`/`→`, `Enter`) on desktop and "The model on the readout" on touch.
- **Detail projection:** `card.progress` and `card.model` (full id line) removed with `interaction.lastMessage`; `modelTag` and `thinking` stay for the readout. The harness bridge still returns `lastMessage`, and a check asserts it never shows.
- **Bug found by the screenshots and fixed:** the merged strip printed `undefined` when no Next key existed; a check now asserts the strip holds keys only.
- Screenshots and notes: `agent-work/tickets/web-parity-002/` (20 PNGs, `notes.md` with 6 differences from the mockups).

## Review

- **Parent decisions applied:** (1) drop order changed to the whole task reading, context cells, `CTX` word, `↳N`, step position, with a check that a task count never shows without its cells; (2) the panel opening on "high" against a readout's "low" was the harness: its `loadModels` always answered `thinking: "high"`. Pi's `models` read returns the session's own model and level (`src/extension/session-interaction.ts`), and the page seeds the panel from it. The harness now answers from the session's heartbeat model; (3) WHERE parts wrap whole with their `│` drawn before each part and clipped at a line's start, so a separator never ends or starts a line (checked at the card's width and at 150px), and a part longer than the line wraps inside itself.
- **code-critic (2 passes, job 6bebab23):** fixed: a filtered-out choice could still be applied with Enter; the skill list covered the chip strip (now anchored above the dock); the popover lost its anchor on resize and stayed a popover below 760 (now placed on every render and resize, closed across the tablet step); page keys (`a`, `p`) acted while the popover was open; focus was not returned to the model key after Apply, Esc or a tap-outside dismissal; a long model tag could crowd out the summary key and cut the effort word (tag capped and ellipsized, effort kept whole). Each has a check.
- **Deferred:** the summary key can shrink under a held press when a large context jump changes the line's width mid-press, and crossing the 760 step rebuilds the band. Both are edge cases outside the F1 model-key requirement; the model key itself is stable.
- Ticket artifacts reduced to `notes.md` and 8 screenshots (chat-390, model-390, model-760, summary-1440, light and dark), retaken after the fixes.

## Discovered Work

- **Summary-button press lost when the readout reflows (for `web-019`, tap across a dock rebuild).** Cause: the summary button's width comes from its readings, and `fitReadout()` re-measures on each sync and resize. A large context change during a held press (code-critic reproduced 9% → 100% at 407px) narrows the button, so release lands outside it and no click fires. Crossing the 760 width also rebuilds the band (its key includes `pad.matches`), which replaces both readout buttons. Impact: low; the tap only opens a view and changes nothing. The model button is not affected: its part is keyed only on tag, level and target, and the held-press check passes at 390 and 760. Evidence: code-critic job 6bebab23, first pass, finding 2.
