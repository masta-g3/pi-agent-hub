**Feature:** perf-004 → Web transfer
**Branch:** `perf-004`, based on and merged into `perf-integration` (epic doc `agent-work/plans/perf-000.md`)
**Evidence:** `agent-work/tickets/perf-004/validation.md`; assessment `agent-work/tickets/perf-assessment/web-server.md` 1–4, `web-page.md` 1–2

# perf-004: compressed, revalidated web responses; bounded streams; no hidden-tab renders

## Shipped

- **Page files** (`serveStatic()` in `src/web/server.ts`): still read from disk per request (reload workflow kept). The file
  is read before headers, so a missing file is 404 `no-store` (was an empty 200, cached for a year on fonts). Weak `ETag`
  is a hash of the bytes read; a matching `If-None-Match` gets 304. Text types are compressed when accepted (brotli
  quality 5, else gzip) with `Vary: Accept-Encoding`. Fonts keep their immutable cache, uncompressed. No compressed-body
  cache: brotli q5 costs about 4 ms for `app.js`.
- **Event stream**: gzipped for a client that accepts it, `Z_SYNC_FLUSH` after each frame and ping. One `send()` for frames
  and pings drops a stream (gzip and response) only when it already has a backlog and the next frame would pass
  `WEB_STREAM_QUEUE_BYTES` (1 MB); an empty queue always takes the frame, so an oversized fleet frame still arrives.
- **Hidden tab** (`web/app.js`): each snapshot still does draft/spent/notification bookkeeping, the title count and the
  preview identity check (`history.replaceState` on a replaced or removed row). Drawing, `onRoute()`, and the
  questionnaire, detail and Usage reads wait in `unshown` until `visibilitychange` shows the tab. `render()` itself is not
  gated, so user-started reads such as Earlier messages keep their scroll correction.

## Results (synthetic 55-parent fleet)

| Measure | Before | After |
|---|---|---|
| Cold page open | 400,666 B | 109,170 B |
| Repeat page open | 400,666 B | 0 B body (304s) |
| Near-identical event frame (gzip client) | 18,118 B | 226 B |
| Stalled reader | unbounded | dropped before 1 MB backlog |

Tests: 6 new server tests in `test/web-server.test.ts` (404s, ETag/304, encodings, fonts, incremental gzip delivery with
a deadline, stalled-reader bound, oversized frame); one browser check in `scripts/web-check.mjs` (gzip stream live; a
hidden tab draws nothing, then leaves a preview whose row left and returned while hidden). `npm test` 2213/2213,
`npm run test:web` all pass in Chrome, `npm run typecheck` clean.

## Decisions and deferrals

- Plan item 5 (rAF-throttled `readingAnchor()`) skipped: browsers already fire scroll at most once per frame. A binary
  search over block tops would help; left for a later ticket.
- Deferred (approved): theme CSS still loads while hidden; a detail read started while visible that ends just after hide
  draws once; oversized frames are not chunked.
- Not verified: whether `tailscale serve` streams gzip SSE unbuffered; buffering would show as "Reconnecting". Check on a
  real tailnet before release.
- Docs: `docs/STRUCTURE.md` web entry describes page-file serving, the stream bound and hidden-tab deferral.
