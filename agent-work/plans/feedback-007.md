**Feature:** feedback-007 → Question design
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-007-29bde33d1d9f/hub, branch `feedback-007`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

Builds after feedback-001 and feedback-002 are merged: they change the same request, transcript and overview code, and feedback-001 supplies the interruption fact.

## What You'll Get

**Changes**: agent questions on the web are easier to read, compare, answer and look back at.
**Looks like**: the approved mockup, `agent-work/decks/question-design.html`, approved 2026-12-26. Its Proposed side is the agreed look for every state in its menu.
**Adds**: nothing new; existing tokens, controls, font and glyphs.
**Removes**: previews stacked between choices, the raw numbered list for an open or interrupted question, repeated descriptions in answered history.
**Not included**: the dashboard's question form, new keys, question data the history does not hold (it has no previews).

## Acceptance Criteria

- [ ] Desktop: choices on the left and the selected option's preview on the right, visible without a click; about 60 monospace columns fit.
- [ ] Before a choice the preview shows the recommended option, else the first with a preview, and names it. Showing a preview never selects; hover changes nothing.
- [ ] Tablet and phone: the preview sits under the choices with its first lines and `Show all N lines`; long lines scroll sideways inside the preview, never the page.
- [ ] A question without previews has no empty preview area: the choices use the full width. An option without a preview never shows another option's.
- [ ] `Compare` shows two or more previews side by side, or switched on a phone, without changing the answer.
- [ ] Several questions show their position, topic and how many are unanswered; a single question stays simpler.
- [ ] Answered: what the user chose or typed stands out, with notes under it; opening a question shows all its options and descriptions. Partly answered and cancelled read clearly.
- [ ] Interrupted: `Not answered. The session restarted. Reply to continue.` with the original question folded, only from feedback-001's fact.
- [ ] An open question is on the page once: no transcript copy beside its form.
- [ ] Overview: the question comes before the user's earlier message. That line (`You · 3m …`) shows only in the overview, and only when the page does not already say it; the conversation never adds it.
- [ ] Choosing never sends or moves on by itself. Every key, note, draft, `Reply instead`, receipt and guard of today still works; Esc never declines.
- [ ] No jump in the choices when the selection changes; 44px targets; right at 390, 820 and 1440 in light and dark.

## Reuse

`questionForm()`, `exchangeBody()`, `requestBlock()`, `syncDockBar()` and the preview in `web/app.js`; `src/core/question-text.ts`; tokens and controls in `web/app.css`; the question checks in `scripts/web-check.mjs`.

## Approach

- Port the mockup's structure and spacing, not its code. The form keeps its identity through polls: selection, notes, typed text, focus, caret and scroll survive a redraw.
- Two columns depend on the form's own width, not the window's: a list beside the page or a pane narrows it.
- feedback-006 owns the overview's time order without a question; here only the question state changes.

## Implementation Phases

### Phase 1: Form
- [ ] Write failing web checks for preview placement, choice, no-preview and widths
- [ ] Build choices with the preview, progress and compare

### Phase 2: History
- [ ] Write failing web checks for answered, partial, cancelled, interrupted and no duplicate
- [ ] Build the answered record and the folded original

### Phase 3: Overview
- [ ] Put the question first and show the user's line only where it adds something

### Phase 4: Check
- [ ] Compare each state with the mockup at 390, 820 and 1440, light and dark, and fix differences
- [ ] Run the existing question, note, draft, receipt and key checks unchanged unless the approved look changes them
- [ ] Update CHANGELOG and `docs/WEB.md`
- [ ] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
Question entries under **Web page look** in `docs/STRUCTURE.md`.

## Discovered Work
