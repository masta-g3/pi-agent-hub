## Web list rows and requests

- `web/app.js:722–725` — `listRow()` creates an `<li>` and delegates construction to `rowParts()` through `syncRow()`.
- `web/app.js:739–797` — `rowParts()` builds the title, status, disclosure, answer key, inline card, receipt, and micro-row parts. The title order is glyph, title, markers, optional group, flexible spacer, title facts, and optional board rail (`:743–764`). The disclosure uses literal `▾` or `▸` (`:768–775`). Child rows are separate list items (`:776–779`).
- `web/app.js:590–639` — `titleFacts()` and title-marker helpers build row metadata. The `titleFacts()` comment identifies `↳N`, hidden-child requests, model tag, step short, and age.
- `web/app.js:643–681` — `TEXT_LABELS` is `new Set(["DOING", "DONE", "SUB"])`. `statusRow()` uses the supplied line label, or `NOW` for “Thinking”; it applies request/fault/live tones and shows a recommendation for request-tone lines. The label is emitted as `.row-label` (`:676–680`).
- `web/app.js:662–667, 728–733` — `stepperNodes()` renders workflow nodes. `syncRow()` patches the inline answer stepper when open.
- `web/app.js:804–830` — `fitRows()` drops title metadata in this order: tag, step, group, age, new, then other markers. It also drops task-meter unit, then meter, if the status value does not fit. CSS documents the same title-drop classes at `web/app.css:291–293`.
- `web/app.js:683–696` — `microRow()` renders child rows: `└`, child request/state glyph, name or `⊛ ticket`, step, and text. `childFold()` and `hiddenRequests()` control visible children and hidden-request counts (`:706–716`).

### Glyphs, fleet meter, tiers

- `web/app.js:22, 33, 39–40` — Tier labels and tones: `TIER_LABELS` maps tier keys to headings; `TIER_TONES` assigns request tone to `needs-you` and fault tone to `health`. Request glyphs are `question: "?"`, `ready: "✓"`, `blocked: "!"`; request names are Question, Ready, Blocked.
- `web/app.js:1221–1236` — `fleetMeter()` builds tier marks from `FLEET_MARKS`. It repeats the mark up to `FLEET_GROUP_MARKS`, then uses one mark plus the count. In repo grouping marks are informational spans; otherwise they are tier buttons.
- `web/app.js:743–744, 689–692` — Parent and child state glyphs use `STATUS_GLYPHS[status]`; request attention overrides state glyphs via `KIND_GLYPHS`. The fallback for a child status is `·`.
- Other relevant literals include disclosure `▾`/`▸` (`web/app.js:775`), hidden child count `?N child` (`:599`), and unread mark `◐` (`:1304`).

## List band and navigation

- `web/app.js:1337` — The `]` key is cataloged as “Next request.”
- `web/app.js:1902–1905` — The band’s `?N ›` button shows the number of other visible requests; it invokes `openNextRequest()`.
- `web/app.js:2637–2639` — `openNextRequest()` chooses the next request in list order, excluding the current route and wrapping. If none exists, it reports “No other requests” or “No requests.”
- `web/app.js:3250–3257` — The page updates the document title with request count and selects list/detail/empty rendering.
- `web/app.js:3207` — The right-pane empty state renders “Choose a session from the list.”
- `web/app.js:3263–3273` — `openFromList()` ignores modified/non-left clicks. In split mode or on the board it calls `openSession()`; otherwise it stamps the session and pushes a `#/s/<id>` history entry.
- `web/app.js:1198–1214` — `stampOpen()` posts to `/api/sessions/<id>/open` with the displayed row’s `piSessionId`; `openSession()` stamps and replaces or pushes history depending on current route.
- Board and Usage entry points are routed via page-view/hash logic; `web/app.js:1188` preserves board origin on open. Search for `#/board` and `#/usage` in `web/app.js` to inspect their control bindings.
- Band buttons include text glyphs and key labels. The fleet meter uses text marks, and CSS selectors style `.fleet-group` (`web/app.css:169–175`). The quota chip and connection/bell controls are separate band parts; relevant implementation search terms: `quota`, `connection`, `bell`, `Usage`, `board`.

## Answer cards and chat form

- `web/app.js:291–323` — Inline answer-card selection tracks one questionnaire per eligible list row, unless the open chat already shows it.
- `web/app.js:834–1032` — `inlineActions()` builds the list answer stepper. It tracks the displayed question, navigation, option selection, typed input, notes, previews link (“See previews in chat ›”), and Send/Next controls. The state is held in `state.forms`, keyed by session/request identity (`:63, :153`); form fields include option, selected set, text, and notes.
- `web/app.js:890–900` — `sendAnswers()` writes answers, drops the form after acceptance, and updates inline card state.
- `web/app.js:1346–1372` — `formFor()` loads or initializes per-question state; `answersFor()` converts it to answer payloads.
- `web/app.js:1374–1440` — `questionForm()` builds the chat/session form, with options, typed answer, and notes. It uses the same `formFor()` state and answer helpers, but it is a **separate renderer** from the list stepper (`inlineActions()`).
- `web/app.js:1442–1482` — `requestBlock()` renders request headings and chat forms. Accepted answer handling is routed through `sendAnswers()`.
- `web/app.js:454–499, 534` — `write()` handles accepted responses and receipts; `undoable()` tracks undo state. Mark read uses `onAccepted: undoable(...)`.

## CSS groups requested

- Keycap inset skirt: `web/app.css:63–90` styles `.btn, .send, .chip, .opt, .option, .quota`, plus `kbd`, with `box-shadow: inset 0 calc(var(--skirt) * -1) 0 var(--key-skirt)`. `.chip-face` repeats that treatment at `:151–154`; an overlay/shadow variant appears at `:545`.
- Labels/caps: `.label, .card-label, .ro-label` at `web/app.css:58–61`; list labels `.row-label` use `--label-col` at `:302–307`. The variable is set to `8ch` at `:17`.
- Plates: `.plate` and `.plate.fault` at `web/app.css:268–269`; row structure and stripe setup at `:259–267`.
- Request color: `--warning` is defined for light and dark themes at `web/app.css:7–9, 29–31`. Request styling includes `.plate`, `.glyph.request`, `.head > .request`, `.row-value.request`, `.tier-count.request`, and `.fleet-group.needs-you` at `:169–175, 254–255, 268–273, 278–280, 302–307`.

## Row ordering and tests

- `src/core/session-order.ts:4–19` — `orderedSessions()` sorts by lifecycle section; archived rows by archive time; other rows by status priority, group, persisted order, then original registry order.
- `src/core/session-order.ts:22–39` — Priority is error, waiting, then all other statuses; non-errors use last-activity recency.
- `src/web/inbox.ts:194–225` — `buildInboxSnapshot()` iterates `buildDashboardProjection().visible`, keeps owner parents, and appends each row to its cockpit tier in projection order. It does not independently reorder tier rows.
- `test/session-order.test.ts:31–46, 49–75, 83–110` — Tests cover status/recency order, missing activity, group order, section order, and archived order.
- `test/cockpit.test.ts:259` — Test named “rendering and navigation expose the same cockpit tree order.”
- `test/web-inbox.test.ts:64–75` — Test checks tiers and order follow the dashboard projection, with parents only.

## `scripts/web-check.mjs`

- `grep -c '^check(' scripts/web-check.mjs` reports **185 checks**.
- Literal-string grep counts: `RDY` **1**; `ASK` **18** (includes the `ASK` helper and references); `BLK` **0**.
- Selector/string grep counts: `.tier-count` **2**, `.fleet-group` **7**, `.row-label` **17**.
- Representative lines: `.fleet-group` at 565–566 and 2229–2233; `.row-label` at 722, 731, 3120–3121, and 3227; glyph-oriented assertions include 566, 2230, 2517, 2602, and 4126.
- These are grep occurrence counts, not counts of checks specifically asserting a given visual glyph: many matches occur inside a check’s setup or helper code.
