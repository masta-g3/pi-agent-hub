# Flow check

**Feature:** web-next-010 → Flow check
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-next-010`
**Start branch:** web-next-integration
**PR target:** web-next-integration

## Behaviour

**1. New goals for test users.** `agent-work/tickets/web-polish-002/` gets goals for this round, written as a user's wish, never naming the control. Each goal needs a fixture that answers like the real server and bridge:

- Start work on the team's usual set of repositories. / Start a session in a folder Hub has never seen, on a new branch.
- Open a session quickly and send a prepared answer without leaving the keyboard (1440 only).
- One check failed while the agent worked. Find which and what it printed.
- What exactly changed in the code, and would you accept it?
- What did a finished helper conclude, what did it cost, and what was it asked?
- What did you answer to the agent's last questions, and which options did you turn down?
- Watch an answer being written, read its start, then go on to the end.
- Free up the agent's memory (context) and tell whether it worked.
- Stop an agent that still has a message of yours waiting. What happened to your message?
- Find the picture you sent and look at it large.
- Make Hub look better for the evening on every device.

Assign them so that each goal has three testers, at 390, 820 and 1440 where it applies. Keep the old goals and their numbers. New letters M to X, six goals each at most, with some old goals mixed in: 2, 6, 11, 14, 18, 23.

**2. Finishing touches**, after the parent sends the test users' findings:

- Hunk headers in diffs (`@@ -1,7 +1,7 @@`) are louder than the code: muted tone, and `Lines 1–7` in words.
- Review diff applies the secret file name check of Changed files.
- The findings the parent accepts.

## Context files

**Core:** `agent-work/tickets/web-polish-002/` (`flows.mjs`, `story.mjs`, `drive.mjs`, `prove.mjs`, `BRIEF.md`), later `web/app.js`, `web/app.css`, `src/app/handoff-diff.ts`.
**Reference:** the archived plans of web-next-001 to 009; `scripts/web-check.mjs` fixtures.

## Implementation Phases

### Phase 1: Simulator
- [ ] Extend the fixtures so every new goal can be finished, with believable content.
- [ ] Add the goals and testers M to X, and extend `prove` to cover each new goal.
- [ ] Walk every goal once at one size and read the pictures.

### Phase 2: Touches
- [ ] Fix the two touches above and the accepted findings, with checks.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A test user can finish every new goal in the simulator without a hint.
- [ ] Accepted findings are fixed and checked.
- [ ] `npm test` and the browser checks pass.

## Discovered Work
