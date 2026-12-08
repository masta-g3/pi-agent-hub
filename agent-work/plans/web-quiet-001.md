**Feature:** web-quiet-001 → Quiet surface
**Session:** 01a24ee6-f56b-75fa-83cc-45a23f391b40
**Worktree:** `/Users/manager/.local/share/agent-worktrees/web-quiet-001-4c9b15a50875/pi-agent-hub`, branch `web-quiet-001`
**Start branch:** `web-quiet-integration`
**PR target:** `web-quiet-integration` (the parent merges; no PR from this ticket)

# Quiet surface

Epic doc: `agent-work/plans/web-quiet-000.md` (read its Decisions → Look first). Mockups: `agent-work/decks/web-quiet-instrument.html` (sections 1–5; open it in a browser and compare). Evidence: `agent-work/web-ux-research/02-visual-language.md` (findings F1–F9).

Approved by the parent orchestrator for the maintainer, who is away (see the epic doc).

## Outcome

The web page changes look only. No behaviour, route, word of state (`RDY`, `ASK` stay until ticket 002), row structure or DOM order changes, except where a text glyph is replaced by an icon and a caps label becomes sentence case.

```text
before                                   after
[ Mark read ] [ refresh name ] [Send]    Mark read   refresh name   [Send]     flat, one filled
RECOMMENDS / EVIDENCE / WHERE / LOG      Recommends / Evidence / Where / Log   sentence case
NEEDS YOU 6 ─────                        Needs you 6 ─────
RDY  Hub and Rules… (all amber)          RDY  Hub and Rules… (label amber, text neutral)
`code` on black bars                     `code` on a soft tint
```

## Context files

Core:
- `web/app.css`: the `:root` token block (lines 1–40) and the rule groups named below.
- `web/app.js`: icon helpers near 1110–1135 (`sideIcon()`, `bellIcon()`), band buttons at ~1264, ~1887, ~3058 (`⌕`, `+` as text), `TIER_LABELS` (22), card field labels (~2496–2565), request block labels (~1448–1458), board lane heads, Help and New session dialogs.
- `scripts/web-check.mjs`: the contrast check (~2185), the 44px check, sideways-scroll check, and checks that assert caps labels.
- `docs/STRUCTURE.md` **Web page look** entry; `docs/WEB.md`.

Reference:
- `agent-work/web-ux-research/scout-list.md` (CSS groups: keycap skirt `app.css:63–90`, `:151–154`, `:545`; labels `:58–61`, `:302–307`; request colour selectors).
- `docs/DEVELOPMENT.md` (web check and screenshot commands).

## Reuse

- The single `:root` token block: change values there; add only `--edge` and `--code`. No new stylesheet, no framework, no dependency.
- The existing SVG helper pattern (`createElementNS`, `app.js:1114`) for every icon; extend it into one `icon(name)` table.
- `fitRows()`, `fitReadout()`, `meter()` stay untouched.
- The screenshot checks (`SHOTS=… node scripts/web-check.mjs screenshots`) for before/after evidence.

## Approach

1. **Tokens.** Set the epic doc's surface values for both schemes. Add `--edge` and `--code`. Collapse type tokens to 12/13/15/17/20 plus `--t-input` 16 and `--t-prose`; map removed tokens (`--t-label` 11 → 12) and delete unused ones. Keep `--key-skirt` for `kbd` only; delete `--key` if nothing else needs it, else keep it as the `kbd` face.
2. **Controls.** `.btn, .send, .chip, .opt, .option, .quota, .chip-face, .key-face`: remove the inset skirt and the `translateY` press; border `--edge`, transparent fill, hover and `:active` use a `--plate`/`--band` fill. `kbd` keeps its skirt. Filled accent only for: `.send` (Send, not Queue/Steer/Stop), the form's send key, Start session in New session. `.chip.primary` (`Next: /skill`) becomes an outlined accent-text key, since Send is the screen's filled button. Selected options (`aria-pressed`, checked radios) show an accent border, not a fill. Also: `.pill` (New messages) keeps its outer shadow and loses the skirt; `.btn.danger` (Delete) is error-outlined with error text, never filled.
   **One filled control, by precedence, without hiding or disabling any action:** an open dialog owns the filled button; else on a session screen the first actionable answer submit is filled and the composer's Send is then outlined; else Send is filled; the list's inline form submit is filled only on the standalone list (no session pane showing). Implement as a class the page sets, not by removing buttons. The Usage period keys' selected state uses `--plate` fill and `--text`, not accent fill.
3. **Quota chip.** `.quota` loses its skirt like every control and stays a flat bordered key; its wording and place do not change here (ticket 002 turns it into a reading).
4. **Labels.** `.label, .card-label, .ro-label, .row-label`, tier and lane heads: no `text-transform`, no tracking, weight 500 muted (tier/lane head word weight 600 `--text`). Change the label strings in `app.js` to sentence case where CSS did the capitals or the string was typed in capitals: tier headings (`Needs you`, `Health`, `New`, `Working` for active, `Quiet`, `Backlog`, `Archived`; use a heading-only label so the fleet meter's accessible names and behaviour stay as they are, since ticket 002 replaces the meter), card fields (`Now`, `Where`, `Log`, `Details`, `Goal`, `Doing`, `Done`, `Next`, `Sub`), `Recommends`, `Evidence`, `CTX` stays (a reading in the readout), Usage and board heads (board lane titles are uppercased in `src/web/inbox.ts:243`: make that one serializer line keep the producer's spelling, and render `Other active` from the existing lane key; lane identity, order, shorts and projection do not change). **Do not** change the list row status labels (`RDY`, `ASK`, `BLK`, `ERR`, `DOING`, `NOW`…) or the `--label-col` column: ticket 002 owns them. Their colour changes here (next point).
5. **Amber budget.** `.row-value.request` and any request prose become `--text`; the row label, the stripe and the glyph keep `--warning`. In the chat request block only the head and stripe are amber. Tier count keeps its tone.
6. **Selection.** The open row uses the `--plate` fill and its stripe; remove the second (accent inset outline) colour on a row that already has a request stripe.
7. **Code and paths.** Inline code, code blocks and path chips in agent Markdown and the request block use `--code`, not `--lcd`; so do `.preview` and `.attach-body`. `.pal-item[aria-selected="true"]` uses `--plate`. Only `.readout` uses `--lcd`: grep `var(--lcd)` and leave no other user.
8. **Icons.** One `icon(name)` helper returning an inline SVG (20px box, stroke 1.6, `currentColor`, `aria-hidden`), for: search, plus, bell, panel (list toggle), back, close, and the chevrons used as controls. Replace `⌕`, `+`, `‹`, `×`/close text in bands and dialogs. Buttons keep their `aria-label`s and 44px boxes.
9. **Dialogs.** New session: repo options are flat rows with a radio and an accent border when chosen; `Start session` is the filled button, `Close` is flat. Fix `.repos > .option` shrinking (paths cut by the next option). Help: the key/label rows must not break words mid-word on touch.
10. **Contrast.** Light `--success` and `--warning` pass 4.5:1 on `--band` and `--lcd`; `--edge` passes 3:1 on `--page`, `--band` and `--plate` in both schemes. Extend the existing contrast check with these pairs.
11. **Docs.** Rewrite the look sentences in `docs/STRUCTURE.md` **Web page look** that this ticket makes false ("Panel and readout", "Controls are keycaps…", the token names, label style, icon rule, contrast pairs) and the matching user-facing lines in `docs/WEB.md`. Change only what is now untrue.

Scope limits: no change to `src/` beyond the one lane-title line above, to list row anatomy or words, to the fleet meter, to navigation, to the form or request behaviour, or to the terminal.

## Implementation Phases

### Phase 1: Checks

- [ ] Replace the existing look check in place (`scripts/web-check.mjs:~2196–2206` asserts the old page colours and the Send skirt) and add failing checks: (a) representative controls and their faces (a `.btn`, `.send`, `.chip`, `.opt`, `.option`, `.quota`, `.chip-face`, `.pill`) have no bottom inset skirt (compare the computed `box-shadow` with the skirt's `inset 0 -2px 0` form, so a selected option's thin outline still passes), while a visible `kbd`/`.hint` on a fine pointer has it, on the list, a session screen, the palette and New session; (b) at most one visible control has the accent background, tested for: list alone (inline form submit only), idle session (Send), session with an actionable question form (the form's submit, Send outlined), split layout with an inline list form and a session open (one filled), New session after choosing a repo (Start session), Delete confirm (none filled; Delete is error-outlined); (c) contrast pairs: light and dark `--success`, `--warning` on `--band` and `--lcd` ≥ 4.5, `--edge` on `--page`, `--band`, `--plate` ≥ 3; (d) a request row's value text resolves to `--text` and its label to `--warning`; (e) inline code background is not the readout's; (f) band buttons Search and New session contain an `svg`; (g) Hub's own labels (`.label`, `.card-label`, `.ro-label`, `.row-label`, tier and lane heads) are not CSS-uppercased and tier headings read `Needs you`, `Working`, `Quiet`.
- [ ] Run them; confirm each fails for its reason.

### Phase 2: Surface

- [ ] Tokens (step 1), controls (2), quota (3), amber (5), selection (6), code (7), contrast (10). Make checks a–e pass.
- [ ] Labels (4) and icons (8), dialogs (9). Make f–g pass. Update existing checks that assert the old caps strings or text glyphs; keep each check's intent.
- [ ] `npm run test:web` passes whole (44px and sideways-scroll checks included). The suite has no forced-colors or reduced-motion check: verify both by hand in Playwright (`forcedColors: "active"`, `reducedMotion: "reduce"`) on the list and a session, and note the result in the plan.

### Phase 3: Look

- [ ] Render the screenshot checks in both schemes; view list, session, palette, usage, New session and Help at 390 and 1440, and the board at 760 and 1440 (a phone has no board); extend the existing screenshot cases for Help and New session instead of writing a capture script. Compare with the proposal page sections 1–5 and fix what reads heavier or louder than the mockups: stray borders, leftover accents, uneven icon weight, surfaces that do not separate.
- [ ] Save at most 8 images at 1x in `agent-work/tickets/web-quiet-001/shots/`.
- [ ] Docs (11). `npm test`, then `npm run test:web`.

## Acceptance Criteria

- [ ] No control on the list, session screen, palette, board, Usage, Help or New session has the raised skirt; `kbd` hints keep it. (check a)
- [ ] Each of those screens shows at most one accent-filled control, and New session's is Start session. (check b)
- [ ] Request rows show amber only on the stripe, glyph and label; request text is neutral. (check d)
- [ ] Labels and tier headings are sentence case; nothing on the list or a session screen is CSS-uppercased. (check g)
- [ ] Inline code and paths sit on a tint that is not the readout surface. (check e)
- [ ] Band and dialog icons are one SVG set. (check f, screenshots)
- [ ] The listed contrast pairs pass in both schemes. (check c)
- [ ] `npm test` and `npm run test:web` pass; no behaviour check was deleted.

## Discovered Work

## Reflection Candidates

- `docs/STRUCTURE.md` Web page look and `AGENTS.md` (the TUI Rules line pointing at it) if the look's name changes.
