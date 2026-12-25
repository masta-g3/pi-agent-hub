# Finished helpers

**Feature:** web-next-004 → Finished helpers
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-004`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

A stopped helper shows "Conversation not available", although its answer is on disk: every helper names its result file in its heartbeat (`resultPath`).

- **Web:** a finished helper's screen shows its task and its last answer, read only, with a line that says it is the final answer and when it finished. A running helper keeps its live conversation. If the live read fails, the page shows the result when there is one.
- **Terminal:** `c` (Conversation) works on a helper: the live conversation while it runs, the final answer after. The selected finished helper's card shows the start of its answer as SAID when rows are spare.
- No result file, an empty one, or one that cannot be read: "No answer was saved", without an error.
- In the helper lists of both surfaces, a finished helper with an answer opens like a running one.

## Decisions

- Hub reads only the exact `resultPath` of that helper's own heartbeat or registry row. Accept a regular file, not a symbolic link, inside the same job directory that names the helper; cap at 64 KB and say when it was shortened. Strip terminal control text as conversation text does.
- Read on demand for the opened helper. Never in the fleet snapshot, heartbeat or registry.
- The content is the helper's own text: the page draws it as Markdown with the same rules as an agent message, no links that act.
- A repeated run of the same helper replaces the file: show the current file and its time.
- Everything stays read only: no reply, no writes, no actions on a helper.

## Context files

**Core:** `src/web/server.ts` (`childView`), a small reader in `src/app/`, `web/app.js` (the child screen, `renderSubs`), `src/tui/conversation.ts`, `src/tui/sessions-view.ts` (`c`, `interactionTarget` for a helper), `src/tui/layout.ts` (child card), `src/tui/dashboard-commands.ts`, tests, `scripts/web-check.mjs`.
**Reference:** `src/app/handoff-diff.ts` for safe file reading; `src/extension/index.ts` (`PI_SUBAGENT_RESULT_PATH`); the interaction bridge rules for helpers in `docs/STRUCTURE.md`.

## Implementation Phases

### Phase 1: Reader
- [ ] Add failing tests for the reader: normal, missing, empty, large, link, foreign path, control text.
- [ ] Build the bounded reader and use it in the web server's helper view.

### Phase 2: Surfaces
- [ ] Add failing checks for a finished helper on the web and in the terminal.
- [ ] Show the final answer on the web screen.
- [ ] Let `c` open a helper's conversation or answer in the terminal, and show SAID on its card.

### Phase 3: Finish
- [ ] Check with a real result file format of `pi-tmux-subagents`, copied into a temporary fixture without private text.
- [ ] Update the docs and Help on both surfaces.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A finished helper's answer is readable on the web and in the terminal; a running helper's conversation is too.
- [ ] Hub reads no other file than that helper's own result file, and nothing of it is stored.
- [ ] A helper without a saved answer says so plainly.
- [ ] No write or reply to a helper becomes possible.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- The helper rules in `AGENTS.md` and the bridge entry in `docs/STRUCTURE.md`.
