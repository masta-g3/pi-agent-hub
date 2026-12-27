**Feature:** feedback-006 → Overview order
**Session:** 01a2b170-7660-752b-b0a9-9e0f90ac88fa
**Worktree:** /Users/manager/.local/share/agent-worktrees/feedback-006-0f90bc3b5300/hub, branch `feedback-006`
**PR target:** `feedback-integration` (one epic PR into `main`)
**Also closes:** phone-tap-001

## Outcome

- Without a request, question, fault or unfinished turn, the web overview reads in time order: Goal, You and Agent with their ages, Now with the step, then Queued. The step is in Details at rest.
- `latest of N` and `N-1 earlier` open the agent's other messages since yours in place, a page at a time.
- A reply (Send, Steer, Queue) never moves the reader, and the right pane keeps that session after its request clears. Answers and Mark read still go on to the next request.
- The dashboard card shows ages on YOU and SAID, and `EARLIER` for a message from before your last one.
- On a phone the first tap on a key above the reply box lands while the box has focus (phone-tap-001).

## Acceptance Criteria

- [x] The overview reads in time order; Now shows only while work goes on
- [x] Earlier messages open in place with ages; an older bridge shows no age or count
- [x] An agent message from before your last one stands above You
- [x] Long messages stay cut with `Show all`; requests, questions and faults still lead
- [x] A reply never moves the reader; answers and Mark read still do
- [x] The dashboard card shows ages and `EARLIER`
- [x] Polling keeps place, focus and what is open; a branch or session change closes it

## Decisions

- `lastWords()` and `shownMessage()` in `src/core/conversation.ts` define a message and which one shows. Counts and item ids match the conversation's text items.
- The bridge charges every field's bytes and sends an age or count only with its text. Nothing is stored, and `EXTENSION_PROTOCOL` stays 3; a running session needs `/reload` to report them.
- Text being written counts once and shows when the agent began it. A subagent's bridge sends no ages, count or earlier message.
- The last read handoff is an `Outcome` fact, hidden when it repeats the agent's message. Its publish time places it above or below You; one that answered you reads SAID on the card, not EARLIER.
- A parent waiting for its subagents keeps Now. Later on a session held by a reply lets it go.
- Merging feedback-010 kept its Ticket fact and direct/nested split among the progress facts under Now. Its one-ticket check now reads the step under Now.

## Verification

- `npm test`, `npm run package:check` and all web checks on the merged tree.
- An isolated Pi with a scripted model, its own Hub directory and tmux socket, before the feedback-010 merge.
- `code-critic` ran twice and `docs-critic` once. One code finding was rejected: the Rules producer clears ordinary attention before a new turn, so the same handoff is not republished.
- Pictures: `SHOTS=<dir> node scripts/web-check.mjs "overview pictures"`.

## Follow-ups

- feedback-009: `finished subagents fold under one line` fails now and then because of its fixture. Each ended row gets its own `Date.now()`, rows sort newest first and the list is capped (`LIST_CHILDREN`), so a clock tick puts `done-0` under `+ N more`. Use one shared time.
- Not fixed, for the PR: on a phone-width window, a drag over text while the reply box has focus selects nothing. Present before this ticket.
