# Session sheet

**Feature:** web-polish-007 → Session sheet
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-007`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

A preview and a conversation share one centred reading column on a raised sheet, with a two-row header. Opening one from the other no longer shifts the text. Mockup group C (Bolder).

## Sources of truth

- Look: "Recommended" in `agent-work/decks/web-polish-mockups.html`; exact values in `agent-work/tickets/web-polish-001/findings.md`; working CSS in `mock.css` and element moves in `arrange.js` beside it, selectors `body[data-c]` and `body[data-c=b]`. The deck wins on visual values.
- Behaviour: today's page and `docs/WEB.md`, except the changes listed here.
- `mock.css` is study material. Fold its values into the existing rules and tokens in `web/app.css`, replace the old rules, and delete what becomes unused. Do not add a second layer of overrides, `body[data-…]` switches or `!important`.

## Reuse

- The summary's in-place host that opens under the readout from 760 today; the bottom sheet below 760.
- The palette command for All actions; `fitReadout()`; the sticky-height measurement `--band-h`.

## Changes

- `#stage` is the sheet: `--paper`, rounded and inset from 900, edge to edge on a phone.
- One column (`--column`, prose at `--measure`) for header, text, request and reply box, in preview and conversation alike.
- Header: title with its group under it, then Actions, next request, search and the live dot; second row with state, step, tasks, context and model above one hairline. The recessed strip goes.
- **The fixed summary column from 1440 goes.** The summary opens in place from the title or the readings at every width from 760, and as a sheet below. Remove the margin mode: `inMargin()`, `--card-place`, `--card-w`, `--column-wide`, its grid and its checks.
- `i` opens the summary, then folds and unfolds its Details, as today below 1440. The title and the readings open and close it in place; Back and Close close the phone sheet.
- **Actions** in a conversation's header opens All actions. The summary keeps its own keys.
- A preview has no interactive summary, model key or Actions: it shares only the column, header look and spacing (`arrange.js`), and keeps its Details and Conversation. The passive split preview reads `state.paneDetail`, not `state.detail`.
- `study.mjs` opens the summary only below 1440. Make it click `.ro-summary` whenever the summary is not visible, so the Sparse summary scene compares.
- Quiet running line with a soft plate, message bubbles, code, tables and tool lines as drawn. Empty session: the small top-aligned line.
- Preview: Details and Conversation sit together under the content.

## Must not break

- The live follow behaviour from web-polish-004: `follow()`, `atEnd()`, `holdRoom()`, `openStart()` and all "live activity" checks. The held height depends on the header's height: remeasure it.
- Readout dropping order and one owner per fact; the summary's live updates without losing focus; subagent view read only; Back and sheet history.
- Resizing or hiding the list keeps the conversation, the draft and the message being read.
- 44px targets, visible focus, forced colours, reduced motion, 200% text size, no sideways scroll at 340 to 430.
- One filled control per screen. Producer text only through text nodes. CSP stays `default-src 'self'`.
- Updates patch only what changed: no rebuild of the reply box, transcript or a row under a finger.

## Implementation Phases

### Phase 1: Checks

- [ ] Update the browser checks that state the old look, and add failing ones for the new
  Shared left and right edges (1px) for title, text, request and reply box in preview and conversation, and no shift between them. At 760, 1180 and 1440 the summary opens by click and `i`, closes by click, and `i` folds Details. No margin column at 1440.

### Phase 2: Build

- [ ] Sheet, column and header
- [ ] Summary on demand at every width; delete the margin mode
- [ ] Transcript, running line and empty state
- [ ] Preview layout

### Phase 3: Compare

- [ ] Put the built screens beside the deck's Recommended pictures and look at them
  Scenes Passive preview, Running conversation, Sparse summary, 390 and 1440 wide, latte and mocha. `study.mjs` with `VERSION=before` captures the built page over the same fixture. List every visible difference, then fix it or give the reason.
- [ ] Look at 820 and 1180, a short phone (390 × 667) and the page's own grey palette
- [ ] Update `docs/WEB.md` (Layout by width, Chat, Session summary, Keys and help) and `docs/STRUCTURE.md` "Web page look" (readout, layout, transcript)
- [ ] Pass `npm test` and `npm run test:web`

## Acceptance Criteria

- [ ] Moving between a preview and its conversation keeps title and text on the same left and right edges. (Phase 1)
- [ ] No empty side column at any width; the summary is one click or `i` away. (Phase 1)
- [ ] Live following, reading position and drafts behave as before. (existing checks)
- [ ] The built screens match the Recommended pictures at both sizes and both themes, or each difference has a reason. (Phase 3)
- [ ] Contrast, target size, overflow and all other browser checks pass. (Phase 3)

## Out of scope

The question form, handoff card and reply box styling (009); rows (008).

## Discovered Work
