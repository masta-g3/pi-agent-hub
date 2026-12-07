**Feature:** audit-005 → Dashboard friction
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-005`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Dashboard friction

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/ux-consistency.md` findings 2–7 and its Docs truth list.

Blocked by `audit-001` and `audit-003` (003 changes dashboard guidance and Help text; 001 and this ticket both edit `src/tui/dashboard-commands.ts` and the read-state paths in `src/tui/sessions-view.ts`).

## Problems and target behaviour

| # | Today | After |
|---|---|---|
| 1 | A refusal ("no Hub-owned worktree") stays in the footer through navigation, and while it shows the footer keycaps cannot be tapped. | A disabled-reason refusal shows for about 4 s and clears when the selection changes. Footer keycaps stay tappable while any message shows. Real failures stay until the next command or `Esc`. |
| 2 | Picking a session from `:` clears the filter without saying so, and does not save that, so the old filter returns on next launch. | The clear goes through `applyFilter(undefined)` (saved), with a notice "Filter cleared to show <title>". Same for rename-from-session. |
| 3 | `Esc` dismisses a message and clears the filter in one press. | `Esc` dismisses a showing message first; a second `Esc` clears the filter. |
| 4 | Palette "Status: Error" and "Group: api" are text searches. | Exact `status:<status>` and `group:<name>` filter tokens beside `lifecycle:`; the filter bar shows the token; free text still combines with them. A group name with spaces round-trips (quote it, for example `group:"my api"`). The exact fields are kept by the parser's normalized filter, by `ui-state.json` load and save, and by the `b` Backlog toggle, which today rebuilds the filter from text and lifecycle only. |
| 5 | Palette search is a substring filter in catalog order: "stop" puts Open in Pi first. | Matches are stable-sorted: label prefix, then label word, then hint or key. Remove only the search workaround of `labelSearch` (label-only search text and last placement). Keep the ID suffix that binds Stop turn and Compact to the exact Pi conversation and bridge instance. A configured shortcut with the same label as a built-in must still be reachable. |
| 6 | First-run coaching ends only after a question round trip. | Coaching completes on the first successful open-and-return of any session, through the existing handoff and typed-return paths (full-screen switch and pin focus). The coaching block shows a dismiss key that completes it; this is the only way out for a direct outside-tmux attach, which exits the TUI and has no observable return. A failed open or handoff does not advance coaching. The daily-loop cue then appears. |
| 7 | `K`/`J` (and Shift+Up/Down) reorder does nothing for real sessions. | Removed from the catalog, keys, Help, palette, mouse paths and docs. `ManagedSession` order stays only as the tie-breaker in `src/core/session-order.ts`; controller reorder code that nothing calls is deleted. |
| 8 | Help's hand-written block is stale (omits NEW, uses "cockpit", "producer", "canonical", repeats Pins/Navigation, misses new-session form keys), and the header meter's dots reuse row glyphs with other meanings without a legend. | The block is rewritten from `docs/FEATURES.md` Status vocabulary: five tiers, request kinds, one meter legend line. Duplicates removed, missing form keys added. Meter glyphs are not changed. |

The web: `WEB_ACTIONS` must not list reorder (check). If the web palette offers Status or Group filters through the shared catalog, they get the exact tokens too; otherwise the web is untouched.

## Context files

- **Core:** `src/tui/sessions-view.ts` (messages, `revealSession`, `Esc`, coaching trip, `renderHelp`), `src/tui/dashboard-commands.ts` (search, reorder, filter entries), `src/core/dashboard-filter.ts`, `src/tui/command-palette-dialog.ts`, `src/tui/cockpit-onboarding.ts`, `src/tui/layout.ts` (coaching block, footer hit map), `src/app/controller.ts` (reorder), `docs/FEATURES.md`, `AGENTS.md` (K/J lines), `src/web/commands.ts`.
- **Reference:** `flashMessage()`; the release cue's `Enter Dismiss`; `parseDashboardFilter` `lifecycle:` handling; `test/dashboard-commands.test.ts`, `test/dashboard-filter.test.ts`, `test/command-palette-dialog.test.ts`, `test/help-actions.test.ts`, `test/cockpit.test.ts`.

## Reuse

`flashMessage`, `applyFilter`, the `lifecycle:` token parser, the release cue dismiss pattern, the catalog as the single source for keys and Help.

## Implementation Phases

### Phase 1: Messages
- [ ] Failing view tests for rows 1 and 3 (message clears on selection change; footer items stay hit-mapped; first `Esc` keeps the filter).
- [ ] Implement. `npm test`.

### Phase 2: Filters
- [ ] Failing tests for rows 2 and 4 (saved clear plus notice; `status:error` does not match a title containing "error"; `group:api` does not match "rapid"; tokens combine with text and `lifecycle:`; a group with a space survives parse → save → load → `b` toggle).
- [ ] Implement. `npm test`.

### Phase 3: Palette
- [ ] Failing tests for row 5: "stop" → Stop turn first; "comp" → Compact first; a hint-only word still finds its action; Stop turn and Compact IDs still carry the conversation and bridge identity; update the old first-result test.
- [ ] Implement ranking in `searchDashboardCommands`. `npm test`.

### Phase 4: Coaching
- [ ] Failing tests for row 6: `learning` → open a session without a request → return → `complete`, for the full-screen path and the pin focus path; a failed handoff leaves `learning`; the dismiss key completes; the daily-loop cue shows afterwards.
- [ ] Implement. `npm test`.

### Phase 5: Reorder and Help
- [ ] Failing tests for rows 7 and 8: no reorder entry in the catalog or Help; `K`/`J` do nothing and show no "reordering" message; Help names NEW and the meter legend and contains none of "cockpit", "producer", "canonical".
- [ ] Remove reorder; rewrite the Help block; fix the false claims listed under "Docs truth" in the evidence file. `npm test`.

## Acceptance Criteria

- [ ] A refused key press leaves no message once the selection moves, and footer keycaps stay tappable while a message shows. (Phase 1)
- [ ] `Esc` never dismisses a message and clears the filter in the same press. (Phase 1)
- [ ] Choosing a session from `:` that the filter hides says the filter was cleared, and the filter does not return on next launch. (Phase 2)
- [ ] `status:` and `group:` filters match those fields exactly and show as tokens in the filter bar. (Phase 2)
- [ ] Typing an action's name in `:` puts that action first. (Phase 3)
- [ ] First-run coaching ends after the first open-and-return of any session or by its dismiss key, and the daily-loop cue appears afterwards. (Phase 4)
- [ ] `K`/`J` reorder is gone from keys, Help, palette and docs; row order is unchanged for existing registries. (Phase 5)
- [ ] Help lists the five tiers, explains the meter, and matches the keys the product has. (Phase 5)

## Reflection Candidates

`AGENTS.md` Dashboard Behavior (K/J, shortcut list), `docs/FEATURES.md` keys and filters, `docs/STRUCTURE.md` palette search order.
