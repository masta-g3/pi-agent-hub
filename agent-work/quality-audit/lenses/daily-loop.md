# daily-loop audit: the TUI daily request loop

Scope: `]` → `Tab`/`p` → `]`, Alt+W / Ctrl+Q, handoff reading, row-state trust, and selection stability during refresh.
Method: traced the code, read the live state read-only, and ran throwaway repro scripts against `dist/` (built Dec 6, newer than the source).

## 1. After a session's first read, `a` Mark read is disabled forever, so a blocker stays stuck in NEEDS YOU
- Story: 1 and 4. An agent raises a blocker (or a question that cannot be answered on the card). The user presses `a` to dismiss it, as FEATURES.md:291 says ("stays in NEEDS YOU until you answer it, the agent moves on, or you press `a`"). The footer shows "session has no unread attention" and nothing happens. The row stays in NEEDS YOU, and `]` keeps landing on it.
- Evidence: `markReadAvailability` (src/tui/dashboard-commands.ts:734-741) enables only when `session.acknowledgedAt === undefined` (or the 6 s announcement is still live). `acknowledgedAt` is set on every open/read and only cleared by restart-new (src/app/session-lifecycle.ts:222). Blocked/question attention with a request id is hidden only by `dismissedRequestId` (src/tui/render-model.ts:1199-1202), and only `a` or an answer sets that. Opening with Enter calls `acknowledgeSession` without `dismiss` (sessions-view.ts:2328), so opening does not clear it either. Repro with `buildDashboardCommands`: never read → enabled; `acknowledgedAt=1` plus a new blocker → `false "session has no unread attention"`; opened blocker → disabled.
- Status: CONFIRMED (repro script).
- Ticketed: no.
- Fix sketch: in `markReadAvailability`, also enable when `visibleAttention(session)` is defined, which covers a request id not yet dismissed. One function in src/tui/dashboard-commands.ts. The web reuses the catalog guard through `WEB_ACTIONS` (src/web/commands.ts:42), so check that it inherits the fix.
- Effort: S
- Impact: Every long-lived session. Almost all have been read at least once. Most visible with orchestrator `parked` blockers, which persist until the ticket leaves parked. It breaks the documented escape hatch and pollutes `]`.

## 2. A ready handoff the user already read comes back into NEEDS YOU when the producer republishes context
- Story: 4. The user reads a `RDY` handoff, so it leaves NEEDS YOU. A few seconds or minutes later it is back on top with no new request. No notification fires because the request id was already seen.
- Evidence: for `ready` (and id-less) attention, `visibleAttention` hides only while `acknowledgedAt >= context.updatedAt` (render-model.ts:1203-1205). Rules republishes the context entry with the same attention and a new `updatedAt` whenever anything else in it changes: the progress note after `agent_end` (workflow-runtime/index.ts:746-763), ticket refresh, and worktree binding (index.ts:641, 663). Live data: in the last 60 conversation files, 88 of 124 ready requests were republished under the same request id, for example `[(…463905, no progress), (…487741, progress)]`. Repro: read at T=2000 with context T=1000 → hidden; the same attention republished at T=3000 with `progress` → `ready` visible again. Because the row is `idle` with `acknowledgedAt` set, finding 1 also disables `a` on it.
- Status: CONFIRMED (live data plus repro). Whether a given republish lands after the read depends on timing. The progress note is an LLM call, so it often lands later.
- Ticketed: no.
- Fix sketch: when attention has a `requestId`, key reads by request id for every kind. For example, record `readRequestId` in `markAcknowledged` and hide `ready` when it matches. Keep the `updatedAt` comparison only for id-less attention. Files: src/core/status.ts, src/tui/render-model.ts (`visibleAttention`), src/core/session-undo.ts (add the field to `read`).
- Effort: S
- Impact: Daily. Phantom requests erode trust in NEEDS YOU and cost an extra `]`/Enter per handoff.

## 3. A Pi that exits cleanly shows as an error in HEALTH
- Story: 5. The user quits Pi inside a session (`/quit` or Ctrl+D). The tmux session ends because `remain-on-exit` is off. The row turns red `× tmux session is missing`, moves into HEALTH, and sorts above everything (`sessionPriorityRank` 0).
- Evidence: `computeStatus` (src/core/status.ts:26-31) returns `error` whenever tmux is gone, unless the registry already says `stopped`. Only Hub's own stop writes `stopped` (session-lifecycle.ts:187). The heartbeat is never consulted in that branch, even when it says `shutdown`. Repro: `{tmux:{exists:false}, heartbeat:{state:"shutdown"}}` → `error`. Also, one failed `tmux list-sessions` (any non-"no server" error) marks every row `error` / `tmux-unknown` for that tick (tmux.ts:65-69, status.ts:28). The whole list reorders and HEALTH flashes.
- Status: CONFIRMED for clean exit (repro). The list-sessions blip is CONFIRMED in code. How often it happens is SUSPECTED; logging failures from `sessionPresenceSnapshot` would prove it.
- Ticketed: no. lifecycle-001 covers the opposite restart case.
- Fix sketch: in the `!tmux.exists` branch, return `stopped` (reason `heartbeat-shutdown`) when the heartbeat state is `shutdown`. For `tmux-unknown`, keep the previous status instead of `error`. Only src/core/status.ts and its tests change.
- Effort: S
- Impact: Every time a user exits Pi by hand. The fake error ranks first and stays until the user restarts or deletes the row.

## 4. A hung or crashed Pi whose tmux pane is still alive reads as "waiting for you"
- Story: 5. Pi wedges, or the extension's timers die, while the pane lives. After 60 s the heartbeat goes stale. A row that was `running` flips to `waiting` (unread), which looks like "the agent finished and wants you". A row that was idle stays `idle` forever. Nothing on the row says the heartbeat is stale.
- Evidence: a stale heartbeat falls to `fallbackFromTmux` (status.ts:32-42, 51-52). `recentActivityMs` is never set in production (dashboard-visibility-003), so `running` maps to `waiting` / `fallback-waiting`. Repro: `running` session with a heartbeat 120 s old → `waiting`. The evidence carries `freshness: "stale"`, but only Details shows it.
- Status: CONFIRMED (reducer repro). How often Pi hangs in practice is SUSPECTED.
- Ticketed: dashboard-visibility-003 (priority 3). Raise its priority. Its fix should also decide what a stale heartbeat shows: an `error` with "heartbeat stale", or keep the last state plus a stale marker. Wiring tmux activity alone will not stop the false `waiting`.
- Fix sketch: in `fallbackFromTmux`, when a heartbeat existed but is stale, return an error such as "Pi stopped reporting", or keep `session.status`. Do not invent `waiting`. Files: src/core/status.ts, docs.
- Effort: S
- Impact: Rare but severe. The row lies in the direction that sends the user to a dead session expecting a question.

## 5. After "Delivery unknown", the Hub answer form for that question is locked until the question closes
- Story: 1. An answer submit times out (5 s). The panel shows "Delivery unknown · Check Pi before retrying" with only `Esc Fleet`. After checking Pi and finding the question still open, the user presses `Tab` again. The same dead form comes back, so they can only answer in Pi.
- Evidence: on a timeout, `submitQuestion` sets `dialog.uncertain = true` (sessions-view.ts:935). `openQuestion` reuses the staged draft whenever the target and `toolCallId` match (sessions-view.ts:887-889). It resets `available` but never `uncertain`. `handleQuestionInput` ignores all input while `uncertain` (question-dialog.ts:55). `refreshInteraction` drops the draft only when the toolCallId leaves `pending` (sessions-view.ts:751-758). The bridge, the client socket and `writeInteraction` all use the same 5 s (`INTERACTION_TIMEOUT_MS`). If rpiv takes a little over 5 s to reply, the client gives up first, so slow hosts tip into "unknown".
- Status: CONFIRMED (code trace).
- Ticketed: no. web-019 "Answer form focus" is unrelated.
- Fix sketch: when a fresh state poll still lists the same toolCallId as pending, clear `uncertain` in `refreshInteraction`, or keep it locked but let `Tab` reopen after an explicit `Esc`. Either way the answers and notes are kept. Give the client timeout a margin over the bridge's internal 5 s wait. Files: src/tui/sessions-view.ts, src/core/session-interaction.ts.
- Effort: S
- Impact: Occasional. When it happens, the core "answer without opening Pi" promise fails for that question, although the answers stay in memory.

## 6. Alt+W and `]` pick different "next" targets
- Story: 3 versus 1. `]` walks the visible list rows that have attention, including expanded child rows, and skips collapsed or Backlog trees (sessions-view.ts:968-987). Alt+W walks `needsYouOwners` over the unfiltered fleet (render-model.ts:446-450), which has owners only and ignores filters and folds. With a filter set or a child request expanded, the two keys disagree on what is next. Alt+W also clears the user's filter through `revealSession` (sessions-view.ts:1566-1570).
- Evidence: as cited above. Both then open the target through `attachSelected`, so acknowledgement stays consistent.
- Status: CONFIRMED (code). Low severity.
- Ticketed: no.
- Fix sketch: document the difference, or have Alt+W skip owners that the current filter hides. Change only if the user hits it.
- Effort: S
- Impact: Low; it surprises users who keep a filter on.

## Checked and found solid
- **Stale answer against a newer question:** the answer is bound to `toolCallId` plus the exact bridge identity (`managedId`, `piSessionId`, `instanceId`). The bridge rejects an unknown `toolCallId` as stale. Dismissal happens only if the attention request id is unchanged (sessions-view.ts:924). A `session_tree` branch change clears questionnaires and cancels in-flight submits.
- **Answers lost on timeout:** the bridge never retries writes. Receipts dedupe by request id. Unknown is reported as unknown, never as success.
- **Multi-question forms:** per-page staging, notes kept on Esc/Enter, notes reattached on commit, and "first unanswered question" blocks a partial submit. Drafts survive Esc and are dropped only on target change.
- **Selection stability on refresh:** selection is keyed by id (`keepSelection`). The answer/reply panel is bound to the exact interaction target and closes only when the selected identity changes (`reconcileCardPanel`). Refresh never moves the cursor to another row. After an answer the row moves tiers and the cursor follows it. `]` then wraps correctly to the top request.
- **Reply (`p`):** the draft is keyed by session plus bridge identity. A restart drops it, as documented. A Send that loses the busy race reports "choose Steer or Queue" and switches to Steer. Sends to a stopped or restarted target fail through `interactionTarget` (no stopped/error rows) and the `writeInteraction` identity check, with visible Rejected/Unknown receipts.
- **Ctrl+Q / Alt+W bindings:** guarded by the managed-prefix `case`. Alt+W passes through outside Hub sessions. Prior bindings are restored only after a successful return switch. The dashboard is recreated with `dashboardEnv()`. The action file is consumed every 250 ms, with a refresh before `openNextRequest`.
- **Attention delivery:** keyed by session plus request id, startup requests suppressed, expires after 6 s or on acknowledgement, and focus-aware routing.
- **Restart shutdown heartbeat:** lifecycle-001 already covers the window where a restarted row reads `stopped`.

No repo files changed. Temp scripts were created in `mktemp -d` and removed. No tests or builds were run.
