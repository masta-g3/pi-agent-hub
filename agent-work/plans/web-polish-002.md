# Flow study

**Feature:** web-polish-002 → Flow study
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-002`
**Start branch:** web-polish-integration, after 006 to 010
**PR target:** web-polish-integration

## Outcome

A ranked list of underlying problems in how the web app moves and responds, each with evidence from several simulated users, and an improvement plan the maintainer can approve group by group. No product code changes in this ticket.

## Confirmed decisions

- Many GPT Terra testers run small scenarios and judge what they **see**: jumps, late feedback, broken transitions, lost place, extra steps.
- Find underlying flaws, not fixes for one scenario. The run stops for the maintainer at the plan.
- Testers are not told about the known friction in the epic doc.

## Who does what

- **Worker:** Phases 1, 3 and 4. **Parent:** Phase 2, launching the testers. The worker never launches testers.

## Setup

Testers need an app that moves, without cost or risk. Build a **simulator**: the real built page and web server over an in-memory fleet, as `scripts/web-check.mjs` does, plus scripted agents that react.

- A prompt starts a run: notes, tool calls at mixed speed (fast, slow, parallel), then an answer. Some runs ask a question, hand off a result, fail or start subagents. Other sessions change on their own while the tester works.
- Same seed, same story. Each tester gets an own instance on an own port; a state line on the command line says what really happened, for checking a claim later.
- Never the live Hub, real Pi sessions or model calls. The live Hub's port 4747 is refused.

A small command drives one browser per tester and shows them motion, which single screenshots cannot:

- `open`, `look`, `tap`, `type`, `key`, `scroll`, `back`, `wait`, by visible name or position, as a user would aim.
- Every action returns a strip of frames over the first second, the final screen, and numbers: time to first visible change, layout shift, scroll jump, where focus went.
- No access to the page's code, selectors or the simulator's state.

## Scenarios

About 24 micro flows, each a goal in plain words, never the steps. Cover: find what needs me; answer one or several questions; change my mind halfway; reply while it works; steer, queue, stop; watch a long run; leave and come back; go through five requests in a row; read a long answer and jump between prompts; find an old session; start, rename, archive and undo; use the board and return; change the model; add an image; lose the connection; rotate or resize.

12 testers, each a short persona (keyboard-heavy at a desk, phone in one hand, in a hurry, first day, returning after lunch), a size (390, 820, 1440), a theme and 6 flows. Every flow is run by at least 3 testers in at least 2 sizes.

## Report format

One entry per problem, saved as JSON: flow, step, what I wanted, what I saw, how it felt in one line, evidence (frame files and numbers), severity (blocked, slowed, rough), and whether I noticed it again elsewhere. Also what felt good, so fixes do not remove it. No solutions.

## Implementation Phases

### Phase 1: Simulator

- [ ] Build the simulator and the browser command under `agent-work/tickets/web-polish-002/`
- [ ] Prove the measurements: a planted 200px jump, a planted 600ms delay and lost focus are reported; a calm page reports none
- [ ] Write scenarios, personas, assignments and one tester brief
- [ ] Run 3 flows yourself to check that they can be completed

### Phase 2: Testers (parent)

- [ ] Pilot with 2 testers, fix the brief, then run all 12

### Phase 3: Causes

- [ ] Reproduce every reported problem in the simulator; drop what cannot be reproduced or is the simulator's fault
- [ ] Group by underlying cause in the code
  A cause needs two flows, or two testers, or a confirmed bug. Name every place it affects, including places no tester visited, and check those too.
- [ ] Compare with the known friction only now: confirmed alone, not found, or wrong
- [ ] Investigate the two open known items
  - The last prompt on the overview: over real shapes of prompts and tickets, how often it repeats the goal, how to shorten long prompts and skill commands, and whether the terminal card needs it. Use fixtures and the documented contracts; do not read the maintainer's conversations.
  - Skipped live calls: run a scripted agent through the real extension code. Compare calls made with calls shown on the web overview, web conversation and terminal card. Measure delay, requests and CPU for today's design and for one that fills gaps from the published recent calls. Include the bridge's limit of 30 named calls after a note.

### Phase 4: Plan for approval

- [ ] Write one page, `agent-work/decks/web-polish-flows.html`: causes ranked by reach and severity, each with a short strip of frames, the proposed change, cost (S/M/L), risk, and which flows would prove it
  Decision first, plain words, readable on a phone, under 10 MB.
- [ ] List what felt good and must stay

## Acceptance Criteria

- [ ] At least 12 testers and 24 flows, each flow at 2 or more sizes by 3 or more testers. (Phase 2 reports)
- [ ] Every cause in the plan is reproduced, names its place in the code and all places it affects. (Phase 3)
- [ ] No cause rests on one scenario only, unless it is a confirmed bug. (Phase 3)
- [ ] Both open known items have measurements and a recommendation. (Phase 3)
- [ ] The maintainer can approve each group alone. (Phase 4)

## Out of scope

Product code changes, new features, the terminal's look.

## Discovered Work
