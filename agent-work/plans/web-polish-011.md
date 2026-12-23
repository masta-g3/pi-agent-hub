# Live call gaps

**Feature:** web-polish-011 → Live call gaps
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-011`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

## Outcome

Numbers that say which tool calls each surface never shows, how late the others appear, and one recommended fix with its cost. No product code changes.

## What is known

Known friction 2 in `web-polish-000.md`: the agent publishes at most every 750 ms and keeps the latest call; Hub reads once a second; the heartbeat also carries up to 6 recent calls; the bridge names the first 30 calls after a note and counts the rest; thoughts are not sent.

## Method

- Drive the real extension code with scripted tool events, as `test/extension.test.ts` does, and feed its heartbeats and bridge reads to the real controller, web projection and terminal card. Temporary directories only.
- Runs: fast calls (under 200 ms), slow, parallel, a burst of 40 without a note, and a mix.
- Per surface (web overview, web row, web conversation, terminal card): calls made, calls ever shown, delay to first show, and what stays after the call ends.
- Compare three designs on the same runs: today's; filling gaps from the published recent calls; and the last calls in the bridge's list instead of the first 30. Count heartbeat writes, requests, bytes and CPU for each. No faster polling.
- What Pi itself shows needs a real Pi. Use one disposable Pi session as `docs/DEVELOPMENT.md` describes only if it needs no billed model call; otherwise say that this baseline is not verified.

## Implementation Phases

### Phase 1: Measure

- [ ] Build the harness under `agent-work/tickets/web-polish-011/`
- [ ] Prove it: a run of slow calls shows every call on every surface
- [ ] Measure all runs on today's code

### Phase 2: Compare

- [ ] Prototype the two alternatives in a temporary copy and measure the same runs
- [ ] Write `findings.md`: one table, the recommendation, its cost, risk and the files it would change
  Say what the reader sees differently on each surface. Name what stays unsolved, including live thoughts and what sending them would mean for the rule that tool output and prose never enter heartbeats.

## Acceptance Criteria

- [ ] Every number comes from the real extension, controller and projections. (Phase 1)
- [ ] Today's design and both alternatives are measured on the same runs. (Phase 2)
- [ ] One recommendation covers the web and the terminal. (Phase 2)

## Discovered Work
