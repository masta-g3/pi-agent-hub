**Feature:** web-parity-005 → Board and usage
**Branch:** `web-parity-005` → `web-parity-integration` (epic: `agent-work/plans/web-parity-000.md`)

# Board and usage

The web app gains the dashboard's views: a read-only workflow board, the list grouped by repo, usage by period, and live details in the summary. Parity map group "Views"; mockup sections 7 and 8; design spec sections 6 and 7. No write added, nothing new persisted.

## What was built

- **Snapshot** (`src/web/inbox.ts`):
  - `board?: { lanes: [{ key, short?, title, count, sessions }] }` from `boardProjection`. There is one lane per canonical step, empty when no parent is on it, and empty headings stop after 12 steps. OTHER ACTIVE follows when it has rows. Lanes hold parent ids only, and a card keeps the lane the projection gives it. The field is absent unless an Active parent supplies a workflow.
  - Each row gains `repo: { key, label }` from `repoIdentityByOwnerId`. The key is a 12-character SHA-256 prefix of the path.
- **Detail:** `details: { tmux, heartbeat?, read?, placement }` appears only with runtime evidence (parent and child views) and never in the snapshot.
  - The wording comes from `statusEvidenceFacts()` (new, extracted from `statusEvidenceFields()`) and the now-exported `placementReason()` in `src/tui/status-evidence.ts`. Dashboard output and tests are unchanged.
  - `placement` is the tier plus the reason. `read` is omitted when the read state does not apply.
- **`GET /api/usage?period=24h|7d|30d|90d|all`** (`src/web/server.ts`): numbers come from `aggregateUsage()` over the controller's snapshots only.
  - It returns totals and cache savings, at most 30 buckets (`mergeUsageBuckets`), and at most 12 model and 12 project rows. An unpriced row has a `null` cost, and a project is named by its path's last folder.
  - 24h returns `projectsUnavailable` instead of project rows. `limits` carry `pace` and `runOutAt` here only, never in the snapshot.
  - An unknown period returns 400; no data returns `{}`.
- **Page** (`web/app.js`, `web/app.css`):
  - **Routes:** `#/board` and `#/usage` are page routes (`pageView()`). Opening one pushes a history entry and keeps the conversation it left (`state.kept`, tied to that history entry). Back, Esc, the close control (✕ for the board, ‹ for usage) and `S`/`u` again all return to it with its draft. A view does not open during a pending write.
  - **Board:** columns from 1200 (the list hides; an empty lane is half width) and stacked lanes with a printed step rail from 760 to 1199. Below 760 the palette entry is unavailable ("Needs a wider screen") and `#/board` shows the list. Cards are `listRow(…, board = true)`.
  - **Group by repo:** `v`, the palette and a "By repo" chip toggle it. Repo headings show `?N`/`×N` counts and keep tier order inside each repo. In repo mode the tier meter is a reading, not a set of keys.
  - **Usage screen:**
    - Period keys sit in the band, on their own row on a phone. Sections are Limits, Spend (bars as eight height classes, empty days on the baseline), Models, Projects and an update line.
    - Pace words match the dashboard's `renderLimits()`. Until the read for the chosen period arrives the screen shows only Limits.
    - The screen re-reads on entry, on a period change, on a quota change, and every 60 seconds while shown.
    - It replaces the limits sheet; the quota chip opens it.
  - **Details:** the last summary field, folded at rest. A tap or `i` (while the summary is open) unfolds it, and the line updates in place.
  - **Help:** a new **Views** group.
- **Checks:**
  - Unit tests in `test/web-inbox.test.ts` and `test/web-server.test.ts`.
  - Browser checks in `scripts/web-check.mjs`, plus the `view screenshots` mode; the six images and notes are in `agent-work/tickets/web-parity-005/`.
- **Docs:** `docs/FEATURES.md`, `docs/STRUCTURE.md`, `docs/CONFIG.md`, `docs/DEVELOPMENT.md` and `AGENTS.md`. `AGENTS.md` now says no second web board, repo or wording model, and that the usage rule covers the web route.

## Verification

`npm test` passed all 2017 tests. `npm run test:web` passed every check with no skip warning. No dashboard test was edited.

## Discovered Work

- **Board lane key clash (deferred, for the parent to log).**
  - Cause: `projectBoardRows()` in `src/tui/render-model.ts` keys each workflow lane by the producer's `step.id` and the synthetic lane by the literal `"other-active"`. A valid producer step whose id is `other-active` therefore shares a key with the synthetic lane.
  - Evidence: `lanesForBoard()` (dashboard) and `boardLanes()` in `src/web/inbox.ts` (web) both look lanes up by key, so such a step's cards would be listed twice or under the wrong heading in both front ends. Found by code-critic in review.
  - Fix in the owning layer: give synthetic lanes a key a step id cannot take, or mark them explicitly. Not a regression from this ticket.
