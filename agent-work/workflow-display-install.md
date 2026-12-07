# Install orch-view-001

Branch `orch-view-001` in two worktrees under `/Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/`:

- `hub/` commit 789de76: the dashboard change.
- `rules/` commit 49b1528: the producer change (ticket times, blockers, PR state).

Tarball: `/Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/pi-agent-hub-orch-view-001.tgz`.

## Install

1. Hub (dashboard):
   ```bash
   npm install -g /Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/pi-agent-hub-orch-view-001.tgz
   ```
   Then quit the dashboard with `q` and start `pi-hub` again. Managed Pi sessions keep running.
2. Rules (producer, optional but needed for times, stalls, titles and BLOCKED):
   ```bash
   cd /Users/manager/.local/share/agent-worktrees/orch-view-001-a9a080903ba9/rules && ./sync-prompts.sh
   ```
   Then `/reload` in each orchestrator session.

Without step 2 the dashboard still shows the badge, gauge, `×N` and the named ticket, built from today's nodes, but with no time in step.

## Roll back

```bash
npm install -g /Users/manager/Code/agents/pi-agent-hub   # main checkout, or the previous published version
cd /Users/manager/Code/agents/rules && ./sync-prompts.sh
```
