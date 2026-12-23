# branching-003 · Terminal prompt editing

[Conversation branching](../plans/branching-000.md) · [Historical fork engine](20261222_branching-001_historical_forks.md) · [User guide](../../docs/FEATURES.md#fork-from-message)

## What shipped

- **Fork from message…** is a keyless palette action on live, saved parents without a Hub-owned worktree, idle or busy, and wherever an edit is held. `f`, `F`, `c`, Reply and the web allowlist are unchanged.
- The picker lists exact editable prompts, oldest first with the newest selected. It searches, loads earlier pages and reads its own transcript.
- The editor keeps literal multiline text and states the omitted history and shared files. One edit per original stays in memory until the dashboard exits, also when the original stops. An edit that cannot be sent is read-only.
- Each deliberate send calls `createHistoricalFork()` once, outside the registry queue. Acceptance selects the exact fork without attaching, only from the open editor on the still-selected original. A refusal keeps the edit. Unsent or uncertain results offer the matching fork and never resend.
- The shared `insertText()` no longer crashes on a very large paste or moves the cursor twice for a typed emoji. This applies to every dashboard text input.

## Decisions

- Enter sends and Ctrl+J adds a line, as in the terminal's Reply. A held edit reopens directly; another prompt needs Ctrl+X first.
- Hub state does not show the conversation branch, so a branch change appears only when the engine refuses the send.
- Short windows use “Later omitted; files shared.” and keep only the main keys. Below ten rows the dialog asks to resize.
- A failed or uncertain result that arrives after the editor closed stays on the message line.
- A closed original that is still live keeps the action, as `f` does.
- Not taken from review: refusing the selection when a refresh folds the original's section, and the cursor position after joining two halves of a flag.

## Verification

All eight acceptance criteria passed. After merging branching-002, typecheck, `git diff --check` and 2,365 Node tests passed in private tmux with Pi 1.11.0 (zero skipped). Automated renders cover 30 to 140 columns, short heights, `NO_COLOR` and ASCII.

The [terminal-to-Pi proof](../tickets/branching-003/terminal-fork.mjs) passed all four checks with real keys, a disposable Hub and a local provider: a tracked, busy original; an edit resumed after closing; one unlinked fork with the exact history and one delivery; and the original finishing its own work. Run from the built Hub checkout:

```sh
node agent-work/tickets/branching-003/terminal-fork.mjs <pi-package-root> <rules-checkout>
```

## Reflection candidates

Updated the [structure](../../docs/STRUCTURE.md#historical-forks), [development](../../docs/DEVELOPMENT.md) and [features](../../docs/FEATURES.md#fork-from-message) guides. One follow-up remains for the integration owner to log:

- **Page wording in the dashboard.** `SESSION_CHANGED` in `src/app/session-lifecycle.ts` and the “Request changed” and “session lifecycle changed” errors in `src/app/controller.ts` say “reload the page”. The dashboard can show the same errors and has no page. This dialog hides the wording for its own action only.
