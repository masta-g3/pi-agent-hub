**Feature:** web-quiet-006 → Terminal glyph meanings
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-006-29fe4103a21d/pi-agent-hub`, branch `web-quiet-006`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Terminal glyph meanings

Epic doc: `agent-work/plans/web-quiet-000.md` (its Decisions are binding; read them first). Mockups: `agent-work/decks/web-quiet-instrument.html`. Approved by the parent orchestrator for the maintainer, who is away.

## Outcome

Proposal section 6. In the terminal, a ready request and a completed step no longer share a mark.

```text
before   ✓ Orchestrator Count B…   ⎇ ⧉2  PL✓  2m        after   ⚑ Orchestrator Count B…   ⎇ ⧉2  PL✓  2m
           RDY    Hub and Rules are installed…                    RDY    Hub and Rules are installed…
```

`RDY`/`ASK`/`BLK` and the 7-cell label column stay; the maintainer asked only that plain words be assessed (see the assessment below).

## Acceptance Criteria

- [x] In unicode and ASCII modes a ready request's glyph differs from the completed-step mark and from every other state or request glyph; it is one cell wide. (Phase 1 test)
- [x] A ready request row, card and external attention message show the new glyph; completed steps still show `✓`. (Phase 1 test)
- [x] The plan records the plain-words assessment with measured widths.
- [x] `npm test` and `npm run test:web` pass.

## Execution Notes

- Glyphs: `unicode.requestReady` is `⚑` (U+2691), one cell by `displayWidth()` (pi-tui `visibleWidth`), the same character as the web's `KIND_GLYPHS.ready`. `ascii.requestReady` is `R`; no other ASCII key uses `R`. `nerd.requestReady` was already `\u{F4A4}`, distinct from `nerd.ready` (`\u{F42E}`) and from every other state and request icon (the existing Nerd test checks this), so `nerd` is unchanged.
- `attentionExternalMessage()` reads `unicode.request*` in every glyph mode. That message goes to tmux `display-message` and the OSC 9 desktop notification, which may not have a Nerd Font, and the ASCII set exists for the dashboard terminal only. This keeps the old behaviour (the literals were the Unicode characters) and removes the literal.
- No fixture changed: `test/fixtures/cockpit-frames.ts` shows no ready request (its `✓` marks are completed steps). Tests that showed a ready request: `row-hierarchy`, `framed-cards`, `cockpit`, `render-model`, `run-tui`. New test in `plain-terminal`.
- Docs: `docs/FEATURES.md` (attention glyph sentence), `docs/STRUCTURE.md` (one sentence in glyph ownership). `docs/CONFIG.md` Plain terminals, `README.md` and `AGENTS.md` do not name the ready glyph. Help (`sessions-view.ts`) reads the glyph from the table.
- Not changed by this ticket: the README screenshots still show `✓` on a ready request. They need a re-render later.

### Plain-words assessment (for the maintainer; not shipped)

Measured with a temporary script (removed) that rendered three NEEDS YOU rows, Unicode glyphs, at 50 and 80 columns. The label column was patched in the build output only.

Finding: the plan premise of a 6-cell column was wrong. The terminal label slot is `FIELD_LABEL_WIDTH = 7` cells plus 2 spaces (`src/tui/layout.ts`), not 6. `Blocked` is exactly 7 cells. So `Ready`/`Asks`/`Blocked` lose **0 prose cells per row** at both widths; the value column does not move. Nerd mode keeps the same 2-cell blank icon slot before the label, so it is also unchanged.

```text
50 cols before   ▌   RDY      Hub and Rules are installed and the …
                     ASK      Which README image set should ship w…
                     BLK      Integration branch has a merge confl…
50 cols after    ▌   Ready    Hub and Rules are installed and the …
                     Asks     Which README image set should ship w…
                     Blocked  Integration branch has a merge confl…
80 cols before   ▌   RDY      Hub and Rules are installed and the dashboard was restarted on the…
80 cols after    ▌   Ready    Hub and Rules are installed and the dashboard was restarted on the…
```

Cost if adopted later: the label column would hold words for requests and caps for other fields (`ERR`, `DOING`, `NOW`, `SUB`, step names), a mixed look; and many tests assert `RDY`/`ASK`/`BLK`. Gain: matches the web's words. The decision stays with the maintainer; this ticket keeps `RDY`/`ASK`/`BLK`.

## Reflection Outcomes

- `docs/STRUCTURE.md` glyph ownership sentence: resolved. It shipped as a ticket deliverable and was corrected in review: only the ready request has its own mark, and `?`/`!` stay shared with `question`/`blocked` on purpose.
- `README.md` images still show `✓` on a ready request: follow-up logged by the parent orchestrator.
- Plan premise "6-cell label column": no action. `docs/STRUCTURE.md` already says seven cells (`detailFieldLines()`); the error was in this plan, not durable guidance.
- Terminal plain words (`Ready`/`Asks`/`Blocked`) cost 0 prose cells: reported to the maintainer as their decision.
- Mechanical guard for request marks: no action. The new `plain-terminal` test already fails if `requestReady` matches a step or state mark again.
