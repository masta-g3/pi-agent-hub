# 02 — Visual language

## 1. Verdict

The look has a real idea: one recessed readout, meters drawn as cells, and an amber "needs you" stripe. Hub needs that idea, and it is stronger than most dashboards. But the idea is used everywhere. Too many controls have a raised edge, too much text is amber, and too many labels are tiny capitals. So no single item leads. Next to Claude desktop, Claude Code and Codex, the gap is restraint, not quality of parts. Those apps use one filled control per view, neutral body text, and colour only as small marks. Hub uses at least 17 keycap-styled controls and three competing colours on one desktop screen. Usage, the palette and the chat prose already meet the bar. The list, the dock and the band do not.

## 2. Findings (ranked by effect on the user)

**F1. Amber is on everything, so it no longer ranks anything.**
- Where: `desk-list.png` and `phone-list.png`. `.plate` (stripe), `.glyph.request`, `.row-value.request` (the whole status line), `.fleet-group.needs-you`, `.tier-count.request`, `.dot-btn[aria-current]`, `.next-request`, and `.block` (the chat stripe).
- In the NEEDS YOU list, 6 rows each carry a stripe, a glyph and a full line of amber text. With the 6 fleet-meter dots, that is about 24 amber marks on one screen.
- The real decision (the "?" question row) gets the same tone as five "Ready" handoffs. A finished handoff also shows a ✓ in amber, so "done" and "needs a decision" look alike.
- Reading many lines of amber prose (`.row-value.request`) is tiring.
- What the references do (from familiarity, not checked this round): Claude and Codex keep message text neutral and put colour only on a small badge or dot.

**F2. Too many controls look like physical keys, so nothing reads as the main action.**
- Where: `.btn, .send, .chip, .opt, .option, .quota` all get `box-shadow: inset 0 -2px 0 var(--key-skirt)` (app.css lines 59–62). `.key-face`, `kbd` and `.chip-face` repeat it.
- Count in `desk-chat.png`: quota "91%", 3 answer options, Compact, Archive…, All actions, the ⌘K hint, Use as reply, Mark read, refresh name, Send, 4 footer keys and "?5". That is about 17 raised objects.
- In the New session dialog (`desk-new.png`), each of the 7 repo rows is a raised key. "Close" and "Start session" look the same, so the dialog has no primary action.
- In the band, the quota keycap is the heaviest element. That suggests quota is the most important reading, which it is not.
- What the references do: flat or ghost buttons, one filled primary, and keycap styling only on shortcut hints.

**F3. Titles lose space to metadata, and the label column takes width.**
- Where: `desk-list.png`. "Orchestrator Count B…" is cut after 18 characters while "⎇ ⧉2 pi-agent-hub 2m" keeps its full width. On phone: "Orchestrator Cou…".
- `.row-label` reserves `--label-col: 8ch` (about 70px of a 420px sidebar) for "RDY", an abbreviation the user must decode.
- Rows truncate everything: titles, status lines and option labels ("Stop, keep the measure…", "Build for Shopify, VTEX and Magento …").
- What the references do: the title wins the line, and metadata gives way first or moves to a second muted line.

**F4. The question opened inside the list takes over the list.**
- Where: `desk-list.png` and `phone-list.png`. The open stepper takes about 620 of 1250 px on desktop and about 900 px on phone.
- "Type an answer" (16px placeholder) and "Add a note" (accent, 600 weight) show at title size. "See previews in chat ›" is a third accent link.
- The dots (●○○) are spaced 60px apart across the row, so they read as decoration, not position.
- The other five requests fall below the fold.

**F5. Seven type sizes, four weights, extra sizes outside the scale, and tiny-capital labels everywhere.**
- The scale is 11/12/13/15/16/17/20 (`:root`). On top of it: `.icon-btn.find` 26px bold, `.back` 32px weight 300, `.conn-dot` 10px. Weights 400, 500, 600 and 700 all appear.
- 11px bold uppercase labels in `desk-chat.png`: NEEDS YOU, RDY ×5, CTX, WHERE, LOG, DETAILS, RECOMMENDS, EVIDENCE. That is 12 on one screen.
- "LOG ▸" and "DETAILS ▸" use the label style in accent colour, so a control looks like a field label.
- The skill's defaults list names this exact pattern: "tracked-out all-caps eyebrow" and "monospace for small data labels".
- A 12px mono tag such as "fable5.2" sits on the same line as 13px sans group names and 12px sans ages. That puts two families and three sizes on one line (`.head > .tag`).

**F6. Glyphs used as icons do not match in size or weight.**
- Where: the band in `desk-list.png`. "⌕" is a text character pushed to 26px bold. "+" is a text character. The bell and side-panel icons are SVG (`app.js:1264–1267`).
- They render at visibly different weights and optical sizes. ⌕ looks small and heavy, and the bell looks large and thin.
- Row markers ⎇ ⧉ ⊛ come from system fallback fonts, at uneven weights.
- The fleet meter "●●●●●● ◐ · ·" has no labels. The quiet group's "· ·" looks like stray noise.
- What the references do: one stroke-icon set at one size and stroke width.

**F7. Dark mode has five surface greys that are too close to read as layers.**
- Values: band #28292d, readout #151619, page #1f2023, plate #2b2c31, key #34353b. Luminance runs only from 0.008 to 0.036.
- The readout in dark mode is just a near-black strip, not a lit display. The greenish light-mode #d8dcd4 reads as an LCD; dark mode loses the idea.
- Inline code and paths use `--lcd`, so in dark mode they are black blocks. `phone-chat.png` shows one path as 4 stacked black bars.
- Rule and key edges are low contrast. `--rule` #3c3d43 on page is about 1.5:1. A key on page is about 1.3:1, and a key on a plate about 1.1:1. Option buttons on a plated row are visible mostly through the dark skirt.
- WCAG 1.4.11 asks 3:1 for a component's boundary when the boundary is what shows it is a control.

**F8. The selected row uses two colours, and the summary column has uneven gaps.**
- Selected and plated row (`desk-chat.png`): amber stripe plus a teal 1px inset outline (`body.split #side .plate:has(...)`).
- Summary column: about 70px gaps between WHERE, LOG and DETAILS, then a cramped row Compact | Archive… | All actions ⌘K.
- The Ready block in chat repeats the row's summary text under a second amber stripe.

**F9. Light mode looks muddy.**
- Where: `phone-light-list.png` and `desk-light-chat.png`. Warning #875600 reads as mustard-brown across whole lines. With the teal #225e66 and the grey-green readout, light mode looks dated, not like aluminium.
- Contrast is fine: muted is about 5.7:1 on page, warning about 5.8:1 on plate, accent about 6.0:1.

**Contrast that passes:** in dark mode, text is about 12.8:1, muted about 6.3:1 (5.4:1 on plate), warning about 8.6:1, accent about 7.1:1, and Send text about 7.2:1. Focus rings exist (`:focus-visible`, 2px accent).

## 3. Keep

- **The single readout strip** (state, context meter, model) is Hub's signature. It is the one place to spend boldness, if nothing else competes with it.
- **Meters drawn as cells, with the number beside them.** Usage (`desk-usage.png`) is the best screen: tabular numbers, no borders around data, bars drawn in text colour.
- **Chat prose.** 16px at 1.5 line height, a 68ch measure, the agent writing full width, and the user in a right-aligned wash bubble. This matches the reference apps.
- **Motion is already restrained.** A 1px press, a 240ms sheet, a pulse only on live work, and full `prefers-reduced-motion` and `forced-colors` handling.
- **The colour roles themselves:** warning means a request, error a fault, accent a control, success live work. They are encoded once in tokens. Only the amount of colour is the problem.
- **The palette** (`desk-palette.png`): reasons shown in place of missing keys, and Delete set apart in the error tone. Both are good.
- Every colour, size and duration comes from `:root`, so any direction below is mostly a token and rule change.

## 4. Opportunities: three directions

**A. Refine Panel and readout. Size S–M.**
- Keep: the keycap style, the readout, cell meters, amber stripes, glyphs.
- Change:
  - Put the skirt only on `kbd`, the primary action and answer options. Make other buttons flat ghost buttons.
  - Status lines in neutral text, with amber only on the glyph and stripe.
  - One SVG icon set for the band.
  - Collapse the scale to 5 sizes (12/13/15/17/20) and 3 weights.
  - Replace "RDY" and similar codes with words or drop the label column.
  - Raise `--rule` to at least 3:1 where it marks a control.
- Risk: low. It still looks heavier than the references.

**B. Quiet instrument (my recommendation). Size M.**
- Keep: the readout as the only recessed, tinted surface; cell meters; the stripe for requests and faults only; the colour roles.
- Drop:
  - Skirts everywhere except `kbd` hints.
  - All-caps labels; use sentence-case muted labels.
  - Mono except for code, paths, model ids and numbers.
  - The teal selection outline; use a plate or tint only.
  - The quota keycap in the band; make it a meter reading.
- Change:
  - One filled primary per view (Send, Start session).
  - Three dark surfaces with clear steps.
  - Inline code on a soft tint, not black.
  - Amber on at most one mark per row.
  - Titles take the line before metadata.
- Risk: medium. It needs updates to `docs/STRUCTURE.md` "Web page look", which says "every control looks pressable". Web and TUI wording stays shared; only the drawing changes.

**C. Departure toward the Codex and Claude app shell. Size L.**
- Keep: the colour roles and the words.
- Drop: the LCD and keycaps. The list becomes plain rows with a dot. Requests become a separate queue of decision cards. The session card moves to a drawer.
- Risk: high. Hub loses the look it shares with the TUI, needs a new look contract, and could become an app that could serve any subject unchanged, which is the failure the design skill warns about.

## 5. Open questions for the maintainer

1. Is "every control looks pressable" a firm rule, or can plain buttons go flat (direction B)?
2. Should a finished handoff ("Ready") share the question's amber, or get a quieter tone so decisions stand out?
3. Must the web keep the TUI's short status codes (RDY, ASK, NOW), or may it show words?
4. Is the dark readout meant to be a black strip, or should it carry a slight tint, as light mode does?
5. Which screens should be the reference for the redesign: the list, or the chat?

---

**Files changed:** none, because I had no write access. The parent should save the report above to `agent-work/web-ux-research/02-visual-language.md`.

**Next action:** save the report. Then, if needed, take Playwright screenshots of Help, the model panel, the open summary card, a phone sheet and the tablet board, and add any new findings.
