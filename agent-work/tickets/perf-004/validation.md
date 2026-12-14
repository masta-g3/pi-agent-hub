# perf-004 validation

Method: a throwaway script (in `/tmp`, removed) ran the built `createWebServer()` on an ephemeral loopback port with a
synthetic 55-parent fleet; no live state. Each request sent `Accept-Encoding: gzip, deflate, br, zstd`, as Chrome does.
The page files are those `index.html` loads: `/`, `app.css`, `theme.css`, `app.js` and its five modules. The event stream
got 60 frames that each differ in one row, as a minute of moving age labels does.

## Before (commit edff299)

| Measure | Result |
|---|---|
| Cold page open | 400,666 B, all identity |
| Repeat page open (with `If-None-Match`) | 400,666 B (no validator; every file 200 again) |
| Missing `/app.js` | `200`, `no-cache`, length 0 |
| Missing `/fonts/hub-mono-400.v1.woff2` | `200`, `public, max-age=31536000, immutable`, length 0 |
| Event stream | first frame 18,116 B; 60 near-identical frames 1,087,062 B (18,118 B per frame) |

## After (this branch, same script)

| Measure | Result |
|---|---|
| Cold page open | 109,170 B (brotli quality 5; `app.js` 77,690, `app.css` 20,018) |
| Repeat page open (with `If-None-Match`) | 0 B of body: every page file answers `304` |
| Missing `/app.js` | `404`, `no-store`, body `Not found` |
| Missing font | `404`, `no-store` (no year-long cache of an empty file) |
| Event stream (gzip client) | first frame 1,536 B; 60 near-identical frames 13,549 B (226 B per frame, −98.8%) |
| Event stream (no gzip) | unchanged plain stream |

Brotli quality for `app.js` (one compression, on each 200): q4 84,080 B in 3.6 ms; q5 77,690 B in 4.0 ms; q11 68,513 B in
260 ms; gzip 84,315 B in 6.3 ms. Quality 5 was kept, and no compressed-body cache (4 ms per cold load does not need one).

Stalled reader (`test/web-server.test.ts`, a paused socket and a 300-row fleet with random titles): dropped after 12
frames (identity) and 7 frames (gzip), before 1 MB queued. With the bound raised to 1 GB the same test fails at 2,000
frames, so the bound is what drops it.

Browser (`npm run test:web`, real Chrome): the new check sees `Content-Encoding: gzip` on `/api/events` and a changed
row drawn live from the next frame. A hidden tab updates its title count, draws nothing and keeps its preview route; on
show it draws the latest snapshot and leaves a preview whose conversation was replaced while hidden. With the hidden gate
disabled the check fails.

Not measured: whether `tailscale serve` passes a gzip event stream through unbuffered (no live tailnet use allowed).

Runs: `npm test` 2212/2212 pass; `npm run test:web` all checks pass (not skipped); `npm run typecheck` clean.

## After review

The bound applies only to a stream with a backlog: a stream with nothing queued always takes the next frame
(new test: a 1.2 MB frame reaches both a plain and a gzip reader). The stalled-reader test still drops at the bound.
Hidden-tab gating moved from drawing to the snapshot handler and its questionnaire reads. A new browser case covers a
previewed row that leaves and returns while the tab is hidden. Byte numbers above are unchanged.
Runs after the last fix: `npm test` 2213/2213; `npm run test:web` all pass (not skipped); `npm run typecheck` clean.
