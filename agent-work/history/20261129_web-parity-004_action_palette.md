**Feature:** web-parity-004 → Action palette
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-004`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Action palette

**Status:** done. Verified with `npm test` (1971 pass), then `npm run test:web` (126 checks, no skip warning). Evidence: `agent-work/tickets/web-parity-004/` (6 screenshots: the palette at 810 and 390, and the 1440 desktop with a filter chip, the key footer, `?N ›` and the three summary keys, light and dark).

`⌘K` is the dashboard's `:` palette on the web: the open session's actions, then sessions and filters. The ticket also adds next request, the desktop key footer and the summary's three action keys. No new write route. Rename, group, restart, fork, delete and undo are left to `web-parity-008`. Parity map group "Find"; mockup sections 5 and 6; design spec sections 2, 5 and 8.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups: `agent-work/decks/web-parity-mockups.html`. Design spec and parity map: `agent-work/tickets/web-parity/`.

## Outcome

All acceptance criteria met; no file under `src/tui/` changed; the dashboard's catalog tests passed unchanged; no new dependency.

- **Commands route:** `src/web/commands.ts` holds `WEB_ACTIONS`, the web's allowlist over `buildDashboardCommands()`, which is called with only the web's four capabilities. It matches exact catalog action names; Answer's suffix and shortcuts are the parsed exceptions. The web's own entries are `web:compact` and `web:reload`. `GET /api/commands?session=` returns bounded labels, keys and reasons. A subagent or unknown id gets 404. When the bridge cannot be read, the bridge actions carry its reason and the registry-only actions stay. Configured shortcuts carry no key. The web's guards (`nextSkillRefusal()`, `archiveRefusal()`) are shared by each palette entry and its route, with the same reason text.
- **Palette:** opens on `⌘K`, `:`, `/`, both search icons and the summary's **All actions**. It lives in the one shared sheet, so it replaces any open sheet. It is a 560px panel from 760 wide and a full-height sheet below that, with a Close key on touch. Groups: the session's actions, Go (Next request, Help), Filter, and Sessions once text is typed (ranked first). An unavailable entry shows its reason, wrapped, never cut; Enter only repeats the reason. Archive's three outcomes are a step inside the palette, bound to the captured target. Back closes the palette.
- **Direct keys** `p > a A B U` ask the route first. They ignore modifiers, held keys and IME, stay locked until their write settles, and recheck the session and focus before acting. With a reply box showing, `p` just focuses it.
- **Filters:** status, lifecycle, group and typed text ("Search for …"). AND across kinds, OR within one. They are page memory, never stored or sent. They show as small chips after the meter's count (44px hit box) and in the palette field; Backspace removes the last. The meter shows "N/M · K hidden". The open question card follows the filters. The search row was removed.
- **Next request:** `]` and the chat band's `?N ›` count the visible rows and wrap. **Summary:** at most three keys: Resume or Compact, Archive… or Restore, All actions. **Key footer:** with a fine pointer from 1200 wide.

## Review

Parent findings from the screenshots, each with a check:
- No key on configured shortcuts.
- WHERE's first rail part always sits on the label's line. The cause was the 002 rule capping `.where-part` at `100% - 3ch`.
- Palette reasons wrap instead of being cut.
- Filter chips are small, right after the count.

code-critic (job 48448795, 3 passes) fixes:
- Back closes the palette, and the Archive step keeps its target.
- A late commands response applies only to the target it was asked for.
- Keys ignore IME and repeats, and `]` is inert on a subagent's view.
- Direct-key lock and recheck.
- A late dialog `close` is ignored when the dialog is open again, for every sheet.
- Palette CSS applies only while the dialog is open.
- Focus returns to the opener.
- Exact-name allowlist.
- A long chip stays inside the row.

Accepted reversible choices: one Archive outcome step, in the palette; `p` focusing the reply box directly; typed text filtering only after "Search for …".

## Reflection

`AGENTS.md` pointer on `WEB_ACTIONS`. `docs/STRUCTURE.md` web entry: the allowlist, shared guards, direct-key rules and the palette step. `docs/DEVELOPMENT.md`: the shared dialog's late `close` event. docs-critic (job 26399d02) accepted with one decline: the `section` field of the pre-existing Archive and Backlog routes, which this ticket did not change.

For web-parity-008:
- Its catalog actions become `WEB_ACTIONS` rows, each with shared guards.
- Undo is a web-own entry like `web:compact`, not a catalog row.
- Multi-step actions follow the Archive outcome-step pattern; text-entry steps are new palette work.

## Discovered Work

None.
