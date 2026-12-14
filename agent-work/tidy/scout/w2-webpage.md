# Wave 2 scout: web page (web/app.js, chat.js, markdown.js, app.css)

**Result: nothing in this area clears the 100-net-line bar cleanly.** Below are the five best structural candidates, ranked. Each one is a real simplification, but none of them removes more than about 40 lines once all the byte, order and focus differences are kept. The wave-1 items in `agent-work/tidy/scout/web.md` (search key, next key, state glyph, write bodies, model/subs panel trio, New-session `post`) are not repeated. Candidate 1 includes and goes beyond wave-1 #4.

Why there is no 100-line win (5 lines):
1. app.js is 4511 lines. About 1036 of them are comments or blanks, and 103 code lines exceed 180 characters. The remaining code is already packed into one-liners, so merging two paths saves single lines.
2. There is one DOM primitive (`h`) and one patcher (`sync(root, parts)`), and every surface already uses them. No second renderer is hiding anywhere. List, board, card, pane, palette and sheets are distinct shapes that share helpers.
3. The "parallel" surfaces (`syncPreview` vs `renderDetail`, list vs board rows, the four bands) differ in classes, keys and attributes on almost every line. Wave 1 found that this is exactly where merges break bytes.
4. The large hand-written blocks are already data: `helpSheet` (104 lines of `[keys, label]` rows), `TEXT_STEPS`, `DIRECT_KEYS`, `LINE_WORDS` and `USAGE_PERIODS`. The help labels are not the catalog labels ("Archive…", "Restore active"), so they cannot be derived from `/api/commands` without a wording change.
5. chat.js (69 lines) and markdown.js (463 lines) are minimal, pure and tested. app.css (1228 lines) repeats tone colors per component, but each copy has its own weight or specificity, and merging them reorders the cascade.

---

## 1. One overlay owner instead of four `state.*` panels plus aria-label string checks (best, about −30 to −40)
- **Where:**
  - Overlay state is spread over `state.sheet` / `state.palette` / `state.models` / `state.subs`, which are touched at 48 sites. Main ones:
    - `openModels`/`closeModels`/`renderModels` guard: 2551–2596, 2668–2678.
    - `openSubs`/`closeSubs`/`renderSubs` guard: 2737–2760.
    - `summaryOpen` 2860, `renderCardSheet` 2876–2898, `closePalette` 3209, `renderPalette` guard 3432–3434.
    - `openPalette` 3184–3188, the `settings` "close" handler 4001–4019, `onRoute` 3948–3957, the card-sheet migration in `renderDetail` 2361–2366, and the keydown guard 4417.
- **Evidence:** the question "which sheet is in the dialog" is answered by a raw string compare in 8 places:
  `settings.open && settings.getAttribute("aria-label") === CARD_SHEET` (2361, 2861, 2884), `!== CARD_SHEET` (2881, 2887), `=== PALETTE` (3210), `!== PALETTE` (3434), `!== name` (4128).
  The close handler and `onRoute` then clear each panel by hand:
  ```js
  state.palette = undefined; if (state.models?.host === "sheet") state.models = undefined; if (state.subs?.host === "sheet") state.subs = undefined; // 4007-4010
  if (state.palette) closePalette(); if (state.models) closeModels(); if (state.subs) closeSubs(); // 3954-3956
  ```
  Model and subs repeat the same host steps: choose `panelHost()`, then `showPopover()` or `entry.open = openSheet(...)`. Their render guards are also the same: `entry.host === "sheet" && !entry.open?.()` → clear, then `root = host === "pop" ? pop : settings.lastChild`.
- **Design:**
  ```js
  // One open overlay at a time; its name is the dialog's label or the popover it lives in.
  const overlay = { name: undefined, host: undefined, entry: undefined, token: 0 };
  const sheetIs = (name) => settings.open && settings.getAttribute("aria-label") === name;   // replaces the 8 compares
  function showPanel(entry, pop, name, sheetClass, place) {          // models, subs
    entry.host = panelHost();
    if (entry.host === "pop") { place(); if (!pop.matches(":popover-open")) pop.showPopover(); }
    else entry.open = openSheet(name, () => h("div", { class: `sheet ${sheetClass}` }));
  }
  function hidePanel(entry, pop) { if (entry?.host === "pop" && pop.matches(":popover-open")) pop.hidePopover(); if (entry?.host === "sheet" && entry.open?.()) leaveSheet(); }
  const panelRoot = (entry, pop) => entry.host === "pop" ? pop : settings.lastChild;
  ```
  Keep the four `state.*` fields; only the checks and the host steps become shared. Replacing them with one `overlay` record would mean rewriting the 48 sites, and the close-event ordering ("comes a task after") makes that risky for about 10 more lines.
- **What stays different:**
  - `closeModels` returns focus to `.ro-model`; subs does not. That stays in `closeModels`.
  - Model placement anchors right/top to `.ro-model`; subs anchors left with `bottom: auto`. These stay as the `place` callbacks.
  - The model sheet has `onkeydown: modelKeys`. Add it to the sheet node after `showPanel` returns, so `showPanel` takes no flag.
  - The subs pop `onClose` only clears state, while the models pop calls `closeModels`. Both stay as `popPanel` arguments.
- **Net:** about −30 to −40 (`sheetIs` −8, `showPanel`/`hidePanel`/`panelRoot` −20, close/onRoute unchanged).
- **Risk:** medium. Sheet history (`leaveSheet`/`backLanded`) and the 760 boundary are fragile. To prove equivalence:
  - Run the `scripts/web-check.mjs` model, subagent, palette and card-sheet checks.
  - Do a manual pass at 759/760/900 px: open each panel, then press Esc, tap outside, drag, press Back, and resize across 760.
- **Perf conflict:** none. This does not touch the snapshot handler, visibilitychange or the scroll listeners.

## 2. One "slow or failed read" helper for the four readers (about −20 to −25)
- **Where:** `loadDetail` 392–429, `loadEarlier` 505–550, `loadUsage` 3625–3641 and `loadPaneDetail` 436–452. The related helpers `readFailed`/`retryRead`/`readState` are at 366–385.
- **Evidence:** three copies of the same timer:
  `const slow = setTimeout(() => { if (<current> && !state.readFail) readFailed(<id>, "Still loading…", <retry>); }, READ_WAIT_MS); try { … } finally { clearTimeout(slow); }` (414, 521, 3628). Each then clears `state.readFail` for its own id or retry, with its own condition.
- **Design:** `async function timedRead(id, path, current, retry, signal)`. It returns `{ data } | { error }`, owns the slow timer and the `finally`, and leaves clearing and the failure text to the caller.
- **What stays different:**
  - `loadDetail` aborts through its controller and treats 404 as `missing`.
  - `loadEarlier` treats 409 as refused, uses a different failure text and sets `retry: retryEarlier`.
  - `loadUsage` sets readFail only while on the usage view.
  - `loadPaneDetail` has no slow timer, so it stays out.
  These caller differences are why the net saving is small.
- **Net:** about −15 to −25.
- **Risk:** low/medium. Covered by web-check's "Still loading…" and Retry checks.
- **Perf conflict:** yes, adjacent. `loadDetail` is driven by the app.js snapshot handler and visibilitychange, which the perf agent owns. Sequence this after perf lands.

## 3. A shared band skeleton for list, chat, preview and view bands (about −15)
- **Where:** `syncListView` band 1371–1381, `renderDetail` band 2323–2336, `syncPreview` head 3794–3804, `viewBand` 3560–3571.
- **Evidence:** every band is `h("header", { class: "band X" }, h("div", { class: "band-row" }, …, h("button", { class: "icon-btn find"… }, icon("search")), connection(true)…), staleBanner())`.
- **Design:** `band(cls, row, ...below)` → `h("header", { class: \`band ${cls}\` }, h("div", { class: "band-row" }, row), staleBanner(), below)`, plus wave-1's `searchKey(extra)`.
- **What stays different:** the order of items inside each row:
  - list: the search key is `wide-only`, then New and the bell.
  - view: close comes after `connection`.
  - preview: next-request comes before search.
  - The row content therefore stays per caller. Only the frame and the search key are shared.
- **Net:** about −12 to −15, overlapping wave-1 #2.
- **Risk:** low. Band `outerHTML` is the list band's sync key, so the bytes must be identical. Compare `outerHTML` before and after.

## 4. Derive `state.sheet` and the card-sheet migration from the overlay (about −10)
- `state.sheet` (`{ id, shown }`) mirrors "the dialog shows CARD_SHEET for detail.id".
  - `renderCardSheet` 2876–2898 spends 10 lines reconciling the mirror against `settings`.
  - `renderDetail` 2361–2366 migrates it to the placed card.
- With `sheetIs(CARD_SHEET)` from #1 plus `sheet.id`, the `shown` flag and two of the guards disappear.
- Net is about −8 to −10, and only as a follow-on to #1. The risk is medium (a close event can come a task late, which is why `shown` exists), so this may not be safe at all.

## 5. Tone class → color in CSS (about −10, not recommended)
- app.css repeats `request→--warning`, `fault→--error` and `live→--success` per component: lines 222–224, 310–311, 336–338, 343–344 and 378–381.
- A global `.request/.fault/.live` color rule would drop about 10 lines. But some copies carry `font-weight`, `.head > .live` also sets the font, and specificity changes against theme rules (`--look`) are possible.
- Wave 1 already rejected CSS reordering. Mentioned for completeness only.

---

**Perf-agent overlap:** #2 touches `loadDetail`, which the perf-owned snapshot handler and visibilitychange call. #1, #3, #4 and #5 do not touch perf-owned functions.

Total realistic lines removable: about 60–90 across all five, at most about 40 for any one. None reaches 100; #1 plus #4 together is the only change worth doing.
