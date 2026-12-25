# Changed files

**Feature:** web-next-006 → Changed files
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-006`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

**1. Coloured diffs (D).** Added and removed lines use the Pi theme's `toolDiffAdded` and `toolDiffRemoved` in Review diff on the web, in `diff` code blocks in messages, and in the terminal's Review diff. The `+` and `-` stay, so colour is never the only sign.

**2. Changed files.** From a session's summary and All actions, **Changed files** opens a list:

```text
Changed files · pi-agent-hub · not committed
  M  web/app.js            +120  −34
  A  src/core/prompt.ts     +88
  D  web/old.js                    −41
  R  docs/A.md → docs/B.md   +2   −2
4 files · +210 −77
```

- A file opens its diff under it, or beside the list from 1200. Close returns to the same place.
- Several repositories show one section each. A clean one says "No changes".
- A Hub worktree session shows everything on its branch since it left the base, commits included, and says so: `since main`. Any other session shows what is not committed. The page never claims that the agent made each change: other work in the same folder shows too, and one line says that.
- Too many files: the first 200 and a count. A binary or very large file shows its name and "Cannot show".
- **Terminal:** the same list as an action in `:` for the selected session, in the existing Review diff reader. A configured key is not needed.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **Git filters run today.** With Git 2.55, `status` and `diff --numstat` run a filter named in `.gitattributes` and defined in the repository's config, also in a submodule. For the list: read the filter names from the config, then blank `clean` and `process` and set `required=false` through `GIT_CONFIG_COUNT` variables (a name with `=` breaks `-c`). Pass `--ignore-submodules=dirty`. Build each file's diff from `cat-file`, `workingBytes()` and `patch()`, never from `git diff` on the working folder.
- **`core.worktree` can point elsewhere.** Find the nearest `.git` upward from the real `cwd`, and refuse unless Git's top level is exactly that folder.
- Land the colour phase so that web-next-005 starts after it.

## Decisions

- Hub reads Git itself, read only, when the reader asks; no polling, nothing in the snapshot. A Refresh key reads again. Reuse and extend the safe Git runner in `src/app/handoff-diff.ts`: its allowlisted environment, no hooks, no external diff, no textconv, no filters that run programs, time and size limits. Check that the commands used for a list keep these guarantees (for example, a clean filter from `.gitattributes` must not run).
- Only the session's own repositories: `cwd` and its additional repositories, resolved by the server. The page names a file by a token from the list, never by a path.
- Untracked files count as added; ignored files never show. File names that hold secrets by convention (`.env`, keys) list by name but their content is not sent.
- Submodules and symbolic links show as a name only.
- The two diff colours go through the theme mapping's contrast rule and its test over every theme. `src/web/theme.ts` and the terminal theme each read them once.
- Works for a stopped session too: it needs only the folder.
- Read only: no stage, discard or commit.

## Context files

**Core:** `src/app/handoff-diff.ts`, a sibling for the list, `src/web/server.ts`, `src/web/theme.ts`, `src/web/commands.ts`, `web/app.js` (`reviewDiff`, summary keys, a sheet or page for the list), `web/markdown.js`, `web/app.css`, `src/tui/theme.ts`, `src/tui/dashboard-commands.ts`, `src/tui/sessions-view.ts` (Review diff reader), tests, `scripts/web-check.mjs`.
**Reference:** `src/core/worktree.ts` and `ManagedSession` worktree fields for the base branch; proposal D in `agent-work/decks/web-polish-gaps.html`.

## Implementation Phases

### Phase 1: Colours
- [ ] Add failing tests: both diff colours in every theme, with contrast on their surfaces.
- [ ] Colour Review diff and diff blocks on the web, and Review diff in the terminal.

### Phase 2: Reader
- [ ] Add failing tests with temporary repositories for each state.
  Modified, added, deleted, renamed, untracked, ignored, binary, large, many, staged, conflict, no commits yet, worktree with commits, several repositories, a hostile `.gitattributes` and config.
- [ ] Build the bounded list and the per-file diff.

### Phase 3: Surfaces
- [ ] Build the web view with its loading, empty, changed-since and failed states.
- [ ] Build the terminal list in the existing reader.
- [ ] Check phone, tablet, desktop, both themes, keyboard and enlarged text.

### Phase 4: Finish
- [ ] Update the docs and Help. Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] Added and removed lines differ by colour and sign on both surfaces, readable in every installed theme.
- [ ] The list matches `git status` and `git diff --numstat` in every tested state.
- [ ] A worktree session shows its whole branch; other sessions show what is not committed, and the page says which.
- [ ] Reading runs no program from the repository, changes nothing in it, and never blocks the refresh of the fleet.
- [ ] The server gives no file outside the session's repositories.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- A rule in `AGENTS.md`: Hub may read Git changes of a session's repositories on demand.
