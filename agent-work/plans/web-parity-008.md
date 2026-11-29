**Feature:** web-parity-008 → Session actions
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-008`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Session actions

Add the session management the dashboard has to the web app: rename, move to group, restart, fork, delete, and undo. Each is a new guarded write, offered through the palette from `web-parity-004`. Parity map group "Manage". Mockup section 5; design spec section 2 (actions).

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks". Safety rules: `AGENTS.md` "Lifecycle Safety".

## Context files

**Core:** `src/web/commands.ts`, `src/web/server.ts`, `src/web/run-web.ts`, `src/app/controller.ts` (`moveSessionToGroup`), `src/app/session-commands.ts` (`renameManagedSession`), `src/app/session-lifecycle.ts` (`ForkInput`), `web/app.js` (palette steps, `write()`, receipts, direct keys), `web/app.css`, `test/web-server.test.ts`, tests for the touched app functions, `scripts/web-check.mjs`, `docs/FEATURES.md`, `docs/STRUCTURE.md`, `AGENTS.md`.

**Reference:**
- `src/web/run-web.ts` `resume` (about lines 72 to 83): the pattern for a safe lifecycle write. Inside the web's serialized mutator it refreshes, finds the row, checks the status and `piSessionId` the page displayed, applies the 60 s settle guard, then calls the app function.
- `src/app/run-tui.ts` about 616 to 672: how the dashboard calls each action.
- `src/app/session-lifecycle.ts`: `restartManagedSession`, `restartManagedSessionFresh`, `forkManagedSession` (creates the record and tmux session, then for `compact` waits up to 15 s for the compaction), `deleteManagedSession` (resolves by id or id prefix, kills the session's tmux and every descendant's, removes the rows, keeps Pi conversation files; it does not itself refuse subagents or worktree sessions).
- `src/app/controller.ts`: `moveSessionToBucket` and `parentTargetFailure` (how an expected target is checked inside a registry update), `undoChange`.
- `src/core/session-undo.ts`: `sessionUndo` (needs the `RegistryChange` the controller's lifecycle, group and acknowledge methods return), `applySessionUndo` (all-or-nothing; checks the recorded fields and Pi ids).
- `src/core/worktree.ts` `isWorktreeSession`.

## Reuse

- The `resume` pattern, the registry mutator, `write()` and its receipts.
- From `web-parity-004`: `WEB_ACTIONS` in `src/web/commands.ts` (exact catalog names; one refusal function per web limit, called by both the palette entry and its route, like `nextSkillRefusal` and `archiveRefusal`), `DIRECT_KEYS` and `directKey()` in `web/app.js` (ask the commands route first, stay locked until the write finishes), and the palette's Archive outcome step in `openPalette({ step })`: a step inside the palette, bound to the session target captured when it opened. Read `agent-work/history/20261129_web-parity-004_action_palette.md` first.
- The app functions as they are, with three small additions named below. The dashboard's calls stay as they are and its tests pass unchanged.

## Behaviour

### Target safety, for every new write
Maintainer's decision (2026-11-29): re-check as the last step. No Hub-wide lock; the dashboard and the CLI behave exactly as before.
- The page freezes the target when the palette step opens and sends it with the write: `piSessionId`, and the section or bucket where the action depends on it.
- The web's serialized mutator orders only this web process. The terminal dashboard has its own mutator and the CLI calls the app functions directly, so a check made in `run-web.ts` can be stale by the time the app function acts. The check therefore lives **inside the app functions**, as the last step before a side effect:
  - `restartManagedSession`, `restartManagedSessionFresh`, `forkManagedSession` (through `ForkInput`) and `deleteManagedSession` (through its options) gain an optional `expected: { piSessionId?: string }`. Without it they behave exactly as today, so the dashboard's and the CLI's calls and tests do not change.
  - With it, right after the function's own registry load and immediately before the first tmux or filesystem effect (the kill in stop, the kill loop in delete, the launch in fork), the row must exist under that exact id (never an id prefix), be a parent, and carry the expected `piSessionId`; for restart and delete it must also not be `starting` (another process is already starting it: "Session is starting; try again in a minute"). Otherwise the function throws "Session changed; reload the page" and does nothing.
  - A gap of a few milliseconds remains between that check and the effect. It is the same gap the dashboard has today, and it is accepted.
- `run-web.ts` still does its own early check inside its mutator (after `controller.refresh()`), for a fast and precise refusal, and keeps the 60 s settle guard for restarts made through the web.
- Each of restart, fork and delete has two race tests: the session's `piSessionId` is replaced (a) after the HTTP check and before the queued operation, and (b) after the web's own check and before the app function's last check, as a second process would do it. In both the write is rejected and nothing is stopped, launched or removed.
- No route accepts a subagent. Every new string is bounded. Nothing new is persisted beyond what the app functions already write.

### Rename
- `POST /api/sessions/:id/rename` `{ piSessionId, title }`: one nonblank line, at most 120 characters.
- `renameManagedSession(id, title, expected?)`: new optional `expected: { piSessionId }`; when given, the function refuses unless the heartbeat it is about to act on carries that Pi session id. Its existing refusals stay: not live, a linked ticket owns the name, Pi did not confirm within 5 s (reported as Delivery unknown).

### Move to group
- `POST /api/sessions/:id/group` `{ piSessionId, group }`: nonblank, at most 120 characters.
- `controller.moveSessionToGroup(id, group, now, expected?)`: new optional expected target, checked inside its registry update with `parentTargetFailure`, as `moveSessionToBucket` does. The web passes `strict: true`, so a session without a Pi id is checked too. It returns its `RegistryChange` (for undo).

### Restart
- `POST /api/sessions/:id/restart` `{ piSessionId, mode: "resume" | "new" }`.
- One dispatcher in `run-web.ts` serves this route and the existing resume route, so the 60 s settle guard covers every way to restart a session: a second request inside the window is refused with "Session is starting; try again in a minute". The resume route keeps its rule that the session is stopped or failed.
- `mode: "resume"` calls `restartManagedSession`; `mode: "new"` calls `restartManagedSessionFresh`; both with `expected`. Restarting a working session ends its turn; the palette's Restart… step (two rows: Resume conversation, New conversation) is the confirmation. "Restart all active" stays dashboard-only.

### Fork
- `POST /api/sessions/:id/fork` `{ piSessionId, group?, compact? }`; returns the new session's id. Refused for a worktree session with the dashboard's reason.
- Fork and compact can take longer than the page's 15 s write deadline, and the fork exists before the compaction finishes. To never invite a second submission that creates a second fork: `ForkInput` gains an optional `started?: (record) => void`, called immediately after `newSession()` succeeds, before the status-bar setup and before any wait for compaction.
- The launch boundary decides the answer. A failure before `started` is Rejected with the error. A failure after it (status bar, compaction error or timeout) is answered accepted with the new id and a `note` naming the step that failed ("Forked; compaction did not finish: <reason>"). The page uses a 30 s deadline for this one write and opens the new session on any accepted answer. If the HTTP response itself is lost the receipt is Delivery unknown, and the fork, if it was created, shows in the list.
- What a failed fork leaves behind does not change in this ticket: the dashboard's behaviour and its tests (a compact-failed fork stays inspectable) stay as they are.

### Delete
- `POST /api/sessions/:id/delete` `{ piSessionId, title }`, sent only by the palette's confirm step.
- Inside the mutator, with the web's refresh loop paused, before anything is stopped, the latest row must: exist under the exact id; be a parent; have the displayed `piSessionId`; not be a worktree session (`isWorktreeSession`: "Finish or discard its worktree in the dashboard first"); and still display the title the user confirmed. That last check compares `title` with the server's own display form of the current title, never with the raw title: export one small title helper from `src/web/inbox.ts` (today the bound and the id fallback are private to `inboxSession`) and use it for both the row and this check.
- Then `deleteManagedSession` from `src/app/delete-session.ts` with the full id and `expected`, then `controller.removeSession`, as `run-tui.ts` does. Pi conversation files and worktree directories are never touched.
- One refusal function in `src/web/commands.ts` gives the same refusals to the palette entry and to the route.

### Undo
- The web's wrappers for archive, backlog, restore, group and mark read return the controller's `RegistryChange` in place of discarding it. The read route goes through `write()` like the others.
- After such an explicit action the server builds `sessionUndo(kind, change, id, title, label)`. Only a non-empty result mints a token: random, kept with the last 16 entries in process memory, valid 10 minutes. The accepted answer carries `{ undo: { token, label } }`.
- `POST /api/undo` `{ token }`: inside the serialized mutator the entry is taken out of the store first, then `controller.undoChange` runs. A used, unknown or expired token is rejected with "Nothing to undo". When `applySessionUndo` refuses, the answer is rejected with its message and the token stays spent. A refresh failure after the registry commit is not a rejection, as for every `write()`.
- Undo restores the recorded fields when they and the Pi session ids are unchanged; it does not detect every other edit to the row. Say so in the docs.

### Page
- `write()` keeps its signature and its return value, the receipt kind as a string: the answer cleanup, the optimistic reply, the draft clearing and the model panel all compare it. Put the fetch in a lower-level `post(path, body, { timeout })` that returns `{ kind, data }`; `write()` wraps it and gains an optional `onAccepted(data)` for the undo token, the fork note and the new id. `POST /api/undo` is not a session path, so it calls `post` directly.
- Palette entries, in catalog order with the dashboard's keys: Rename… `R`, Fork… `f`, Fork and compact… `F`, Move group… `g`, Restart… `r`, Delete… `d`. Their catalog names are `rename`, `fork`, `fork-compact`, `move-group`, `restart` and `delete`: add each as a row of `WEB_ACTIONS`, with the capabilities `renameSession`, `forkSession`, `restart` and `deleteSession` set for the catalog call, and add their keys to `DIRECT_KEYS`.
- Undo is not a catalog action (in the dashboard it is the view entry `view:undo`). Add it as a web-own entry, `web:undo`, like `web:compact`: label "Undo: <label>", key `z`, listed only while this page holds a live token. The same keys act on the open session outside text fields, through the commands route as in `web-parity-004`.
- Restart… opens two rows and Delete… its confirm, as steps like Archive's outcome step. Rename…, Move group…, Fork… and Fork and compact… need a text field inside a step (group: the fleet's groups as choices under the field). The palette has no text-entry step yet: this is new palette work, not reuse. In such a step Enter submits the field, Esc returns to the list, the palette's own filter field is hidden, and the typed text never filters the action list.
- Delete… is last, under a rule, in the error tone. Its confirm step names the session and says: "Delete stops this session and its subagents and forgets them in Hub. Pi conversations stay on disk." No count: delete removes every descendant, and the card lists only direct children, capped. A **Delete** key in the error tone and a quiet **Keep**. Nothing is deleted without that second action.
- After fork the page opens the new session; after delete it returns to the list.
- After Archive, Backlog, Restore, Mark read or a group move, the receipt reads for 8 seconds as "<what happened> · Undo"; Undo, `z` and the palette entry all send the token.
- The summary's contextual slot shows `Restart…` when the session is stopped or failed.

### The written rule
- `docs/STRUCTURE.md` says the page must not add delete or rename "without a new decision". The maintainer decided on 2026-11-28 to add rename, group, restart, fork and delete with a confirm step. Replace that sentence with the limits that remain: the web ends Pi or tmux only through Restart and through Delete's confirm step; no worktree creation, finish or discard; no arbitrary-path creation; no pins or panes; no writes to subagents; no login layer; no non-loopback bind.

## Implementation Phases

### Phase 1: Rename and group
- [ ] App tests first: `renameManagedSession` with a mismatched expected Pi id refuses and publishes no name command; `moveSessionToGroup` with a stale expected target changes nothing; both behave as before without `expected`.
- [ ] Server tests first: happy path calls once; blank, multi-line and over-long input is 400; a stale `piSessionId` is 409; a subagent id is 404; the race test; rename's refusals map to Rejected and an unconfirmed rename to Delivery unknown; the commands route lists both with the catalog's reasons (ticket-linked, not live).
- [ ] Implement; wire in `run-web.ts`; capabilities `renameSession` true.
- [ ] Verify: `npm test`.

### Phase 2: Restart and fork
- [ ] Server tests first: restart rejects an unknown mode; both modes call the right function; a second restart or a resume inside the settle window is refused, in either order; the race test; fork returns the id; fork refuses a worktree session; with `compact`, a failure after `started` answers accepted with the id and a note naming the failed step, and a failure before it is rejected.
- [ ] App tests: with a mismatched `expected`, restart, fresh restart and fork stop and launch nothing, and a `starting` session is refused; without `expected` they behave as before. `forkManagedSession` calls `started` once, right after the tmux session exists and before the status bar and the compaction wait; the dashboard's fork tests pass unchanged.
- [ ] Implement.
- [ ] Verify: `npm test`.

### Phase 3: Delete
- [ ] App test first: `deleteManagedSession` with a mismatched `expected`, an id prefix or a `starting` row kills nothing and removes nothing; without `expected` it behaves as before.
- [ ] Server tests first: refused for a wrong title, a stale `piSessionId`, a worktree session, a subagent id and an id prefix, each before `deleteManagedSession` is called; both race tests; on success the function is called once with the full id and the row is removed; a title longer than the display bound is confirmed by its displayed form.
- [ ] Implement.
- [ ] Verify: `npm test`.

### Phase 4: Undo, page, docs
- [ ] Server tests first: archive, backlog, restore, group and read each answer with an undo token and label; a no-op change mints none; undo applies once, then "Nothing to undo"; an expired token is refused; an undo after the recorded fields changed is rejected with the reason and spends the token; two concurrent undo requests with one token apply once.
- [ ] Browser checks first: the existing answer, reply and model checks pass unchanged (the `write()` contract held); each action from the palette shows its step and receipt; the direct keys `R g r f F d z` run the same entries and do nothing while typing; Delete needs the second action, and `press()` on Keep deletes nothing; fork opens the new session and delete returns to the list; a fork-and-compact note shows in the receipt; the Undo control restores an archived session and is gone after 8 seconds.
- [ ] Implement.
- [ ] Docs: `docs/FEATURES.md` (the actions, their keys, undo and its limit), `docs/STRUCTURE.md` (routes, target safety at the side-effect boundary, undo tokens are process memory, the revised limits sentence), `AGENTS.md` where a line now contradicts the code.
- [ ] Verify: `npm test`, then `npm run test:web` (never together), no skip warning.

## Acceptance Criteria

- [ ] From the web app the user can rename a session, move it to a group, restart it with its conversation or a new one, and fork it with or without compaction, each with a receipt. (Phases 1, 2 and 4.)
- [ ] Every new write is refused when the session changed after the page displayed it, including a change another Hub process makes after the web's own check; restart, fork and delete check again inside the app function as their last step. (Race tests.)
- [ ] Delete works only after a confirm step that names the session and its subagents, never for a worktree session or a subagent, and never removes a Pi conversation file or a worktree directory. (Phase 3 tests, Phase 4 checks.)
- [ ] When the server answers, a fork that was created is reported with its id, also when its compaction fails or is slow. (Phase 2 tests.)
- [ ] The last archive, backlog, restore, group move or mark read can be undone once for a short time, and an undo that no longer applies is refused. (Phase 4.)
- [ ] The dashboard's own tests pass unchanged. `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `AGENTS.md` and `docs/STRUCTURE.md`: the web's limits sentence; every web lifecycle write re-checks its target inside the mutator.

## Discovered Work
