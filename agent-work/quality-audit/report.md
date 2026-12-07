# pi-agent-hub quality audit (2026-12-06)

Six Opus 5.5 auditors each walked one set of user stories through the code at HEAD `3dd614e`, read-only. Their full reports, with file and line references, are in `lenses/`. No repo code changed, and no build or test run happened.

**Overall:** the core is solid. Answer and reply targeting, selection stability, create rollback, worktree finish ordering, web write guards, CSRF and Markdown safety all held up. The weak spots are read state for requests, shared state files, row states after an exit or reboot, and constant idle work.

"Reproduced" below means an auditor ran a script against `dist/` or a temp state dir. "Traced" means code reading only. I re-checked four claims myself: the lock names, the Mark read guard, the missing binding dirs in `run-tui.ts`, and the live registry being rewritten every second.

## The ten changes

| # | Change | Effort | Evidence |
|---|---|---|---|
| 1 | One rule for "is this request unread" | S–M | reproduced |
| 2 | Make the registry safe to share and safe to crash | S–M | reproduced |
| 3 | Make row states tell the truth after exit, reboot, hang and failed launch | M | reproduced, part traced |
| 4 | Keep pin keys and the return key alive | S–M | reproduced, part traced |
| 5 | Stop the extension from killing or blinding a Pi session | S | reproduced |
| 6 | Cut idle work and shorten Enter | M | measured |
| 7 | Web: stop rebuilding the list and keep typed text | M | measured, part suspected |
| 8 | Web: stop re-downloading the chat and close answered notifications | S–M | measured |
| 9 | Clean up dead subagents and orphan state, and make `doctor` check them | S–M | live state |
| 10 | Remove daily dashboard friction: sticky errors, filter loss, palette ranking, endless coaching | M | reproduced |

### 1. One rule for "is this request unread"
- **What the user sees:** `a` (Mark read) answers "session has no unread attention" on any session opened once before. All 17 live parents are in that state, so a blocker cannot be dismissed and `]` keeps landing on it. A ready handoff that was already read returns to NEEDS YOU when the agent republishes its context; live data shows 88 of 124 recent ready requests were republished under the same request ID. Returning sessions do not sort first among unread rows. The web palette and the web chat chip disagree.
- **Cause:** five separate checks decide "unread" (`visibleAttention`, `markReadAvailability`, `sessionPriorityRank`, the announcement check, `web/app.js` `canRead`). Git history shows four earlier fixes that each patched one of them.
- **Change:** one exported predicate in `src/core/`, keyed by request ID when one exists, used by all five. Record the read request ID so a republish cannot bring it back.
- **Sources:** daily-loop 1, 2; ux-consistency 1, 8.

### 2. Make the registry safe to share and safe to crash
- **What the user sees:** sessions or subagent rows can disappear without a message. After a crash the dashboard can freeze on old data, or fail to open with "Unexpected end of JSON input".
- **Cause:** Hub locks `registry.json.lock`; pi-tmux-subagents locks `registry.lock`, so the two overwrite each other. In a race test Hub kept 33 of 200 rows. A lock left by a dead process blocks every write for good, and the refresh loop hides the error. Writes are not fsynced; the live state dir holds 0-byte files from interrupted writes.
- **Change:** agree on one lock name with the sibling package. Store the owner PID in the lock and take over a dead one. Fsync before rename and keep one previous copy. Show refresh failures in the dashboard.
- **Sources:** lifecycle 1, 2, 3.

### 3. Make row states tell the truth
- **What the user sees:** quitting Pi yourself shows a red error at the top of the list. After a reboot every parent is a red error with "Check Details before restarting", although resume works. A hung Pi reads as "waiting for you" after 60 s. A session whose Pi or `session.prelude` exits at launch says only "tmux session is missing", and the pane output is gone.
- **Change:** in `src/core/status.ts`, a shutdown heartbeat or a stale heartbeat with no tmux session means `stopped` with "Restart to continue". A stale heartbeat with a live pane means "Pi stopped reporting", not `waiting`. A single failed `tmux list-sessions` keeps the previous state. For launch failures, keep the dead pane (`remain-on-exit`) and show its exit status and last lines in Details.
- **Sources:** daily-loop 3, 4; lifecycle 4, 5. Tickets `dashboard-visibility-003` and `lifecycle-001` cover parts and should rise to priority 2.

### 4. Keep pin keys and the return key alive
- **What the user sees:** with pins or follow view open, opening any session full screen and returning leaves Alt+1–4, Alt+←/→ and the pin Ctrl+Q dead until all pins close. This is the normal path on a phone. With phone and desktop both in a session, the first Ctrl+Q removes the other client's Ctrl+Q, `⌂ hub` tap, Alt+R and Alt+W.
- **Cause:** `run-tui.ts` never passes the two binding state dirs, so the reconcile fingerprint never changes; tests pass them, so they cannot catch it. The return binding is server-global with one state file.
- **Change:** default the dirs in `bindingStateFingerprint` and add a test without them. Unbind the return key only when no client remains in a managed session.
- **Sources:** tmux-panes 1 (reproduced), 5 (traced).

### 5. Stop the extension from killing or blinding a Pi session
- **What the user sees:** a failed heartbeat write (full disk, unwritable dir) exits Pi, and every managed session at once if the cause is shared. If the interaction socket cannot start (state path over about 48 characters, or an old socket still answering), Hub never receives a heartbeat for that session. A hanging MCP server delays every session start.
- **Change:** catch the fire-and-forget heartbeat calls. Start the heartbeat before the bridge and treat a parent's bridge failure like a child's. Start MCP without blocking `session_start`, per server, with a timeout and a message that names the server.
- **Sources:** tmux-panes 2, 3, 6.

### 6. Cut idle work and shorten Enter
- **Measured:** the idle dashboard uses about 3.9% of one core. `registry.json` is rewritten about once a second with only `updatedAt` changing. The theme loop spawns `/usr/bin/defaults` every second. With pins or follow view, 3–4 tmux processes start every 500 ms. Enter runs about 20 tmux commands in sequence, records the touch twice and refreshes 2–3 times. Startup spends about 330 of 415 ms loading `@earendil-works/pi-coding-agent`. A frame costs 6.4 ms at 50 rows and 18.4 ms at 200, because the list renders up to five times, off-screen rows included.
- **Change, in order of value:** stop the `updatedAt` bump when a heartbeat is rejected (`controller.ts:89–91`); poll appearance every 5–10 s; merge the presence loop's tmux calls into one; drop the duplicate touch and batch the key binding calls on Enter; lazy-load the Pi package; memoize row output within one frame.
- **Sources:** perf 1–7.
- **Do today:** the running `pi-hub web` predates commit `8e72d50` and trades registry writes with the dashboard every second. Restart it.

### 7. Web: stop rebuilding the list and keep typed text
- **What the user sees:** the list is rebuilt on every snapshot, and snapshots fire on each tool call. Taps are lost, and dictation into a list answer or into the composer at the end of a turn can stop (suspected, not yet tested on a phone). Reply drafts, typed answers and notes exist only in memory, so a reload or an iOS eviction loses them.
- **Change:** patch rows by key as `renderDetail` already does; keep the composer textarea across busy and idle; mirror drafts and answer forms into `sessionStorage` under the existing keys.
- **Sources:** web 1, 4. This is the root cause behind tickets `web-019` and `web-030`.

### 8. Web: stop re-downloading the chat and close answered notifications
- **What the user sees:** an open chat downloads its newest page every 1.5 s, about 18–27 KB per poll (about 65 MB per hour), and costs about 9 ms inside the agent's own process each time. A push notification stays on the phone after the request was answered anywhere.
- **Change:** send the last `revision` (already computed, never used) and return "unchanged". On each snapshot, close notifications whose request is no longer open.
- **Sources:** web 2, 3.

### 9. Clean up dead subagents and orphan state; make `doctor` check them
- **What the user sees:** seven errored subagents still run Pi (about 2.3 GB) and keep an archived parent from ever being pruned. 220 of 245 heartbeat files, 59 of 88 sockets and 382 `session-summary` files have no registry row. A failed fork launch leaves a `Fork · X` row that restarts as an empty conversation. `pi-hub doctor` prints "ok" with an empty registry or a stale lock.
- **Change:** Archive closes a parent's errored and stopped subagents (and pi-tmux-subagents should exit Pi on a terminal error). Sweep orphans older than a day during archive pruning. Roll back a failed fork like a failed create. Add registry, lock, missing-tmux and orphan lines to `doctor`.
- **Sources:** tmux-panes 4; lifecycle 6, 7, 8; perf 8.

### 10. Remove daily dashboard friction
- **What the user sees:** a refusal stays in the footer through navigation and disables the footer tap targets. Picking a session from `:` clears the filter silently, and the old filter returns on next launch; `Esc` dismisses an error and clears the filter in one press. Palette "Status:" and "Group:" filters are plain text searches. Typing "stop" in the palette puts Open in Pi first and Stop turn fifth. First-run coaching never ends without a question-asking extension, and hides the daily-loop cue. `K`/`J` do nothing for real sessions. Help omits the NEW tier and its meter dots reuse row glyphs with other meanings.
- **Change:** clear messages on selection change and keep footer hits; route the palette reveal through `applyFilter`; rank palette matches by label before hint; end coaching on the first open and return, with a dismiss key; remove or guard `K`/`J`; rewrite the stale Help block.
- **Sources:** ux-consistency 2–7.

## Suggested order
1, 2, 4 and 5 first: each is small and fixes a confirmed failure in daily use. Then 3 and 6. Then the web pair 7 and 8. Then 9 and 10.

## Needs a decision, not in the ten
- **Tailnet access:** any device on the tailnet can reply to agents, which means running code on the host. The server ignores Tailscale's user headers. Fine on a single-user tailnet; a risk on a shared one. An optional `web.allowedLogins` would close it. (web 5, suspected exposure)
- **"Delivery unknown" lock:** after an answer times out, `Tab` reopens the same locked form, so that question can only be answered in Pi. Small fix. (daily-loop 5)
- **Worktree finish** checks out and merges in the user's source checkout while other sessions may work there; ticket `worktree-finish-001` keeps its priority.

## Limits of this audit
- Nothing that needed a live tmux server was reproduced: reboot recovery, launch failure, the two-client return key.
- The dictation loss and the heartbeat-recreate cause of orphans are suspected only.
- Fix sketches are untested and the effort figures are estimates.
