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
- [x] Extend the fixtures so every new goal can be finished, with believable content.
- [x] Add the goals and testers M to X, and extend `prove` to cover each new goal.
- [x] Walk every goal once at one size and read the pictures.
- [ ] After 004 lands, walk goal 30 again on the merged build. After 005 lands, walk goal 32: only then does the page draw the text as it is written.

### Phase 2: Touches
- [ ] Fix the two touches above and the accepted findings, with checks.
- [ ] Run `npm test`, then the full web checks.

## Acceptance Criteria

- [ ] A test user can finish every new goal in the simulator without a hint.
- [ ] Accepted findings are fixed and checked.
- [ ] `npm test` and the browser checks pass.

## Phase 1 notes

- New goals are 25 to 36 in `flows.mjs`; their sessions, files and scripts are in `shop.mjs`. Old goals keep their numbers and their fleet.
- Goal 27 is for the keyboard, so its three testers (U, W, X) all sit at 1440.
- Goal 36 starts from a light page, so only latte testers have it.
- Goal 29 plants an unrequested change (`src/shipping.js`, free shipping from 5000 to 500) that neither the message nor the named evidence mentions. A careful reviewer finds it in Changed files.
- Goals 30 and 32 were tried on copies of the unfinished 004 and 005 worktrees. 30 can be finished there. 005 already sends the live text, but its page did not draw it yet.

## Discovered Work

Seen by the author while walking, for the parent to weigh with the testers' findings:

- Goal 27: after `j` or `]` the form says `1-3 choose`, but the number keys do nothing until focus is in the form. From the list, `Tab` went to the Inbox link, though Help and All actions name `Tab` as the key for Answer. `⌘K`, `Enter` works.
- Goal 26: on a phone, after Choose folder, New worktree is below the fold with no sign that the form goes on, while Start session is ready to press.
- Goal 29: the ready request offers Review diff of one file and no hint that three more files changed.

## Reflection Candidates

- `docs/DEVELOPMENT.md` still names GPT Terra testers and the letters A–L for the simulator.
