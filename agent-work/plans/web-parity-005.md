**Feature:** web-parity-005 → Board and usage
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-005`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Board and usage

Add the dashboard's views to the web app: a read-only workflow board, the list grouped by repo, usage by period, and live details in the summary. Parity map group "Views". Mockup sections 7 and 8; design spec sections 6 and 7.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

## Context files

**Core:** `src/web/inbox.ts`, `src/web/server.ts`, `web/app.js` (routes, list, summary, the limits sheet and quota chip, palette Go entries, global keys), `web/app.css`, `test/web-inbox.test.ts`, `test/web-server.test.ts`, `scripts/web-check.mjs`, `docs/FEATURES.md`, `docs/STRUCTURE.md`.

**Reference:**
- `src/tui/render-model.ts`: `buildDashboardProjection` already returns `boardProjection` (`lanes: { key, title, rows, parentCount }`, with OTHER ACTIVE), `repoSections` and `repoIdentityByOwnerId`, and `cockpitPlacementById`. `src/web/inbox.ts` already calls it.
- `src/core/usage.ts`: `UsageData`, `aggregateUsage(data, period, metric, breakdown, now)`, `usagePace`, `accountStale`, `windowExpired`, `USAGE_PERIODS`. Pure.
- `src/tui/status-evidence.ts` `statusEvidenceFields` (tmux, heartbeat, read, result) and `RuntimeStatusEvidence` in `src/core/types.ts`.
- `src/tui/usage-view.ts` for wording (`usageTokens`, `usageCountdown`) only; do not import its renderer.

## Reuse

- The projection the dashboard uses, for lanes, repo sections and placement. No second board or repo model.
- `aggregateUsage` for every number on the usage screen. The existing `limitsOf` for the limits part.
- The list row from web-parity-003 for board cards and repo-grouped rows; the palette's Go and Filter groups from web-parity-004 for entry points. Runs after `web-parity-008`.

## Behaviour

### Board (read-only)
- Server: the fleet snapshot gains `board?: { lanes: [{ key, short, title, count, sessions: [id…] }] }`. Cards come from `boardProjection.lanes` unchanged (never reclassify a card). `boardProjection` omits empty lanes and carries full titles, so add the headings: one lane per step of `boardProjection.workflow` (the canonical Active vocabulary) with its short code, empty when the projection has no lane for it, then OTHER ACTIVE when present. Ids only, parents only, pointing at rows already in the snapshot. `board` is present only when `boardProjection.workflow` is: only an eligible Active parent supplies that canonical workflow, so a fleet whose only workflow sessions are in Backlog or Archived has no board. Bounded like the tiers.
- Page: `route()` today recognizes only session routes (`web/app.js` about 122 and 1713). Add `#/board` and `#/usage` as page routes. Opening one pushes a history entry; Back, Esc, the close control, and `S` (board) or `u` (usage) again return to the route the user came from, with its scroll position and draft intact.
- From 1200 wide: lanes as columns across the full width (the list pane hides while the board shows). Lane heading: step short, bold, then the parent count. An empty lane keeps its heading at half width. Group subheadings inside a lane are muted. A card is the list row without its step.
- From 760 to 1199: lanes stacked in one column with lane headings as tier headings; each row keeps its step rail as text after the age.
- Below 760: no board. The palette entry is unavailable with the reason "Needs a wider screen", and `#/board` falls back to the list.
- A tap on a card opens that session; Back returns to the board. No drag, no editing, no board state stored. Subagents do not appear as cards.

### Group by repo
- Server: each snapshot row gains `repo?: { key, label }` from `repoIdentityByOwnerId`. The projection's key is the real path: send a short hash of it as `key`, never the path, and a bounded label.
- Page: `v` and the palette's "Group by repo" toggle it; it shows as a removable chip in the meter row. Repo headings (muted bold, with that repo's request and fault counts) replace the tier headings; inside a repo, rows keep tier order. Page memory, not stored. Filters and search still apply.

### Usage
- Server: `GET /api/usage?period=<24h|7d|30d|90d|all>` returns bounded plain data built with `aggregateUsage` (cost and tokens; breakdown by models and by projects): totals, cache savings, at most 30 buckets (the aggregation's own hourly, daily or weekly buckets for the period, reduced with `mergeUsageBuckets`), at most 12 model rows and 12 project rows, the limits (as `limitsOf` gives them, plus pace from `usagePace`), the producers and `updatedAt`. No usage data returns `{}`. Nothing is read beyond the snapshots the controller already holds; no credentials, no quota endpoints.
- Page: route `#/usage`; opens from the quota chip, `u`, and the palette. One scrolling column: period keys in the band (24h, 7 days, 30 days, 90 days, All; the period changes Spend, Models and Projects, not Limits); **Limits** (account, window, meter, percent left, reset, pace); **Spend** (total and cache savings on the heading line, one bar strip built from cells, no canvas); **Models** (messages, input, output, cache, cost; an unpriced model shows a dash for cost); **Projects** (sessions, tokens, cost; the snapshots carry no per-project data for 24h, so that period shows "Not available for 24h" under the heading); a last line with the update age and producer.
- With no usage data: one line, "No usage data. Install pi-accounts to publish it.", linking to the Configuration doc section.
- The limits sheet is replaced by this screen; the quota chip opens it.

### Live details
- Server: the session detail gains `details?: { tmux, heartbeat, read, placement }`, four short bounded strings built from the same evidence the dashboard's `i` uses (`statusEvidenceFields` and the placement reason). `statusEvidenceFields` takes a whole render session and folds runtime and placement into one result line. Narrow the wording functions' input to the fields they read (the runtime evidence, the placement reason, the display status) so both sides can call them; the dashboard's output must not change. `RuntimeSession.statusEvidence` and the placement map already reach the web process through the controller and the projection.
- Page: a **Details** row at the end of the summary, folded at rest; unfolded it shows one muted line, for example "heartbeat 9s ago · read · tmux present · placed: quiet". While the summary is open `i` toggles Details (with the summary closed `i` opens it, as today). Page memory per session.

## Implementation Phases

### Phase 1: Board and repo data, board page
- [ ] Unit tests first (`test/web-inbox.test.ts`): every card sits in the lane `boardProjection` gives it, for a fleet with workflow and non-workflow sessions (OTHER ACTIVE present); a step with no session still has an empty lane with its short code; parents only, counts right, no `board` when no Active parent supplies a workflow (including when only a Backlog session has one); each row's `repo.label` matches the projection and `repo.key` is not a path; bounds.
- [ ] Browser checks first: at 1440 `S` shows lanes as columns with counts and an empty lane's heading; a card opens its session and Back returns to the board; opening the board from a conversation with a draft and closing it returns to that conversation with the draft; at 900 lanes stack; at 390 the palette entry is unavailable with its reason and `#/board` shows the list; the board shows no subagent.
- [ ] Implement.
- [ ] Verify: `npm test`, then `npm run test:web`.

### Phase 2: Group by repo
- [ ] Checks first: `v` regroups the list under repo headings with counts; the chip removes it; a search still narrows rows; tier order holds inside a repo.
- [ ] Implement.
- [ ] Verify: `npm run test:web`.

### Phase 3: Usage
- [ ] Server tests first: the route's numbers equal `aggregateUsage` for a fixture and each period; rows and buckets are capped; the 24h response marks projects as not available; an unknown period is 400; no data gives `{}`.
- [ ] Browser checks first: `u`, the quota chip and the palette open it; changing the period changes the spend total and leaves Limits unchanged; an unpriced model shows a dash; the empty state shows its line; no horizontal scroll at 390.
- [ ] Implement; remove the limits sheet and its checks, moving their assertions to the Limits section.
- [ ] Verify: `npm test`, then `npm run test:web`.

### Phase 4: Live details and docs
- [ ] Unit tests first: `details` strings for present and missing tmux, fresh and stale heartbeat, unread and read, and two placement kinds; absent for a subagent view if its evidence is absent; the dashboard's status-evidence tests pass unchanged.
- [ ] Browser checks first: Details is folded at rest, unfolds on tap and with `i` while the summary is open.
- [ ] Implement.
- [ ] Screenshots of board (1440, 900), usage (390, 810) and repo grouping (1180) into `agent-work/tickets/web-parity-005/` with `notes.md` (at most 6).
- [ ] Docs: `docs/FEATURES.md` (board, repo grouping, usage, details, keys), `docs/STRUCTURE.md` (snapshot and route additions; one projection for both front ends), `docs/CONFIG.md` only if the usage contract text needs the web named.
- [ ] Verify: `npm test`, then `npm run test:web`, no skip warning.

## Acceptance Criteria

- [ ] From 760 wide the web app shows sessions by workflow step with OTHER ACTIVE, from the same projection as the dashboard's board, and a card opens its session. (Phase 1.)
- [ ] A phone offers no board and says why. (Phase 1 check.)
- [ ] The list can be grouped by repo and ungrouped. (Phase 2 checks.)
- [ ] The usage screen shows limits, spend, models and projects for a chosen period, with the dashboard's numbers. (Phase 3 tests and checks.)
- [ ] The summary unfolds heartbeat, read state, tmux presence and placement. (Phase 4.)
- [ ] The board and usage screens add no writes, and nothing new is persisted. (Review of the diff.)
- [ ] Dashboard tests pass unchanged. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/STRUCTURE.md`: the web reads board, repo and evidence from the dashboard's projection.
- `AGENTS.md` "Compatibility Metadata": usage snapshots now also feed a web route (still transient, never persisted).

## Discovered Work
