# Perf assessment: `pi-hub web` server side

Scope: `src/web/{server,inbox,run-web,push,theme,commands}.ts`, `src/app/web-inbox.ts`, `src/core/web-status.ts`, `docs/WEB.md`.
Method: throwaway scripts in a `mktemp -d` dir imported built `dist/src/**`. They ran `createWebServer()` on an ephemeral loopback port against a **copy** of the live state (71 rows: 55 parents and 16 subagents). A second fleet repeated the real one to 220 parents and 284 rows. The live `pi-hub web` (pid 24555) was only observed with `ps`/`lsof`. One read-only bridge timing script sent `state`/`read` requests to 4 live sessions. These are the same requests the open page's detail poll sends. Temp dir removed.

Live process baseline: up for 2 d 14 h, 42:40 of CPU time (about 1.15 % of a core on average), RSS 173 MB, one ESTABLISHED client socket, 48 fds. I found no sign of a leak in the live process.

## Findings (ranked)

### 1. MEDIUM-HIGH: static JS/CSS is re-downloaded in full on every page open (no validator, no compression)
- `src/web/server.ts:290-294`: every static asset gets `Cache-Control: no-cache` and has no `ETag`/`Last-Modified`. The response is never compressed. A conditional request (`If-None-Match`/`If-Modified-Since`) still gets `200` with the full body (measured). `web/sw.js` caches nothing.
- Measured transfer per open (raw, then gzip -9 or brotli at 11):

  | file | raw | gzip | br |
  |---|---|---|---|
  | app.js | 277,305 | 84,100 | 68,513 |
  | app.css | 88,249 | 20,719 | 17,710 |
  | markdown.js | 19,974 | 5,934 | 5,215 |
  | other JS + html | ~15 KB | ~6 KB | – |

  About **400 KB raw on every launch, reload, PWA resume-reload and `visibilitychange` reload**. With a validator this is about 0 bytes (`304`), and about 110 KB on a cold load with gzip. Over Tailscale on a phone, 400 KB is a visible delay before the first paint (an estimated 0.3–1 s on LTE, more on weak signal). Server cost is trivial (0.5–1.7 ms per file), so the cost is in transfer and phone latency.
- Fonts are already fine: `immutable`, versioned names, woff2 (55–58 KB each, 4 files, about 226 KB on first load only).
- Fix sketch (behavior identical; files still read from disk on each request for the reload workflow):
  1. Call `stat()` (0.003 ms) before the read and set `ETag: W/"<size>-<mtimeMs>"` and `Last-Modified`.
  2. Answer `304` when `If-None-Match` matches.
  3. When the request accepts `gzip`, compress with `zlib.gzip` (6 ms for app.js) or brotli at quality 5 (3.8 ms, 77.7 KB). Optionally keep one compressed buffer cached per `(path, mtime, size)`, so a changed file is picked up on the next request.
  4. Add `Vary: Accept-Encoding`. Keep `no-cache`, so every load still revalidates.
- Risk: low. Tailscale serve passes `Content-Encoding` through.

### 2. MEDIUM: the SSE snapshot re-sends the whole fleet about every minute, only because `age` labels tick
- `src/web/server.ts:179-186` and `publish()` at `:690`: the change key strips only `now`. `inbox.ts:557` puts a clock-derived `age` (`ageLabel()`, minute/hour/day text) on every row. When any row's age label moves from `now` to `1m` to `2m`, the full snapshot goes to every client.
- Measured with the live fleet, synced each second into a copy for 1.5 to 2.6 min:
  - Run 1: 28 of 150 ticks changed the frame; `age` changed in 20 of them.
  - Run 2: 13 of 90 ticks changed the frame, and **12 of the 13 were age-only**.
  - Average frame about 27 KB, so **230–290 KB/min per connected tab** (about 14–17 MB per hour per open page; 60–76 KB/min gzipped).
  - Each frame also triggers a full client `render()`, `loadAsks()` and `closeSpentNotifications()` (`web/app.js:258-283`).
  - A 45 s in-process run (refresh loop, publish and one SSE client): 180 KB sent.
- How often: every refresh tick in which any row crosses an age-label boundary. With 55 rows this is most minutes.
- Fix sketch A (transport only, page untouched): gzip the event stream.
  - Pipe through `zlib.createGzip()` and send `Content-Encoding: gzip`.
  - Call `flush(Z_SYNC_FLUSH)` after each `write`.
  - Measured on consecutive real frames: the first frame is 5,565 B, and each following near-identical 22 KB frame is **about 316 B** (about 70× less).
  - Cost: one deflate context (about 300 KB) per stream.
  - Risk: a proxy that buffers compressed streams. Check this through `tailscale serve`.
- Fix sketch B (cuts client renders too): send the age's source timestamp and let the page format it with the same `ageLabel` rule on its existing 1 s timer. Then exclude `age` from the change key. The display stays identical, but this touches `web/app.js`. Pair it with the web-client investigator.

### 3. LOW-MEDIUM (bug): a missing static file returns `200` with an empty body, and fonts are then cached as `immutable` for a year
- `src/web/server.ts:291-292`: `writeHead(200, …)` runs before `await readFile(...)`. When the read rejects, the catch at `:671` sees `headersSent` and calls `res.end()`. Reproduced with an empty static dir:
  - `/app.js` gives `200`, length 0, `no-cache`.
  - `/fonts/hub-mono-400.v1.woff2` gives `200`, length 0, `public, max-age=31536000, immutable`.
- Scenario: `npm i -g` or a `dist` rebuild replaces files while the long-lived server runs. Absolute `/transcript.js`, `/glyph-sets.js` and `/skill-reply.js` live under `dist/` and are briefly absent then. A page opened in that window gets a blank module, and the page breaks until reload. A font fetched in that window stays empty on that device until the font is renamed, so text falls back to the system mono and Nerd glyphs are lost.
- Fix: `const body = await readFile(...)` first, then `writeHead`. An `ENOENT` becomes `404` with `no-store`. Behavior is otherwise identical. Risk: none.

### 4. LOW-MEDIUM: no backpressure bound on an SSE stream
- `src/web/server.ts:296-303, 690-693` and the ping at `:184`: `stream.write()` ignores its return value. A peer that keeps the TCP connection open but stops reading accumulates every frame in memory.
- Measured: a paused socket and 2000 published frames gave `writableLength` 45 MB and an RSS increase of 203 MB. At the real rate of about 8–10 frames/min that is about 13 MB/hour per stalled stream. It is released only when the socket errors, and Node sets no timeout on an SSE response (`server.timeout = 0`).
- The likely peer is `tailscaled`, which usually keeps reading, so this is a reliability edge case rather than an observed leak. The live process shows one socket and 173 MB.
- Fix: in `publish()` and the ping, `if (stream.writableLength > 1 MB) { stream.destroy(); streams.delete(stream); }`. The page already reconnects when its stream goes quiet (`STALE_MS` 10 s). Risk: low.

### 5. LOW: the detail poll's "unchanged" read still costs a full branch projection in Pi
- The page polls `GET /api/sessions/:id` every 1.5 s per open session tab (`web/app.js:4469`).
- Each poll runs `loadState` and `loadConversation(since)` in parallel. There is no server-side coalescing across tabs.
- Live bridge timings: `state` 0.5–1.0 ms. `read` 1.1–6.9 ms. `read since=` (unchanged) **1.0–7.0 ms, the same as a full read**: the bridge projects the branch before it compares the token. `since` saves bytes, not Pi CPU.
- Cost: under 0.5 % of one Pi main thread per open tab, multiplied by tabs.
- The fix belongs to the extension (cheap revision check before projecting). Server-side coalescing of identical concurrent reads is possible but not worth it now.

### 6. LOW: theme poll every 5 s
- `src/web/theme.ts:165-169`: measured 1.7 ms CPU per tick (settings read, plus a sync `mkdirSync`/`statSync` from Pi's `SettingsManager.create`).
- First resolve: 507 ms at startup (Pi package import, then 1,598 sync `readFileSync` while loading the catalog). This happens once, before `listen()`.
- A warm catalog reload is 8.5 ms with an 8.9 ms event-loop block, but it runs only when a named theme is missing.
- About 0.03 % of a core. Fine.

## Per-request cost (in-process, loopback, median of 20)

| route | real 55 parents | synthetic 220 parents | bytes |
|---|---|---|---|
| `GET /api/sessions/:id` (stubbed bridge) | 0.68 ms | 1.05 ms | 1.4 KB |
| `…?conversation=0` | 0.54 ms | 1.05 ms | 1.4 KB |
| `GET /api/commands?session=` | 0.48 ms | 0.47 ms | 2.0 KB |
| `GET /api/usage?period=24h / 30d / all` | 0.45 / 2.3 / 6.6 ms | same | 2.3–4.8 KB |
| SSE initial frame | – | – | 23 KB (42 KB at 220) |

Pure functions:
- `buildInboxSnapshot`: 0.51 ms (real) and 1.23 ms (220).
- `inboxDetail`: 0.18 ms and 0.61 ms.
- `webActions`/`registryActionRefusal`: 0.13 ms and 0.24 ms.

Add the real bridge round trip (above) to the detail route. Usage `all` is 6.6 ms of sync work, but it runs once per 60 s and only while Usage is open.

Idle server cost (refresh loop, publish, notifier and one SSE client, real fleet, 45 s): **1.49 % of a core**. Of that, `controller.refresh()` averages 11.7 ms of wall time per tick and `publish()` plus `notifier.observe()` average 1.06 ms. Web-specific work is under 10 % of the idle cost; the rest is the shared controller refresh (another investigator's area).

## Answers to the brief's questions
- **Is the projection recomputed per request or per client?**
  - The SSE snapshot is built once per refresh tick inside `publish()` (only while at least one client is connected), then written to all clients. Each new connection builds one snapshot.
  - The detail, child and commands routes each rebuild `buildDashboardProjection()` for one row, at under 1 ms even at 220 parents.
  - `refuse()` runs `webActions` again on writes only.
  - `notifier.observe` builds a snapshot only when a fresh request appears.
  - Nothing is worth caching.
- **Updates:** SSE `/api/events` sends a full snapshot on change and a ping every 4 s.
  - The page reconnects after 10 s of silence and on `visibilitychange`.
  - Detail is polled every 1.5 s; usage every 60 s.
  - There is no ETag/304 or delta; the "unchanged" read token exists only for the transcript.
- **Static files:** read from disk on each request (intentional, kept), with no ETag, `Last-Modified` or compression. See findings 1 and 3.
- **Sync fs in handlers:** only `distinctDirectories()` uses `realpathSync` (at most 20 paths, on `/api/new` and `POST /api/sessions`). Negligible.

## Checked and already fine
- Set and map sizes:
  - `streams` set: removed on `req` `close`; `close()` ends all streams and clears the ping. Destroying a client dropped it from the set (verified).
  - Undo map: at most 16 entries with a 10 min TTL.
  - `restarted` map: one number per session id, which is tiny.
  - Push subscriptions: capped at 16 and stored on disk, not in memory.
- Timers:
  - SSE ping: one `setInterval`, `unref`'d and cleared on close.
  - Theme timer: `unref`'d.
  - Theme ticks are de-duplicated with `running ??=`.
- Push:
  - It is not awaited by the refresh loop.
  - `Promise.all` sends at most 16 messages, each with a 10 s `AbortSignal.timeout`.
  - There are no retries.
  - `404`/`410` responses prune the subscription.
  - Failures are only logged.
  - Encryption and VAPID cost is microseconds.
- Bridge calls: 5 s socket timeout (`INTERACTION_TIMEOUT_MS`), and responses are bounded by `INTERACTION_BYTE_CAP`. The page uses a 15 s fetch timeout with a "Still loading" note at 8 s. `loadAsks` reads at most 8 questionnaires per snapshot and only for new entries.
- Request handling:
  - Errors: every route error ends in a JSON status or `res.end()`. No handler can crash the process.
  - Request body: capped at 64 KB; `requestTimeout` is 300 s and `headersTimeout` 60 s.
  - `readHandoffDiff` uses an abort signal, `SIGKILL`, `maxBuffer` and a time limit.
- `web-status`: the TUI calls `readWebStatuses()` on every 1 s refresh (`run-tui.ts:458`). That is one `GET /api/instance` per TUI per second and costs about 0.7 ms CPU per call for both client and server together, with a 500 ms probe timeout. Negligible, though a cheaper check is possible if the TUI is ever slimmed (another investigator's area).
- The `published` change marker cannot drop an update: `publish()` runs on every tick and inside the mutator's refresh.
- Startup order (signal handler, listen, record, cleanup) is as documented. `startWebInbox`/`stopWebInbox` polls are bounded at 5 s.

## Not measured / caveats
- Real phone latency over Tailscale was not measured; findings 1 and 2 are rated by bytes.
- Whether `tailscale serve` streams a gzip-encoded SSE response unbuffered must be checked before fix 2A.
- Version skew is by design, but worth knowing: after a package upgrade, a running old server serves the new `web/` and `dist/core/*.js` from disk with old server code.
