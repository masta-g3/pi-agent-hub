**Feature:** feedback-004 → Model search
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-004-de2b90d5d58f/hub, branch `feedback-004`
**Start branch:** `feedback-integration`
**PR target:** `feedback-integration` (one epic PR into `main`)

## What You'll Get

**Changes**: the web model panel opens with search ready and the models you use most on top.

**Looks like**

```text
[ Filter models...            ]
o claude-opus-5-6    current
o claude-opus-5-5
o gpt-6.3-astra
o gpt-6.1-sol
o claude-sonnet-5-5
All models...
```

**Adds**: nothing new. The order comes from the usage counts Hub already receives.
**Removes**: the need to press `All models…` before searching.
**Not included**: the dashboard, which has no model picker; favourites; reading conversations.

## Acceptance Criteria

- [x] The filter shows as soon as the models load, and typing searches every model Hub lists, not only the five shown.
- [x] At rest the current model is first, then the most used by messages in the last 30 days, five rows in all; `All models…` still shows the rest.
- [x] A model used under two providers ranks per provider; unused models keep today's order after the used ones.
- [x] Without usage data the order is today's.
- [x] On a phone the keyboard does not open by itself; with a hardware keyboard the arrows and Enter work at once, as today.
- [x] Clearing the filter returns to the short list; Apply never acts on a hidden choice.

## Reuse

- Panel: `openModels()`, `shownModels()`, `modelKeys()`, `renderModels()` in `web/app.js`.
- `GET /api/sessions/<id>/models` in `src/web/server.ts`, `deps.usage()` and the daily rows in `src/core/usage.ts`.

## Approach

- The server adds the use order to the models answer, matching exact `provider` and `model` ids; the page only picks rows. Send ranks, not counts.
- Rows are grouped by provider today, which would break a use order. At rest show the ranked order and put the provider on the row only where more than one provider shows; the full and filtered lists keep provider headings. When no listed model has use, keep today's slice-then-group path exactly. Rows, arrows and Apply all read the one shown list.
- Hub's bridge lists at most 500 models inside a byte budget and reports the rest. Keep the existing `N more not listed` line, and show it with any filter text. Do not change the bridge.
- Set the first focus once per open: with a fine pointer or hardware keyboard, typing reaches the search and the arrows and Enter still act; on a phone a non-text part of the panel takes it. `All models…` must not focus the filter on a phone.
- Keep the filter node while typing, so focus, caret and input-method text survive a redraw.

## Implementation Phases

### Phase 1: Order
- [x] Write a failing server test for rank, ties, provider pairs, the 30-day edge and no usage
- [x] Add the use order to the models answer

### Phase 2: Panel
- [x] Extend the web checks for search at rest, order, keys, clearing and phone focus
- [x] Show the filter at once and rank the short list

### Phase 3: Check
- [x] Update CHANGELOG and `docs/WEB.md`
- [x] Run `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
The Readout entry in `docs/STRUCTURE.md` does not say how the model panel takes focus and orders its rows.

## Discovered Work
None.

## Execution Notes

- A letter typed on a row moves to the search, so a hardware keyboard searches on touch devices too; the page cannot detect such a keyboard beforehand.
- In an empty search, left and right still change the effort; in typed text they move the caret.
- Clearing the filter returns to the short list also after `All models…`.
- Checks: `npm test` 2,649 passed and 1 skipped, `npm run package:check` passed, all web checks passed.
