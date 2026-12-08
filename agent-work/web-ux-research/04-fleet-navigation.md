# 04 · The fleet and getting around (desktop and tablet)

Evidence: `web/app.js`, `web/app.css`, `docs/WEB.md`, and new screenshots in `shots/fleet-*.png` (1x, dark): `fleet-{1440,1200,900,760}-{list,chat}`, `fleet-1440-{list-bottom,subagents,palette,palette-typed,help,new,bell,repo,usage}`, `fleet-900-{board,list-hidden}`. Live fleet at capture time: 6 NEEDS YOU (5 ready, 1 question), 1 ACTIVE with 5 subagents, 2 QUIET, 15 ARCHIVED. No HEALTH, NEW or BACKLOG rows were live, so I read those only in code.

## 1. Verdict

The list carries a lot of information, and it is honest. Each row reads the same as the dashboard row, and the request tier is always first. A Hub user can read the state of the fleet in seconds. A new user cannot: on a typical row, half the title-line items are codes (`▸ ✓ … fable5.2 PL✓ 8m`, `RDY`, `⧉2`, `⎇`, `◐`). One glyph can mean two things. All six requests carry the same amber weight, and the open question card takes 60% of the list's height. Getting around depends on the keyboard and the palette. Board and Usage have no visible entry point (Usage has only an unlabeled `91%` chip). The list gets about 29% of a 1440 screen, which is about right, but the other 71% is empty until you open a session. Against Claude Code, Codex and Linear, the gap is not in the data. The gap is in hierarchy, plain words and visible navigation.

## 2. Findings (ranked by impact)

**F1. All six requests look the same.** `fleet-1440-list.png`, `desk-list.png`. Each NEEDS YOU row has the same amber stripe, amber text and `Recommends:` line. Order is by recency only (`src/core/session-order.ts`). So "Web Security Audit · Recommends: No action needed" (21h old) weighs the same as a question that blocks an agent ("Logistics… should prospect-004 be built?"). "Step Nodes", 5 days old, still sits in the top tier. The only cue for the kind is a 20 px glyph (`?` vs `✓` vs `!`, `app.js:39`) and a muted 11 px label (`ASK`/`RDY`/`BLK`). The reader must read every row to find the one that blocks work. Reference products split blocking work from FYI work. Linear's Inbox separates the notification type from its priority, and offers snooze and "mark done and go to next". In the Codex app's task list, "needs your input" stands apart from "ready for review" (a finished diff). (From product knowledge. I could not run a web search in this session, so sources are not cited.)

**F2. Codes and glyphs on every row, some with two meanings.** `app.js:24-41`, `app.js:580-605`.
- Title line of "Data Quality Review": `▸` disclosure, `✓` state, title, `plaza`, `fable5.2`, `PL✓`, `8m`. Five of the seven items need a legend. The status label column adds `RDY` / `ASK` / `BLK` / `NOW` / `NEXT` / `DONE` / `SUB` / `SAID` / `TASK`. Archived rows read `COMMIT ✓✓` and `REVIEW ✓✓✓` with no words at all (`fleet-1440-list-bottom.png`).
- One glyph, two meanings. `✓` is a *ready request* (row glyph, amber) and also a *done step* (`PL✓`, the stepper `✓✓`, the rail `✓PL`). `◐` is a *waiting* session (`STATUS_GLYPHS`) and the *ACTIVE tier* in the fleet meter (`FLEET_MARKS`). `◉` is the *NEW tier* and also an *active checklist item* (`LIST_MARKS`). `●` is *needs you* in the meter and *running* on a row.
- The markers `⎇ ⧉2 ⊛` explain themselves only through a `title` tooltip, and nothing on a touch screen. `91%` in the top bar has no label: it is the tightest quota, and it opens Usage (`app.js:1102`).
- Cost to the reader: a new user cannot parse a row without Help. Help does not explain glyphs either. It lists keys only (`fleet-1440-help.png`). The Claude Code web and desktop session lists show a title, a repo, a time and one status dot or word. Status words are plain ("Running", "Needs input"), and model and step details live inside the session.

**F3. The inline answer card crowds the list on desktop.** `fleet-1440-list.png`. Measured row heights at 1440×900: 74, 75, **446**, 75, 75, 75 px. The list viewport is about 760 px, so the card takes 59% of it, and only 4 rows show in full. At 384 px (1200) and 340 px (900), option labels cut to "Stop, keep the measure…" and "Build for Shopify, VTEX an…". The descriptions, which hold the deciding facts, fall to one cut line. The card then offers "See previews in chat ›". The reader cannot decide from the card, so it costs space without saving the open. At 1440 the empty right pane is 1020 px wide (`fleet-1440-list.png`), with room for the full form. On a phone the card is a strong feature, and it stays (see Keep).

**F4. Board and Usage are hidden.** Neither has a visible button. Board opens through `S`, the palette's **Go**, or Help. Usage opens through `u`, the palette, or the unlabeled `91%` chip (`app.js:1268-1277`: the band is Hub, list toggle, quota, ⌕, +, dot, bell). When open, each view replaces the whole screen with **✕** or **‹** (`fleet-1440-usage.png`, `desk-board.png`), and nothing shows that the list, Board and Usage are siblings. On this fleet, 6 of 9 sessions fall in Board's **OTHER ACTIVE** column, and REVIEW, REFLECT and COMMIT are empty. So at 1440 Board is mostly one column of cards with 4 empty headings. At 900 the lanes stack and read as the list again (`fleet-900-board.png`). Linear and Codex make views first-class through a persistent sidebar or tab row: Inbox, My issues, Views, and Tasks, Archive.

**F5. Wayfinding depends on the keyboard and the palette.**
- Where am I: the open row has a petrol outline (`app.css:831-833`) and the chat band shows only the title. Group, repo and tier show only in the summary's WHERE.
- Way back: below 900, `‹` returns to the list. In split mode there is no back control, which is correct. Board and Usage close with ✕ or Esc. In a subagent, the band shows `Parent / child`. These all work, but no rule ties them together.
- The fleet meter is the only map. `●●●●●● ◐ · ·` has no labels or counts below 11, and the quiet dots are muted, 2 px, and hard to see (`fleet-1440-list.png`). It names its groups only in `aria-label`, and it shows no hover title. A tap jumps to the tier, but nothing says it can.
- Keyboard-only or palette-only: `j`/`k`, `]` (has a footer key, but only from 1200 with a fine pointer), `i`, `v`, `S`, `u`, `z`, `⌘B` (tooltip only), and every direct action (`p a A B U R g r f F d`). Filters (Status, Lifecycle, Group, Search) live only in the palette. There is no visible filter or search field in the list.

**F6. The key footer clips at 1200.** `fleet-1200-list.png`: at a 384 px list, "? Help" is cut at the right edge. The footer gets no fit pass (`app.js:1334`, `app.css:611`).

**F7. Six requests take 3 to 4 actions each, and nothing advances on its own.** Measured on the live app (by reading the code paths, without pressing):
- Ready request, mouse: click row (1). The chat opens at the end with the Ready card. **Mark read** (2). Then `?5 ›` or `]` (3). The row leaves the tier, but the page stays on the read session. Six readies cost about 18 actions.
- Ready request, keyboard: `]`, read, `a`, `]`. That is 3 keys, which is good.
- Question in the list card: 1 click per question (3 here), then **Send answer** (4), with no navigation. When the labels are cut (F3), add an open, a scroll and a read, so 5 or more.
- Missing: an "act and go to next" step. After **Mark read** or **Send**, Linear, Superhuman and GitHub's notification "Done" move to the next item by themselves.

**F8. The empty right pane wastes the first screen.** `fleet-1440-list.png`, `fleet-1200-list.png`. "Choose a session from the list. Press ? for help." fills 1020 px. The page does not open the first request, does not show a digest, and does not name a next action. Claude Code desktop and Codex open on a composer ("What should we work on?") or on the latest task. Linear's Inbox opens on the first item.

**F9. Subagent micro rows read well, but they are 44 px each.** `fleet-1440-subagents.png`. Five children take 220 px. The name is bold and the task text is cut ("Read agent-work/web-…"). The step and DOING only show when the producer sends them. The state shows only by glyph color (all green dots). There is no per-child age or elapsed time. The 44 px height comes from the touch target, which a fine pointer does not need.

**F10. The New session dialog asks for the repo first and the prompt later.** `fleet-1440-new.png`. You pick a repo from 7 radio rows that show full paths, then type a free-text Group, then **Start session**. You type the first prompt only after Pi starts. Codex and Claude Code put the prompt first, with a repo and branch chip beside it, so one step starts the work.

**F11. Small things.**
- Connection: the green dot has no label. It is hidden from the list band in split mode (`app.css:828`) and shown in the chat band. When stale, a text banner appears, which works.
- The bell sheet is clear (`fleet-1440-bell.png`), but the bell gives no sign of whether notifications are on.
- The palette with no session shows Go, then 6 Status rows, then Lifecycle rows (`fleet-1440-palette.png`). Filter options fill most of the first screen, and session results appear only after you type. The typed results do not say why a session matched (`fleet-1440-palette-typed.png`).
- Group by repo moves the fleet meter onto one cramped line with the `By repo ×` chip (`fleet-1440-repo.png`).
- Usage lists Projects as raw UUIDs, and `plaza` appears twice (`fleet-1440-usage.png`).

## 3. Keep

- **Requests first, always.** The NEEDS YOU tier, its amber stripe and the `?N ›` chip in the chat band are the product's core. No reference product does a multi-agent inbox this directly.
- **One row model shared with the dashboard** (`rowLead()`, the server-fitted stepper), and the fitting order that keeps 12 characters of title (`fitRows`). It is width-safe and predictable.
- **The Recommends line** under a request. It is the best one-line decision aid in the field. Codex and Claude Code have no equivalent.
- **Opening by tap counts as reading, but a reload does not.** Exact-session binding and refusal checks.
- **Keyboard parity with the terminal** (`j/k ] a p z`). The 3-key loop for readies is already better than the mouse loop in most tools.
- **Answering in the list on a phone.** It answers a question with no navigation.
- **Palette with reasons.** Unavailable actions stay in place and say why.
- **The ⌘B list toggle**, kept per device, and the split layout from 900.

## 4. Opportunities

1. **Rank inside NEEDS YOU by kind, then by age** (M; needs a product decision, because the dashboard order is shared). Questions and blockers come first; ready handoffs come second, and their stripe could be lighter. Old readies could fold under "N older handoffs". Decision: change both surfaces, or only the web's presentation.
2. **Plain words first, codes second** (M). Status labels as words: `Asks`, `Ready`, `Blocked`, `Working`, `Next`, `Done`. Retire the uppercase 3-letter codes on the web, or keep them only from 1200 as a "dense" density. Drop `PL✓`-style step shorts from the list title in favor of the stepper or summary. Give each marker a visible legend in Help (a "Reading a row" section). Decision: may the web diverge from the dashboard's labels? STRUCTURE.md says the web "shares only the dashboard's words, glyphs and color roles", so this touches that contract.
3. **Remove the glyph collisions** (S/M). Use one glyph per meaning across the row, the meter and the stepper: for example, a ready request is not `✓`, and the ACTIVE tier is not `◐`. Decision: whether the terminal changes too.
4. **Desktop: the open request in the right pane, not in the list** (M). From 900, with no session open, open the first request in the right pane (form, full options and previews). Fold the list card to the 2-line ask plus an **Answer** key. This frees about 370 px of list on desktop and keeps the card on phones. Decision: auto-open counts as "open" only on a user action, so a passive preview must not stamp `touchSession`.
5. **Act and advance** (S). After **Mark read**, **Send answer** or an accepted reply, move to the next request (setting, default on), with the receipt and Undo kept. This cuts the ready loop from 3 actions to 2.
6. **Visible top-level navigation** (S/M). In the list band, a small segmented control or three text keys: **Inbox · Board · Usage**. Usage stays on the quota chip too. Show Board only when a workflow lane holds 2 or more sessions. Views keep the same band so the reader knows where they are. Decision: band space at 384 and 340 px.
7. **Label the fleet meter** (S). Show the count beside each group always (`●6 ◐1 ·2`), add hover titles, and make the quiet mark legible. Or replace the meter with tier chips that carry words at 1200 and above.
8. **Visible filter and search on desktop** (S). Add a search field at the top of the list (fine pointer, 1200 and above), with filter chips under it. The palette stays the power path.
9. **A useful empty state** (S). Show a digest ("6 need you · 1 working · next: Logistics question") with `]` as the primary key, or the first request (see 4).
10. **Fit the key footer** (S). Drop labels to keys alone below about 400 px, or let it wrap. Add `j/k` and `S`/`u` when space allows.
11. **New session: prompt first** (M). Put one prompt field with a repo chip and an optional group, and send the prompt when Pi is live. Decision: queue the first message server-side until the bridge is up.
12. **Denser micro rows on a fine pointer** (S). Use 28 to 32 px rows, a state word or age at the right, and wider task text.
13. **Board: earn its screen** (M). Hide empty trailing lanes or collapse them to a narrow strip. When OTHER ACTIVE holds most sessions, open Board as the list grouped by step. Decision: Board stays a read-only projection (unchanged).

## 5. Open questions

- May the web use different words and glyphs from the terminal (plain status words, no collisions), or must every change land in both?
- Should NEEDS YOU sort questions and blockers above ready handoffs? Should old readies age out of the tier (for example, after 24h, into a folded "older" group)?
- On desktop, is answering inside the list a goal, or a phone feature that the right pane should replace?
- Is auto-advance after an action wanted, and does it count as the user opening the next session (`touchSession`)?
- Is Board a daily view or an occasional one? That decides whether it gets a visible key.

## Not verified

- I did not see HEALTH, NEW or BACKLOG rows live. I did not see light theme or tablet-touch behavior in this pass. Push notifications were not exercised.
- Reference-product behavior comes from product knowledge, not from fresh sources. No web search tool was available.
- I took no actions that write: rows were opened by URL, and I clicked only a subagent disclosure, the tier folds, the palette, Help, New session, the bell and the views, each closed with Escape.
