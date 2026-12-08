**Feature:** web-parity-013 → Folded unread cue
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** none (main checkout)
**Start branch:** `main`
**PR target:** n/a

# Folded unread cue

Epic doc: `agent-work/plans/web-parity-000.md` (second wave). Discovered from `web-parity-012`; built on `audit-001`'s shared `isUnread()`, which the server projects on every web row as `unread`.

## Outcome

A folded ACTIVE or QUIET heading on the web shows the dashboard's unread cue after any hidden child requests:

```text
QUIET 4 · ?1 child · ◐ 1 unread ▸
```

- `syncListView()` in `web/app.js` counts the tier's rows with `unread` while the tier is folded (`folded()`), so the cue is absent when unfolded, while a filter is applied, when the count is 0, and on NEEDS YOU, HEALTH, NEW and repo headings. The count is part of the heading's keyed part, so a read session drops out without a reload.
- In these tiers `unread` equals the dashboard's `hiddenUnreadCount` (waiting owners): a visible request moves an owner to NEEDS YOU.
- The heading `·` separator is shared by tier and repo headings, so `?N child` on a tier heading also follows a `·`.
- Page only; no server change. Docs: `docs/STRUCTURE.md` Web page look tier-heading sentence, `docs/WEB.md` list headings.

## Verification

- New `scripts/web-check.mjs` check "a folded ACTIVE or QUIET heading counts its unread sessions after its hidden child requests" (QUIET folded by default, ACTIVE folded with a hidden child request, unfold, filter, read session); failed before the change.
- `npm run test:web` all pass; `npm test` 2127 pass, 1 unrelated flaky lock test (passed 15/15 alone).
- Code-critic: no issues.

## Discovered Work

- `audit-011` Lock recovery race: `contenders recovering one dead lock never share the critical section` (`test/json-store.test.ts`) failed once in a full run with ENOENT on the lock's owner file.
