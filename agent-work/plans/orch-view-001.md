# orch-view-001: Orchestrator run display

Design: `agent-work/decks/orchestration-display.html`. 

## Decisions

- Badge `⊛done/total` (accent) after the title marks an orchestrator in every state. It replaces the muted orchestration glyph and, on title rows, `↳N`.
- Row line 2 (RUN): a gauge plus one exception: parked > runner failed > over its step limit > slowest active > merged.
- Gauge: squares, one cell per ticket in a fixed order: committed (text), active by step (accent), over limit (warning `▲`), failed (error `×`), queued (dim `□`).
- `×N` on the owner row counts errored descendant subagents. It is a count only and never promotes the owner.
- Age on an orchestrator row is the time since the last ticket move, not stateSince.
- Stall limits per step short, overridable in `config.json` `dashboard.stallMinutes`. Defaults: PL 30, EX 45, RV 45, RF 30, CM 15 (raised after one observed hour: review took 19–48m, reflect 3–28m).
- Card: a RUN line (gauge, count, PR), STEPS counts, DOING, BLOCKED, then a TICKETS table (step, time in step, runner DOING), with committed and queued tickets folded. NOW, SUB, TIX and the run stepper are dropped for orchestrators.
- Producer (Rules `set_orchestration`): the extension stamps `since` whenever a ticket's state or step changes. Adds optional `blocker` (≤60 chars) per ticket and optional `prState` (`open` | `checks-failed` | `merged`).
- Hub overlays a runner child's live step (and its since) when it is fresher than the producer's.
- Web parity is out of scope for this ticket.

## Checklist

- [x] Rules: stamp `since`, accept `blocker` and `prState`, tests, README
- [x] Hub types and heartbeat parse: ticket details and PR
- [x] Hub render model: run view (cells, worst, failed children, last progress), stall config
- [x] Hub layout: title badge, RUN gauge line, one-line tail, card table, board recap, runner micro rows
- [x] Tests, typecheck, full test suite, package check
- [x] Docs: STRUCTURE.md, AGENTS.md marker wording, CONFIG.md stallMinutes
- [x] Render the live fleet through the branch build at several widths and compare against the deck

## Validation

- Hub: `npm test` 2045 pass; `npm run package:check` passes. Rules: workflow runtime node tests 54 pass; `pytest tests/test_workflow_runtime.py` passes.
- The live fleet was rendered through the branch build at 50, 80, 100, 131 and 140 columns (fleet, docked, board, expanded runners). Today's heartbeats come from the installed Rules extension, so they carry no ticket times; the branch falls back to nodes and ids as designed. Times, stalls, titles and BLOCKED appear once orchestrators run the new Rules extension.
- Code critic: 7 findings, all fixed: a false "merged" label, stale runner overlay, compressed gauge bounds and its queued look, stalled-first ranking, age reset on open, long-id exception, and board `↳N`/`×N` markers.
- AGENTS.md has no orchestration-marker rule; nothing to change there.
