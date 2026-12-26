**Feature:** feedback-002 → Suggested reply
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** Hub /Users/manager/.local/share/agent-worktrees/feedback-002-363f86ce8a1b/hub and Rules /Users/manager/.local/share/agent-worktrees/feedback-002-363f86ce8a1b/rules, branch `feedback-002` in both
**Start branch:** Hub `feedback-integration`, Rules `main`
**PR target:** Hub `feedback-integration` (one epic PR into `main`); Rules none, a local commit only, never pushed or deployed

## What You'll Get

**Changes**: when an agent hands work back it can suggest your reply, written as you would say it.

**Looks like**

```text
NOW
  Recommends: Approve a separate commit and install to make this live.
  [Use as reply] pastes that same text

AFTER
  Recommends: Approve a separate commit and install to make this live.
  Reply: "Yes, commit it and install."
  [Use as reply]  [Mark read]

hand_off({ kind: "ready", title: "...", text: "...",
  recommendation: "Approve a separate commit and install to make this live.",
  reply: "Yes, commit it and install." })
```

**Adds**: one optional `reply` field on the hand-off. `recommendation` cannot do this: it is advice to the user, not the user's words.
**Removes**: `Use as reply` pasting the recommendation, and the dashboard's `Go ahead: <recommendation>` start.
**Not included**: replies for questions (they have answer options), the Next workflow button, sending automatically.

## Acceptance Criteria

- [x] An agent can add a reply of up to 150 characters to a ready or blocked hand-off; a longer or blank one is refused like a bad recommendation.
- [x] The web shows the reply on the request in both the conversation and the overview, and `Use as reply` fills the box with exactly it and sends nothing.
- [x] Without a reply there is no `Use as reply` button and the dashboard reply starts empty.
- [x] The dashboard shows the reply on the card and `p` starts with it. When workflow chips show today, they still show and Enter still sends the picked step.
- [x] The recommendation still shows as before; a question's answer form and the Next button do not change, and a question shows no `Use as reply`.
- [x] An older Hub ignores the field, and hand-offs from an older Rules work.

## Reuse

- Rules: `extensions/workflow-runtime/index.ts` hand_off and `session-context.ts` recommendation handling, tests `tests/workflow_runtime*.test.mjs`.
- Hub: `src/core/types.ts`, `src/core/session-context.ts`, `src/web/inbox.ts`, `requestBlock()` and the preview in `web/app.js`, the reply draft in `src/tui/sessions-view.ts`, the card in `src/tui/layout.ts`.

## Approach

- `reply` follows `recommendation` through each layer with the same bound and sanitizing. No new entry version: both parsers ignore unknown fields. The running Hub extension parses the entry before the heartbeat, so raise `EXTENSION_PROTOCOL` once for the epic (feedback-001 raises it too) and test the heartbeat round trip.
- Guideline for agents in one sentence: write what the user would most likely say back, in first person, specific enough to act on, and omit it when there is no likely answer.
- The dashboard keeps a draft across request changes on one bridge. Bind an untouched prefill to its request: a new request replaces or removes it, and text the user typed or edited stays.
- Add `reply` to the keys that rebuild the request block and preview; check whether the evidence token in `src/core/row-lead.ts` needs it.
- A nonempty prefill would hide the workflow chips, so with chips the reply shows on the card and the editor starts empty, as the recommendation does today.
- The snoozed-handoff copy the preview keeps (`hubHandoff`) holds display text only: keep the reply button out of it.

## Implementation Phases

### Phase 1: Rules
- [x] Write failing tests for a valid, long, blank and missing reply and its snapshot
- [x] Add the field, its validation and the agent guideline

### Phase 2: Hub
- [x] Write failing parser, inbox and dashboard reply tests
- [x] Carry the field to both surfaces and switch both reply starts to it
- [x] Extend the web checks for the button, its absence and phone width

### Phase 3: Check
- [x] Feed a context entry from the changed Rules tool to the changed and the old Hub parser
- [x] Update CHANGELOG, `docs/FEATURES.md`, `docs/WEB.md` and the Rules README where they name the field
- [x] Run the Rules tests as its README says, with a temporary HOME
- [x] Run Hub's `npm test`, `npm run package:check` and the web checks, one at a time

## Reflection Candidates
- Hand-off fields in `docs/STRUCTURE.md`.
- `sessions-view.test.ts`: 4 tests expect `TMUX` to be set and fail without it (also on unmodified HEAD): pin mode Enter, side pane double-click, mouse section headers, Enter on a red subagent. They could use the file's own `insideTmux(t)`.

## Discovered Work
- Not fixed, existed before: in the phone-width conversation, the first press on a request key while the reply box has focus only takes the focus away.

## Validation
- `EXTENSION_PROTOCOL` is 3; feedback-001 must keep 3 when merged, not raise it again.
- The parser drops `reply` on a `question`; the web also hides it while an answer form is open.
- `docs/CONFIG.md` changed too: it documents the entry's fields.
- Rules: 81 passed with a temporary `HOME`. `package:check` and all web checks pass.
- Hub `npm test` with `TMUX` unset: 2643 passed, 4 failed; the same 4 fail on unmodified HEAD without `TMUX`.
- New and old Rules entries against the new and old Hub parsers: old Hub drops only `reply`, old Rules entries parse as before.
