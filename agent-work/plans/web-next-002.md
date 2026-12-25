# Web session form

**Feature:** web-next-002 → Web session form
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-002`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

The web form offers one repository and a group. The terminal form also has favorites (named sets of directories with optional workspace instructions), extra repositories and a worktree branch.

```text
New session

Favorites
  (•) hub          5 repositories
  ( ) records      2 repositories
Recent
  ( ) pi-agent-hub          ~/Code/agents/pi-agent-hub
  ( ) plaza                 ~/Code/plaza
  Show 14 more

Repositories   pi-agent-hub (main) · rules · pi-accounts    + Add
Group          [ hub                                   ]
[ ] New worktree    Branch [            ]

                        Cancel   [ Start session ]
```

- Picking a favorite fills its repositories, in order, and the group with its name, as the terminal does. Nothing starts until **Start session**.
- **+ Add** adds a known repository; each extra one can be removed. The first is the main one and says so.
- **New worktree** asks for a branch and creates it in every chosen repository. It starts on or off as the terminal's default setting says.
- **Save as favorite…** stores the current set under a name. Renaming, changing and deleting favorites stay in the terminal.
- With many repositories, a filter field appears above the list. The form keeps its values after a refusal and says what was wrong in words.
- A one-tap path stays: pick a favorite or repository, then Start session.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **Send the directories shown**, each checked against the offered set, plus the favorite's ID for its instructions only. A favorite sent by ID alone would start repositories the reader removed. The instructions stay after an edit, as in the terminal.
- **One submission ID per form.** The server keeps an in-memory map from ID to the running start, so a retry after a timeout joins the first start.
- **One directory check** for create and for saving a favorite, with a refusal test for each. Otherwise a saved favorite could bring in any folder.
- **Real create tests** use `tmux` and `pi` stubs on PATH (`fakeBin`, as `test/session-commands.test.ts`). They never reach the user's tmux.
- Pass `definite: true` for create: the error "Branch already exists … fix-timeout" would otherwise read as "Delivery unknown". `addManagedSession()` rolls back before it throws.
- Record history with the terminal's `createdHistory` rule from `createSession` in `src/app/run-tui.ts`, so a finished worktree is not offered as a repository.
- Changes only `openNewSession()` on the page: plain `.btn`, no new button style.

## Decisions

- The server accepts only directories it offered: known repositories and directories of stored favorites. A favorite is sent by its ID; the server reads its directories and instructions itself. The page never sends instructions or a path it was not given.
- Reuse `addManagedSession()` with `additionalCwds`, `workspaceInstructions` and `worktree`, and `session-favorites.ts`. Move shared form rules out of `src/tui/new-form.ts` only if both surfaces really use them.
- A favorite whose directory no longer exists shows it, and cannot start.
- A multi-repository start or a worktree can take longer than one repository: show that it works, and treat a lost answer as unknown, never as failed. One submit creates one session.
- Hub-owned worktrees stay excluded from the list.
- Workspace instructions apply only while the chosen repositories include more than one, as in the terminal.

## Context files

**Core:** `web/app.js` (`openNewSession`), `web/app.css`, `src/web/run-web.ts` (`newSessionOptions`, `create`), `src/web/server.ts` (`/api/new`, `/api/sessions`), `scripts/web-check.mjs`, `test/web-*.test.ts`, `docs/WEB.md`.
**Reference:** `src/core/session-favorites.ts`, `src/tui/new-form.ts`, `src/tui/new-session-dialog.ts`, `src/tui/session-favorites-dialog.ts`, `src/app/session-lifecycle.ts` (`SessionInput`), `docs/FEATURES.md` **New session form**.

## Implementation Phases

### Phase 1: Server
- [ ] Add failing tests: offered favorites, extra repositories, worktree, and refusals.
  Refuse an unknown favorite, an unknown directory, a duplicate, a bad branch, a favorite whose directory is gone.
- [ ] Extend the options and create routes, and add the route that saves a favorite.
- [ ] Test the real create path with temporary repositories for one, several and a worktree.

### Phase 2: Form
- [ ] Add failing checks for the form at phone and desktop size.
- [ ] Build favorites, extra repositories, worktree, saving and the filter.
- [ ] Check keyboard use, screen reader names, enlarged text and a long list.

### Phase 3: Finish
- [ ] Update `docs/WEB.md`, `docs/STRUCTURE.md` and Help.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A favorite starts a session with the same repositories, order, group and workspace instructions as the terminal would.
- [ ] Extra repositories and a worktree branch work, alone and together, and a failed worktree leaves nothing behind that the terminal would not leave.
- [ ] The server refuses every directory it did not offer.
- [ ] Starting one known repository takes no more steps than today.
- [ ] A lost or slow answer never creates two sessions and never claims failure.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- Web entry of `docs/STRUCTURE.md`: what the create route accepts.
