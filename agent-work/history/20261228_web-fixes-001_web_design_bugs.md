**Feature:** web-fixes-001 → Web design bugs
**Worktree:** /Users/manager/.local/share/agent-worktrees/web-fixes-001-39ff1a8ca4bc/worktree.json
**Start branch:** main (c672579)
**PR target:** n/a, back to `main` after row-text-001

The user picked these from `agent-work/decks/web-design-bugs.html` (main checkout). Layout and flows stay.

## Fixes

- [x] 1, 4 From 760 the form's keys stay in the form, with **Reply instead** beside them; while replying only **Answer instead** stands there. The phone keeps its bottom bar.
- [x] 2 For a second after an accepted send, no Stop and no implicit workflow step at the same spot.
- [x] 3 Compare names your choice; its bottom key goes back to the choices.
- [x] 5, 11 Commands by plain name: the next step bright, the others faded. No `Run`, no `Next:`. A preview labels the advice **Recommends** and has no second command button.
- [x] 6 Restart names the session and says when a turn stops.
- [x] 7 Text replaced by Use as reply or a choice comes back with **Undo**.
- [x] 8 A preview shows a subagent's request with a link to it.
- [x] 9 A waiting message says when it goes in, the same words everywhere.
- [x] 10 Evidence before the advice and the keys, named by what it opens everywhere.
- [x] 12 A stopped preview has Resume under its text, like an error.
- [x] 13 The Subagents panel names a runner by its ticket.
- [x] 14 Lane headings count questions, blockers and handoffs apart.
- [x] 15 A failed or cut-off turn says that a reply goes on; older words are labelled.
- [x] 16 Resume and Restart stay on the session.
- [x] 17 `& next` on the keys that move on.
- [x] 18 The Subagents word goes before `Next request` shortens.
- [x] 19 Option previews without Markdown marks; drawings keep their columns.
- [x] Small labels: Esc Back, Fork's field label, exact command first, one Actions key, no `]` on a subagent's page, failed subagents counted, one unread mark, Slow, Go to question N, Later until … · Wake.

## Result

Built on `main` at 491d293, with row-text-001. `npm test` 2870 pass, `npm run package:check` passes, `npm run test:web` 743 pass, 10 of them new. Three code-critic passes; the last found nothing.

Review also fixed: keys that could send an answer set aside, a second Enter after a workflow step, previews left on a new conversation or a first one, a Wake for another deferral, a Resume that never starts, and option previews that lost real text.

Left: the evidence action is still called **Open site** in All actions and the terminal; a configured `/commit` can stand twice in the reply box while the workflow steps show, as before.

## Not included

`Run` labels (skipped by the user), the "Your call" list, row-text-001's work, nested-subagents-002's session page list.

## Checks

- [x] Focused browser checks, `npm test`, `npm run package:check`, `npm run test:web`
- [x] Screenshots at 360, 390, 820 and 1440, and the small labels before and after
- [x] Docs: WEB, STRUCTURE, CHANGELOG, AGENTS

## Reflection

- Docs corrected: waiting words and the Resume receipt in `docs/WEB.md`, `settleAwaits()` in `docs/STRUCTURE.md`.
- `Open site` in All actions and the terminal against `View PR #42` on the page: not ticketed; offered to the user.
