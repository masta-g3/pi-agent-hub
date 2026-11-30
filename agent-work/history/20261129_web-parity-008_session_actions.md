**Feature:** web-parity-008 → Session actions
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-008`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Session actions

**Status:** done. Verified with `npm test` (2006 pass), then `npm run test:web` (134 checks, no skip warning). No dashboard or CLI test edited; no file under `src/tui/` changed; no new dependency. Evidence: `agent-work/tickets/web-parity-008/` (8 screenshots: the action list at 810, Delete's confirm at 390, the Move group and Rename steps at 810; light and dark).

The web app gains the dashboard's session management: rename, move to group, restart (resume or new conversation), fork, fork and compact, delete with a confirm step, and undo. Parity map group "Manage"; mockup section 5; design spec section 2.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups: `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`.

## Outcome

All acceptance criteria met.

- **Target safety (maintainer's decision, 2026-11-29: re-check as the last step, no Hub-wide lock).** `restartManagedSession`, `restartManagedSessionFresh`, `forkManagedSession` (`ForkInput.expected`) and `deleteManagedSession` (options) take an optional `expected: { piSessionId }`. With it, as the last step before any tmux or filesystem effect, the row must exist under that exact id, be a parent, carry that Pi id and, for restart and delete, not be `starting`; refusals are `SessionTargetChanged` ("Session changed; reload the page" / "Session is starting; try again in a minute"). A guarded call keeps the exact-id lookup through every step, re-checks after restart's kill and right before launch (a guarded fresh start never passes `--session`), re-checks fork before its workspace write and at registration, and probes and kills tmux by exact name (`=name`). Without `expected` nothing changes for the dashboard or CLI. `renameManagedSession(id, title, expected?)` checks the heartbeat it acts on; `controller.moveSessionToGroup(..., expected?)` checks inside its registry update with `parentTargetFailure()` and throws.
- **Web writes:** `webWrites()` in `src/web/run-web.ts` (app functions injectable as `WebApps`). It reads the saved row for `starting` before its refresh (restart, delete), re-checks the refreshed row, and shares one 60 s settle guard across Resume and both Restart modes (also set when a restart fails after its target check). Fork reports the new id once `ForkInput.started` fires; a later failure is accepted with a `note` naming the step. Delete checks exact id, parent, conversation, worktree (`isWorktreeSession`), and the confirmed title against `displayTitle()` (exported from `src/web/inbox.ts`), then `deleteManagedSession` and `controller.removeSession`.
- **Routes:** `POST /api/sessions/:id/{rename,group,restart,fork,delete}` and `POST /api/undo`, with the existing Origin/JSON guards; one nonblank line of at most 120 characters for names and groups. `WEB_ACTIONS` gains `rename`, `move-group`, `restart` (labelled "Restart…"), `fork`, `fork-compact` and `delete` (last); route refusals come from `registryActionRefusal()` (the palette's own list) and `deleteRefusal()`. Restart, fork, group and delete refusals are always Rejected; "not confirmed" maps to Delivery unknown (an unconfirmed rename). Mark read goes through `write()`.
- **Undo:** Archive, Backlog, Restore, group move and Mark read return their `RegistryChange`; a non-empty `sessionUndo()` mints a random token kept in process memory (newest 16, ten minutes), taken out inside the mutator before `controller.undoChange()`, so it applies once and a refused undo stays spent.
- **Page:** `post()` under `write()` (same return value, new `onAccepted`). Palette steps: Restart's two rows; Delete's confirm (names the session, Keep focused first, red Delete); text steps for Rename (title selected), Move group (placeholder, "Now in <group>", other groups as choices), Fork and Fork and compact (30 s deadline, opens the new session). Text steps hide the palette field, Enter submits once, Esc returns. Direct keys `R g r f F d z`, held while a write for that session is in flight. Undo shows as "<what> · Undo" for 8 s; Undo, `z` and the `web:undo` palette entry send the token. The summary's first slot is Restart… for a stopped or failed session; the dock keeps Resume.
- **Docs:** `docs/FEATURES.md`, `docs/STRUCTURE.md` (routes, target safety and what it does not cover, undo tokens, revised limits: the web ends Pi or tmux only through Resume, Restart and Delete's confirm), `docs/DEVELOPMENT.md` (temp-Hub, stub-tmux race tests), one `AGENTS.md` Lifecycle Safety line.

## Review

Parent items, each with a check: Delete is the session's last action at 810 and 390, under a rule, the only error-tone item; Move group field named with a placeholder and the current group; Rename opens selected; the fork step sends one request for a double press, a held Enter and a press during the write.

code-critic (jobs fbd89644, 713d4013) fixes: exact lookup through every guarded step; re-checks after stop and before launch; fresh start never resumes; exact tmux targets; fork re-check before its workspace; saved-`starting` read before the web refresh; settle guard after a failed restart; definite refusals; Mark read keeps its result after a failed refresh; page pending lock, no detail read after delete, no `maxLength` truncation, Undo's own expiry.

Accepted reversible choices: "Restart…" label; rename outside the write queue; settle guard after a failed restart; dock keeps Resume; undo refusals always Rejected.

Declined by parent:
- Delete's title and worktree checks stay in the web wrapper. The app function re-checks exact id, parent, Pi id and "not starting" as its last step, the maintainer's rule. A rename keeps the same conversation; a normal delete never removes a worktree directory, so the worktree refusal is a courtesy, not a safety check.
- The `starting` window around the web's refresh stays: closing it means changing `controller.refresh()`, which the dashboard shares, and the maintainer chose an unchanged dashboard and no Hub-wide lock. Worst case: a second restart of the same conversation, or a delete the web user confirmed.
- A refused multi-repo fork can leave an empty `.pi` folder in the source repo: harmless, and a multi-repo start creates the same folder.
- Earlier critic items: the tmux probe between the last check and the kill (accepted gap); a theme-load failure named "compaction" in a fork note.

## Reflection

`docs/STRUCTURE.md` web entry, `docs/FEATURES.md` Web app, `docs/DEVELOPMENT.md` "Phone inbox checks", and one `AGENTS.md` line, reviewed by docs-critic (job 134dc878; all seven findings applied).

## Discovered Work

- Fork has no server-side idempotency. `POST /api/sessions/:id/fork` serializes through the web mutator, but two requests each create a fork; the only guard is the page's (`write()` refuses while a write for that session is pending, the palette closes on submit, held Enter repeats are dropped). A second tab, a retried request after a lost response, or a non-page client can create two forks. Not fixed here by decision (review, 2026-11-29); candidate follow-up: a client-sent request id the server remembers briefly. For the parent to log.
