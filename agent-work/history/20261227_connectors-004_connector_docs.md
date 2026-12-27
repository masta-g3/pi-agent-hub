# connectors-004: Connector docs

The docs say who owns what, which package fills which role in Hub, and what a replacement needs. Docs only; all five acceptance criteria are met.

## What changed

- **`CONTEXT.md`:** **Packages around Hub** holds the principle, the four roles, and who owns forking, compaction and task clearing.
- **README, Integrations:** a Role column and a **Use something else** list that links the formats.
- **`docs/CONFIG.md`:** **Your own integrations** lists the limits a replacement meets, and **Reset receipt** gives the entries that Fork and compact needs. A mode needs a workflow position; the old text said it did not.

## Decisions

- One home per fact: roles in `CONTEXT.md`, pairings in the README, formats in `docs/CONFIG.md`. No separate connectors page.
- The reset receipt is documented because a replacement workflow package needs it. The full Fork from message protocol is not: only Rules answers it today.
- Other workflow packages were read, not run with Hub, so the docs claim only what is needed.

## Checks

- Statements were checked against Hub, `pi-tmux-subagents`, Rules and pi-accounts code. The receipt, mode rule and run ticket IDs were also run on the build.
- docs-critic, two passes: three gaps in the replacement limits fixed, then none left.
- `npm run package:check` passes; all 88 relative links and anchors work; the README table was read at 390 and 900 points.

## Discovered work

- Fork from message cannot work with another workflow package that publishes worktree data: `verifyDetachedReset()` in `src/extension/fork-compact.ts` accepts only the producer name `rules`. No ticket: it matters only once such a package exists, and the docs state the limit.
