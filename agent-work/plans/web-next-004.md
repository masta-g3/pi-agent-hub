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

**A fuller helper page (maintainer, 2026-12-24: "right now it's limited").** Today a helper's page shows its name, a goal cut to a short preview, and the conversation. The page and its summary show, each only when known:

```text
code-critic · of Checkout flow                      Finished · 4m
Task     Review the address validation diff and report
         only high-impact problems.                  Show all
Agent    code-critic · opus5.6 high · ctx 23%
Work     EX 2/3 · 14 tools · 6 files read
Now      read src/checkout/address.ts          (while it runs)
Recent   the last finished calls
Cost     $0.42 · 61k tokens
Where    pi-agent-hub · web-next-003
Helpers  its own helpers, if any
```

- The full task is its first prompt, read from the helper's live conversation or, when it has ended, from what Hub kept in memory; the heartbeat's preview is the fallback. Show at most four lines, then `Show all`.
- Time running or how long it took, how it ended (finished, failed with its reason, stopped), and when.
- Next and previous helper of the same parent, without going back to the list.
- The helper lists on both surfaces show for each helper: state, task start, time, and its last step or tool.
- The terminal's helper card shows the same facts in its own field order, within its rows.
- Usage numbers only when the producer's heartbeat carries them; Hub counts nothing itself and stores nothing.

## Corrections from the plan review

These win over the rest of the plan. Each one needs a test.

- **Starts after web-next-003 is merged** (both change `src/tui/conversation.ts` and the conversation screen).
- **A finished helper has no row today:** the producer removes its row and heartbeat, and Hub prunes a helper without a tmux session. Decision of the parent: the controller keeps a bounded in-memory list of helpers that disappear under a listed parent: ID, parent, name, task, `resultPath`, how it ended, end time. At most 20 per parent, newest first, gone with the parent or a Hub restart. Nothing is stored. Both surfaces read it from the controller, and it never changes a parent's status, tier or counts of running helpers.
- **The file can be an older turn's answer:** it is written only after a successful turn. Call it "Last saved answer" with the file's time. Say "final" only when the helper ended normally and the file is not older than its last run.
- **Do not widen `interactionTarget()`:** it gates reply, answer, shortcuts and fork. Give `c` its own read-only target through `identifySession()`, as the web's `childView` does.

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
- [ ] Build the fuller helper page, the helper lists and the terminal card.
- [ ] Let `c` open a helper's conversation or answer in the terminal, and show SAID on its card.

### Phase 3: Finish
- [ ] Check with a real result file format of `pi-tmux-subagents`, copied into a temporary fixture without private text.
- [ ] Update the docs and Help on both surfaces.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A helper's page answers at a glance: what it was asked, by whom, with which model, what it does or did, how long, at what cost, and its result, on both surfaces.
- [ ] A finished helper's answer is readable on the web and in the terminal; a running helper's conversation is too.
- [ ] Hub reads no other file than that helper's own result file, and nothing of it is stored.
- [ ] A helper without a saved answer says so plainly.
- [ ] No write or reply to a helper becomes possible.
- [ ] `npm test` and the browser checks pass.

## Discovered Work

## Reflection Candidates
- The helper rules in `AGENTS.md` and the bridge entry in `docs/STRUCTURE.md`.
