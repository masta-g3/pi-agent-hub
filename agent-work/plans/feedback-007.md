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

- [x] Desktop: choices on the left and the selected option's preview on the right, visible without a click; about 60 monospace columns fit. For a questionnaire with previews, header, rule, form, You, folds and dock keep the same wide edges across pages in overview and conversation; messages keep their reading measure.
- [x] Before a choice the preview shows the recommended option, else the first with a preview, and names it. Showing a preview never selects; hover changes nothing.
- [x] Tablet and phone: the preview sits under the choices with its first lines and `Show all N lines`; long lines scroll sideways inside the preview, never the page.
- [x] A question without previews has no empty preview area: the choices use the full width. An option without a preview never shows another option's.
- [x] `Compare` shows two or more previews side by side, or switched on a phone, without changing the answer.
- [x] Several questions show their position, topic and how many are unanswered; a single question stays simpler.
- [x] Answered: what the user chose or typed stands out, with notes under it; opening a question shows all its options and descriptions. Partly answered and cancelled read clearly.
- [x] Interrupted: `Not answered. The session restarted. Reply to continue.` with the original question folded, only from feedback-001's fact.
- [x] An open question is on the page once: no transcript copy beside its form.
- [x] Overview: the question comes before the user's earlier message. That line (`You · 3m …`) shows only in the overview, and only when the page does not already say it; the conversation never adds it.
- [x] Choosing never sends or moves on by itself. Every key, note, draft, `Reply instead`, receipt and guard of today still works; Esc never declines.
- [x] No jump in the choices when the selection changes; 44px targets; right at 390, 820 and 1440 in light and dark.

## Reuse

`questionForm()`, `exchangeBody()`, `requestBlock()`, `syncDockBar()` and the preview in `web/app.js`; `src/core/question-text.ts`; tokens and controls in `web/app.css`; the question checks in `scripts/web-check.mjs`.

## Approach

- Port the mockup's structure and spacing, not its code. The form keeps its identity through polls: selection, notes, typed text, focus, caret and scroll survive a redraw.
- Two columns depend on the form's own width, not the window's: a list beside the page or a pane narrows it.
- feedback-006 owns the overview's time order without a question; here only the question state changes.

## Implementation Phases

### Phase 1: Form
- [x] Write failing web checks for preview placement, choice, no-preview and widths
- [x] Build choices with the preview, progress and compare (390/820/1440 browser cases plus form, key and note checks passed)

### Phase 2: History
- [x] Write failing web checks for answered, partial, cancelled, interrupted and no duplicate (reused both exact-call deduplication checks)
- [x] Build the answered record and the folded original (browser cases passed, including maintaining the pressed line)

### Phase 3: Overview
- [x] Put the question first and show the user's line only where it adds something (verified all three widths and no prompt repetition in the conversation). Keep the shared `you` part: feedback-006 owns adding actual message times; this tip's `lastPrompt` is text only, so it cannot show a truthful age on its own.

### Phase 4: Check
- [x] Compare each state with the mockup at 390, 820 and 1440, light and dark, and fix differences (Playwright, 17 states × 6 views; `agent-work/tickets/feedback-007/web-*.png`). Keep Hub's real headers, dock and request actions independent of the form. Review correction: the whole questionnaire owns the wide layout. The tablet shows seven lines, phone four, with Scroll sideways only on overflow.
- [x] Run the existing question, note, draft, receipt and key checks unchanged unless the approved look changes them (the longer shortcut legend split Back and Next at 1180; moved the legend to its own line and the original check passes)
- [x] Update CHANGELOG and `docs/WEB.md`
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time (2,693 passed, 1 optional SDK check skipped; package passed; all 650 browser checks passed with four workers. Two timing failures at the default concurrency also passed individually.)

## Review verification

- At 1440 the header, rule, form, overview prompt, folds and dock share x=472–1408 throughout the questionnaire, including pages without examples. The two wide screenshots were retaken. Only conversation messages stay at their reading width.
- Verified long examples and labels, phone comparison, number keys from deep in an example, focus and scroll on poll, paste, IME, leaving a completed form, and questions arriving during a reply. Chromium exposes the disclosure and its link separately in the accessibility tree; Space, Enter and Tab were checked in the browser.
- Serial checks: `npm test` 2,693 passed, one optional SDK proof skipped; `npm run package:check` passed; `WEB_CHECK_WORKERS=4 npm run test:web` passed all 657 checks after the final fix.

## Reflection Candidates
- Resolved: `docs/STRUCTURE.md` now covers questionnaire-wide edges, progress, preview choice and observation, Compare, keyed updates and exact-call history disclosures. `docs/WEB.md` clarifies keyboard focus, pasted line breaks and explicit sending. No change to `AGENTS.md` or `docs/FEATURES.md`: their answer instructions describe the terminal dashboard.
- Integration check for commit (feedback-006, `ccf7700`): keep `syncPreview()`’s `asked` after `request` and the question-first checks. The integration tip still puts it before the form and uses an unaged `you` there; only `timeline()` renders `words.lastPromptAt`. Reuse that age when known on the question’s one `You` line, and verify it after merge. Its agent text is still a `Latest message` fold, not the ordinary timeline. Keep ordinary time order, earlier messages, ticket map, `stayAfterReply()` and the existing answer/Mark read advance rules. Retain both sets of guidance in the overlapping Web and Preview entries. No merge or code changes during reflection.

## Discovered Work
