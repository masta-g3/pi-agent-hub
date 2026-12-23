# Commercial gap review

**Feature:** web-polish-003 → Commercial gap review
**Session:** 01a29f9d-23a9-752c-9e10-eb25288429fc (parent orchestrator)
**Worktree:** the ticket's own Rules worktree, branch `web-polish-003`
**Start branch:** web-polish-integration
**PR target:** web-polish-integration

The redesign and the flow fixes are built. What still separates the web app from an app people pay for? The maintainer decides from this page what comes next. Proposals only: no product changes.

## Result

One page, `agent-work/decks/web-polish-gaps.html`, for a reader with ADHD who has two minutes:

1. The verdict in one sentence and the three proposals to build first.
2. Five to eight proposals in rank order. Each one: a plain title, what a user feels today, what changes, a picture of today beside a mock of the proposal on the real page, size (S, M, L), and what it costs or risks.
3. Approve, Hold or Skip per proposal with Copy choices, as in `web-polish-flows.html`.
4. What is already as good as a paid app, in three lines. What we looked at and left out, one line each.

## Decisions

- Rank by how often a user meets the gap and how much it hurts trust or speed, not by how easy it is.
- A proposal needs evidence: two testers or judges, a comparison with a named paid app, or a measured cost.
- Phone and desktop count equally. Say when a proposal also applies to the terminal dashboard.
- Respect what is fixed: the terminal font, theme sync, the calm look, Pi and tmux as the base. Hub stays small: no accounts, no cloud, no team features.
- Flaws that need a new visual decision belong here, even small ones: for example secondary actions that read as plain text.
- Do not propose what a ticket in `agent-work/features.yaml` already covers; name the ticket. Prompt editing and forks arrive with 015.

## Context files

**Core:** `agent-work/decks/web-polish-gaps.html` (new).
**Reference:** `agent-work/tickets/web-polish-000/validation.md`, `agent-work/tickets/web-polish-002/findings.md` and `reports/`, `agent-work/tickets/web-polish-001/findings.md` (public references for paid apps), `agent-work/decks/web-polish-flows.html`, `CONTEXT.md`.

## Reuse

The page structure, type and Copy choices of `web-polish-flows.html`; `study.mjs` and the simulator for real pictures.

## Implementation Phases

### Phase 1: Evidence
- [ ] Collect the remaining complaints from the reports, the judges and the known limits.
- [ ] Walk the main flows on the built page and compare each with a named paid app.
- [ ] Keep only gaps with evidence and rank them.

### Phase 2: Page
- [ ] Draw each proposal on the real page beside today's picture.
- [ ] Write the page and keep it short.
- [ ] Check it at phone and desktop size, offline, and test Copy choices.

## Acceptance Criteria

- [ ] The page ranks the largest remaining gaps, each with evidence, a picture of today and of the proposal, and a size.
- [ ] A reader can decide on every proposal from the page alone and copy the choices.
- [ ] No product code changed.

## Discovered Work
