# Flow check

**Feature:** web-next-010 → Flow check
**Branch:** `web-next-010`, for `web-next-integration`
**Epic:** `agent-work/plans/web-next-000.md`

## Outcome

- **Simulator:** 12 new goals (25 to 36) and testers M to X in `agent-work/tickets/web-polish-002/`; `shop.mjs` holds their sessions, files and scripts. `prove` covers each goal.
- **Test users:** twelve testers finished all 56 assigned goals, then six fresh ones repeated the flows. All six would keep paying. The keyboard answer went from about 35 actions to a handful.
- **Answering:** the keys a form prints work without focus in it. `t` and `n` are the form's only once the reader picked the session or is in the form. After another question took the place of the one on screen by itself, such keys and `⌘Enter` wait one second. `]` goes past the request shown. `⌘K` works from inside a form.
- **Reading:** a closed turn names its failed calls; an opened call comes into view and its line moves only as far as needed; other options open under a still line; the list no longer moves sideways; Undo stays until the next action.
- **New session:** the list folds to a tapped choice, the form survives Back, and one form makes one start.
- **Review diff:** hunk headings in words, and how many other files changed, on both surfaces.
- **Safety:** hooks defined in a repository's configuration never run, a read never rewrites the index, moved secrets stay hidden in Review diff too, and a branch shorthand such as `@{-1}` is refused.

## Decisions

- `src/app/git-reader.ts` holds the safe Git runner. Review diff asks Changed files whether a file must stay hidden (`withheld()`), and makes the same Git folder checks.
- Review diff compares with `HEAD`, so it still opens when a Hub worktree's base branch is gone. A secret moved and edited in a commit can then show its old lines; `docs/FEATURES.md` lists what Hub cannot recognise.
- An ordinary file whose committed content equals a changed secret file is hidden too.
- With a sparse index, Git can add objects during a read; the index itself stays unchanged.
- The theme-saving test was wrong, not the product: two callers that start together race for the lock.

## Verification

- `npm test`: 2,525 tests, 2,524 passed, one skipped. Full web checks: all 580 passed. `./go M prove` passes.
- Code-critic ran three times and docs-critic once; every accepted finding is fixed. The fixes after the last code pass, and the last list from the test users, have checks but no further critic pass.

## Left

Seen by test users and not built; no tickets created, for the parent to decide:

- A key to open a finished turn's work.
- The summary says "nothing reported yet" beside a result, for example after Compact.
- A phone held sideways leaves only a few lines between header and reply box.
- The All actions list changes while a session's actions load.
