# Web page client (web/) performance assessment

Scope: `web/app.js`, `web/app.css`, `web/markdown.js`, `web/chat.js`, `web/sw.js`, `web/index.html`, and `src/core/transcript.ts` (served as `/transcript.js`). This was a read-only pass.

Method:
- Static read of the render, poll and scroll paths.
- Node microbenchmarks of `web/markdown.js`.
- Playwright + Chrome traces against an in-memory `createWebServer()` on an ephemeral loopback port, built the same way as `scripts/web-check.mjs`. The test did not use live state or a running `pi-hub web`.
- Synthetic fleets:
  - 60 parents with 120 subagents.
  - 200 parents with 400 subagents.
  - A 600-item transcript of user, tool-run and Markdown reply messages.
- Viewport was 390×900. Runs used no throttle and 4× CPU throttle (`Emulation.setCPUThrottlingRate`, roughly a mid-range phone).
- Metrics came from CDP `Performance.getMetrics` and a `longtask` PerformanceObserver.

## Verdict

The page is already built for incremental updates. `sync(root, parts)` (app.js:121) patches keyed parts and rebuilds a child only when its key changes. Unchanged snapshots and unchanged polls cost almost nothing. Memory stays flat. Typing never loses focus. I found **no HIGH issues**. The real costs are small and appear only with large fleets or long transcripts.

## Measured baseline

| Scenario | Result |
|---|---|
| First paint, list route | FCP 52 ms (unthrottled), 92 ms (4×); first rows 90 / 155 ms |
| DOM size | 60 parents: 1,002 nodes; 200 parents: 3,137 nodes; chat with 147 turns: ~4.1k nodes (8.5k with all turn lines expanded) |
| Idle list, 5 s, no snapshots | 5 ms task time (9 ms at 4×) |
| Snapshot that changes 1 row, 200 parents | ~5.6 ms task per snapshot (script 2 ms, layout 0.4 ms) |
| Snapshot that changes every parent row, 200 parents | ~25 ms per snapshot unthrottled; ~55 ms at 4× |
| Snapshot that changes every parent row, 60 parents, 4× | ~31 ms per snapshot |
| Open conversation (first page of 20) | 31 ms unthrottled, 83 ms at 4×; one 70 ms long task at 4× (cold module eval) |
| "Earlier messages", page 1 → 10 (27 → 147 turns), 4× | 15–23 ms per page, flat; no long tasks |
| Unchanged detail polls, 6 s (4 reads) | 45–55 ms total task; no rebuild |
| New message arrives via poll, 4× | no long task; ~20 ms per message |
| Typing 26 chars in the reply box, 4×, ~8.5k nodes | 189 ms total ≈ 7 ms per key (3 forced layouts per key from `fitComposer`) |
| Expand one turn line | 8.8 ms (4×) |
| Memory over 300 all-row snapshots (200 parents, 4×, forced GC) | nodes 4.79k → 4.74k, listeners 451 → 451, heap 2.1 → 2.6 MB (flat) |
| Snapshot frame size | ~31 KB for 60 parents with 120 children |

## Findings (ranked)

### 1. MEDIUM-LOW: a background desktop tab keeps rendering every snapshot
- **Where:** app.js:258–282 (`events` "snapshot" → `render()`) and app.js:4446 (`visibilitychange` acts only on show).
- **What happens:**
  - The detail poll (app.js:4469) and the usage poll (4476) stop when the tab is hidden. That is good.
  - The SSE stream stays open, and every snapshot still runs a full `render()`.
  - `fitRows()` (app.js:1008) calls `getBoundingClientRect()`, so layout also runs in the background.
  - The 1 s `setInterval` (4454) also keeps running. It is cheap.
- **Cost:**
  - 20 all-row snapshots took 1,093 ms task time at 4× with 200 parents (~55 ms each; ~14 ms unthrottled on desktop).
  - The server publishes when the snapshot key changes, at most once per 1 s refresh tick. The key includes per-row `age` labels and `work.calls`, so with several agents running a snapshot arrives about every tick.
  - Result: roughly 1–2 % of one core, constantly, for a forgotten desktop tab.
  - Phones suspend background pages, so this does not apply to them.
- **Frequency:** per snapshot, about 1 Hz while agents work.
- **Fix sketch:** in the snapshot handler, when `document.hidden`, store `state.snapshot` (and run `dropReplaced`/`dropSpent`), set `needsRender = true`, and return. On `visibilitychange` to visible, call `render()` if `needsRender`. The title count (`document.title`) can still update cheaply while hidden.
  - Behavior stays the same for the reader, because nothing hidden is visible.
  - `closeSpentNotifications()` should still run while hidden, because it closes notifications.
- **Risk:** low. Keep the `loadDetail()` trigger on `wasStale` deferred the same way.

### 2. LOW-MEDIUM: `readingAnchor()` scans every transcript block on every scroll event
- **Where:** app.js:4372–4380, called from the scroll listener at app.js:4401.
- **What happens:**
  - On each scroll event, `querySelectorAll` collects every block-level child of every turn.
  - It then calls `getBoundingClientRect()` on each one until it finds the first block below the band.
  - The result (`anchor`) is used only in the stage `ResizeObserver` (4386) to keep place after a width change.
- **Cost:**
  - 960 blocks (147 turns) at 4×: 0.67 ms per event near the top, 1.14 ms in the middle, 1.91 ms near the bottom, with clean layout.
  - Scroll events fire about once per frame. Near the end of a long chat, this takes about 2 ms of a 16 ms frame budget on a phone.
  - It grows linearly with the number of loaded pages.
- **Frequency:** per scroll event in a conversation.
- **Fix sketch (identical result):**
  - (a) Blocks are in document order and their tops rise monotonically, so a binary search finds the first block with `top >= band` in O(log n) rect reads.
  - Or (b) coalesce with `requestAnimationFrame` so it runs at most once per frame. Keep `restoring` semantics.
  - (a) alone takes the cost to ~0.05 ms.
- **Risk:** low. Nested selectors (`.md > *` inside `.turn`) are still in document order, because `querySelectorAll` returns document order.

### 3. LOW: static assets are served uncompressed with `no-cache` and no validator
- **Where:** `src/web/server.ts` `STATIC_FILES`. Only fonts get `immutable`. The default `Cache-Control` is `no-cache`, with no `ETag`/`Last-Modified` and no `Content-Encoding`.
- **What happens:**
  - Every page open re-downloads `app.js` (277 KB), `app.css` (88 KB), `markdown.js` (20 KB) and the rest in full. That is about 390 KB per cold open or PWA relaunch.
  - With gzip it would be about 70–80 KB.
- **Cost:** negligible on loopback. Noticeable only if the phone reaches the hub through a tunnel or proxy that does not compress, or over cellular. It adds a few hundred ms per open there.
- **Fix sketch:**
  - Add a weak `ETag` (mtime+size) and answer `304`.
  - Optionally gzip once per file at startup when `Accept-Encoding` allows it.
- **Risk:** low. This is server side, so the server investigator should confirm it.

### 4. LOW: per-row cost when many rows change at once
- **Where:** `rowParts()` (app.js:932) and `syncListView()` (1369).
- **What happens:**
  - Every render calls `JSON.stringify(own)` for each row key. A changed row rebuilds its `main` and then runs `fitRows(root, rebuilt)`.
  - `fitRows` reads `clientWidth` and `scrollWidth`, batched per drop step, which is a good pattern.
  - The band is rebuilt each render just to compute `band.outerHTML` as its key.
- **Cost:** 2 ms script for a one-row change at 200 parents. Even the worst case (all 200 rows change) is 25 ms unthrottled. Real snapshots change only running rows.
- **Fix:** none needed. Optional: key the band on its inputs instead of `outerHTML`.

### 5. LOW: `fitComposer` forces two layouts per keystroke
- **Where:** app.js:1789–1795. It sets `height = "auto"`, reads `scrollHeight`, and calls `scrollToEnd()` while following.
- **Cost:** about 7 ms per key at 4× with 8.5k nodes. That is not perceptible.
- **Optional fix:** skip the measure when the value has no newline and its length grew by one inside the same width. Not worth the risk.

### 6. LOW: while stale, the page re-renders every second
- **Where:** `watchConnection()` (app.js:300): `if (stale !== state.stale || stale) render()`.
- **What happens:** when the server is gone, a full `render()` runs every second. It also reconnects every 10 s, which is intended. The band's age key changes only per minute, so each render is a no-op patch.
- **Cost:** about 1–5 ms per second.
- **Fix:** render on the stale transition and when `ageSince(snapshotAt)` changes. Optional.

## Checked and fine (do not re-investigate)

**Patching, not rebuilding:**
- List, transcript, dock, readout, preview pane and palette all go through keyed `sync()`.
- The transcript keys turns by `[item, time]` identity. `acceptPage()` (src/core/transcript.ts) keeps item identity when nothing changed, so a poll rebuilds only new or changed turns.
- Unchanged polls use `?since=branch:revision` and return `unchanged`, with no DOM work.

**Markdown:**
- Each message is parsed once, when its turn is built, and never re-parsed on later renders because the part is reused.
- Benchmarks (node, unthrottled): 2 KB in 0.07 ms, 16 KB in 0.37 ms, 64 KB (the bridge's `ITEM_BYTES` cap) in 1.28 ms.
- Adversarial 64 KB inputs (`[`×64k, `_a `×21k, `> `×32k, `a*b_`×16k, `<`×64k) take 0.1–6.6 ms. The parser is linear, as its header claims.

**Polling:**
- `DETAIL_POLL_MS` is 1.5 s and skips when hidden, stale, writing, or `detailLoading`.
- `loadDetail()` coalesces overlapping calls (`detailAgain`). `loadPaneDetail()` dedupes by binding.
- The usage poll runs every 60 s, only on the Usage view while visible.
- The SSE ping (4 s) only stamps `lastEventAt`. `visibilitychange` reconnects a stream silent for more than 5 s and re-reads the detail.

**No overlapping requests:**
- 4 reads in 6 s while idle, never concurrent.
- `loadAsks()` reads at most 8 questionnaires, once per request id.

**Listeners and memory:**
- `h()` attaches listeners only to freshly built nodes, which are dropped with them.
- Across 300 all-row snapshots: listeners 451 → 451, nodes flat, heap flat.
- One `ResizeObserver` per list root and per readout root (guarded by `hubFitRows`/`hubFit`). Two global ones.
- `state.cards`, `unfolded`, `receipts` and `asks` are keyed by session and pruned or bounded.
- The transcript lives only while its screen is open (`state.chat`). `state.kept` holds one entry.

**Focus and scroll:**
- `renderList()` restores a focused control by `data-focus` together with its caret.
- `syncSessionDock()` rebuilds the composer only for another conversation or bridge.
- `sync()` removes nodes before it reorders them, so a focused node is never moved.
- "Earlier messages" keeps the anchor turn at its screen position (`loadEarlier`).
- Follow mode uses `shownHeight` to avoid redundant scrolls.

**Layout thrash:**
- `fitRows()` batches reads and writes per drop step. `fitReadout()` runs at most 5 cheap iterations on one element.
- I found no read-after-write loops over many rows.

**CSS:**
- `#app:has(...)` and `body:has(dialog[open])` selectors exist, but measured style recalc is small: 6–20 ms per 6 s idle and about 1 ms per snapshot.
- The infinite `pulse` animations are opacity-only and limited to running rows and the activity dots, with a reduced-motion override.
- Shadows are small and static. No `filter`/`backdrop-filter`.

**Fonts and first paint:**
- The 400 and 700 weights are preloaded. All `@font-face` rules use `font-display: swap`, so they never block paint (FCP 52 ms).
- `refit` runs on `fonts.ready`/`loadingdone`.
- The theme sheet swaps only after it loads (`syncLook`), so there is no flash.

**Service worker:**
- `sw.js` caches nothing and handles only push and notification clicks.
- It is registered only when the user enables notifications (app.js:3986).
- `closeSpentNotifications()` does one `getRegistration()` and one `getNotifications()` per snapshot. That is cheap, and a no-op without a worker.

**Cost per new SSE snapshot:** `JSON.parse` of about 31 KB (60 parents) takes well under 1 ms.

## Caveats

- Traces used Chrome desktop with 4× CPU throttle. This approximates a phone but does not reproduce iOS Safari, so a real-device check of finding 1 is not needed (phones suspend hidden pages).
- The synthetic fleet had subagents collapsed by default. Expanding every tree adds micro rows but uses the same keyed path.
