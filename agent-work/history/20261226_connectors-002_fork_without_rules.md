# connectors-002: Fork without Rules

`F` (Fork and compact) works for people who do not use Rules, as long as the conversation holds no ticket or workflow data. Everyone else keeps the strict check, its 5-second wait and its error text. All six acceptance criteria are met.

## What changed

- **Readiness:** `forkCompactReady()` in `src/extension/fork-compact.ts` serves the startup gate and the check after compaction. It passes on the Rules reset receipt, or when no workflow package is loaded and the whole session file, other branches included, holds no tracking entry.
- **Tracking entries:** the current Rules entries, those older versions wrote (`workflow-runtime-metadata-failure`, `workflow-indicator`, `long-execute`) and `workflow-runtime-event` messages. Cleared or malformed ones count.
- **Loaded package:** the `pi-agent-hub.workflow-reset.v1` marker, or an extension command `wf-clear` or `wf-ticket` for Rules older than the marker. Unreadable commands count as loaded.
- **Runs:** a multi-ticket run that appears during compaction fails the fork at completion, although it links no ticket. The startup receipt check is unchanged.
- **Error reason:** a failed fork keeps its reason on every `error` heartbeat. It used to be lost at the next refresh. A failed fork is the only source of `error` in this extension, so other lifecycle states did not change.

## Decisions

- Skipping the check whenever no ticket is visible was rejected: Hub could compact before Rules cleared its state. Every uncertain case stays strict.
- The decision is made in the deferred check, never at registration, so load order cannot matter.
- Rules, normal `f` and Fork from message did not change.

## Checks

- `npm test` 2775 pass; `npm run package:check` passes. `npm run test:web` passed before the review fixes, which touched only the extension and its tests.
- Real Pi 1.12.0 in a disposable Hub, before the error-reason fix: no Rules and current Rules compact; Rules `575684c^`, and tracked history with Rules removed, keep the wait and the error. The original session's bytes and row were the same after each run.
- Main tests: `test/fork-compact-startup.test.ts`. Two timing races there, older than this ticket, are fixed.
