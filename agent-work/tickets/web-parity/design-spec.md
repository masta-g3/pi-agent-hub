I've read the screenshots and the code. Below is the spec.

---

# Web parity pass: "Same instrument, other medium"

## Direction

**Approach.** The web should read as the dashboard's panel laid out for a browser:
- The same row anatomy: title, group, model, step and age, then one labelled status line.
- The same field words: ASK, NOW, DOING, LOG, SUB, WHERE.
- The same `:` palette as ⌘K.
- The same keycap footer on desktop.

The browser's strengths are touch, hover, and real sheets and popovers. Keep those. Drop everything that shows a fact a second time.

**Tokens.** Keep every token. I add one: `--label-col: 6ch`, the fixed column for the ASK, NOW and DOING labels in rows and the summary, so values line up as they do in the terminal. No color changes. In the current build, the PL/EX/RV chips and the "implement · verify" chips have borders. Data must not have borders (STRUCTURE.md), so those chips break your own rule. Draw them as text.

**The one bold element.** The readout is the only instrument strip, and the model control lives in it. The rest of the screen stays quiet.

**Review step: what I changed.** I asked what a generic "AI chat client" would produce: a model pill under the composer, a settings gear, a floating info card with a stats box, bordered chip rows, and `alpha · now` meta strings. That is close to the current build. Changes:
1. The model pill under the composer becomes accent text in the readout.
2. The LCD stats box in the summary is gone, because the readout is the stats.
3. The chip rows become text rails.
4. `group · age` dot strings become aligned columns: group after the title, age right-aligned in tabular figures, as in the terminal.
5. The panel loses its eyebrow labels ("MODEL", "THINKING"). The list explains itself.
6. Field labels stay uppercase, because ASK, NOW and DOING are the dashboard's own words. They use sans type. Mono stays for readings only.

---

## 1. Readout and model control

There are three sibling buttons on one line. Color encodes the role: `--accent` text means a control, everything else is a reading.

```
┌ summary button (instruments) ────────────────────────┐ ┌ subs ┐       ┌ model button ──────┐
 ◐ Waiting   EX 2/5   ▮▮▯▯▯▯▯▯ 2/8   CTX ▮▯▯▯▯▯▯▯ 8%  ▾   ↳1             haiku4.5 low
└──────────────────────────────────────────────────────┘ └──────┘       └─ --accent text ────┘
```

**Summary button.**
- It covers the state, step, tasks and context, and ends with `▾`, which flips to `▴` when the summary is open.
- The chevron sits right after the instruments, not at the far right. Today it sits beside the model, and that is why the readout opens the wrong thing.
- Hover gives a `--plate` wash over this group only.

**Subagents button.**
- `↳N` in `--success`, as today. It opens the subagents popover or sheet.
- It shows only while a child is running.

**Model button.**
- The model tag and the effort word in mono `--accent`, with no border and no chevron. Accent already means "control".
- Hover adds a hairline underline in `--accent`.
- `aria-haspopup="dialog"`. Label: "Model haiku4.5, thinking low".
- A subagent's readout shows the model in `--muted` as plain text, not a button.

**Separation.** There is a `--s4` gap and nothing else. All three buttons have a 44px hit height, so the readout row is `--readout-h`.

**Context on every width.** Context moves from "wide only" to every width, so the phone's bottom row can go. Narrow drop order, as a container query on `.readout`:
1. The task cells.
2. The CTX meter cells (`8%` stays).
3. The step position (`EX` stays).
4. `↳N`.
5. The `CTX` word.

The state and the model never drop. At ≥ CONTEXT_HIGH, the context percent takes `--warning` and never drops.

```
390  ◐ Waiting  EX 2/5  8% ▾              haiku4.5 low
340  ◐ Waiting  EX  8% ▾                  haiku4.5 low
```

### Model panel: about 300px, not 560px

The panel is a popover from 760px, 320px wide, right-aligned under the model button. On a phone it is a bottom sheet with a 60dvh cap.

```
                         ┌───────────────────────────────┐
                         │ ● claude-haiku-4-5            │  44px rows, mono, current first
                         │   claude-opus-5-5             │  then models used in Hub recently
                         │   claude-fable-5-2            │  max 5 visible, list scrolls
                         │   gpt-6.1-sol                 │
                         │   All models…                 │  opens a filter field in place
                         │ ───────────────────────────── │
                         │ off  min  [low]  med  high    │  one keycap strip; selected = accent face
                         │ ───────────────────────────── │
                         │ From next turn        [Apply] │  Apply is disabled until something changes
                         └───────────────────────────────┘
```

- Drop the "anthropic" column. Add a provider subheading only when more than one provider is in view.
- Drop the filter field until the user picks "All models…", or until there are 8 or more models and the user starts typing.
- Drop Cancel. Esc, a tap outside, or a swipe down cancels.
- Keyboard: `↑`/`↓` moves through models, `←`/`→` changes effort, Enter applies.

---

## 2. Summary: each fact once

The readout owns the state, step position, tasks, context, `↳N` and model. The band owns the title.

**The summary keeps, in this order, in all three hosts (sheet, drop-down, margin):**

| Field | Rule |
|---|---|
| Lifecycle line | `Backlog`, or `Archived · Done`. Only when not Active, in muted text. |
| Ticket line | Ticket id and subtitle, when present. |
| ASK | The request, bold, in `--warning`, with its recommendation. Only when a request exists and the chat does not already show the answer form. |
| GOAL | |
| DOING, or DONE + NEXT | |
| NOW | The live tool call in `--success` mono, or "Thinking". |
| WHERE | One text line: `✓PL ●EX ·RV ·RF ·CM` plus the lens stages, then the repo and branch at the right. No borders. Below 400px of card width, the repo and branch wrap under the rail. |
| Lens list | The window around the open item, as today. |
| LOG | Three entries, no "Show more". |
| SUB | Running children by name, or "1 done". The label opens the subagents panel. |
| Details ▸ | Folded. One muted line when open: `heartbeat 12s ago · read · tmux pi-hub-3f2a · placed: waiting`. `i` toggles it while the summary is open. |

**Removed from the summary:**
- The h2 title and "Waiting" (the band and readout show them).
- The LCD STEP/CTX grid.
- The `repo · model ▾` line.
- The CONTEXT row.
- SAID.

**SAID.** It shows on no web summary. Every summary host sits over or beside the conversation, so the conversation is the SAID. The only place the web lacks the conversation is the list, and dashboard list rows do not show SAID either.

**Width caps.**
- Drop-down at 760–1199: max-height 50dvh. The body scrolls and the action row stays pinned (this fixes A13).
- Margin card: sticky, at the same 320px width.

### Actions: three keys, then the palette

```
 [ Compact ]  [ Archive… ]                    [ All actions  ⌘K ]
```

- **Slot 1** is contextual: `Restart…` when the session is stopped or in error, `Compact` when idle, otherwise empty.
- **Slot 2** is the lifecycle action: `Archive…` when Active, `Restore` when Backlog or Archived.
- **Slot 3** is always `All actions`. It opens the palette scoped to this session. This is the dashboard's `: All actions` label.

Everything else lives in the scoped palette: Rename, Move to group, Restart…, Fork, Fork and compact, Reload, Backlog, Archive…, Delete…, Undo.
- Delete sits last, under a hairline, in `--error` text.
- Choosing Delete opens a confirm step in the palette's own body: "Delete forgets this session. Its Pi conversation stays on disk." `[Delete]` uses the `--error` face; `Keep` is quiet.
- Restart… opens two rows: `Resume conversation` and `New conversation`.
- Rename and Move to group open a one-field sheet. Group shows the existing groups as tap targets under the field.

**Undo.** After Archive, Backlog, Restore, Mark read or a group move, the receipt line takes the row's place for 8s as `Archived · Undo`. `z` and the palette's "Undo …" entry do the same.

---

## 3. List

### Row anatomy, the dashboard module in sans

```
 ? Pick Format          beta              haiku4.5  EX   8m
   ASK   Which output format should the calc report use? (+1)
```

**Title line:**
- Glyph, then the bold title, then the group in muted text.
- Then the gap, then the model tag in mono `--muted`, the step short in mono, and the age right-aligned in tabular figures.
- When a child is running, `↳N` in `--success` goes before the model.
- Fitting order: drop the model first, then the step, then the group, then the age. The title keeps at least 12ch.

**Status line:**
- A label in a `--label-col` column (sans, `--t-label`, weight 600), then the value on one line, two when a request has a recommendation.

| Label | Value |
|---|---|
| ASK | The request, in `--warning`. Recommendation follows as "Recommends …". |
| ERROR | The fault line, in `--error`. |
| NOW | The tool call in `--success` mono, or "Thinking". |
| DOING | The lens DOING. |
| (none) | The progress note, with no label. |

- The task meter goes at the end of the status line when there is room. Its own row goes away.
- Plate and stripe: only on request and fault rows, plus the open row, as today.

### Subagent micro rows

```
 ▸ ◐ Project Notes      beta        ↳1  haiku4.5  EX   4m
     DOING Implementing
     └ ◐ helper-notes   haiku4.5   Read README.md and calc…     ← unfolded, 44px, muted
```

- Parents with children get a 44px disclosure gutter (`▸`/`▾`) before the glyph. Rows without children keep a blank gutter, so titles align.
- Default: folded. A search auto-reveals matching children but does not change the saved fold.
- Each micro row is one line: the child's own step and DOING when present, else its task.
- A tap opens the child's read-only chat.
- No plate, even when the child waits. The parent's `↳N` never promotes the parent.
- One state word per state: a waiting child says "Waiting" under any tier (A15).

### Question cards

- Only the first NEEDS YOU row with a request shows the answer stepper. Every other request row stays a normal row, with its ASK clamped to two lines and an `Answer` key at the right of the ASK line.
- Answering the first one, or tapping `Answer`, opens the next.

The open stepper, at about 300px on a 390 phone versus 77% today:

```
 ? Pick Format                    beta   8m
   1/2 Format                          ● ○
   Which output format should the calc report use?
   ┌ Plain text   simple lines              ┐  44px, label + muted desc on one line
   ┌ Markdown table   a table per run       ┐
   ┌ JSON   machine readable                ┐
   Type an answer…                 [Send 2] ← Send only on the last; Next only for multi-select
```

- Drop the "FORMAT · 1 OF 2" eyebrow line. The header now sits inline with the dots.
- The typed answer is a borderless one-line field until it gets focus.

### Fleet meter row: also the filter row

```
 ●●●●●● ◐◐◐ ·······           4/14 sessions   beta ×   Waiting ×   by repo ×
```

- Left: the tier keys, as today.
- Right: the count, "N/M sessions" or "N hidden" when filtered (A14), then any applied filters and the grouping as removable chips.
- These chips are controls, so they use the `--key` face. On a phone the chips wrap to a second line under the meter, which is still one region.
- There is no search row and no toolbar. ⌕ in the band opens the palette. Typed text applied there becomes a `"gamma" ×` chip.
- Group by repo: repo subheadings in muted bold replace the tier heads, and each repo heading lists its own tier counts. This matches the dashboard's `v`.

---

## 4. Phone dock: at most two rows

```
rest:        [ Reply…                              ] [Send]

focused,     [Mark read] /plan-md  /execute  /review  /ref›   ← one scroll strip, end fades
empty:       [ Reply…                              ] [Send]

running:     [ Steer now…                      ] [Steer][Queue]   ← two keys, hint in placeholder
```

- Mark read is the first key on the strip, and shows only when the session needs it.
- The workflow strip shows only while the box is empty and has focus. Typing `/` replaces the strip with the skill completion list, which floats above the dock and adds no row.
- The model and context row is gone (both are in the readout).
- Clear: `Ctrl+U` on desktop, and a `×` inside the box when it has text.

---

## 5. Action palette (⌘K, `:`, touch: ⌕ in every band, and the `All actions` key)

```
1440/810: centred, 560px, top 12vh            390: full-height sheet, field at top
┌──────────────────────────────────────────────────────────┐
│ [Project Notes ×] Type a session, action or filter        │  scope chip when opened from a session
├──────────────────────────────────────────────────────────┤
│ Project Notes                                             │  group heading = the scope
│   Rename                                            R     │
│   Move to group                                     g     │
│   Restart…                                          r     │
│   Fork                                              f     │
│   Compact                      only while idle       —    │  unavailable: muted, reason inline
│   ─────────────────────────────────────────────────────── │
│   Delete…                                           d     │  --error text
│ Go                                                        │
│   Next request  ? Pick Format                       ]     │
│   Board · Usage · Help                          S · u · ? │
│ Filter                                                    │
│   Needs you · Working · Waiting · Error                   │  status
│   Active · Backlog · Archived                             │  lifecycle
│   beta · alpha · gamma                                    │  groups
│   Group by repo                                     v     │
│ Sessions                                                  │  appear once text is typed
│   ? Pick Format          beta                       8m    │
└──────────────────────────────────────────────────────────┘
```

**Result kinds.** Action, Go, Filter, Session. Typed text ranks sessions first. With an empty query, the current session's actions come first.

**Filters.**
- Filter entries toggle. Applied ones show as chips in the field and in the list's meter row, in the same order.
- Backspace in an empty field removes the last chip.
- Status, lifecycle and group filters combine with AND across kinds and OR within a kind.

**Unavailable actions.** They stay in place, in muted text with the reason right-aligned ("only while idle", "subagents are read only", "needs a wider screen"). They have `aria-disabled`. Enter on one repeats the reason in the palette's footer line and does nothing else.

**Sessions in the palette** only select and reveal, per the dashboard contract. Enter opens the chat, the same as a row tap.

**Next request.**
- In the chat band, when other requests wait, a `--warning` key `?2 ›` sits right of the title and opens the next one.
- In the list band, the NEEDS YOU tier key does the same.
- `]` everywhere.

---

## 6. Workflow board (read-only, route `#/board`)

**≥1200: lanes as columns.** Full width, and the list sidebar hides.

```
 Board                                                        ●●● ◐◐ ·   ⌘K   ✕
 PL 1          EX 3                RV 0   RF 1         CM 0   OTHER ACTIVE 2
 ──────────    ──────────────────         ──────────          ──────────────
 beta          beta                       alpha               ? One Question
 ● Spec web    ◐ Project Notes  4m        ◐ Docs pass  1h       ASK Which accent…
   NOW bash      DOING Implementing                            ● Slow Counter
               ? Pick Format    8m                               NOW bash for i…
                 ASK Which output…
```

- Lane heading: the step short in bold, Active-tier tone, then the count.
- Empty lanes keep their heading at 50% width. They are positions in the pipeline, not decoration.
- Group subheadings are indented and muted.
- Each card is the list row without the step (the column is the step).
- Tap opens the chat. Back returns to the board.

**760–1199: lanes stacked.** One column, lane headings as tier heads. Each row adds the text grid `✓PL ●EX ·RV ·RF ·CM` after the age, so the columns align.

**Phone: no board.** Each row already shows its step short. The palette entry reads "Board · needs a wider screen" and is unavailable.

---

## 7. Usage (route `#/usage`; quota chip, `u`, palette)

This is one scrolling column, `--column` wide. It mirrors the dashboard's `u` sections in the same order.

```
 ‹ Usage                                  Today  [7 days]  30 days  All
 ─────────────────────────────────────────────────────────────────────
 Limits
   Codex 1   5h    ▮▮▮▮▮▮▯▯ 72% left   resets in 1h 30m   on pace
             week  ▮▮▮▯▯▯▯▯ 38% left   resets Thu          ahead
   Claude    5h    ▮▮▮▮▮▮▮▮ 96% left
 Spend                                        $41.20   cache saved $120.50
   by day   ▁▃▅▂▇▆▄                                    ← one bar strip, 7–30 cells
 Models            messages     input    output   cache    cost
   opus-5.5            120       1.0k      2.0k    98k   $41.20
   haiku4.5             40        310       900    12k    $0.40
 Projects          sessions   tokens     cost
   pi-agent-hub          3     120k     $9.10
 Updated 2m ago · pi-accounts
```

- The period keys are one keycap strip and change Spend, Models and Projects. Limits ignore the period.
- No hero number. The total sits right-aligned on the Spend heading line.
- The only chart is the daily bar strip, built from meter cells, not a canvas.
- Unpriced models show `—` in the cost column.
- No usage data: one line, "No usage data. Install pi-accounts to publish it.", plus the CONFIG link.

---

## 8. Keyboard

**Desktop footer.** Shown on fine-pointer screens from 1200px, as a 44px band at the bottom of the list column:

```
 ] Next request   n New   ⌘K All actions   ? Help
```

It uses keycaps, as in the dashboard footer. Clicking a key does what the key does.

**Hover and focus hints.** Every action button shows its key in a `title` and, on hover or focus, as a small `--muted` keycap inside the button's right padding. The key's space is reserved, so the button never grows. In the answer stepper, the options show `1`, `2`, `3` keycaps on hover and when focus is inside the stepper (A2).

**`?` sheet.** A static grouped reference like the dashboard Help:
- Groups: Find, Session, Answer, Reply, Views.
- Includes `a`, `]`, `z`, `t`, `n`, `Space`, `1–9`, `Tab` completion and `Ctrl+U`.
- Keys right-aligned.

**Touch.**
- The palette's "Help" entry.
- A `Help` item at the bottom of the bell or notifications sheet, which is already the list band's menu (A12).
- On touch, the sheet shows gestures and controls instead of keys.

---

## 9. Remove, and the biggest departures

**Remove outright:**
1. The LCD STEP/CTX grid and the `repo · model ▾` line in the summary. They are copies of the readout.
2. The bordered model and effort keys beside the reply box, and the phone's bottom `model · CTX` row.
3. The always-on search row under the meter. Search becomes a palette entry and a chip.

**Where the build departs most from the dashboard:**
1. **List rows have no labelled status line**, no model tag and no step short. Today `Await the next request.` is unlabelled grey text. The dashboard's ASK, NOW and DOING column is the clearest family resemblance, and the web lacks it.
2. **Data drawn as buttons.** The workflow rail, the stage chips and the "Show 2 more" links read as a form. The dashboard prints them as text. Bordered faces belong only to controls.
3. **The summary floats as a shadowed sheet over the chat** at 760–1199. The dashboard's card sits beside the list, or docked, and never covers content. Cap the drop-down (§2), and at 1200+ always use the margin.

---

## Suggestions (not observed problems)

- Desktop list rows could show a `▌` accent edge on keyboard focus, separate from the open-row stripe.
- The OTHER ACTIVE lane could sort by the same `session-order` rule as the list.

## Risks

- **Model list source.** "Used in Hub recently" needs a source. If the web has none, show the current model plus the first four alphabetically, with All models…. Do not invent history.
- **Board and Usage data.** Check that both exist in the web snapshot or API before building their routes. If they do not, this is new server data, not only UI.
- **Palette rules.** Delete, Fork and Restart in the palette must use the same availability guard as the dashboard catalog (`src/tui/dashboard-commands.ts`). Otherwise the unavailable reasons drift.

---

- **Files changed:** none (read-only).
- **Validation:** none rendered. I read the source, STRUCTURE.md, the ticket notes, the parity map, the terminal capture and the five screenshots; I only skimmed the mockups deck.
