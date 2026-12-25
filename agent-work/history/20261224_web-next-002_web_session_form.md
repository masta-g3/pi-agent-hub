# Web session form

**Feature:** web-next-002 → Web session form
**Branch:** `web-next-002`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

The web New session form starts favorites, several repositories, worktrees and any folder on the Mac, as the terminal form does.

- A favorite fills in its repositories, in order, and its name as the group. Nothing starts until **Start session**. The set can be saved as a favorite; renaming, changing and removing favorites stay in the terminal.
- **+ Add** adds repositories, the first is the main one, and **New worktree** makes one branch in each.
- **Choose folder…** browses any folder: one tap opens it, a named key chooses the folder shown, with Up, a filter and a path field that accepts `~`.
- Starting one known repository takes no more steps than before.

## Decisions

- Maintainer, 2026-12-24: the web may start in any existing folder the reader chooses. This replaces "only offered directories". The server still refuses a missing folder, a file, a relative path and a duplicate.
- The page sends the directories shown, and a favorite's ID only for its instructions. The server reads those at the start and never sends them to the page.
- One submission ID per form. The server joins a repeat to the first start, and a retry after a lost answer is refused by a restarted Hub. A 5xx counts as unknown, because a proxy can send it. An unsettled form reopens until its start is settled; a page reload forgets it, and then only the list tells.
- `POST /api/folders` lists folder names only, at most 500, with the path in the body. Both surfaces share the listing rule in `src/core/folders.ts`. Desktop, Documents, Downloads, Movies, Music and Pictures of the home folder get no Git mark, because looking inside can raise a macOS permission question.
- Recent holds up to 50 repositories, as the history does; the first 20 show.
- A checkout that fails in one repository now removes its worktree and branch too, on both surfaces, and the error names the repository.
- `sourceCwds()` holds the history rule that the terminal and the web share, so a finished worktree is never offered as a repository.

## Verification

- `npm test`: 2,404 tests, 2,403 passed, none failed. Real create tests use temporary repositories with stub `tmux` and `pi`.
- Full web checks: all 441 passed.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha. The flow simulator has folders for **Choose folder…**; no independent tester has used the form yet.
- Code-critic ran twice and docs-critic once; every accepted finding is fixed.

No discovered work and no open reflection candidate.
