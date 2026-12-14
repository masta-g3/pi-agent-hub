**Feature:** perf-004 → Web transfer
**Session:** 01a27572-50e7-7064-86b5-6925e4818d43
**Worktree:** set by the orchestrator per ticket (branch `perf-004`, based on `perf-integration`)
**Start branch:** perf-integration
**PR target:** perf-integration (integration PR targets `main`)
**Epic doc:** agent-work/plans/perf-000.md (read it first; its limits bind this plan)

# perf-004: compressed, revalidated web responses; bounded streams; no hidden-tab renders

Evidence: `agent-work/tickets/perf-assessment/web-server.md` findings 1–4 and `web-page.md` findings 1–2.

## Approach

1. **Static files** (`src/web/server.ts` static handler): read the file (and `stat`) **before** `writeHead`. A missing file answers `404` with `Cache-Control: no-store` (today: `200` with an empty body, and for fonts that empty body is cached `immutable` for a year: a clear bug). Add a weak `ETag` from size and mtime, answer `304` on a matching `If-None-Match`, and compress compressible types (JS, CSS, HTML, JSON, SVG; not woff2) with Node `zlib` when `Accept-Encoding` allows (brotli preferred, else gzip), with `Vary: Accept-Encoding`. Keep `Cache-Control: no-cache` and keep reading from disk on each request (the documented reload workflow). A small in-memory cache of the compressed body keyed by path + mtime + size is allowed.
2. **Event stream compression** (`/api/events`): when the client accepts gzip, send the stream through `zlib.createGzip()` with `Content-Encoding: gzip` and a `Z_SYNC_FLUSH` after each frame and ping. Measured: a 22 KB near-identical frame becomes ~316 B. Frame contents are unchanged. Verify in a real browser (the existing Playwright check) that events arrive promptly frame by frame, not buffered.
3. **Stalled stream bound**: before each write, drop a stream whose queued bytes exceed 1 MB (destroy it and remove it from the set). The page already reconnects after 10 s of silence.
4. **Hidden tab** (`web/app.js` snapshot handler and `visibilitychange`): while `document.hidden`, store the snapshot and do the cheap bookkeeping (title count, `closeSpentNotifications`, dropping replaced/spent state) but defer `render()` until the tab is visible again. What the user sees when visible is unchanged.
5. **Scroll** (`web/app.js` `readingAnchor` from the scroll listener): run it at most once per animation frame. Same anchor result.

Not in scope: changing snapshot contents (age labels stay labels), the service worker, API JSON routes.

## Plan review amendments (binding; they override the Approach where they differ)

- Item 1: derive the `ETag` from a hash of the bytes actually read (not from `stat`), so tag and body can never disagree when a file is replaced mid-request. Omit the compressed-body cache unless the benchmark shows compression time matters.
- Items 2 and 3: use **one** send function for snapshots and pings. Its bound counts the queued bytes of both the gzip stream and the response plus the incoming frame, and on overflow it tears down both streams and removes the client. Incremental delivery must be verified in a real browser run (`npm run test:web`); a skipped Playwright run does not count. If incremental delivery cannot be shown, drop stream compression and keep the bound.
- Item 4: keep identity resets and notification bookkeeping while hidden, but gate **every** snapshot-triggered render path (route resets, question/detail/usage reads started by the snapshot) and flush deferred work on show. Test a preview replaced while hidden.

## Reuse

- Node `zlib`; the existing stream set and ping timer in `server.ts`; `test/web-server.test.ts`, `scripts/web-check.mjs` (`npm run test:web`).

## Context Files

- Core: `src/web/server.ts`, `web/app.js`
- Reference: `docs/WEB.md`, `docs/DEVELOPMENT.md` (web reload note), `src/core/tailscale-serve.ts`, `test/web-server.test.ts`, `scripts/web-check.mjs`

## Implementation Phases

### Phase 1: Baseline
- [ ] Throwaway script against an in-process server on an ephemeral loopback port with copied state: bytes per page open (cold and repeat), bytes per minute on the event stream, response for a missing static file. Record in `agent-work/tickets/perf-004/validation.md`.

### Phase 2: Static
- [ ] Failing tests in `test/web-server.test.ts`: missing file → 404 `no-store` (also for a font path); `ETag` present; matching `If-None-Match` → 304 with no body; `Accept-Encoding: gzip`/`br` → encoded body that decodes to the file bytes, `Vary` set; no `Accept-Encoding` → identity; a changed file on disk is served fresh with a new `ETag`; fonts keep their immutable caching and are not recompressed.
- [ ] Implement.

### Phase 3: Stream
- [ ] Failing tests: a gzip-accepting client receives each frame without waiting for the next (decode incrementally); a client without gzip gets the plain stream as today; a stream over the 1 MB queued bound is destroyed and removed.
- [ ] Implement items 2 and 3.

### Phase 4: Page
- [ ] Implement items 4 and 5; extend `scripts/web-check.mjs` only if an existing check pattern makes it cheap (hidden tab defers render, visible tab catches up).
- [ ] Verify: `npm test`, then `npm run test:web` (not concurrently), `npm run typecheck`; record after-numbers.

## Acceptance Criteria

- [ ] A repeat page open transfers under 10 KB of page files (304s); a cold open transfers under 130 KB of JS/CSS/HTML with compression (was ~400 KB).
- [ ] A missing static file answers 404 `no-store`, never an empty 200.
- [ ] Event-stream bytes for a near-identical consecutive frame drop by at least 90% for a gzip client, and the page still updates live in the Playwright check.
- [ ] A client that stops reading cannot grow server memory beyond the 1 MB bound per stream.
- [ ] A hidden tab performs no `render()` on snapshots and shows current data immediately when shown again.
- [ ] `npm test`, `npm run test:web` and `npm run typecheck` pass.

## Reflection Candidates

- `docs/WEB.md` / `docs/STRUCTURE.md` web paragraph: static caching (ETag, compression) and the stream bound.

## Discovered Work
