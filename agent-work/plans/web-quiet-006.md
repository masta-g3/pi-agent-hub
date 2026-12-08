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

`RDY`/`ASK`/`BLK` and the 6-cell label column stay: the proposal's assessment found no clear gain from plain words in a one-font grid (`"Blocked"` needs 7 cells), and the maintainer asked only that it be assessed.

## Context files

Core:
- `src/tui/glyphs.ts`: `unicode.requestReady` (`✓`, same as `ready`), `ascii.requestReady` (`v`, same as `ready`, `expanded` and `down`), `nerd.requestReady` (`\u{F4A4}`, already distinct).
- Users: `src/tui/layout.ts:474`, `:2362`; `src/tui/sessions-view.ts:3039` (Help line); `src/app/run-tui.ts:71` (a literal `✓` in the external attention message).
- Tests and fixtures that contain the ready glyph next to a request: grep `test/` (`sessions-view`, `inbox-cards`, `fleet-cards`, `framed-cards`, `cockpit`, `dense-fleet`, `compact-fleet`, `row-hierarchy`, `fixtures/cockpit-frames.ts`, …) and tell request marks from step marks by context.
- Docs: `docs/FEATURES.md`, `docs/STRUCTURE.md`, `docs/CONFIG.md` (Plain terminals), `README.md`, `AGENTS.md`.

Reference: ticket 002 set the web's `KIND_GLYPHS.ready` to `⚑`; `agent-work/web-ux-research/04-fleet-navigation.md` finding 2.

## Reuse

- The glyph tables are the single owner: change `requestReady` there and remove the one literal in `run-tui.ts` by using the table.

## Approach

1. `unicode.requestReady` becomes `⚑` (U+2691, one cell wide; verify with the repo's `displayWidth`). `ascii.requestReady` becomes a mark no other ASCII key uses for a state or request (check the table; `R` unless taken). `nerd` stays.
2. `attentionExternalMessage()` in `src/app/run-tui.ts` reads the glyph from the table for all three kinds.
3. Update tests and fixtures where the changed glyph marks a ready request; leave every `✓` that marks a completed step, check or list item.
4. Docs: where a doc shows the ready request glyph, show the new one; one sentence in `docs/STRUCTURE.md` glyph ownership that request marks and step marks never share a character.
5. Assessment note for the maintainer in the plan's Execution Notes: render the roster at 50 and 80 columns with `Ready`/`Asks`/`Blocked` in place of `RDY`/`ASK`/`BLK` in a temporary test (not committed), record the prose cells lost per row and a three-row before/after sample. Do not ship the words.

Scope limits: no layout, width, colour, label or order change; no web change.

## Implementation Phases

### Phase 1: Glyph

- [ ] Failing test: in each glyph table `requestReady` differs from `ready`, and in `unicode` and `ascii` from every other state and request key; `displayWidth(unicode.requestReady) === 1`; a ready request row renders the new glyph while a completed step renders `✓`; `attentionExternalMessage()` uses the table.
- [ ] Implement 1–2; update fixtures and tests (3). `npm test`.

### Phase 2: Notes

- [ ] Docs (4). Assessment note (5), temporary test removed.
- [ ] `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] In unicode and ASCII modes a ready request's glyph differs from the completed-step mark and from every other state or request glyph; it is one cell wide. (Phase 1 test)
- [ ] A ready request row, card and external attention message show the new glyph; completed steps still show `✓`. (Phase 1 test)
- [ ] The plan records the plain-words assessment with measured widths.
- [ ] `npm test` and `npm run test:web` pass.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` glyph ownership sentence; `README.md` images are not re-rendered by this ticket (note it for the maintainer).
