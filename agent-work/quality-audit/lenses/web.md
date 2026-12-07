# Web audit (label: web)

Scope: `pi-hub web` (src/web/*.ts, web/*.js, docs/WEB.md, docs/CONFIG.md web section). Read-only. Measurements used the `dist/` code against a temp copy of the live state (stub tmux presence or live `tmux list-sessions`), plus the largest local Pi session files. All temp files are removed.

Ticketed web items with real impact, ranked: **web-019 + web-030** (one root cause, see finding 4; give them more priority), **fork-compact-004** (the 15 s server wait and the page's 30 s timeout still report a fork that is still running as failed), **web-025** (after "Delivery unknown", a manual retry creates a second fork). The remaining pending `web-0xx` tickets are polish. I found no high-impact security hole in the write routes (see "Checked and found solid").

## 1. Reply drafts, typed answers and notes exist only in memory: an evicted or reloaded phone page loses them
- Story: 3 and 1. A user dictates a long reply or an answer note (up to 8,192 chars) on the phone, switches app to check something, and comes back. iOS often evicts a backgrounded Home Screen web app. The page reloads and the text is gone. A pull-to-refresh, a crash or a server restart on the dashboard also loses the text.
- Evidence: `web/app.js:63-64`: `forms: new Map()` and `drafts: new Map()`. The only storage use is `hub.sessionList` (`web/app.js:92-94`). The composer reads only `state.drafts.get(key)` (`web/app.js:1251`). Answer forms and notes live in `state.forms` (`web/app.js:1069`). Nothing writes them to `sessionStorage` or `localStorage`.
- Status: CONFIRMED: a reload loses the text (code path). How often iOS evicts the page is SUSPECTED: to prove it, background the PWA for a few minutes with a draft typed, then reopen.
- Ticketed: no
- Fix sketch: Mirror `state.drafts` and the answer forms (`text`, `notes`, `option`, `selected`) into `sessionStorage`, keyed by the existing `draftKey()` (`id:piSessionId`) and `id:toolCallId`. Read them on first use and delete them where the code already deletes (`web/app.js:707`, `1363`). The `piSessionId` in the key already drops drafts from a replaced conversation. Only `web/app.js` changes.
- Effort: S
- Impact: Every phone user who writes more than a line. It is silent data loss on the main mobile flow.

## 2. The open chat downloads its newest page in full every 1.5 s, even when nothing changed. `revision` is computed and never used
- Story: 2 (cost, battery, mobile data). Each open chat on each client calls `GET /api/sessions/:id` every 1.5 s (`DETAIL_POLL_MS`, `web/app.js:8`, `3353`). The server then makes two bridge calls: `state` and `read` (`src/web/server.ts:523`). The Pi extension rebuilds the conversation from the whole branch, hashes every item for `revision`, and returns the newest 20 items in full, up to 240 KB (`src/core/conversation.ts:144-226`, `PAGE_BYTES`).
- Evidence (measured with `dist/src/core/conversation.js` on real session files):
  - 8,676-entry branch (pi-agent-hub session): `readConversation` takes about 8.6 ms per call. The page is 27 KB. The `revision` sha over 0.43 MB of items adds about 1 ms. A 708-entry branch gives 9.5 KB per page.
  - So one phone with a chat open pulls about 18 KB/s, about 65 MB per hour, from a typical session. Two clients double this. The work also runs on the Pi agent's own event loop, 2 bridge requests per client every 1.5 s, while the agent works.
  - `revision` is sent (`src/web/server.ts:109`), but `web/` and `src/core/transcript.ts` never read it (grep). The bridge `read` request has no "unchanged since" input.
- Status: CONFIRMED (timings and byte sizes measured. The unused field was confirmed by grep).
- Ticketed: no
- Fix sketch: The page sends its last `revision` (`?since=`). The bridge `read` checks `revision === since` and returns `{ branchId, revision, unchanged: true }`. The server forwards that, and `applyDetail()` skips `acceptPage`. Smaller change: also skip the `read` while the heartbeat is idle and the snapshot row is unchanged. Files: `src/extension/session-interaction.ts`, `src/web/server.ts`, `web/app.js`.
- Effort: S–M
- Impact: Anyone who leaves a chat open on cellular or battery, and every running agent's process while a page watches it.

## 3. A push notification stays on the phone after its request is answered or marked read anywhere
- Story: 1, "it is gone everywhere". The user answers in the TUI, or in the web page, or another agent closes the request. The lock-screen or notification-center entry stays. Tapping it later opens a session that no longer asks anything. With several agents, stale notifications pile up and hide which ones are live.
- Evidence: `web/sw.js` only shows (`showNotification`, with tag `${id}:${requestId}` from `src/web/push.ts:165`) and closes on click. Nothing calls `registration.getNotifications()`. The page never closes notifications on a snapshot (grep: no `getNotifications` in `web/`). The server sends no withdrawal push. The notifier tracks only fresh keys (`src/app/attention-delivery.ts`).
- Status: CONFIRMED (no close path exists).
- Ticketed: no
- Fix sketch: Cheapest: in the page's snapshot handler (`web/app.js:186`), call `navigator.serviceWorker.getRegistration()` → `getNotifications()`, then close each one whose tag is not `${row.id}:${row.attention.requestId}` for a row that still asks. A fuller fix: on `notificationclick`, the service worker also closes the others that no longer apply. A server "withdraw" push is not viable on iOS (each push must show a notification). Only `web/app.js` changes, plus maybe `web/sw.js`.
- Effort: S
- Impact: Every push user, daily. It undercuts the main promise of Web Push.

## 4. Each snapshot rebuilds the whole list DOM, and snapshots arrive on every tool call. Root cause behind web-019 and web-030
- Story: 2 (and 1 on the list's inline answer card). Each snapshot runs `renderList()`, which calls `root.replaceChildren(band, list, foot)` and then `fitRows()` (forced layout per drop step) (`web/app.js:2849-2873`, `2883-2925`). Snapshot rows carry `work.tool`, `work.calls`, `contextUse` and `age` (`src/web/inbox.ts:461-470`), so the fleet republishes whenever any agent calls a tool.
- Evidence: I replayed the live heartbeats every second for 40 s through `buildInboxSnapshot` (16 parents, 13 subagents, a quiet afternoon). The snapshot changed 6 times. The changed fields were `work` ×4, `contextUse` ×4, `line` ×3, `age` ×1. Ages (web-030) are the smallest part of the churn. Under real load (several agents running tools), the list rebuilds about every 1–2 s. Effects:
  - Taps on rebuilt buttons are lost (web-019).
  - The list card's typed answer and note `<input>` are replaced. Focus and caret are restored by `data-focus` (`web/app.js:2862-2866`), but an active IME or iOS dictation session cannot be restored. The user dictates (per AGENTS.md), so dictation into a list answer can stop mid-sentence.
  - In the chat, the composer is rebuilt whenever `messageDelivery` flips between busy and idle (`web/app.js:1734` key `${draftKey}:${instanceId}:${messageDelivery}`). Dictating while the agent finishes its turn replaces the textarea under the user's fingers.
  - Server cost is negligible: `buildInboxSnapshot` takes 0.26 ms and the frame is 13 KB.
- Status: CONFIRMED for the rebuild and the change frequency (measured). The dictation interruption is SUSPECTED: to prove it, dictate into the list card's typed answer while an agent runs tools, or into the composer at the moment a turn ends.
- Ticketed: partly. web-019 covers taps, web-030 covers ages. Neither names `work`/`contextUse` as the driver, or the typing/IME loss. Give both priority 2.
- Fix sketch: (a) Make `renderList` use `sync()` per row, keyed on `JSON.stringify(row)` plus open-card state, as `renderDetail` already does. Then only changed rows rebuild, and an unchanged row never loses focus or a tap. (b) Keep the composer textarea across busy/idle: swap only the buttons (the `composer()` button row) and leave the box. Files: `web/app.js`.
- Effort: M
- Impact: Every user while agents work, which is the normal state. The list feels twitchy and inputs on it are unreliable.

## 5. Any device on the tailnet can drive every agent. Serve's identity headers are ignored
- Story: 4. `expectedOrigin()` accepts any `*.ts.net` Host (`src/web/server.ts:136-144`). The page then gets full write access: reply (arbitrary prompts, so code execution on the dev machine through the agent), new sessions, restart, delete. Tailscale Serve forwards `Tailscale-User-Login`/`Tailscale-User-Name` for tailnet users, and the server never reads them (grep: none). docs/CONFIG.md:371-379 says Serve "limits access to your tailnet" and warns about Funnel. It does not say that shared nodes, a family or company tailnet, or a node shared into your tailnet all get control. The push subscribe route also takes any `https` endpoint (`src/web/push.ts:79-82`), so a tailnet peer can make the server POST to a URL of its choice on every request (a blind SSRF, low impact).
- Status: SUSPECTED as a real exposure. It depends on the tailnet. To prove it, open the page from a second tailnet user's device and send a reply. Cross-site CSRF and DNS rebinding are blocked (see solid list).
- Ticketed: no
- Fix sketch: Optional `web.allowedLogins` in config. When it is set, refuse every request whose `Tailscale-User-Login` is not listed. Loopback requests carry no header and stay allowed. Add one line to docs/CONFIG.md about multi-user tailnets. Files: `src/web/server.ts`, `src/core/config.ts`, docs. This is a product decision for the parent.
- Effort: S
- Impact: Low for a single-user tailnet, severe for anyone on a shared tailnet.

## 6. A queued lifecycle write freezes the fleet and push for every client while it runs
- Story: 2 and 1. Every web write goes through `createRegistryMutator`, which pauses the refresh loop for the whole action (`src/app/refresh-loop.ts:47-62`, `src/web/run-web.ts:106-117`). Fork-and-compact waits up to 15 s for the compaction (`src/app/session-lifecycle.ts:71`, `285-298`). New session and delete also wait on tmux and Pi. During that time no snapshot is published (`afterRefresh` does not run), and `notifier.observe` does not run, so a request that arrives meanwhile is pushed late. The pings continue, so pages show "Live" with frozen data. Each touch after a reply also costs a pause, a refresh and a resume, and `resume()` starts a new loop that refreshes again at once.
- Status: SUSPECTED for user-visible length. To prove it, time `POST /fork {compact:true}` against a temp hub and watch `/api/events` for gaps.
- Ticketed: no (fork-compact-004 is about the wait's truthfulness, not about the freeze)
- Fix sketch: Run the long waits (fork compaction wait, Pi start) outside the queue. Take the queue only for the registry read-check-write steps. Or keep a lightweight publish tick going while paused. Files: `src/web/run-web.ts`, maybe `src/app/session-lifecycle.ts`.
- Effort: M
- Impact: Occasional (fork-compact, new session), but it hits all clients and delays push.

## 7. The web and the dashboard can name different subagents on the SUB line
- Story: 5. The dashboard's SUB line takes the first running descendant in registry/ordered iteration (`src/tui/render-model.ts:1068-1085`, `firstRunning ??=`). The web takes the oldest-created running descendant (`src/web/inbox.ts:294`, `.sort(byCreation)[0]`). With two running subagents, the same row reads `SUB scout-a …` in the TUI and `SUB scout-b …` on the phone.
- Status: CONFIRMED (code). It shows only with more than one running child.
- Ticketed: no (web-023 is about the unfolded SUB line, which is a separate issue)
- Fix sketch: Export the chosen child from `descendantSubagentStats` (or a shared helper), and use it in `statusLine()` in `src/web/inbox.ts`.
- Effort: S
- Impact: Low. A cosmetic mismatch, but AGENTS.md makes `rowLead()` parity a contract.

## Checked and found solid
- **Write-route guards:** `findSession` rejects subagent ids on every session route (`server.ts:155-159`). The child route is GET-only. Reply, answer, stop, model, next and shortcut all bind `piSessionId+instanceId` (`boundTarget`). Read, resume, restart, fork, rename, group, delete and lifecycle check `expected.piSessionId`. Delete also matches the displayed title. `webWrites` re-checks inside the queue, and the app functions check last. New session accepts only a listed repo cwd. The undo token is single-use and spent in the queue. The body cap is 64 KB.
- **CSRF and DNS rebinding:** POST requires `Origin === expectedOrigin(Host)` and `application/json`. Host is limited to loopback or `*.ts.net`. There are no CORS headers. No GET route writes. The CSP is `default-src 'self'; frame-ancestors 'none'` with nosniff and no-referrer.
- **Markdown safety:** text nodes only. No `innerHTML` anywhere in `web/`. Links are http/https/mailto only, with userinfo refused and `noopener noreferrer`. Images become links. The adversarial 64 KB inputs I timed parse in at most about 15 ms (quotes worst case; items are capped at 64 KB). Transcript items keep their identity, so only changed turns re-render.
- **Push de-duplication:** keyed by `sessionId+requestId`, seeded at startup, sent only for rows the inbox shows (dismissed or backlogged rows are excluded). 404/410 prunes dead endpoints. RFC 8291/8292 code paths are present.
- **Answer flow:** `pending` per session blocks a double submit. The bridge refuses a stale `toolCallId`. The server dismisses only the exact `requestId`, after a confirmed delivery. Mark read refuses a changed request. The dashboard sees it through the registry `dismissedRequestId`.
- **Reconnect:** the page reopens a silent EventSource after 10 s, and on `visibilitychange` after 5 s. Sends are disabled while stale. The detail reload runs on reconnect.
- **Server snapshot cost:** about 0.26 ms and 13 KB per change, compared once per tick for all clients (no per-client recompute).
- **Parity:** the web uses `buildDashboardProjection`, `rowLead`, `fitStepper`/`fitRun` and `statusEvidenceFacts`/`placementReason` from the shared modules (`src/web/inbox.ts`).
