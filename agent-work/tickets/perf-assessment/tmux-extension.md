# Perf assessment: tmux integration, side panes, lifecycle, extension

Scope: `src/core/tmux.ts`, `src/app/side-pane*.ts`, `src/app/session-*.ts`, `src/core/{session-interaction,conversation,transcript,chrome}.ts`, `src/extension/*`, `src/app/dashboard*.ts`, plus the loops in `src/app/run-tui.ts`, `src/app/refresh-loop.ts`, `src/tui/conversation.ts` that drive them.
Method: throwaway scripts in `mktemp -d` importing `dist/src/**.js`. Read-only tmux queries against the live server (tmux 3.8, 115 sessions). Copied Hub state (70 registry rows, 55 parents, all 70 present in tmux). Side-pane spawn counts came from a recording fake `TmuxExec` (7 ms per spawn), never live tmux. Extension costs were measured on a real 66 MB conversation (8,474-entry branch), loaded read-only into memory.

## Baseline numbers (this machine)

| Operation | Sequential | Parallel (amortised) |
|---|---|---|
| any read-only `tmux` spawn (`list-sessions`, `display-message -p`, `has-session`, `list-keys`) | **6.6–10 ms** wall, ~1 ms Node CPU | 1.2–2.2 ms |
| 10 commands chained in one process (`a ; b ; …`) | 7.7 ms total (same as one) | — |
| `inspectWindow` (`list-panes ; list-clients`) | 4.9 ms | — |
| `listSessions` (115 sessions) | 5.3 ms | — |
| burst of 55 parallel spawns | 44 ms wall, 32–41 ms Node CPU, 2.7 ms max event-loop lag | — |
| burst of 200 parallel spawns | 112 ms wall, 115 ms Node CPU | — |
| `controller.refresh()` (70 rows) | 13 ms median, 1 spawn | — |
| `touchSession` (registry write + full refresh) | 23 ms | — |

Rule of thumb: chaining costs nothing per extra command, and each sequential spawn costs ~8 ms of latency.

## Steady-state spawn budget (dashboard idle, no pins)

| Source | Spawns | Rate |
|---|---|---|
| Refresh tick `refresh-loop.ts:37` → `listSessions` | 1 | 1/s |
| Side-pane presence loop `side-pane-lifecycle.ts:690` → `inspectWindow` | 1 | **2/s** (500 ms), even with 0 pins |
| Attention-count resync `run-tui.ts:113,121-132` → `set-option @pi_hub_needs` per present parent | **55** (fleet size) | every 15 s ≈ 3.7/s |
| Theme loop → `/usr/bin/defaults` (5 ms) | 1 | every 5 s, suspended when unfocused |
| Action loop → `readFile` ENOENT | 0 | 4/s, trivial |

Total: ~6.7 tmux spawns/s on average, with a 55-spawn burst every 15 s. At 200 parents the burst is 200 spawns (≈115 ms Node CPU). Live observation: the tmux server shows 3.4 % CPU and the dashboard node shows ~2–3 % (11.5 CPU-min in 9 h). I did not attribute these totals further, because doing so needs live tmux tracing.

## Findings (ranked)

### 1. HIGH: Enter, pin and follow wait behind the startup status-bar sync (~0.7 s at 70 rows)
- `side-pane-lifecycle.ts:413,481` `start()` → `sync()` → `serialize(syncManagedSessionStatusBars)`. `session-commands.ts:44-56` walks **every registry row** (archived and subagent rows included). For each row it runs sequential `has-session`, then `loadManagedSessionTheme`, then one 9-command `set-option` chain.
- Measured proxy: 69 rows × (has-session + one chained spawn) = **670 ms**, all sequential. `has-session` alone is 333 ms. The theme load adds 18 ms.
- Every user intent (`handoff`, `pin`, `follow`, `focus`, `close`) uses the same `serialize` queue. An Enter pressed in the first ~0.7 s after the dashboard opens therefore waits for the whole sync. The same sync runs again on every theme change (`run-tui.ts:864`). A Ctrl+Q return recreates the dashboard, so this cost repeats on every return trip when the dashboard was not kept alive.
- Fix (same behavior):
  - Replace N× `has-session` with one `listSessions()`.
  - Run the per-session `configureManagedSessionStatusBar` calls in parallel (each is already one process). Alternatively, chain them all into one invocation, with a per-session fallback on failure.
  - Expected: ~670 ms → ~60 ms.
- Risk: low. The set of sessions and the values written do not change.

### 2. HIGH/MEDIUM: A hung bridge blanks SAID and questions for the next selection for up to 5 s
- `tui/conversation.ts:45`: `poll()` returns early while `inFlight`, and `inFlight` is not scoped to the generation. Scenario:
  1. Select a session whose Pi event loop is stalled (big tool output, sync work, compaction). The socket accepts the connection (kernel backlog), but no reply comes until `INTERACTION_TIMEOUT_MS` = 5 s (`core/session-interaction.ts:9,167`).
  2. Move the selection to a healthy session. Its state is not requested until the stalled request times out.
- Measured with the real `SelectedInteractionObserver`: target B loaded **5002 ms** after the switch, not immediately. The dashboard itself does not freeze, because `refreshInteraction` is `void`ed.
- Frequency: every selection move away from an unresponsive session. A busy agent's Pi is the usual case.
- Fix: track in-flight per generation. In `setTarget()`, clear `inFlight`, or let `poll()` proceed when `generation !== inFlightGeneration`. The late reply is already dropped by the existing generation check. Optionally use a shorter timeout for `state`/`read` reads (e.g. 2 s) than for writes.
- Risk: low. Results are already generation-guarded.

### 3. MEDIUM: Attention-count resync fires one spawn per parent every 15 s
- `run-tui.ts:121-132`: every 15 s, `state.counts.clear()` forces `setSessionAttentionCount` for **every present parent**, all in parallel. That is 55 `tmux set-option` processes per burst (200 at a 200-session fleet). Each set-option also makes tmux redraw the status line of every attached client in that session.
- Measured: 55 spawns = 44 ms wall and ~35 ms Node CPU per burst. At 200 spawns: 112 ms and 115 ms CPU. This accounts for over half of all idle tmux spawns.
- Fix (same writes): chain all `set-option`/`set-option -u` commands into one `tmux` invocation, the same way `chainCommands` already does for binds. If the chain fails (for example, one session vanished mid-chain), fall back to the current per-session parallel path. Rows whose last written value is unchanged could skip the blind resync only if the 15 s repair is kept for sessions that newly appeared. That needs owner sign-off, so prefer the chain.
- Risk: low with the fallback.

### 4. MEDIUM: The open conversation (`c`) re-projects the whole branch every second, inside the busy Pi
- TUI: `sessions-view.ts:778` never sends `since`, so each 1 s poll (driven by the refresh tick → `afterRefresh` → `refreshInteraction`) returns a full page.
- Extension: `extension/session-interaction.ts:183-189` copies the branch, then runs `readConversation` over **all** entries and `sha256(JSON.stringify(all items))` (`conversation.ts:286`), even when the answer is "unchanged".
- Measured on the 8,474-entry branch: notes-only 7 ms, `tools:true` **10–13 ms** CPU per call, **15 MB** transient heap per call, page ~27–31 KB. Small sessions: ~1–2 ms.
- Frequency: 1/s while `c` is open in the TUI. Every 1.5 s per open phone detail page (`web/app.js:10`), and that page sends `since`, which saves only serialisation.
- The cost lands on the Pi process the user is watching work: ~1 % of a core plus GC churn, for as long as the view stays open.
- Fix:
  - TUI: send `since: conversationToken(reader)` on newest-page polls. The server path already supports it.
  - Extension: memoise the last projection keyed by `(branchId, branch.length, last entry id)`, and skip `readConversation` plus the hash when that key is unchanged. Pi appends entries, and a streaming update replaces the leaf, which changes the id.
- Risk: low to medium. The memo key must change when the leaf entry is edited in place. Verify this against Pi's session-manager streaming before relying on it, or include the last entry's content length in the key.

### 5. MEDIUM: Pin, follow and close are 13–30 sequential spawns (100–250 ms)
Counts from the recording fake (each spawn ~8 ms real):

| Intent | Spawns | Commands | Notes |
|---|---|---|---|
| pin first | 27 | 36 | 3× inspect; border on (5 sep. spawns) + 2nd border-on in presence; 7 binds in 1 chain |
| pin second | 18 | 23 | 4× inspect |
| focus slot | 5 | 9 | **4× inspect** for one `select-pane` |
| resize | 16 | 19 | |
| close (not last) | 13 | 17 | 4× inspect |
| close last | 21 | 25 | **7 separate `unbind-key`** spawns, border off (5 sep.) |
| follow | 30 | 42 | 5× inspect |
| unfollow | 23 | 25 | 7 unbinds, 5 border spawns |
| follow retarget | 9 | 14 | 4× inspect; plus 200 ms settle timer (`sessions-view.ts:91`) → ~280 ms selection → pane |

Waste:
- `tmux.ts:258-276` `setWindowPaneBorderStatus` issues 5–6 sequential `set-option` processes. Chain them: saves 4–5 spawns (~35 ms) per call, and pin-first calls it twice.
- `tmux.ts:680-685` and `750-755` unbind keys one spawn at a time (7 keys). Use one chain of `unbind-key -q -T root K` (`-q` suppresses the "unknown key" error the loop already ignores), followed by `source-file`. Saves 6–7 spawns (~50 ms) on close-last, unfollow and handoff-with-pins.
- Repeated `inspectWindow`: the lifecycle calls `sidePaneStatus`, then the side-pane primitive inspects again, then `afterMutation` → `refreshPresence` inspects again. Passing the already-inspected window into the primitive (`focusSidePaneSlot`, `retargetFollowPane`) saves 1–2 × 5 ms per intent. Lower priority.

Overall: pin-first ~27 → ~17 spawns; close-last and unfollow ~22 → ~10. That saves ~80–100 ms per action. It is noticeable, but each action stays under ¼ s.
Risk: chaining stops at the first failing command. The border and unbind sets already treat each step as must-succeed or ignore-unknown, so `-q` keeps the semantics.

### 6. MEDIUM: Enter (switch to a session) does ~11 sequential spawns plus 1–2 registry writes before `switch-client`
Path: `sessions-view.ts:2429` → (if unread) `acknowledgeSession` → `mutateRegistry` (pause loop, write, full refresh: ~23–40 ms) → `sidePanes.handoff` → `withPausedPresence` (awaits a presence tick in flight) → `handoffNow` (`side-pane-lifecycle.ts:396-410`):
1. `reconcileSidePanes` → inspect (1)
2. `touchSession` → second registry write + refresh (~23 ms)
3. `configureManagedSession` → theme load + chained set-option (1)
4. `removeSidebarReturnBinding` → lock; when pins are open, +7 unbind + source-file
5. `switchClientWithReturn` (`tmux.ts:466-551`): `display-message` session (1), `display-message` client (1), `list-keys` (1), bind chain (1), `display-message` client size (1), `resize-window` (1), **`switch-client`** (1), `set-option window-size` (1, after the switch)

Measured fake: 11 spawns, 92 ms. Real estimate: ~90 ms tmux + 25–65 ms registry before the switch, so **~120–160 ms** keypress → switch (no pins). With pins: +~60 ms for the unbinds.
Fix:
- Merge the three `display-message` calls into one: `-p "#{session_name}\t#{client_name}\t#{client_width} #{client_height}"`. The client-size read targets `-c client`, but in the same context it is the same client. Saves 2 spawns.
- Chain the unbinds (finding 5).
- Fold the ack and the touch into one registry write. `touchSession(id, now, read)` already supports `read`, so the view's separate `acknowledgeSession` before the handoff is a duplicate write plus refresh.
- Together: ~5 spawns and one refresh saved, ≈ 60 ms.
Risk: low for the display-message merge and the unbind chain. The ack/touch merge needs care around the busy/"marking read" UI path.

### 7. LOW/MEDIUM: The presence loop polls at 2 Hz even with no pins
- `side-pane-lifecycle.ts:690` runs `inspectWindow` every 500 ms (measured 10 spawns per 5 s with 0 pins and with 2 pins). With no pins, its job is to notice externally created pins, mouse focus, window resize, and the `dashboardFocus` used to pause the theme loop.
- Cost: 4.9 ms wall and ~1 ms Node CPU per poll → ~0.2 % of a core, and 172 k tmux client connections per day.
- Fix option: back off to 1–2 s while `snapshot.pins.length === 0 && !following`. This changes focus-detection latency for the theme suspend and for external pins only. **Owner decision**, because it is a timing change. Otherwise leave as is.

### 8. LOW: Extension (multiplied by fleet size)
- Heartbeat: `setInterval` 15 s (`extension/index.ts:313`). Extra writes: startup at 250 ms/1 s/3 s, after each `agent_settled` at 1/3/6 s, and a 750 ms debounced activity write. It writes even when nothing changed. This is required: staleness (`HEARTBEAT_STALE_MS` 60 s) reads `updatedAt`.
- Heartbeat cost: 2.4 KB atomic write **0.24 ms**. Snapshot build = 3× `getBranch()` (Pi rebuilds an 8.5 k array each time) + 2 reverse scans = **0.94 ms** on the largest branch, 0.07 ms typical.
- Fleet total at 55 sessions: ~4 writes/s → negligible.
- Cheap fix if wanted: call `getBranch()` once per heartbeat and pass it to `workflowFields`, `sessionContextSnapshot` and `resumedAt`.
- 1 s command timer: reads `theme-command.json` and `name-commands/<id>.json` → 0.075 ms per tick. No `fs.watch`, no sync fs, no unbounded timers. All timers are cleared on `session_shutdown`.
- Memory retained per session:
  - `running` map (bounded by live tool calls)
  - `recentActions` ≤ 6
  - bridge `receipts` ≤ 128 *write* receipts (each holds the request fingerprint: message text up to the 256 KB frame cap). Kept until 128 accumulate, so the worst case is 32 MB and a realistic one is KBs.
  - `questionnaires` (cleared on branch change)
  - Optional: expire complete receipts after N minutes.
- Bridge `state`: `lastAssistantText` walks back only to the last user message (0.03–0.28 ms). `questionCallArguments` scans the whole branch only while a question is pending. Fine.

## Checked and already fine
- Refresh-tick presence is one `list-sessions` for the whole fleet (`tmux.ts:56-82`). It is not N `has-session` calls, and `controller.refresh` costs 13 ms.
- `inspectWindow` already chains `list-panes ; list-clients` into one process. The return and sidebar bind sets are each one chained process.
- `readWebStatuses` per tick: 0.58 ms (readdir + localhost probe with a 500 ms timeout).
- Dashboard action loop (250 ms `readFile` of a missing file) and theme loop (`defaults` 5 ms per 5 s, suspended when unfocused): trivial.
- Follow retarget is debounced (200 ms settle) and serialized. Rapid j/k does not queue retargets.
- The bridge client enforces a 256 KB response cap and a 5 s timeout. A hung bridge never blocks the refresh loop, rendering or input. Only the SAID/question panel waits (finding 2).
- Web detail runs `loadState` and `loadConversation` in parallel and sends `since`.
- `ConversationReader` caps retained transcript text at 1 MB and evicts away from the anchor.
- Extension heartbeat writes are serialized through `heartbeatWrite`. Failures are reported once and retried on the next tick.
- Parallel tmux bursts do not stall the dashboard event loop (2.7 ms max lag for 55 spawns).

## Not measured / risks
- Live tmux server CPU attributable to Hub (needs tracing on the live server; not done by rule).
- Real end-to-end Enter latency on live tmux (it would mutate tmux). The estimate above is spawn count × measured per-spawn cost.
- Finding 4's memo key must be checked against how Pi mutates the leaf entry during streaming.
