# Find your way

**Feature:** web-polish-013 → Find your way
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-013`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

Groups B, D, E and F of the flow study, approved by the maintainer on 2026-12-23. Evidence: `agent-work/tickets/web-polish-002/findings.md` ("Search scope", "Rotation", "Unlabelled access", "Board") and groups B, D, E and F in `agent-work/decks/web-polish-flows.html`. The mock frames there are the visual reference.

## Behaviour

**B. Search finds your prompt.** In an open conversation, typing in the palette lists the loaded prompts that match, above the filter:

```text
backup
Your prompts in Docs refresh
  01:07 AM  Can we restore from backups?
Filter
  Filter sessions by "backup"
```

A tap goes to that prompt, as Jump to turn does. The existing filter entry reads `Filter sessions by "…"` everywhere.

**D. Rotation keeps your place.** Today the page restores the first visible block at its old offset. After rotation only three pixels of that block were above the reply box. Now: keep the offset when the block's first line still fits between the header and the reply box; else put that first line just under the header.

**E. Names.** On the phone, the conversation header shows `Actions`, as on wider screens. The green glyph and count become `Helpers 2`. The word is Helpers everywhere a reader sees it on the web: readout, preview, summary, list and panel headings, notes, Help. Finished helpers stay reachable from the summary.

**F. Board.** The phone shows the tabs Inbox, Board and Usage. Below 760 the Board page says that it needs more width: `Rotate or use a wider screen`. At 760 the board itself appears, with no extra tap. Stacked lanes (760 to 1199) show the full step name when it fits, else the short code.

## Decisions

- Prompt results reuse `turnItems()`'s prompt entries and `revealTurn()`. No second search, no history loading in the background, no search in assistant replies. Earlier prompts and Latest stay in Jump to turn.
- The default selection keeps today's rule: the first matching session, else the first matching action or Go entry. A prompt is selected by default only when none of those match. So a prompt with the word "rename" never takes Enter from the Rename action. The prompts are listed directly above the filters, so the first row and the selection stay the same.
- Read-only helper conversations count as open conversations. Previews, Inbox, Board and Usage do not.
- A changed conversation or branch drops the prompt results, as `turnsCurrent()` does for Jump to turn.
- The rotation rule lives in the stage ResizeObserver, the one place that restores the reader's place. Live following and a deliberate prompt jump keep their own rules.
- "Subagent" stays in code, routes and the terminal dashboard. Only visible web words change. Screen reader names use the same word.
- In a preview the helper count is text, not a key, so it must not look like one: `2 helpers active`.
- When the phone's readout is too narrow for `Helpers 2`, fall back to today's glyph and count before the model or Next request loses its text. Extend `fitReadout()`'s existing ladder.
- The Board page on a phone is the existing Board route with one centred sentence, not a toast and not a redirect to Inbox. It holds no board data. The palette's Board entry and `S` open it too; the disabled reason goes away.
- The Board's render key includes the width class. Today it holds only the snapshot and filters, so the message would stay after rotation on a quiet fleet. Below 760 no cards are built or fitted.
- Lane names use the lane title the server already sends. No second list of steps.

## Shared functions

Three tickets run at the same time and all touch `syncPreview()` and `cardBody()` in `web/app.js`. 012 owns the interaction and navigation bindings. 013 owns the readout and the helper labels. 014 owns the prompt, the activity fields and the log folds. Stay inside your part.

## Context files

**Core:** `web/app.js` (`paletteItems`, `renderPalette`, `turnItems`, `turnsBinding`, `revealTurn`, `readingAnchor`, the stage ResizeObserver, `renderDetail`, `syncReadout`, `fitReadout`, `cardBody`, `openSubs`, `renderSubs`, `syncPreview`, `viewTabs`, `pageView`, `openView`, `showView`, `renderView`, `boardView`, Help), `web/app.css` (`.lane-name`, `.lane-title`, readout, tabs), `scripts/web-check.mjs`, `docs/WEB.md`.
**Reference:** `docs/STRUCTURE.md` **Web page look** and Phone entries; `src/web/inbox.ts` lane projection.

## Reuse

- `turnItems()`, `turnsBinding()`, `turnsCurrent()`, `revealTurn()` for B.
- `readingTop()`, `readingAnchor()`, `atEnd()` for D.
- `.all-actions` from 760 and `fitReadout()` for E.
- `renderView()`'s view band and the `.empty` paragraph style for F.

## Implementation Phases

### Phase 1: Prompts
- [ ] Add failing checks: a loaded prompt is found, and a tap lands on it.
- [ ] List matching prompts in the palette and rename the filter entry.
- [ ] Check repeats, a branch change, an empty page, a helper conversation and a preview.
- [ ] Check that Enter picks the same item as before when a session or action matches.

### Phase 2: Place
- [ ] Add a failing check for the case in frame C32: 390×844 to 844×390 at Verification.
- [ ] Place the first line under the header when it would fall behind the reply box.
- [ ] Check both directions, a sidebar resize, an open summary, a tall note and following.

### Phase 3: Names
- [ ] Show Actions on the phone and Helpers in every visible place on the web.
- [ ] Check 320, 360 and 390 wide, enlarged text, a long title and a long model name.
  Touch targets stay full size. The title keeps a readable width. Status, model and Next request keep their place.
- [ ] Check that finished helpers open from the summary and that a preview count is not a key.

### Phase 4: Board
- [ ] Show the Board tab on the phone and its width message below 760.
- [ ] Use full lane names on stacked lanes when they fit.
- [ ] Check that rotation swaps the message and the board with no new snapshot.
- [ ] Check 390, 759, 760, 820 and 1200 with long step names; open a card and come back.

### Phase 5: Finish
- [ ] Update `docs/WEB.md` and the in-app Help.
- [ ] Replay goals 13 to 15, 17 to 19, 23 and 24 in the simulator and note the result here.
- [ ] Run `npm test`, then the web checks.

## Acceptance Criteria

- [ ] In an open conversation, typing a word from a loaded prompt lists that prompt, and choosing it shows that exchange. (Phase 1 checks)
- [ ] The palette loads no history by itself, and Enter never runs something it did not run before when a session or action matches. (Phase 1 checks)
- [ ] After rotation or a sidebar change, the first line the reader was at is between the header and the reply box. A reader who follows live text keeps following. (Phase 2 checks)
- [ ] On a phone the reader sees Actions and Helpers by name, with full touch targets, at 390 with normal text. Narrower or enlarged views keep the compact form. (Phase 3 checks)
- [ ] The word for subagents is the same in every place on the web. (Phase 3 check over visible text)
- [ ] The phone's Board tab explains the width it needs, and turning the phone shows the board when it is wide enough. Stacked lanes show full names when they fit. (Phase 4 checks)
- [ ] The existing browser checks pass.

## Out of scope

- A board layout for phones.
- Words in the terminal dashboard.

## Discovered Work

## Reflection Candidates

- `docs/WEB.md` sections on the phone, palette and Board; **Web page look** and Phone entries in `docs/STRUCTURE.md`.
