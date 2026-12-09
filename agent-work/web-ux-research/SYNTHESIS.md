# Web UI/UX research: synthesis

Five read-only research passes on the web app, 2026-12-07. Reports: `01-references.md`, `02-visual-language.md`, `03-session-screen.md`, `04-fleet-navigation.md`, `05-phone-feel.md`. Screenshots: `shots/`.

## Where the app stands

The data, the state model and the parts are sound. The gap to Claude Code, Claude desktop and the Codex app is **restraint and structure**, not capability. All five passes reached that verdict independently.

Limits of the evidence: the reference products were studied from their docs and changelogs, so their behaviour is sourced but their exact look (type, colour, motion) is not. The fleet pass had no web search. Nothing was tested on a real phone.

## What the passes agree on

| # | Theme | Raised by | Evidence |
|---|---|---|---|
| 1 | **Amber no longer ranks anything.** Six NEEDS YOU rows each carry a stripe, a glyph and a full amber line; a 21-hour-old "no action needed" handoff looks like a blocking question. | 01, 02, 04 | `shots/desk-list.png` |
| 2 | **Rows read as codes.** `RDY`, `PL✓`, `EX`, `⧉2`, model tag and age share the title line; titles truncate first. `✓` means both "ready request" and "step done"; `◐` both "waiting" and ACTIVE. | 01, 02, 04 | `shots/desk-list.png`, `shots/phone-list.png` |
| 3 | **Everything looks like a key.** About 17 raised controls on one desktop screen; no screen has one clear primary action. | 01, 02 | `shots/desk-chat.png`, `shots/desk-new.png` |
| 4 | **The answer card takes over the list.** 400–470 px tall; two sessions fit on a small phone; option labels are cut, so the user opens the session anyway. On desktop the right pane sits empty meanwhile. | 01, 02, 04, 05 | `shots/phone-list.png`, `shots/desk-light-list.png` |
| 5 | **A turn has no shape.** The transcript shows "8 notes ›" then a long answer. Tool calls, time worked and what changed are not in it. The request card repeats the final message. | 01, 03 | `shots/desk-mid.png`, `shots/session-*.png` |
| 6 | **Navigation is keyboard-first to a fault.** Board, Usage, filters and next/previous have no visible entry; the fleet meter has no labels; the empty pane says only "Choose a session". | 04 | `shots/fleet-*.png` |
| 7 | **Phone rough edges.** Next-request key out of thumb reach; Back leaves the session instead of closing a sheet; header plus dock take about 26% of the height; a failed read shows "Loading…" forever; text size setting ignored. | 03, 05 | `shots/phonefeel-*.png` |
| 8 | **Craft defects.** Mixed icon sources and weights; five near-identical dark greys; inline code as black bars; light mode below AA for success and warning on the band; Help labels break mid-word on touch. | 02, 05 | `02-visual-language.md` F6–F9 |

## What must survive

- The cross-agent inbox: requests first, tiers, the next-request key. No reference product has it.
- Structured handoffs: Recommends, Use as reply, Evidence.
- The readout strip (state, context, model) and cell meters. This is the app's signature.
- Workflow position: step nodes, board.
- The composer's Steer / Queue / Stop model, exact delivery receipts, drafts that survive.
- Chat prose type, motion restraint, 44 px targets, tokens in one `:root` block.
- Keyboard parity with the terminal.

## Decisions that shape the proposal

1. **Look**: refine the current look (A), a quieter instrument that keeps the readout and meters but drops keycaps and caps labels (B, the design pass's recommendation), or a departure to a Claude/Codex-style shell (C).
2. **Words**: may the web say `Ready`, `Asks`, `Blocked` and use one glyph per meaning, where the terminal keeps `RDY`, `ASK`, `BLK`? `docs/STRUCTURE.md` says the web shares the dashboard's words and glyphs.
3. **Answering from the list**: keep the full form in the list, a compact ask with an Answer key, or compact on desktop only.
4. **Tool activity in the transcript**: a folded per-turn line ("Worked 6m · 41 tools") needs tool names and one argument per call in the conversation read. Today those live only in the heartbeat and the card LOG.
5. **Changes/diff view**: the largest functional gap, but it is new capability and crosses "Hub does not read Git or conversations". Recommend leaving it out of this round.
6. Smaller: rank questions above handoffs in NEEDS YOU; advance to the next request after acting; cache the last snapshot on the phone for offline.

## Decisions (maintainer, 2026-12-07)

1. Look: **Quiet instrument** (direction B).
2. Words: **plain words on the web**; assess whether they are also strictly better for the terminal.
3. List answers: **compact ask + Answer**; the full form opens in the session, and the desktop right pane shows the first request.
4. In scope: turn summary line, act and advance (with questions ranked above handoffs), phone fixes.
5. Changed-files / diff view: a **follow-up** that also covers the terminal (ticket `changes-001`).

## Approved (maintainer, 2026-12-07)

The proposal `agent-work/decks/web-quiet-instrument.html` is approved, with its section 8 suggestions:

- Questions and blockers rank above handoffs on the terminal list too (one shared order).
- The desktop summary column opens from the readout below 1440; an optional rail stays on wider screens.
- Arriving at the next request after acting counts as opening it; the passive first-request preview does not.
- Configured shortcut chips move into the composer's quiet row.

Tickets: `web-quiet-001` Quiet surface, `002` Rows in words, `003` Compact requests, `004` Turn summary, `005` Phone flow, `006` Terminal glyph meanings. Follow-up: `changes-001`.
