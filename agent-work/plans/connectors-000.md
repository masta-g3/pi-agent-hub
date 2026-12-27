# Connectors epic

**Goal:** Hub's integrations are safer, work without Rules where they can, and are clearly documented.

**Principle:** Hub owns its actions and formats. Workflow and usage packages plug in by publishing to those formats. `pi-tmux-subagents` is the one paired companion: a separate package that may write Hub's session list, with format changes made in both together.

## Acceptance criteria

- Every ticket below meets its own approved criteria.
- One PR per repository (`pi-agent-hub`, `pi-tmux-subagents`) targets `main`; nothing is merged, installed or published by the run.

## Decisions (maintainer, 2026-12-26)

- Hub owns forking and compaction; the workflow package owns clearing its own ticket and workflow state.
- No plugin framework, package merging, new dependencies, pi-subagents support, Matt Pocock adapter, or ticket IDs like `#42` in multi-ticket runs.
- README keeps its Integrations table, with a Role column and a short "Use something else" list. No separate connectors page.
- While the maintainer is away: reversible choices that keep the criteria, and small related bug fixes listed in the PR. Anything that changes scope, adds a dependency or touches real sessions or data parks the ticket.
- A subagent that asks stays `running`; Hub shows its published question. If it reported `waiting`, its parent could drop from WORKING to RESTING.
- Tests never touch real Hub state, sessions or the live `dist` of the main checkouts.

## Tickets

- `connectors-001` Safer session list (tracked in `pi-tmux-subagents`): unknown list formats stay untouched, and writes match Hub's.
- `connectors-002` Fork without Rules: `F` works when Rules is absent and the history holds no ticket or workflow data.
- `connectors-003` Subagent questions: a waiting subagent question shows in the dashboard and the web app. Both repositories.
- `connectors-004` Connector docs: principle, roles and replacements. Blocked by 001 to 003.
