# Changed files

**Feature:** web-next-006 → Changed files
**Branch:** `web-next-006`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- Added and removed lines use the Pi theme's diff colours in Review diff on both surfaces and in `diff` blocks in web messages. The `+` and `-` stay. A theme without them uses its success and error colours.
- **Changed files** lists what changed in a session's repositories, with line counts, and opens each file's diff: from the summary and All actions on the web, from `:` in the terminal. It also works on a stopped session.
- A Hub worktree lists its whole branch since the base; any other session lists what is not committed. The page says which.

## Decisions

- Hub reads Git only when asked, through the safe runner Review diff uses. Nothing enters the snapshot, heartbeat or registry. A caller names a file by a token from the list, never by a path.
- Every filter the repository defines is blanked. A repository whose Git folder is, or borrows from, another repository's is refused, so `git clone --shared` and `--separate-git-dir` are refused too. Linked worktrees and submodules work.
- A patch compares Git's stored form when that gives the counts of the list, so CRLF files agree with `git diff --numstat`.
- Files that hold secrets by name are listed without content. A renamed one stays hidden while Git shows the rename or its bytes equal an earlier version; matching single lines was tried and dropped, since it both leaked and hid unrelated files. `docs/FEATURES.md` names the limits.
- The list covers the whole repository, the first 200 files and a count. Only `core.excludesFile` is read from the user's global configuration.
- On the web a patch opens under its row, or beside the list from 1200.

## Verification

- `npm test`: 2,447 passed, none failed. Full web checks: all 470 passed.
- Contrast of both diff colours: at least 4.5:1 over 25 installed themes.
- Listing took about 0.5 s with 5,000 changed files and 3 s with 30,000.
- Screenshots at 390, 820 and 1440 in catppuccin-latte and mocha. No simulated user walked the flow.
- Code-critic ran seven times and docs-critic once; the last code round found nothing serious.

## Follow-up

- Review diff has no secret-name check: a handoff that names a tracked `.env` shows its patch. This is older than the ticket; no ticket created, for the parent to decide.
