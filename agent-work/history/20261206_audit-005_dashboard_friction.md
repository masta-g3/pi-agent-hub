**Feature:** audit-005 → Dashboard friction
**Epic:** audit-000 (quality audit 2026-12-06). Evidence: `agent-work/quality-audit/lenses/ux-consistency.md` findings 2–7 and its Docs truth list.
**Branch:** `audit-005` → `audit-integration`

# Dashboard friction

## Outcome

| # | Problem | Now |
|---|---|---|
| 1 | Refusals stuck in the footer and disabled footer taps | A disabled command's reason is a 4 s flash that also clears when the list selection changes. Notices lead the footer band (`RenderModel.footerNotice` → `footerLayout(..., notice)`); only tappable keycaps stay, at the right, with hit ranges. Real failures stay until the next command or `Esc`. |
| 2 | Palette session pick and rename-from-session cleared the filter silently and unsaved | `clearFilterToShow()` routes through `applyFilter(undefined)` (saved) and says "Filter cleared to show <title>" (in the rename form's help area for rename). |
| 3 | `Esc` dismissed a message and cleared the filter at once | A showing command message takes the first `Esc`; the next clears the filter. Refresh failures are not dismissible. |
| 4 | Palette Status/Group filters were text searches | Exact `status:` and `group:` tokens in `src/core/dashboard-filter.ts` (quoted group names round-trip). They persist in `ui-state.json`, survive `b`, and show in the filter bar. Unknown `status:` values and a bare `group:` stay free text. |
| 5 | Palette search ranked by catalog order | `searchDashboardCommands` stable-sorts: label prefix, label word, other. `labelSearch` removed; Stop turn/Compact keep bridge-bound IDs (`bridgeBound`). |
| 6 | Coaching ended only after a question round trip | Trip starts on any successful open (in-tmux full-screen switch, pinned-question focus, follow-pane focus) and completes on `Ctrl+Q` return. A `GETTING STARTED` cue takes the release cue's row (`guidanceCue()`); its `Enter Dismiss` completes coaching. `awaiting-return` no longer stores `requestId`; old files still load. |
| 7 | `K`/`J` reorder was a no-op | Removed from catalog, view, actions, run-tui, controller; `assignGroupOrder` deleted. `ManagedSession.order` only breaks ties. `K`/`J`/`Shift+↑`/`Shift+↓` are no longer reserved for configured shortcuts. |
| 8 | Help's reference block was stale | Rewritten from FEATURES' Status vocabulary: five tiers with meter glyphs (`meterGlyph()`), request kinds, row status, full new-session form keys; no "cockpit"/"producer"/"canonical"; long lines wrap. |

Web untouched: its palette has no Status/Group filters and `WEB_ACTIONS` never listed reorder.

## Docs

`docs/FEATURES.md` (keys, filters, palette ranking, messages, coaching), `docs/STRUCTURE.md` (footer notice, palette ranking, onboarding, ui-state filter), `docs/CONFIG.md` (saved filter fields), `AGENTS.md` (ordering bullet, palette pointer), `CHANGELOG.md` Unreleased.

## Verification

`npm test` 2121/0 after merging the integration tip (load-sensitive timing tests rerun alone). code-critic: 7/7 findings fixed. docs-critic: 5/6 fixed; "last interaction" wording deferred as pre-existing and true.

## Reflection outcomes

No guidance friction worth recording. FEATURES "last interaction" wording and the long `AGENTS.md` ordering bullet: no action.
