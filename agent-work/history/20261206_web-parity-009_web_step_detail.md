**Feature:** web-parity-009 → Web step detail
**Branch:** `web-parity-009` → `web-parity-integration` (epic `web-parity-000`, second wave)

# Web step detail

The web now says what the terminal says about each workflow step.

## Implemented

- **Snapshot (`src/web/inbox.ts`):** rows carry `mode` (live mode short; absent when stopped, as `activeWorkflowMode()`), `stepDone` (`currentStepComplete`), `stepAt` (active index + 1, kept when complete), `activity`, `progress.unit`, and `search` (the dashboard filter's `searchableValues()`, each value bounded to 120 chars, empties dropped). Micro-row children carry `mode`/`stepDone`. The card's DOING falls back to the activity when the lens has none.
- **Shared wording:** `activityLabel()` moved from `src/tui/layout.ts` to `src/core/stepper.ts`; the dashboard board and the web both call it.
- **Page (`web/app.js`, `web/app.css`):** `stepLabel()` names the step as `rosterStep()` does (mode short in accent, else step short, plus `✓`) on the title, readout and micro rows; a row with a stepper keeps a mode on its title. The readout owns the mode (full label as `title`); the summary's WHERE no longer shows it. A board card with no stepper and no status line shows the activity (`.recap`); request/fault lines win. The task count names the unit without a workflow rail; `fitRows()` drops the unit before the meter. Search also matches `search`.
- **Docs:** `docs/STRUCTURE.md` web entry and Web page look.

## Deviations

- Unit drop step (`drop-unit` before `drop-tasks`) added because `2/6 committed` hid the whole meter at 390px.
- The WHERE separator check moved out of the one-owner check, since the mode was WHERE's second part.
- `search` is built without the tree: listed rows are their own cockpit owners.
- Review: the board recap first reused the chat's `.activity` class (flash, small type); renamed to `.recap` and guarded by the board check.

## Verification

`npm test` 2068 pass; `npm run test:web` all pass. New web checks fail on the old page code.

## Reflection

No durable guidance changes. `web-markdown` "hostile long input parses in linear time" failed only at load average ~90; no action.
