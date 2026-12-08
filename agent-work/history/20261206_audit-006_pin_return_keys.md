**Feature:** audit-006 → Pin return keys
**Branch:** `audit-006` → `audit-integration` (epic `audit-000`)
**Evidence:** `agent-work/quality-audit/lenses/tmux-panes.md` findings 1 and 5; `agent-work/tickets/audit-006/validation.md`

# Pin return keys

## Problem

1. With pins or follow view open, a full-screen open and return left Alt+1–4, Alt+←/→ and the pin Ctrl+Q dead. `run-tui.ts` never passed the binding state dirs, so `bindingStateFingerprint` never changed and `reconcileBinding` never ran again.
2. Root bindings are server-global with one `return-key/active.json`. The first client to return unbound the keys for every client. Alt+R and Alt+W also acted on the latest handoff's session, not on the pressing client's own session.

## What changed

- `side-pane-lifecycle.ts`: the fingerprint falls back to the dirs that `tmux.ts` itself uses (`<state>/sidebar-return`, `<state>/return-key`). `reconcileBinding` keeps the fingerprint its pass acted on. A return that lands during a pass then earns one more pass instead of being absorbed. The Phase 1 test found this race under load.
- `returnBindingScript` (`src/core/tmux.ts`) starts with `C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}`. tmux expands these for the client that pressed the key; every other literal `#` is doubled.
  - The script switches only that client, with `switch-client -c "$C"`.
  - The target is exact: `=pi-agent-hub`. A bare name prefix-matched `pi-agent-hub-*` once the dashboard was gone.
  - Alt+R and Alt+W name the pressing client's session (`$S`).
  - Alt+W passthrough goes to the pressing client's pane (`$P`).
- Last-return cleanup: the script unbinds and restores only when no other client remains in a `pi-agent-hub-*` session. Nested pin and follow attaches have pane ttys, so they do not count.
- `switchClientWithReturn` reuses active state that the same dashboard process owns. It keeps the first saved `*.previous.tmux` files, so the user's own bindings are what get restored, and it never rolls back a reused binding.
- While its own full-screen binding is active, the dashboard binds only the pin focus keys (`installSidebarReturnBinding({ includeReturnKey: false })`). The full-screen Ctrl+Q script sends a dashboard-session Ctrl+Q to the sidebar pane.
- `run-tui.ts`: `DASHBOARD_TUI_COMMAND = cliTuiCommand(...)` replaces the bare `pi-agent-hub tui` used to recreate the dashboard.
- `docs/STRUCTURE.md`: the return-binding rules describe per-client keys, last-return restore, the kept first save, and pin keys under a full-screen binding.

## Verification

- Tests:
  - A lifecycle test leaves the binding state dirs at their defaults. It runs under a temp `PI_AGENT_HUB_DIR` and fails without the fix.
  - Script-level tests run the generated scripts in `/bin/sh` against a stub `tmux`. They cover two clients, every return key, passthrough, a nested pin client, and the last-return restore.
  - A sidebar reconcile test checks the focus keys while another client is full screen.
  - A `DASHBOARD_TUI_COMMAND` test checks the dashboard restart command.
- Real tmux: an isolated server with two headless `script` clients and a nested pin. Results: per-client switching, Alt+R named B's session, the last return restored the user's bindings, and the pin did not delay cleanup.
- A client attached straight into a managed session (not through Hub) keeps the binding until the dashboard stops. `pi-hub doctor` reports it, and dashboard stop, the next start, or the next handoff clears it. The remaining cost is the existing passthrough gap `ctrl-q-dashboard-002`.

## Discovered work

- **Handoff vs last-return race** (deferred; the maintainer logs a ticket). A new full-screen open can decide to reuse `active.json` while another client's last-return script deletes the saved `*.previous.tmux` files. The next return then unbinds the user's root keys with nothing to restore. Fixing it needs one lock that both the shell script and Node take. Code: `switchClientWithReturn` and `returnBindingScript` in `src/core/tmux.ts`.
