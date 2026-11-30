**Feature:** web-parity-007 → Test and judge
**Branch:** `web-parity-007`, from `web-parity-integration` at `dbb216d`; merged by the orchestrator.
**Epic:** `agent-work/plans/web-parity-000.md`

# Test and judge

Proved the web-parity epic on real sessions and with fresh eyes, then fixed what was clearly wrong and listed the rest. Evidence lives in `agent-work/tickets/web-parity-007/` (`findings.md` rounds 1–3, tester reports, blind A/B answers, keys and scores, sister answers, `ab-driver.mjs` with the fixture, `ansi2png.mjs`, 14 images).

## How it was tested (orchestrator)

- Three testers, one per viewport (phone 393 touch, tablet 810 touch, desktop 1440), each on its own disposable Hub with two identical fixture sets (`dash`, `web`), ran 12 side-by-side stories in the dashboard and the web app. Every story completed in the web wherever it completed in the dashboard.
- Blind A/B: 12 before (`e6458e5`) / after pairs rendered by each build's own server over one fixture, seeded shuffle, two judges, then a sister test against dashboard captures. Round 2 re-judged five pairs with fresh judges; round 3 re-judged `subagent-390` with two unchanged controls.
- Receipts confirmed on real sessions and teardown checks for every round are recorded in `findings.md`.

## Fixed (each with a browser check in `scripts/web-check.mjs` that failed without it)

- F1: the summary's SUB › and Details keys show their whole label; their value sits on the key's line.
- F2: receipts name the action in the dashboard's words: Queued, Steer requested, Stop requested, Compact.
- F3: `z` and the palette's Undo keep the page's token for the server's ten minutes (`UNDO_TOKEN_MS` mirrors `UNDO_TTL_MS`); the receipt key still fades after 8 s; an off-screen undo names its session in the status line.
- F4 / R1: Help lists Stop turn, Compact, opening a subagent and the readout's model (keyless rows on desktop); touch Help lists the palette's session actions and Undo, with a true answer line.
- F5: the board applies the list's filters, shows them as removable chips on their own row, and counts thinned lanes as `shown/total`.
- F6 / R2: a session opened from the board (card, palette, Next request, New session) is named "Back to board", and that link stays beside the list.
- F7: New session prefills Group when exactly one group filter is applied.
- F8: a fork opens only while the reader is still on the source's conversation.
- F9 / R3: a subagent's band at 390 shows both names whole: the parent's crumb shrinks first, and below 760 the `?N ›` key is left out.

## Listed for the maintainer

L1–L21 in `findings.md`. Pairs where a judge still prefers Before are all listed questions: L1 (bare context percent), L2 and L21 (phone title bar controls), L9 (short model panel).

## Docs

`docs/DEVELOPMENT.md` gained "Blind A/B screenshot judging" and disposable-Hub notes (fixture subagents with `autoStopOnComplete: false`, no CLI flag probing, one check per fix in a confirm round). `docs/FEATURES.md` and `docs/STRUCTURE.md` describe the fixed behaviour.

## Discovered work (tickets logged by the orchestrator)

- L12: context percent is absent after a compaction until the next turn (producer side, both front ends).
- L13: Fork and compact reports a timeout while the fork goes on to compact.
- L14: the dashboard cannot show a subagent's answer.
- A lens list label longer than 6 characters is cut ("PHAS…") in the summary's label column; pre-existing.
- `pi-hub add` treats any first argument as the folder, so `add --help` creates a session in `--help`.

## Verification

`npm test` 2035 passed; `npm run test:web` 154 checks passed, no skip warning.
