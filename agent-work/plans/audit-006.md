**Feature:** audit-006 → Pin return keys
**Session:** 01a24e2f-d6c7-7151-9e2a-5c2cc26a74fd (orchestrator)
**Worktree:** set by the orchestrator at launch (branch `audit-006`)
**Start branch:** `audit-integration`
**PR target:** `audit-integration` (the epic's draft PR targets `main`)

# Pin return keys

Epic doc: `agent-work/plans/audit-000.md` (decisions and test seams apply here). Evidence: `agent-work/quality-audit/lenses/tmux-panes.md` findings 1 and 5.

## Problem

1. With pins or follow view open, a full-screen open removes the sidebar key binding. After return, `reconcileBinding` skips its work because `bindingStateFingerprint` is unchanged: `src/app/run-tui.ts` never passes `sidebarBindingStateDir` or `switchBindingStateDir`, so both stat parts are always `-`. Alt+1–4, Alt+←/→ and the pin Ctrl+Q stay dead until all pins close. Tests pass both dirs, so they miss it.
2. Root key bindings are server-global with one `return-key/active.json`. The return script unbinds for every client as soon as one client returns, so a second client still inside a session loses Ctrl+Q, the `⌂ hub` tap, Alt+R and Alt+W.

## Approach

- `bindingStateFingerprint` falls back to the directories `src/core/tmux.ts` itself uses (`<state>/sidebar-return`, `<state>/return-key`) when the deps omit them. Add the lifecycle test with the dirs left undefined.
- The return keys act on the client that pressed them. Today `returnBindingScript()` switches an implicit client, and `switchClientWithReturn()` writes the latest handoff's session into Alt+R and Alt+W, so one client's key can act on another client's session. Pass the invoking client and its current session into the script at key dispatch (tmux expands `#{client_name}` and `#{session_name}` in the bound command) and switch that exact client.
- The return script tears down the binding only when no other full-screen client is in a `pi-agent-hub-*` managed session. Nested pin and follow attaches are also clients of managed sessions; they must not count, or cleanup would wait forever. Otherwise it leaves the binding and state file for the remaining client; the last client to return restores the previous bindings.
- While the full-screen binding stays active for another client, the dashboard's pin focus keys must still work: `reconcileSidebarReturnBinding()` suppresses them today whenever that binding is active. Ctrl+Q stays guarded for both contexts.
- A second handoff while a return binding is active keeps the first saved `previous.tmux`, so the user's own original binding is what gets restored.
- Preserve the passthrough and restore rules in `docs/STRUCTURE.md`: restore only after a successful return switch, owner pid checks, `doctor` stale detection.

Also in scope (same file, one line): `dashboardCommand` in `run-tui.ts` uses `cliTuiCommand(...)` as `docs/STRUCTURE.md` requires, instead of a bare `pi-agent-hub tui`.

Out of scope: `NO_COLOR` in tmux chrome.

## Context files

- **Core:** `src/app/side-pane-lifecycle.ts`, `src/app/run-tui.ts`, `src/core/tmux.ts` (`switchClientWithReturn`, return script, `restoreSwitchReturnBinding`).
- **Reference:** `test/side-pane-lifecycle.test.ts`, the tmux return tests, `docs/STRUCTURE.md` root-binding rules, `AGENTS.md` Tmux and Extension Behavior.

## Reuse

`reconcileSidebarReturnBinding`, the existing return script and its owner checks, the fake tmux exec used by the tests.

## Implementation Phases

### Phase 1: Pin keys
- [ ] Failing test: `createSidePaneLifecycle` without the two dirs, one pin, `handoff()`, then the return script's restore, then a presence tick → the sidebar bindings are installed again.
- [ ] Implement the default dirs. `npm test`.

### Phase 2: Shared return key
- [ ] Failing tests on the generated return script and state handling: two clients in two different managed sessions with a pin left open; Ctrl+Q, the status tap, Alt+R and Alt+W from each act on the pressing client and its own session; the first returns → binding and `active.json` remain and the dashboard's pin keys work; the last returns → binding removed and the original previous binding restored; a nested pin attach alone does not delay cleanup; a second handoff does not overwrite the saved previous binding.
- [ ] Implement. `npm test`.

### Phase 3: Real tmux check
- [ ] With a temp `TMUX_TMPDIR` and temp `PI_AGENT_HUB_DIR`, run the generated return script against a scratch tmux server with two attached clients (for example two `script`/`tmux -C` control clients) and record `tmux list-keys -T root` before and after each return in `agent-work/tickets/audit-006/validation.md`. If two real clients cannot be attached headlessly, say so and record the single-client run plus the script-level tests.
- [ ] `dashboardCommand` uses `cliTuiCommand`; test asserts the command.

## Acceptance Criteria

- [ ] With a pin or follow view open, opening a session full screen and returning leaves Alt+1–4, Alt+←/→ and the pin Ctrl+Q working. (Phase 1 test)
- [ ] With two clients in managed sessions, one client's return leaves the other's Ctrl+Q, status tap, Alt+R and Alt+W working, and each key acts on the client that pressed it. (Phase 2 tests, Phase 3)
- [ ] After the last client returns, the user's original root bindings are restored. (Phase 2 test)
- [ ] Keys still pass through unchanged outside managed sessions, and `pi-hub doctor` still reports stale return state. (existing tests stay green)

## Reflection Candidates

`docs/STRUCTURE.md` return-key rules (multi-client), `AGENTS.md` root binding line.
