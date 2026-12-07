# ux-consistency audit

Lens: learnability, cross-surface consistency, errors, width ladder, maintainability, docs truth.
I reproduced the findings with throwaway scripts that compile `src/` into a `mktemp -d` dir. `dist/` was not touched, and I removed the temp dir.
Note: one early script ran `SessionsController` without a temp `PI_AGENT_HUB_DIR`. It reached `updateRegistry()` on the live registry. The mutate targeted IDs that do not exist there, so `updateStore` saw an identical snapshot and wrote nothing (registry mtime 18:02:39, before the run). Every later repro used a temp hub dir.

## 1. Mark read (`a`) is disabled for every new request on any session that was ever acknowledged (TUI and web palette)
- Story: 2 and 4. A daily user selects a NEEDS YOU blocker or question and presses `a`. The footer says "session has no unread attention", but the row still shows the request. The card's action row also drops **Mark read**. The only way to clear an open blocker without answering is the web chat chip.
- Evidence: `src/tui/dashboard-commands.ts:734-741` `markReadAvailability()` requires `session.acknowledgedAt === undefined`, or a still-running six-second announcement (`activeRequest`). Opening a session or marking it read sets `acknowledgedAt` for good (`src/core/status.ts:129`); only restart-new clears it (`session-lifecycle.ts:222`). Request visibility uses a different rule: `visibleAttention()` (`render-model.ts:1196-1206`) compares `acknowledgedAt >= context.updatedAt`, or `dismissedRequestId` for question/blocked. Commit `afa0fa7` ("Keep new attention requests visible after earlier acknowledgements") fixed visibility but not this guard. `src/web/commands.ts` reuses the catalog, so the web palette entry and its `registryActionRefusal` give the same refusal. The web chat chip uses its own rule (`web/app.js:1704` `canRead = Boolean(session.attention) || status === "waiting"`), so the two web paths disagree with each other too.
- Repro: an idle session with `acknowledgedAt` = yesterday and a question or blocker with `context.updatedAt` = now. Result: `visibleAttention` = true, `a` disabled ("session has no unread attention"), card actions = `Open in Pi` only. With `acknowledgedAt` unset, `a` is enabled and the card shows Mark read. The web `webActions()` mark-read is disabled, but the chat chip shows. Live state: 17 of 17 parents in the live registry carry `acknowledgedAt`.
- Related, same root cause: `sessionPriorityRank()` (`src/core/session-order.ts:26`) ranks "unread waiting" only when `acknowledgedAt === undefined`. `computeStatus` returns `waiting` / heartbeat-unread for a session acknowledged an hour ago whose turn just ended. It ranks 2 (ordinary recency), not 1. The AGENTS.md contract ("unacknowledged waiting rows newest-first" ahead of others) holds only for sessions you have never opened.
- Status: CONFIRMED (reproduced on catalog, workspace selection, web actions and rank).
- Ticketed: no.
- Fix sketch: base Mark read on `visibleAttention(session) !== undefined || computeStatus says unread`. In practice: `const unread = visibleAttention(session) || (session.status === "waiting")`, because `status` is already "waiting" only while unread. Use the same predicate in `sessionPriorityRank` (`status === "waiting"` alone, since computeStatus already folds in acknowledgement). Then use the catalog in `web/app.js` `canRead` instead of its own rule. Files: `dashboard-commands.ts`, `session-order.ts`, `web/app.js`, tests.
- Effort: S
- Impact: every daily user, on every request after their first open of a session. Core triage loop (`]` → `a`) is broken for blockers and questions that you want to dismiss.

## 2. First-run coaching never ends without a question producer, and it costs about 10 list rows
- Story: 1. A new user without Rules or rpiv installs pi-hub, creates sessions, and keeps the "lesson" fleet for good. That is all five tiers, always shown at count 0, each with a muted lesson line ("an agent's explicit request lands here"), plus blank rows between modules. In a short window the coaching layout shows the same 12 rows only by dropping headings. At 40 rows only about 3 sessions show above the fold, against 12 without coaching. The **NEW DAILY LOOP** cue that teaches `Tab`/`p`/`Alt+W` is also suppressed for as long as coaching runs (`releaseCueVisible` requires `!coachingActive`).
- Evidence: `cockpit-onboarding.ts`: `learning` → `awaiting-return` happens only through `startAttentionReturnTrip()` (`sessions-view.ts:2292, 2369-2371`). It is called only when the opened session has a `questionRequestId()`, which needs `attention.kind === "question"` with a requestId (`sessions-view.ts:2950-2955`). `complete` happens only after a Ctrl+Q return from that trip. There is no dismiss key, no palette entry and no timeout. `render-model.ts:1028` keeps empty tiers when `coach`; `:1056` adds lessons. `run-tui.ts:189` seeds `learning` for any user whose first launch has an empty registry. That is every new install.
- Repro: 12 sessions, `cockpitOnboarding: {phase:"learning"}`, 120×40. The first screen shows NEEDS YOU 0 / HEALTH 0 / NEW 0 with their lessons before any session. Without onboarding, all 12 rows fit at 24 rows.
- Status: CONFIRMED.
- Ticketed: no (cockpit-009 shipped the design; no pending ticket).
- Fix sketch: complete coaching on the first successful open (Enter or attach) followed by a return, or after the first created session is opened. Add `Enter Dismiss` on the coaching block like the release cue has. Files: `cockpit-onboarding.ts`, `sessions-view.ts`.
- Effort: S
- Impact: every new user without Rules or rpiv (the README says Hub "works on its own"). They see a padded, half-empty fleet and never see the daily-loop cue.

## 3. Status messages stick in the footer until the next action, and they disable footer taps
- Story: 4 and 5. Any refusal (for example `w` → "no Hub-owned worktree", Enter on a header → "select a visible session first") replaces the footer band. It stays there through navigation and refreshes until another command or `Esc` runs. While it shows, the footer keycaps (`]`, `p`, `:`, `?`) are not hit-mapped. A phone or mouse user cannot tap Help or Actions and sees a stale error about a session they have left.
- Evidence: `sessions-view.ts:713-716` `replaceFooter(..., this.message)`. `this.message` is cleared only by command execution or Esc. `moveSelection()` (2433) and `selectListTarget()` (2451) do not clear it. Lines `695-698` take `footerRow`/`footerItems` only when `!this.message && !this.flash`. Compare `flashMessage()` (2911, 1.5 s TTL), which is used for success paths only. Errors from async actions (`runAction` catch, 2941) also go to the sticky `message`.
- Repro: press `w` on a non-worktree row, then `j`, then wait 60 s. The footer still reads "no Hub-owned worktree" and `footerItems.length === 0`.
- Status: CONFIRMED.
- Ticketed: no.
- Fix sketch: clear `message` on selection change (in `selectListTarget`, when the target changes). Show disabled-reason refusals through `flashMessage(reason, 4000)` instead of `message`. Keep sticky `message` for real failures, but keep footer hit targets (render the message in the card status line or above the footer). Files: `sessions-view.ts`.
- Effort: S
- Impact: daily. Every disabled-key press leaves a stale banner, and on phone or narrow sizes the footer is the main tap surface.

## 4. Palette session pick and Esc both silently drop an applied filter; the saved filter then reappears on next launch
- Story: 3. You filter to `api`, then pick another session from `:`. Hub clears the filter so it can select that session, with no message. The `FILTERED` bar disappears. But `revealSession()` calls `controller.setFilter(undefined)` directly, not `applyFilter()`, so `ui-state.json` still holds `api`. On the next launch the old filter comes back, and the fleet looks "missing" sessions. Separately, plain `Esc` on the fleet does triple duty. It dismisses a status message, clears the flash, and clears the filter in the same keypress (`sessions-view.ts:404-410`). A user pressing Esc to dismiss an error loses their filter.
- Evidence: `sessions-view.ts:1590-1592` (`this.controller.setFilter(undefined)`, with no `saveViewState`, filter-disclosure reset or message). Compare `applyFilter()` (1080-1093). `openRenameForTmuxSession` (950) does the same. Repro: `/api⏎`, then `: docs work ⏎`. Live filter = undefined, last saved = `{"text":"api"}`, saves = 1. Second repro: a filter is applied, `w` (error shown), `Esc`. The filter is cleared together with the message.
- Also: palette filters "Status: Error" and "Group: api" apply plain text (`executeFilterCommand`, 1565-1566: `filter = "error"` / `"api"`). Hub does not parse `status:` or `group:` (`dashboard-filter.ts` only knows `lifecycle:`). So "Status: Error" also matches a session titled "Fix error toast", and "Group: api" matches "rapid prototype" (cwd `rapid`, or any title or task containing "api"). The bar then shows `FILTERED error`, not what the user picked. Reproduced both.
- Status: CONFIRMED.
- Ticketed: no (web-031 covers the web palette ignoring filters, which is the inverse problem).
- Fix sketch: route `revealSession` through `applyFilter(undefined)` and flash "filter cleared to show <title>". Make Esc clear only the message when a message is showing, and clear the filter on a second Esc. Either add `status:`/`group:` tokens to `parseDashboardFilter` (exact match on `session.status`/`session.group`), or drop those palette entries. Files: `sessions-view.ts`, `dashboard-filter.ts`.
- Effort: S–M
- Impact: anyone with 20+ sessions who uses filters. The silent filter loss and its resurrection on restart are the "state that persists surprisingly" pattern.

## 5. `K`/`J` reorder succeeds silently and changes nothing for nearly every row
- Story: 3. Help and the palette offer **Move up/Move down** ("reorder inside the current priority tie"), always enabled in Status view. But ties need equal priority and equal `lastActivityAt` (`compareSessionPriority`, `session-order.ts:30-39`). `lastActivityAt` is a millisecond timestamp. Rank 0 (error) rows tie; nothing else does in practice. The live registry has 16 parents, all with `lastActivityAt` and no duplicates in any group. The controller returns `latest` unchanged (`controller.ts:245-248`), and the TUI shows "reordering session..." and then nothing.
- Repro (temp hub dir): 3 idle sessions with different activity, select the middle one, `K`. The order is unchanged, with no message.
- Status: CONFIRMED.
- Ticketed: no.
- Fix sketch: either remove `reorder-up`/`reorder-down` from the catalog, Help and FEATURES (cheapest; the activity sort replaced manual order), or give availability a real check ("no tied neighbour; rows sort by last activity"). Files: `dashboard-commands.ts` (`reorderAvailability`), `docs/FEATURES.md`, `AGENTS.md` line about K/J.
- Effort: S
- Impact: low frequency, but this is a documented, always-enabled key that is dead for real users. It teaches distrust of the keymap.

## 6. Help is a long, partly stale reference; key concepts are hard to find in it
- Story: 1. `?` at 120×300 renders about 140 lines. The first screen is 30 rows of session actions in catalog order, including no-key entries. The hand-written reference block (`sessions-view.ts:3027-3070`) has drifted from the product:
  - "Status fleet: Needs you · Health · Active · Quiet" omits **NEW** (a whole tier, shown on first use).
  - "Backlog stays labeled in Quiet when inactive" contradicts the rule that Backlog is a lifecycle bucket (shown under `b`).
  - "v Toggle flat repo sections", "Board view lanes canonical workflow sessions by producer step", "the compact decision strip", "Return to cockpit": internal jargon ("cockpit", "producer", "canonical") that README and FEATURES no longer use.
  - Navigation repeats `P`/`x`/`+/-`, which the Pins section already lists.
  - The section header names `Delete: ... w Finish worktree`, but `w` is a fleet key, not a Delete-dialog key. In the dialog, `D` discards.
  - The new-session form section misses `Ctrl+Y` (create from anywhere), `Ctrl+F`/`Ctrl+S` favorites and `Ctrl+G`/`Ctrl+L`, which FEATURES lists.
- The tier meter glyphs are not explained either. `●` means NEEDS YOU in the meter (`layout.ts:696`) but "running" in the row legend, and `◐` means ACTIVE in the meter but "waiting" on rows. FEATURES documents it, Help does not, so the header's most visible element reads backwards for a new user.
- Evidence: rendered Help output; `METER_CELLS` in `layout.ts:695-703` against the glyph legend in `sessions-view.ts:3062`.
- Status: CONFIRMED (text inspected and rendered).
- Ticketed: no (dashboard-polish-002 is the alt-screen renderer, not this).
- Fix sketch: replace the reference block with a short "Concepts" section taken from FEATURES' Status vocabulary: the five tiers with their meter glyphs, and request kinds. Delete the duplicated Pins and Navigation lines. Move the long no-key Views and Filters items to "via :". Pick meter glyphs that do not reuse runtime glyphs, or add one legend line. Files: `sessions-view.ts` (renderHelp), `layout.ts` (METER_CELLS) if the glyphs change.
- Effort: S
- Impact: every new user's first `?`. The meter or row glyph clash also misleads daily users who glance at the header.

## 7. Palette search ranks by catalog position, not by match quality; "stop" does not find Stop turn first
- Story: 2. Searching is substring-over-`searchText`, and action searchText includes the hint. The first result wins Enter. `stop` → `Open in Pi` (hint "stopped sessions restart"), `Archive…`, `Backlog`, … `Stop turn` is 5th. `comp` → `Next skill (disabled)` first. `interrupt` (the word in Stop turn's own hint) → nothing, because `labelSearch` limits Stop turn to its label. Stop turn and Compact have no key by design, so the palette is their only path, and the obvious queries land on the wrong action.
- Evidence: `dashboard-commands.ts:316-323` (`searchDashboardCommands` filters only, no ranking); `actionCommand` searchText = keys + label + hint (`:442`); `labelSearch` entries are placed last (`:206`). The comment at `:118` shows the ordering has been tuned by hand to work around this.
- Status: CONFIRMED (ran `searchDashboardCommands` on a built catalog).
- Ticketed: no.
- Fix sketch: stable-sort matches by tier: label prefix > label word match > hint match. Keep catalog order inside a tier. That removes the need for `labelSearch` and its placement hacks. Files: `dashboard-commands.ts`, `command-palette-dialog.ts` uses the same function.
- Effort: S
- Impact: anyone using `:` as the "find any action" path (FEATURES calls it the way to reach Stop turn/Compact). Wrong-first Enter results are risky when the first result is Open in Pi or Archive.

## 8. Maintainability: three hand-rolled "is there an unread request?" predicates (one root cause of #1), plus web re-derivations of catalog rules
- Story: 6. The recurring bug theme in history is attention/read state: `afa0fa7` "Keep new attention requests visible after earlier acknowledgements", `bf7d662` "Fix stale marking-read footer after attach", `02885f1` "Deliver fresh attention requests…", and Fix session attention (older). Each fix touched one predicate and left the others. Today the code has at least five readers of "unread request":
  - `visibleAttention()` (render-model) uses `acknowledgedAt >= context.updatedAt` / `dismissedRequestId`.
  - `markReadAvailability()` (dashboard-commands) uses `acknowledgedAt === undefined`.
  - `sessionPriorityRank()` (session-order) uses `acknowledgedAt === undefined`.
  - `activeAttentionAnnouncements()` (sessions-view:1134) and `attention-delivery.ts:59` use `acknowledgedAt < announcedAt`.
  - `web/app.js:1704` `canRead` uses `attention || waiting`.
  #1 is the user-visible divergence this has already caused.
- The same pattern shows on the web side: WEB_ACTIONS reuses the catalog, but `web:compact` builds its own label, hint and busy text (already ticketed as web-032). `canRead` and the web `next` refusal (`nextSkillRefusal`) add rules beyond the catalog.
- Status: CONFIRMED for the divergence (#1). The broader refactor value is an inference from history.
- Ticketed: partly (web-032 for Compact only).
- Fix sketch: one exported `unreadRequest(session)` / `isUnread(session)` in `src/core/` used by visibility, Mark read, rank and the web chip. Then delete the local variants. That removes the class of "row shows a request but X disagrees" bugs. Do not split `sessions-view.ts` for its own sake. Its size is not the problem; duplicated predicates are.
- Effort: M (with #1 done first, the rest is mechanical)
- Impact: prevents the next instance of the most frequent bug theme in this repo.

## Docs truth (story 7): 15 claims checked
False or misleading:
1. FEATURES "`K` / `J` | Reorder tied Active/Backlog rows … in Status view": no-op in practice (#5).
2. FEATURES "`a` Mark the selected session read; this also clears an open question or blocker": refused after the first acknowledgement (#1).
3. FEATURES "An empty first-run dashboard teaches create, open a request, and return… That coaching ends after the first successful request round trip": true only with a question producer; otherwise it never ends (#2).
4. FEATURES "Named filters share the same filter state. For example `lifecycle:archived,backlog release`": true for lifecycle, but the palette's "Status:" and "Group:" filters are text searches (#4).
5. FEATURES "Use `/` to edit or `Esc` to clear from the normal dashboard": true, but Esc also clears while dismissing an error (#4). Misleading rather than false.
6. Help (in-app) "Status fleet: Needs you · Health · Active · Quiet" omits NEW (#6).

True (verified in code): `pi-hub web` default port 4747 (`run-web.ts:22`); `+`/`-` clamps 30/70 in steps of 10 (`side-pane.ts:382`); follow settle 200 ms (`FOLLOW_SETTLE_MS`); typing guard 150 ms / 0.6 s (`BURST_GAP_MS`/`BURST_QUIET_MS`); notification band 6 s (`ATTENTION_DELIVERY_MS`); Archived preview 5 (`ARCHIVED_PARENT_PREVIEW_LIMIT`); SAID folds at 14 lines (`SAID_LINES`); config keys `dashboard.followDefault|attentionBell|attentionNotify|webAutostart|themeSync` and `session.prelude|worktreeDefault` all validated in `config.ts:178-183`; `Alt+E` skill pool edit (`picker-dialog.ts:45`); Usage closes on `Esc`/`q`/`u` (`usage-view.ts:64`); the footer at 140+ adds New/Filter/Backlog/Group/Board (`dashboardFooter`); the reserved-key list for shortcuts includes `u` and `o` as CHANGELOG says.

## Checked and found solid
- Key, palette, mouse, footer and card paths all go through `executeDashboardCommand()`, which rebuilds the catalog and re-checks `enabled` (`sessions-view.ts:1325-1337`). Footer taps replay keys through `dispatchInput`, and card or workspace hits use command IDs. I found no path that bypasses the catalog guard, apart from the global `Ctrl+Q`/spatial keys (by design). `reorderSelected()` and `backlogSelected()` re-implement some guards locally, but they agree with the catalog.
- WEB_ACTIONS exists only as an allowlist over `buildDashboardCommands()`. Its extra refusals (`archiveRefusal`, `deleteRefusal`, `nextSkillRefusal`) are shared by the palette and the route. Divergences are #1 (`canRead`) and web-032 (Compact, ticketed).
- Width ladder 30/40/60/80/99/100/120/160 with a NEEDS YOU question selected: the primary action (`Enter Open`) and `: Actions` survive at every width. The 100-column split keeps the 50-cell list. Titles stay readable to 40 columns. The 30-column view still names the request. Prior critique items P0 1–3, P1 4–7 and 9, and P2 10–16 are resolved in the code (header meter chips, single state slot, static `●`, label-first workspace, footer `] Next request`, `Show/hide backlog`, NO_COLOR/ASCII glyph sets).
- Empty state without coaching (`emptyLines`) is clear: `n` create, `?` help, `q` quit. "No sessions match." offers `/ Edit · Esc Clear`.
- Configured shortcut validation rejects built-in keys with a clear message at load (`dashboard-shortcuts.ts:51`).
- Dialog and picker async loads discard stale results (`themeLoadRequest`/`pickerLoadRequest`), and the phone address dialog binds to its loading instance.
