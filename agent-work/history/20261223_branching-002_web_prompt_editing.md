# branching-002 · Web prompt editing

[Conversation branching](../plans/branching-000.md) · [Historical fork engine](20261222_branching-001_historical_forks.md) · [Web guide](../../docs/WEB.md#fork-from-message)

## What shipped

- In a full parent conversation, choose a prompt with its pencil or **All actions → Fork from message…**. Both paths use the exact recorded entry, including on earlier pages. Complete text prompts up to 64 KiB qualify; folded files, images, commands, skills and shortened prompts do not. Requires Pi 1.11.0+ with the Hub extension.
- The reply box shows the replacement, history boundary and shared-file warning. Enter adds a line. **Send in new session** or Ctrl/⌘+Enter creates one independent fork with only the earlier history and literal edit. The original can keep working. No inherited tracking, compaction, file rewind or changes to ordinary Reply and whole Fork.
- Pause, answer or navigate away without replacing the ordinary draft. Tab storage keeps changed edits and unresolved attempts, not copies of untouched prompts. Resume checks the original selection with Pi; stale text remains copyable.
- The web lifecycle queue uses `createHistoricalFork()`. Only explicit acceptance clears the sent edit. A refusal keeps the reason; uncertain results offer inspection or **Check for my fork** without resending. The registry lookup verifies the exact source, prompt and attempt. A reservation is not publication, and a saved row is not proof of delivery. Guarded opening checks the source view and both destination IDs, including follow-up reads and Back from Board or Usage.

## Verification

All nine acceptance criteria passed. Typecheck, `git diff --check`, 2,329 Node tests in private tmux with Pi 1.11.0 (zero skipped) and 361 browser checks passed. After the Help update all 3 Help and 35 Fork from message checks passed. Inspected phone, simulated keyboard, tablet and desktop renders in light and dark; no physical iPhone test.

The [browser-to-Pi proof](../tickets/branching-002/web-fork.mjs) passed all six cases with a disposable Hub and local provider. It checked a tracked, busy original, exact history and one delivery, restart without tracking, recovery after a dropped response, original completion and refusal without Rules reset. Run from the built Hub checkout:

```sh
node agent-work/tickets/branching-002/web-fork.mjs <pi-package-root> <rules-checkout> <playwright-package>
```

## Reflection candidates

Updated web Help and the [web](../../docs/WEB.md), [structure](../../docs/STRUCTURE.md#historical-forks) and [development](../../docs/DEVELOPMENT.md) guides. Two separate follow-ups remain for the integration owner to log:

- **Theme timing.** `scripts/web-check.mjs`, “under a dark and a light Pi theme”, reads the Send key's colour before its transition finishes. Reproduced the transparent value on `e47f0ce` just after enabling Send. The development guide already says to wait.
- **Back and snapshot race.** Publish a fleet snapshot just as Back leaves Usage for a conversation. `renderDetail()` can run before `onRoute()` with neither `state.detail` nor `state.readFail` set and read `.text` on undefined. The guarded Back regression changes the server row without publishing to isolate the detail request.
