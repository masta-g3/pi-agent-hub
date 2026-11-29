**Feature:** web-parity-002 → Readout and summary
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-002`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Readout and summary

Move model and effort into the readout, make every session screen show each fact once, and cut the phone reply area to two rows. Parity map rows A7 to A10 and A13. Mockup sections 1, 3 and 4; design spec sections 1, 2 and 4.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Context files

**Core:** `web/app.js` (`readout`, the model panel and its keys in `composer`, `cardBody`, `cardActions`, the card hosts, the chips part of the dock), `web/app.css`, `src/web/server.ts` and `src/web/inbox.ts` (detail projection: `lastMessage`, `model`, `modelTag`, `thinking`), `scripts/web-check.mjs`, tests under `test/web-*.test.ts`, `docs/FEATURES.md`, `docs/STRUCTURE.md`.

**Reference:** the mockups; `agent-work/tickets/web-parity/now-*.png` (the build before this ticket).

## Reuse

- The `models` and `set-model` requests and routes, the levels function, the receipt that names the full model id: unchanged.
- The one card renderer and its three hosts; the popover fallback to a bottom sheet; `meter()`.
- `keepDockFocus` and the `press()` checks for dock buttons.

## Behaviour

### Readout: three sibling buttons
- **Summary button:** state glyph and word, step short with position, task meter with count, context, then the chevron (`▾`, `▴` when open) directly after these readings. Opens the summary host for the width.
- **Subagents button:** `↳N` in the live tone, only while a child runs. Opens the subagents panel.
- **Model button:** the model's short tag and the effort word, mono, accent colour, no border, at the right edge. Opens the model panel. Accessible name "Model <tag>, thinking <level>". Hover underlines. In a subagent's view it is plain muted text, not a button.
- A gap separates the three; each has a 44px hit height. Never nested buttons.
- **Stable nodes:** the model button lives in its own keyed slot, rebuilt only when the model or effort changes, never when context, tasks or state update; the panel anchors to it. A heartbeat between press and release must not replace the button under the finger (the F1 class of bug).
- **The readout shows at every width, including the wide layout with the summary in the margin.** This reverses the earlier rule that the margin replaced the readout line: the margin summary no longer carries the instruments, so the readout is their only home, and the model control is always reachable.
- **Context at every width:** percent always; meter cells from 760. At or over 80 percent it takes the warning tone and never drops.
- **Narrow drop order:** task cells, context cells, step position, `↳N`, the `CTX` word. State and model never drop.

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

## Implementation Phases

### Phase 1: Readout and model panel
- [ ] Checks first: at 390, 760 and 1440 the readout has three separate buttons; the summary button opens the summary, the model button opens the model panel, and neither opens the other's; context percent shows at 390; drop order at 340; a subagent's readout has no model button; the panel shows at most five models then All models…; All models… shows the filter and the full list; Apply is disabled until a change; arrow keys and Enter work; `press()` on the model button while a context update lands still opens the panel.
- [ ] Implement; remove the dock keys, the tool row and their CSS and checks. Keep the F1 press checks for Stop, Send, Queue, Steer and the chips, minus the tool-row assertions; move the held-press-across-a-context-update check to the readout's model button at 390 and 760; keep the accepted and rejected model receipt assertions with the full model id.
- [ ] Verify: `npm run test:web`.

### Phase 2: Summary
- [ ] Checks first: with the summary open at 390, 760 and 1440, inside the session pane (band, readout, summary; not the list beside it, not the WHERE rail, not receipts, not the transcript) exactly one element each is marked as the owner of state, step position, task count, context and model (use a `data-fact` attribute on those elements and count them); the summary host contains none of them; no SAID label; LOG shows three entries and no "Show" control; WHERE has no bordered elements; at 760 with a long summary the action row is inside the viewport.
- [ ] Unit tests: the detail response no longer carries `lastMessage`.
- [ ] Implement; delete the obsolete code and CSS.
- [ ] Verify: `npm test`, then `npm run test:web`.

### Phase 3: Phone dock and docs
- [ ] Checks first at 390 touch: with no chip to show the dock is the composer row alone; with a request to mark read, or the empty box focused with workflow steps, it is the composer row plus one strip that does not wrap (its height equals one key); Mark read is first; `press()` on Mark read with the box focused still sends.
- [ ] Implement.
- [ ] Screenshots of chat, model panel and summary at 390, 760 and 1440, light and dark, into `agent-work/tickets/web-parity-002/` with a short `notes.md` of differences from the mockups (keep at most 8).
- [ ] Docs: `docs/FEATURES.md` Web app (readout, model, summary fields), `docs/STRUCTURE.md` "Web page look" (each fact once; data has no borders; label column).
- [ ] Verify: `npm test`, then `npm run test:web`, no skip warning.

## Acceptance Criteria

- [ ] Model and effort change from the readout at every width, including the wide layout with the summary in the margin; the reply area has no model control. (Phase 1 checks.)
- [ ] Tapping the readout's instruments opens the summary and tapping the model opens the model panel, never the other. (Phase 1 checks.)
- [ ] The model panel fits without scrolling the page: at most five models at rest, one effort strip, Apply. (Phase 1 checks.)
- [ ] In the session pane, state, step position, task count, context and model each have one owner, the readout; the summary repeats none of them, and the last message appears only in the conversation. (Phase 2 checks.)
- [ ] LOG shows three entries without a control. (Phase 2 check.)
- [ ] At 760 the open summary leaves its actions reachable without scrolling the page. (Phase 2 check.)
- [ ] On a phone the reply area is one composer row plus at most one chip strip. (Phase 3 checks.)
- [ ] No file under `src/tui/` changes. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md` "Web page look": the each-fact-once rule and who owns which fact.

## Discovered Work
