**Feature:** mobile-supervision-001 → Selective notifications
**Worktree:** mobile-supervision-001 (target mobile-supervision-integration)

Bell → All requests / Questions and blockers / Off, per device. A tap previews that exact request, or stays on the list and says why it is gone. No automatic open, read or answer.

## Implemented
- `src/web/push.ts`: optional per-subscription `mode` (`all` | `asks`; absent or unknown = all; Off = unsubscribe), `status(endpoint)`, `notify(message, kind)` filters before sending. Tap URL `/#/alert/<id>?c=<piSessionId>&r=<requestId>`; notifier passes the kind.
- `src/web/server.ts`: `mode` validated on subscribe; `POST /api/push/status` returns only the posting device's mode.
- `web/app.js`: three radio rows in the bell sheet. Changes are serialized and redrawn from the stored choice. Permission is requested inside the tap only when there is no subscription. A subscription bound to a lost VAPID key is replaced without a prompt. `takeAlert()` turns the route into `#/` plus a one-time intent. `resolveAlert()` previews only when a fresh `?conversation=0` read and the live snapshot agree; a snapshot during the read rereads; a sheet closes first. Otherwise `.alert-note` on the list.
- Docs: WEB.md, CONFIG.md, STRUCTURE.md (observed-data bound, delivery not instant).

## Review
code-critic, 4 passes: warm-tap race with the event stream, Back looping, sheet during the read, late status read reopening the sheet, and a lost VAPID key were fixed. A server post-read row merge was tried and reverted (identity mixing). Residual: an unseen change during the bridge read can still open the preview, which then follows live updates. Never acks or opens.

## Verification
- `npm test` 2245/2245; `npm run test:web` 281 ok, no skip.
- Named browser checks: `alerts: each device keeps its own choice…`, `alerts: a failed change keeps the stored choice…`, `alerts: the choices are full-width radio rows…`, `alert taps: an open page previews the exact request…`, `alert taps: a replaced, answered or vanished request…`, `alert taps: a request replaced while its detail is read…`, `alert taps: a warm tap that outruns the event stream…`, `alert taps: a cold start waits for the first live snapshot…`, `alert taps: the service worker keeps alert addresses…`.

## Reflection
Docs updated. Playwright `check()` on refused radios: no action. Discovered work: none.
