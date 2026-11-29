**Feature:** web-parity-006 → Dashboard turn controls
**Session:** 01a22186-9ba2-755e-a20a-323670012b7e (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `web-parity-006`); runs after `web-parity-004`, which settles how the web reads the command catalog
**Start branch:** `web-parity-integration`
**PR target:** `web-parity-integration` (the epic's draft PR targets `main`)

# Dashboard turn controls

Give the terminal dashboard three things the web app already has: stop the running turn, context use on the selected card, and Compact as a named action. This is the only ticket in the epic that changes the dashboard. Mockup section 9.

Epic doc: `agent-work/plans/web-parity-000.md`. Mockups (approved): `agent-work/decks/web-parity-mockups.html`. Design spec: `agent-work/tickets/web-parity/design-spec.md`. Parity map: `agent-work/tickets/web-parity/parity-map.md`. Web design rules: `docs/STRUCTURE.md` "Web page look". Check rules: `docs/DEVELOPMENT.md` "Phone inbox checks" (real `press()` for dock buttons; bridge fields through `requestSessionInteraction`).
Dashboard rules: `AGENTS.md` "Dashboard Behavior" and "TUI Rules" (catalog-owned keys and palette entries; one availability guard for every invocation path; do not repurpose established keys; rendering pure and width-safe).

## Context files

**Core:** `src/tui/dashboard-commands.ts` (`actionSpecs`, `DashboardCommandCapabilities`, availability, help sections), `src/tui/sessions-view.ts` (command dispatch, `writeInteraction`), `src/tui/dialog.ts` (`NavigationActions`), `src/app/run-tui.ts` (wiring), `src/tui/layout.ts` (the selected card's identity/model line near line 2033 and the roster model tag), `src/tui/model-badge.ts`, tests under `test/` for commands, view and layout, `docs/FEATURES.md`, `AGENTS.md`.

**Reference:** `src/app/session-interaction.ts` `stopSessionRun` and `sendSessionMessage`; the bridge's `stop` request and its `/compact` handling in `src/extension/session-interaction.ts` (refusals within 2 s come back as errors); `RuntimeSession.contextUsage` in `src/core/types.ts`; how the Reply action is guarded (`sendAvailability`, `liveMainCapability`).

## Reuse

- The bridge requests that exist: `stop`, and `send-message` with `/compact`. No new request kind.
- `writeInteraction` for the receipt (Submitting, Accepted, Rejected, Delivery unknown) and the exact target.
- The catalog: one `ActionSpec` per action gives the palette entry, Help row, card action and key at once.

## Behaviour

### Stop turn
- New catalog action `stop-turn`, label "Stop turn", hint "interrupt the agent's turn; Pi stays open". Available for a live parent whose bound interaction state says it is working (`messageDelivery === "busy"`; the view already holds the selected session's exact-bound state, `src/tui/sessions-view.ts` about 1179); otherwise disabled with "Pi is not working". Never for subagents.
- No direct key. `!` is free among built-ins, but adding it to `RESERVED_DASHBOARD_KEYS` would make an existing configuration that uses `!` for a shortcut fail at startup (`validateDashboardShortcut` throws, and `run-tui.ts`, `run-web.ts` and the CLI load it at start), and leaving it unreserved would let a shortcut shadow it. Stop turn is reached from the palette, from Help, and from the selected card's actions for a working session: add it to that case's list in `selectWorkspaceCommands` (the explicit allowlist about line 245 to 275), after Reply. (The approved mockup showed `!`; the maintainer was told of this change at approval.)
- It calls `stopSessionRun` through `writeInteraction`; the receipt reads "Stop requested". It never stops Pi or tmux and needs no confirmation (the web's Stop has none).
- New capability `stopTurn` in `DashboardCommandCapabilities`, true when the action is wired.

### Compact
- New catalog action `compact`, label "Compact", hint "summarize the conversation to free context". Available for a live parent while idle; while busy disabled with "Pi is busy". Palette and Help only, no direct key (`c`, `C` are taken) and not in the card's short action list. `dashboardHelpSections` formats `spec.keys[0]!` for every action: make it handle an action without a key (an empty key column), with a test.
- It sends `/compact` through the existing reply path (`sendMessage(target, "/compact", "send")`) with `writeInteraction`; a refusal from Pi shows as Rejected with Pi's reason.

### Context use on the card
- The selected card's metadata line (`repo model · effort · provider`, built by `inboxMetadataLine` in `src/tui/layout.ts` about 1915 to 1941, not the roster's model tag near 2033) gains "· ctx N%" when the session reports `contextUsage`. `toRenderSession` (`src/tui/render-model.ts` about 1109 to 1153) does not carry `contextUsage` today: add it there; at or over 80 percent it uses the warning role. It is the lowest-priority part of that line: it drops first when the line does not fit. Absent when unknown (stopped session, just after a compaction).
- Roster rows are unchanged. Nothing is persisted.

## Implementation Phases

### Phase 1: Stop turn and Compact
- [ ] Catalog tests first: both actions exist with their labels and hints; Help renders an action that has no key; the working session's card actions include Stop turn; `stop-turn` is enabled only for a busy live parent and `compact` only for an idle one, with the stated reasons otherwise; neither for a subagent; no key resolves to either and a configuration with a `!` shortcut still loads; the Help sections list both; every established key still resolves to its old command.
- [ ] View tests first: invoking each calls the right action once with the exact target and shows its receipt; a rejected compact shows Pi's reason; invoking while disabled shows the reason and writes nothing.
- [ ] Implement: specs, capability, `NavigationActions.stopTurn`, wiring in `run-tui.ts`, dispatch in `sessions-view.ts`.
- [ ] Verify: `npm test`.

### Phase 2: Context on the card
- [ ] Layout tests first: the card's model line shows "ctx 43%" with usage, the warning role at 80 percent, nothing without usage; at a narrow card the ctx part drops before repo, model or effort; the line stays width-safe (existing width assertions).
- [ ] Implement in the function that builds that line; one helper for the percent shared with nothing else unless the web's server side already has it (`src/web/inbox.ts` computes `contextUse.percent`: share that one function).
- [ ] Docs: `docs/FEATURES.md` (keys table, card fields, palette actions), `AGENTS.md` "Dashboard Behavior" only if a rule needs the new actions named.
- [ ] Verify: `npm test`, then `npm run test:web` (the shared percent helper), no skip warning.

## Acceptance Criteria

- [ ] In the dashboard, a working session's turn can be stopped from the palette and from the card's actions, without opening Pi; Pi stays open. (Phase 1 tests; confirmed on a real session in web-parity-007.)
- [ ] Compact is a named dashboard action for an idle session and reports Pi's refusal. (Phase 1 tests.)
- [ ] The selected card shows context use when known, in the warning role from 80 percent. (Phase 2 tests.)
- [ ] No established key changes meaning, and all invocation paths use one availability guard. (Phase 1 tests.)
- [ ] The new catalog actions do not appear in the web palette on their own: the web's allowlist decides (a server test asserts `stop-turn` is absent from `GET /api/commands`, where the web already has Stop and Compact). No other web change except the shared percent helper. `npm test` and `npm run test:web` pass.

## Reflection Candidates

- `AGENTS.md` "Dashboard Behavior": Stop turn and Compact as catalog actions without direct keys.

## Discovered Work
