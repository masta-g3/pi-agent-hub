**Feature:** web-parity-007 → Test and judge
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-007`)
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Test and judge

Prove the epic on real sessions and with fresh eyes: testers do the same stories in the dashboard and the web app; blind judges compare screenshots from before and after the epic, and the web against the dashboard. Fix what is clearly wrong; list the rest.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).

Recipe for the disposable Hub: `docs/DEVELOPMENT.md` "User-story testing against a disposable Hub" (short `/tmp` root, own Pi profile with linked sign-in files, own tmux server through `TMUX_TMPDIR`, `env -i`, teardown checks). The maintainer approved linking the sign-in files.

## Roles

- **Orchestrator (parent session):** builds the test Hubs from the integration branch, prepares fixtures, launches testers and judges, and writes `agent-work/tickets/web-parity-007/findings.md`. It does this before sending this ticket's `execute`.
- **Testers:** `delegate` subagents on `openai-codex/gpt-6.1-sol`, one per viewport (phone 393 touch, tablet 810 touch, desktop 1440 mouse and keyboard). Each tester gets its **own disposable Hub**: its own root, Pi profile, tmux server, port (4791, 4792, 4793), sessions and dashboard instance (150×44), so one tester's delete, filter or next-request never changes another's fleet. Each Hub holds two identical sets of fixture sessions, in groups `dash` and `web`: the tester does a story on the `dash` set in the dashboard and on the `web` set in the web app, so answering, restarting or deleting in the first never changes what the second starts from. They read the user manual, never the source.
- **Judges:** fresh subagents with no context about the project's history: one on `openai-codex/gpt-6.2-sol`, one on `claude-code/claude-opus-5-5`. They see only images and a short rubric.
- **This ticket's runner:** fixes the findings marked Fix, each with a check that fails without the fix. `findings.md` is a required input: the runner does not start without it and does not invent findings.

## Side-by-side stories

Each in the dashboard, then in the web app; one tester per viewport.

1. Answer a one-question request and a two-question request with the keyboard (desktop) or by touch; add a note to one answer.
2. Reply; reply while the agent works with Steer and with Queue; stop the turn in both front ends.
3. Run a skill through `/` completion; send the next workflow step from an empty reply box.
4. Read a session: goal, step, tasks, recent log, live details. Count how often model, context and step appear on the web screen.
5. Change model and effort on the web; say where you first looked for the control. Check the dashboard shows the new model.
6. Open a subagent from the list in both; read its answer.
7. Find things: palette, filters by status and group, next request, group by repo.
8. Manage: rename, move to a group and undo, restart with a new conversation, fork, fork and compact, archive as Done and restore, delete a session you created.
9. Board and usage in both (the board from tablet width; the phone tester confirms it is unavailable and says so).
10. Compact a session large enough, and one too small, in both.
11. Help: find every key (desktop) or control (touch) the app offers.
12. Resize or rotate during a conversation with a draft.

Per story the tester reports, for each front end: completed or not, steps, hesitation, differences, anything the web does worse or better. Then five web frictions and three web strengths.

## Blind A/B judging

- **Screens:** 12 matched states, each at the size where it matters: list (390, 1180), conversation at rest (390, 810), conversation with the agent working (390), empty reply box focused (390), summary open (390, 810, 1440), question card (390), model panel (810), subagent opened from the list or summary (390).
- **Before:** the build at `main` before this epic (commit `e6458e5`). **After:** the integration tip.
- **Rendering:** `scripts/web-check.mjs` imports `dist` and serves `web/` from its own checkout, so one script cannot render both. Export each build to its own temporary root (`git archive <commit>`, `npm ci --ignore-scripts`, `npm run build`) and start each build's own server over the same raw fixture fleet: one JSON file of sessions, heartbeat fields, conversation items and pending questions, with a fixed clock, viewport and colour scheme (light for half the pairs, dark for the other half). A small driver per build (kept in `agent-work/tickets/web-parity-007/`, not shipped) opens each state; where the two builds need different steps to reach the same state (for example the model panel), the driver names them per build. The fixture, not the driver, is what must be identical.
- **Blinding:** each pair is saved as `A.png` and `B.png` in its own folder; which is which is decided by a seeded shuffle and kept in a key file the judges never see. Images carry no version text, and the judge's working directory holds only the images and the rubric.
- **Rubric, per pair:** which is clearer at a glance; which is more minimal (fewer things that are not information or a needed control); which you would rather use daily; one sentence of why for each; "no difference" is allowed.
- **Sister test, in a second turn, only after the judge's A/B answers are saved** (seeing which image is paired with the dashboard would reveal which is After): each after-image beside a capture of the dashboard showing the same sessions (rendered to an image from `tmux capture-pane -e`): do these read as the same product (yes / partly / no), and name the one thing that most breaks the likeness.
- **Scoring:** a pair is a problem when either judge prefers Before on any of the three questions, or the judges disagree on "rather use daily". A sister answer of "no" from either judge, or "partly" from both, is a problem.

## Findings file

`agent-work/tickets/web-parity-007/findings.md`: one row per finding (tester friction, judge problem, or bug): id, source, story or pair, viewport, what happened, severity (bug / friction / question), decision (Fix / List / Not a problem) and reason.
- **Fix:** a bug, or a friction or judge problem with a small, reversible change inside the approved mockups.
- **List:** anything that changes the approved design, adds a function, or needs the maintainer's taste; these go to the final report and Discovered Work.
- A finding reported by two or more testers, or by both judges, is never "Not a problem".

## Context files

**Core:** whatever a fix touches under `web/`, `src/web/`, `src/tui/` (only for a dashboard finding from web-parity-006), `scripts/web-check.mjs`, tests.

**Reference:** `agent-work/tickets/web-parity-007/findings.md`, tester reports and judge reports beside it.

## Reuse

- The disposable-Hub recipe and the `press()` and round-trip rules in `docs/DEVELOPMENT.md`.
- `scripts/web-check.mjs` helpers and fixtures for regression checks; its fixture shapes as the model for the shared A/B fixture file.

## Implementation Phases

### Phase 1: Fix
- [ ] For each Fix finding: a failing check first, then the fix.
- [ ] Verify: `npm test`, then `npm run test:web` (never together), no skip warning.

### Phase 2: Confirm (parent)
- [ ] The orchestrator re-runs the affected stories on fresh test Hubs and re-judges the affected pairs with new shuffles and **fresh judges** (a judge who did the sister test has seen which images are After); findings still open after two rounds become List.

### Phase 3: Record
- [ ] `docs/DEVELOPMENT.md`: a short subsection on blind A/B screenshot judging (each build in its own root over one fixture file, seeded shuffle, key kept from judges, A/B answers saved before the sister test, the rubric), beside the user-story recipe.
- [ ] Keep `findings.md`, the reports, the fixture file, the key file, and at most 16 images that show a fixed or listed problem; delete the rest, including the per-build drivers unless one is worth keeping as a documented script.
- [ ] Verify: `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] Each of the 12 stories was run in both front ends at the sizes it applies to, on real sessions, and its result is in the findings file. (Findings file; reports.)
- [ ] Both judges compared all 12 before and after pairs blind, then did the sister test on the after images; their answers and the key are in the ticket folder. (Reports.)
- [ ] After fixes, every story completes in the web app wherever it completes in the dashboard, and no pair remains where a judge prefers Before, or each remaining one is a listed question with a reason. (Phase 2.)
- [ ] Every finding marked Fix has a check that fails without the fix. (Phase 1.)
- [ ] Stop turn and Compact in the dashboard, and rename, group, restart, fork, delete and undo on the web, were each confirmed on a real session with the receipt text recorded. (Stories 2, 8, 10.)
- [ ] The maintainer's own Hub, Pi profile and installation were not touched by testing: no leftover process, tmux session or link; no registry row naming a test root. (Teardown check.)
- [ ] `npm test` and `npm run test:web` pass with no skip warning.

## Reflection Candidates

- `docs/DEVELOPMENT.md`: the blind judging recipe.

## Discovered Work
