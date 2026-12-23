# Web polish · static study

**Maintainer approved the entire Recommended design: A Rework · B Bolder · C Bolder · D Bolder · E Bolder · F Rework.** This includes the whiter main sheet (`--paper`): 25% theme page + 75% white in light themes, unchanged page in dark themes.

[Open Before and Recommended](../../decks/web-polish-mockups.html). Build from the **24 Recommended views** and the [approved specification](#approved-specification) below. The other full-screen directions and isolated crops are comparisons, not alternatives to implement. Editing the reply changes neither the pictures nor the approval.

## Ranked gaps

Frequency means exposure in the fixtures, not usage analytics. Confidence rates the cause, not predicted user preference.

1. **D · Which button advances this answer?** High interference on every long question and handoff. Filled, outlined and text buttons mix with boxed options, raised hints and navigation. On phone, `Next · 4` sits just above `Next question`. Add a note straddles the dock at y709–753 (dock starts at 727); Mark read and Later require scrolling. The preview reverses evidence and action order between devices. High confidence: `.q-foot`, `.block-acts`, `.dock-form`, `.handoff` and `.preview-artifact` use separate layouts. There are not two enabled primary fills.
2. **C · The work moves.** High interference at transitions between Ready, question, conversation and summary. Split preview uses 860px chrome and a 720px body; chat uses a stage query, separate insets and a 336px summary. The summary stops at y225 on Question and y248 on Run. The rest of the column stays vacant. High confidence: independent column caps and padding in `web/app.css`, not font metrics.
3. **B · Five rows compete with the task.** Medium to high interference on Inbox and every split screen. Bold 16px outcomes compete with the 16px question. Each tier has an icon, count and long rule. The open request has a plate, urgency stripe and underline. The identity is already less bold. Passive selection (`aria-details`) has no underline; explicit preview and chat use `aria-current`. High confidence on styles, medium on reading order. Latte makes this worse: main and muted text barely differ.
4. **A and E · Controls compete with the work.** Medium interference on every Inbox and desktop chat. The selected tab has a plate and underline. Meter ticks repeat counts. A 0.25em gap is less than one character. Raised keyboard hints crowd the footer. On Run and Ready, the outlined reply box has no clear toolbar. Commit looks like text and the delivery control touches the edge. High confidence in the CSS causes; medium in the effect on command discovery.
5. **F · Ancillary choices look like submit buttons.** Medium interference on New session and the summary sheet. Repo rows, field and footer share similar outlines. Search gives a rule more weight than a heading. Medium confidence: grouping judgment, not a broken interaction. Separate defect, high confidence: late `.grabber {display:flex}` wins over the desktop hide rule on New and Help. It advertises a gesture that does not work there.

## Baseline, in CSS pixels

- Desktop Ready: title x530, outcome 608–1280, reply 526–1362, state in header at 1172. Run: title x468, state x464, assistant 464–1064, reply 460–1068. Question: outer block 464–1064, question and options 479–1052. At 1440 the stage is **992** and `--card-place` is `margin`; at 1180 and 820 there is no rail. Desktop preview has no rail or model readout.
- Phone Ready and Run: Back reserves the first hit box, title x52, state and body x16, reply x12. Ready band is 109 high vs 101 in chat. Question starts at x31. The Answer hit area is 44px, not its 28px visible face.
- Desktop Question leaves 20px between the field and Next but only 12px between Next and unrelated Mark read. Ready uses 24px between headline and description and across sections. New uses 12px from heading to list and field to submit, 8px between repo choices.
- At thumbnail size the five-request stack wins on Inbox. On Question, option outlines and sidebar compete with the prompt, although the filled Next still wins. Ready’s title and Review diff win. On Run, the sidebar and summary controls overshadow the command. On empty Summary, Send is the strongest mark. On New, the selected row and Start session stand out.
- Board lane rules and Usage table rules separate unlike data. Leave them alone. No shared terminal change: the terminal already distinguishes selected ownership from urgency. These are web layout causes.

## Visual comparisons

Public materials inspected 22 Dec 2026. Sizes are source pixels, not inferred CSS viewports. No account or desktop app used. I compared each scene side by side: current, reading column, one calm sheet, nearest supplied image. These are visual references, not evidence of user performance.

- **Inbox:** Linear’s [2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) (28 Mar 2024) and [2026 refresh](https://linear.app/now/behind-the-latest-design-refresh) (12 Mar 2026, promotional detail 1600×1088). Quiet navigation helps the work stand out. Hub still needs status words. The three-row desktop header leaves too much space before the list. Prefer A Rework. B Bolder keeps requests easy to compare without five equally loud marks.
- **Question and Ready:** [GitHub Primer RadioGroup](https://primer.style/product/components/radio-group/), component demo. Let the radio identify each option. A cleaner row hides the extent of the tap area; retain the full label and focus treatment. The final Bolder keeps Rework’s quieter prompt and fine separators. It groups evidence beside its action and gives Next question more width. In greyscale the primary and question remain clear.
- **Run and Summary:** [Codex workspace](https://icey000.github.io/assets/observatory/codex-workspace.jpeg), desktop promotional still 1200×673, separates navigation by surface. A sparse centre works for a new chat. Hub needs to explain quiet sessions. Bring the actual idle message and location together rather than inventing welcome copy. T3 Chat (t3.chat, supplied public empty page 390×844; rate-limited on recheck) keeps tools by the field. A one-line composer costs typing width. Bolder now puts the toolbar below the draft and keeps its firmer surface. Both keep the phone’s full live command.
- **New and Search:** Linear’s menu detail uses a single selected surface. Rework fits paths beside names, keeps a radio and gains room for search results. Both replace Close with Cancel and keep it beside a content-width Start session on the right. Both retain the active search edge for contrast.

I removed the permanent inspector from both versions. I also corrected the early prototype’s clipped request count, faint heading contrast, dangling summary value, clipped command chip and cropped Send. The final deck contains no first-round designs or public reference images.

## Measurements

Chromium at device scale 1. `measure.js` reads layout boxes and estimates visible characters by measured title width less an ellipsis. It checks foreground and essential edges against ancestor-composited backgrounds, including `color(srgb …)` mixes. The radio label is the target. Modal checks exclude inert content. Disabled outlines and decorative rules do not convey state. Line capacity = height between sticky bars divided by 1.6 × prose size. It is not an actual paragraph count.

| Metric | Before | Rework | Bolder |
|---|---:|---:|---:|
| Phone Run header + dock | 101 + 175 | 100 + 124 | 92 + 128 |
| Phone Run / Ready line capacity | 23.7 / 23.3 | 25.8 / 25.8 | 26 / 26 |
| Phone Question header + dock | 101 + 117 | 100 + 60 | 92 + 60 |
| Phone Question actions end / dock starts | 809 / 727 | 635 / 784 | 627 / 784 |
| Desktop Inbox header | 101 | 97 | 144 |
| Desktop Run header + dock | 101 + 123 | 116 + 124 | 112 + 136 |
| Desktop Run / Ready line capacity | 26.4 / 28 | 25.8 / 25.8 | 24.8 / 24.8 |
| Desktop field → Next / Next → Mark read gaps | 20 / 12 | 8 / 16 | 8 / 16 |
| Desktop Run, Ready and question left edges | 464, 608, 479 | 608 | 604 |
| Corresponding right edges | 1064, 1280, 1052 | 1280 | 1276 |
| Complete requests on both | 5 | 5 | 5 |
| Export title, phone / desktop characters | 31 / 33 | 35 / 43 | 33 / 32 |
| Latte text / essential edges, minimum ratios | 4.506 / 3.165 | 5.143 / 4.063 | 5.143 / 4.063 |
| Mocha text / essential edges | 7.367 / 3.228 | 6.897 / 3.228 | 6.897 / 3.228 |

Recommended matches the Bolder measurements above except for the desktop Inbox header (Rework’s 97px). The two-row header and toolbar trade about 1.6 desktop conversation lines for legible controls. Phone Run gains 2.3 lines. All 96 full views and 66 isolated comparisons passed: text ≥4.5:1, essential edges ≥3:1, targets ≥44px, no sideways scroll or competing enabled primary fills. On phone the title starts at 48 to clear Back. Body, question and reply share x16–374. On desktop both proposals align title, body and reply; Bolder insets the stage by 8px at the far edge. User bubbles and tables do not use the whole width. Two-line outcomes push one Resting session below the phone fold. Selecting the row reveals full text.

Additional probes: 820 and 1180 (Inbox, Question, Run, Board, Usage, Help), 390×667 with 125% type (Question, Run, New), macbook-neo-silver-light and solarized-dark (Inbox and Question at both sizes). Minimum text 4.506 and edge 3.123. The short phone requires vertical scrolling. This is not a sign-off on keyboard, motion or touch behaviour.

## Approved specification

Use the `recommended` map in [arrange.js](arrange.js) with [mock.css](mock.css): shared rules plus `a=r, b=b, c=b, d=b, e=b, f=r`. The mock selectors depend on the real `web/app.css` cascade. The values below are the resulting styles, checked in Chromium. Do not ship the mock selectors or DOM moves.

### Shared tokens

The study uses the page’s own Pi palette. Latte supplies page `#eff1f5`, band `#e6e9ef`, plate `#dce0e8`, text `#4c4f69`, muted `#565971`, accent `#014ddb` and warning `#834f00`. Mocha replaces the palette. Each group applies the same derived values only to its components. Do not change the terminal or hardcode Latte.

- `--ink`: 42% text, 58% black in light themes or white in dark, mixed in sRGB. Use for headings, outcomes and conversation text. `--secondary`: 94% muted in light themes or 96% in dark, remainder page. Use only for option descriptions and unselected row metadata on the reading or list surface. On selection use the existing muted token. Keep the stronger source colours on controls and deeper surfaces.
- Across 25 installed themes I compared unrounded sRGB mixes using relative luminance. Latte text vs muted starts at 1.16:1 (lowest), ink vs secondary reaches 2.67:1. The new minimum between inks is 1.36:1 in Nord. That measures visual distance, **not** accessibility. Ink on page, band, plate, rail and paper reaches ≥7.75:1. Secondary on rail reaches ≥4.64:1 (Solarized Dark), on paper ≥5.25:1. Using 94% muted in dark too would have narrowly missed 4.5:1. Weight and spacing still matter in Nord.
- `--paper`: light 25% page + 75% white, dark page. `--rail`: light page, dark band. `--soft`: 40% paper + 60% band for grouped tools and bubbles. `--chosen`: 25% paper + 75% plate for selection. Reuse theme shadow and existing radii. The readout no longer needs a darker text surface.
- Hub Mono. Sizes below are CSS px at a 16px root; keep rem sizing. `--t-xs` .72rem = 11.52, `--t-sm` .78rem = 12.48 (also in split rows), `--small` .8125rem = 13, `--t-md` .875rem = 14, `--t-prose` .9375rem = 15 then 1rem = 16 from 760, `--t-lg` and `--t-input` 1rem = 16, `--t-title` 1.125rem = 18, `--headline` 1.25rem = 20, `--t-outcome` 1.625rem = 26. Regular 400, medium 500 (also the bundled face for CSS 600), bold 700. Default line height 1.35. The approved session title is **14 on phone and 16 in split**, not 18. The question is medium, not bold.
- `--s1` through `--s5`: 4, 8, 12, 16, 24. `--inset` 16 then 24 from 760. Radii: cap 4, key 6, plate 8, input 10, sheet 14. Hairline 1, stripe 3. A target is at least 44 × 44; the visible face can be smaller. Header action icons and brand glyph use 20. Hint characters use `--chosen`, 2px vertical and 4px horizontal padding, radius 4, no border or shadow. Preserve safe areas and the existing focus and disabled states.
- Below, pairs mean **phone / desktop** (390 × 844 / 1440 × 900). Padding follows CSS order. Keep the existing 700px dialog, 760px controls and 900px split thresholds, sidebar container fitting and visibility rules. Dimensions of the captured examples are checks, not viewport-specific constants.

### A · Navigation — Rework

- List header on `--rail`, padding `8 16 0`. Two 44px rows with a 1px `--rule` between them (97 total). Brand 16 bold `--ink`, glyph gap 8, right margin 12. Tabs touch; 14 / 13 regular muted, horizontal padding 12 / 8. Current tab bold accent text only. No raised tab, underline or third row. Keep the existing availability of Board and the header tools.
- Counts and quota 11.52 / 12.48, regular muted labels and medium numbers. Keep status tones, 1ch after each number and no meter ticks. Gaps between counts 8 / 12; before the right-aligned quota at least 8. Account muted, low balance warning. Preserve all links and fitting.
- Desktop footer on rail with top hairline, height 56, padding `0 16 8`; spread actions evenly with space between. Muted 12.48 regular label, then 8 gap and the ink 12.48 medium tinted shortcut. Phone footer on band, padding `8 12`, gap 8, height 60. Unboxed Next request 14 medium warning between Search and New.

### B · Inbox — Bolder

- Rail background; split sidebar `clamp(340px,35vw,448px)`. Tier 44 high with 4 above and 24 horizontal padding. Title 14 bold ink, count 14 regular muted, 8 gaps, 18 glyph in a 14 slot, disclosure at far right. No heading rule.
- Rows inset 8, radius 10. Use `--chosen` on passive and explicit selection. Only explicit preview or chat gets a 3px ink stripe on the **left**, inset 12 top and bottom, radius 4. No urgency stripes or underlines. Main padding `8 16`; when the list has child disclosure reserve 44 on the left instead. In the phone list add 4 between sessions and remove bottom padding above Answer. Preserve the full 44px Answer target, 13 medium accent face, muted 12.48 count.
- Outcome 14, line height 1.45, two lines maximum. Phone: inline label, medium ink headline, 2 below, no extra gap above the recommendation. Desktop: 8ch status column, align identity, recommendation and Answer at the second column (67.2px indent here); regular ink headline, unselected Ready in theme text, selected outcome bold ink. Leave 4 below and 4 above the recommendation. Asks and Blocked 12.48 bold warning, Ready 12.48 regular muted. Request identity, group, age and recommendation 12.48 regular secondary, muted on selection; identity gaps 8. Other session titles 14 regular ink, bold when selected. Preserve fitting, order, disclosure space, accessible text and the 12-character title floor.

### C · Session — Bolder

- Use `--paper` for the main sheet and header. From 900 inset the sheet 8 on top, right and bottom, not left; radius 14, shadow `0 1px 8px var(--shadow)`. No sidebar border. Phone: flush, square, no shadow. Centre a 720px maximum column including 16 / 24 side padding. Detail padding 16 / 24, section gap 16. The resulting work width is 358 / 672. Keep 70ch prose and do not reserve a summary column.
- Header top padding 8 / 24. Title row 44; title 14 / 16 medium ink (18 from 760 to 899), group below 11.52 regular muted. Phone Back reserves a target, starting the title at x48. Desktop Actions 12.48 regular muted, 8 horizontal padding. The request count is warning text, not an outlined key. The second row is transparent with a bottom hairline, height 44, top margin −4 / 0, gap 8. With Next on phone use 11.52 and gap 4 within the summary; otherwise 12.48 and gap 8. State in theme text, model muted. Keep desktop context meter (eight 7 × 10 cells, 2 gap, muted on and rule off) and percentage. No empty readings row when a preview has only the repeated Question label. Remeasure sticky height.
- The title opens the summary; Actions opens the command list. Where, Now and Compact/Archive move behind disclosure. The desktop open summary starts 24 below the header, not vertically centred. Idle message 20 medium ink, 1.35 line height; label 13 regular, value 13 medium. Desktop body gap 24, then 16 to actions. Phone summary stays a sheet, section gap 24. Compact and Archive 13 regular text, 16 / 24 apart; All actions in accent at the right.
- Prose 15 / 16 regular ink, line height 1.6. User bubbles `--soft`, radius 14, padding `12 16`. Code on soft with radius 8, language label 11.52 muted, code 0.9em (13.5 / 14.4) at 1.45 line height. Table minimum `min(100%,36ch)`, cell padding `8 16 8 0`, headings 13 medium muted, cells 0.9em at 1.6. Group live activity on soft, radius 10, horizontal padding 12, gap 8. On phone wrap the command below the count with 4 gap and 8 vertical padding. Command 12.48 regular text. Tool list 11.52, 4 gap, 12 left inset, −8 top margin. No decorative vertical rule. Keep live updates. Details and Conversation stay together, 13 accent, gap 24, 8 above.

### D · Questions and handoffs — Bolder

- No outer request panel or option boxes. Progress row: position and topic 12.48 medium warning, answered tally 12.48 regular muted on the right, gap 8, margin below 12. Show the denominator once. Remove repeated state words and dots. Prompt 16 / 18 medium ink, line height 1.5, 16 below. Options have 8 / 12 vertical padding, no side padding, a 1px separator and 12 between the 18px radio and text. Labels 14 / 16 medium ink. Description 13 / 14 regular secondary, line height 1.55, 4 above. Recommended badge 11.52 regular accent on its own line with 4 above on phone, inline with 8 left on desktop.
- Typed field 12 below options, height 44, 16 regular ink, padding `8 12`, radius 6; keep desktop hint clearance. On desktop put Add a note, hints and Next question 8 below the field. Next question is the only solid action, at right, minimum 25% (168 here), 13 weight 600, padding `8 24`. Leave 16 before Mark read/Later. On phone put Add a note with those actions, gap 24. Move Next request to the header. Put Reply instead and Next question together in a 60px paper dock, padding `4 16 12`, gap 8. Next fills remaining width at 14 weight 600, radius 10. Keep note and answer bindings.
- Ready headline 26 bold ink, line height 1.25. Suggested step 16 medium, 8 vertical padding. Evidence precedes its action on soft, padding `12 16`, radius 10. Label/path 12.48 / 14 muted, 12 gaps, Copy 13 accent. Phone: gap 4 to full-width Review diff, secondary actions below the surface. Desktop: gap 16 to the action row inside the surface; content-width Review diff. Secondary controls 13 regular, 24 apart on phone and 16 in the desktop handoff. Keep one enabled primary fill.

### E · Reply box — Bolder

- Paper dock padding `8 16 16` / `8 24 16`. Band composer with no shadow or resting outline, radius 14, padding `8 12` / `12 16`. Use a 2px accent focus outline. Full-width draft **above** toolbar, no gap. Field 16 regular ink, padding `12 4 8` / `12 4`; both rows 44 high for one line. Total dock 128 / 136. Keep draft growth and attachments.
- Toolbar gap 8; shortcuts left with gap 4, delivery right. Shortcut 13 regular accent on paper, horizontal padding 12. Delivery 13 medium, horizontal padding 16. Both radii 10. Stop uses error on paper. Preserve the existing enabled primary and disabled logic. On phone move Next to the header when the composer is open. Keep its short label alongside live context. D and E never move the same visible action at once. Preserve drafts, delivery guards, focus order and live follow.

### F · Dialogs and search — Rework

- New session on paper: phone bottom sheet with 16 padding and top corners 14. Keep its 36 × 4 handle and gesture. From 700 hide the handle and centre a dialog `min(100% - 48px,560px)` wide, padding 24, radius 14. Heading 20 bold ink, section gap 16. No gap between repo options. Padding 12, radius 8, radio 18 and gap 12. Name 14 regular, selected bold on soft. Path 12.48 muted on the right of the same line, minimum gap 8. Check long paths.
- Group label 13 regular text, gap 8, field 16 regular ink, padding `8 12`, radius 6. Cancel replaces Close without changing dismissal. Right-align Cancel and content-width Start session, gap 12, height 44, 12.48 medium text (600 primary), horizontal padding 12 and 16 respectively.
- Search field row padding `8 16`, rule below. List padding `0 8 8`; headings 13 regular text. Results **44**, not 52, high with padding `4 16`, radius 6, 12.48 regular, 8 gap. Use chosen with a 3px inset accent edge on the left and 11.52 muted tinted hints. Summary content belongs to C.

## Reproduce

Run in a built checkout with installed Playwright and Pi community themes. Set `PLAYWRIGHT_PATH` to the package and `PLAYWRIGHT_CHROME` to the installed Chromium headless shell. `study.mjs` inserts its check into a temporary copy in `SHOTS`. It uses the existing web-check server with throwaway state and ephemeral ports. Both clocks freeze at 19:30 UTC. The driver pauses intervals, waits for Hub fonts, removes motion, parks the pointer and holds the top except for Run, which ends at the latest call. Phone uses touch; desktop a fine pointer. Each version gets fresh state. Fixtures: `REQUEST_FLEET` plus blocker, evidence and chat, `POLICY` with the same typed answer, `MOCK_LIST` for New. No evidence link is opened. `arrange.js` and `mock.css` are still-image instructions, not product code.

```sh
export SHOTS=$(mktemp -d)
driver=agent-work/tickets/web-polish-001/study.mjs
node "$driver"
for pair in a:inbox b:inbox,ready c:run,ready,summary d:question,ready e:run,ready f:new,palette; do
  LOOK=latte GROUP=${pair%:*} SCENE=${pair#*:} node "$driver"
done
# Probes; keep short-phone measurements separate.
NOPIC=1 LOOK=macbook-neo-silver-light,solarized-dark SCENE=inbox,question node "$driver"
NOPIC=1 WIDTH=820,1180 LOOK=latte SCENE=inbox,question,run,board,usage,help node "$driver"
SHOTS=$(mktemp -d) NOPIC=1 LARGE=1 HEIGHT=667 WIDTH=390 LOOK=latte SCENE=question,run,new node "$driver"
```

The driver saves per-image JSON and logs `CHECK` for any violation. It uses the web check’s resolved accent for actual fills. A violation in a proposed view fails the run after capture; the baseline stays diagnostic. B uses the phone Inbox and the explicitly selected desktop Ready row. The deck embeds lossless WebP from the matched PNGs. Replace its `assets` map by filename stem when regenerating. Retain only the deck and study files, not scratch images or JSON.
