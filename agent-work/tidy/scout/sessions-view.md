# sessions-view.ts tidy scout — ranked candidates

## 1. Replace `runSyncAsyncAction` and the hand-written async plumbing with the existing `runAction`
- **Files and functions:** `src/tui/sessions-view.ts`. The helper `runSyncAsyncAction` is at lines 43–68. It has 8 callers: `pinSidePane` (1908), `assignSidePaneSlot` (1931), `toggleFollow` (2026), `focusFollow` (2053), `focusSidePaneSlot` (2076), `closeSidePane` (2095), `resizeSidePane` (2115), `returnToCockpit` (2137), and `attachSelected` (2415). Three more blocks repeat the same promise logic by hand: `acknowledgeAndAttach` (2448–2466), `syncPiNameSelected` (2896–2925), and `startThemeDialog`/`startPicker` (2327–2393). Three settings toggles are near-copies: `toggleFollowDefault`, `toggleWebAutostart` and `toggleAttentionBell`.
- **Evidence:** Every `runSyncAsyncAction` caller passes the same `setBusy: b => this.busy = b`, the same `setMessage: m => { if (!m || this.message === pending) this.message = m }`, and the same `failure: e => this.message = errorMessage(e)`. This is exactly what `runAction` (3027) already does: it sets busy, shows the pending text, calls success, clears the pending text only if it still shows, and sets `errorMessage` on failure. The order of busy, success and clear is identical. Separately, the prologue `clearPendingRestart(); clearFlash(); message = undefined` appears in 12 places. Theme loading and picker loading keep two parallel field pairs (`themeLoadRequest`/`themeLoading` and `pickerLoadRequest`/`pickerLoading`, 22 references) for the same cancellable-load pattern.
- **Proposal:**
  - Delete `runSyncAsyncAction` and turn each caller into `this.runAction(() => pin(id), pending, result => …)`.
  - Route the acknowledge step in `acknowledgeAndAttach` and the sync step in `syncPiNameSelected` through `runAction`.
  - Add one `resetNotice()` helper for the 12 prologues.
  - Merge the two load pairs into one `loadRequest` field plus one `loading` field.
  - Merge the three settings toggles into one small helper.
- **Net lines removed:** about 120 in src, 0 in tests.
- **Risk:** low to medium. A few callers have extra details to keep: `focusFollow` uses a fixed pending string, `toggleFollow` passes generic types, and `attachSelected`'s acknowledge flow calls `attach` after the busy state clears. Existing tests cover this: the pin, slot, follow and `marking read` tests (`test/sessions-view.test.ts` ~1341, 1414, 2326–2341, 2580) and the loading tests (548, 3933).
- **Cross-area conflicts:** none outside this file.

## 2. Merge the four "header selected" fields into one selection target
- **Files and functions:** the fields `releaseCueSelected`, `archiveDisclosureSelected`, `selectedSection` and `selectedRepo` have 67 references and 31 reset lines. They are used in `selectListTarget` (2572), `moveSelection` (2554), `normalizeListSelection` (2624), `toggleGrouping`/`toggleFleetGrouping` (2803–2853), `applyFilter`, `revealSession`, `jumpToCockpitTier`, `executeFilterCommand`, `selectedSessionTarget`, `selectedInteractionSession`, `selectNextRequest`, `dashboardCommands`, `renderFrame` and `dispatchInput` (440–462).
- **Evidence:**
  - The 4-way OR test `archiveDisclosureSelected || selectedSection || selectedRepo (|| releaseCueSelected)` is repeated 6 or more times.
  - Each reset site clears all 4 fields line by line.
  - `selectListTarget` and `moveSelection` both translate `SessionListTarget` to and from the 4 fields with nested ternaries.
  - `dispatchInput` has two near-identical header branches (release cue, and section/repo/archive).
  - `toggleGrouping` and `toggleFleetGrouping` share the same exact-selection preamble.
  - `setSelectedSubagents`, `setAllSubagents` and `toggleBoardSubagents` each repeat the same "expanded set vs filter-disclosure collapsed set" choice.
- **Proposal:**
  - Keep one `selectedHeader?: Exclude<SessionListTarget, {kind:"session"|"session-continuation"}>` field plus a `headerSelected()` predicate.
  - Use a `sameTarget(a, b)` comparison in move, normalize and select.
  - Derive the 4 booleans only where `buildRenderModel` is called, so `render-model.ts` does not change.
  - Merge the two header branches in `dispatchInput`, and add one `treeDisclosureSet()` helper for the subagent toggles.
- **Net lines removed:** about 70 in src, 0 in tests.
- **Risk:** medium. Selection is subtle; the restore paths in `normalizeListSelection` are the main concern. Fleet, repo, archive-disclosure and release-cue tests in `test/sessions-view.test.ts` cover it.
- **Cross-area conflicts:** none, as long as the `buildRenderModel` input shape is kept.

## 3. Collapse the dialog-kind dispatch chains and the command-key boilerplate
- **Files and functions:**
  - `dispatchInput` dialog chain (347–368).
  - `renderFrame` dialog chain (603–622).
  - The repeated `commandForKey(this.dashboardCommands(...), data); if (command) execute…` lookups at lines 427, 442, 449, 457, 491 and 2396.
  - Thin wrappers `startNewDialog`, `startForkDialog`, `startGroupDialog`, `startRenameGroupDialog`, `startDeleteDialog` and `startFinishDialog` (1142–1166, 2967–2973). Each has one call site in `executeDashboardCommand`.
  - Duplicate `case` pairs: `project:skills` vs `skills`, and `project:mcp` vs `mcp`.
- **Evidence:** There are 10 or more `else if (this.dialog.kind === X) this.dialog = handleX(this.dialog, data, this.dialogContext())` lines, plus a parallel chain of 7 `if (kind === X) return this.dialogRows(renderX(...))` lines. Each kind's handler pair could live in one place. The six thin wrappers fail the deletion test: each one only forwards to `openDialog`.
- **Proposal:**
  - Add a `runKey(data, blocked?)` helper that replaces the 6 command-key lookups.
  - Inline the six `startXDialog` wrappers as `this.openDialog(openX)` in the command switch.
  - Express the uniform `(dialog, data, ctx)` handlers as one kind-to-handler map. Usage, help, palette and confirm keep their special cases.
- **Net lines removed:** about 60 in src, 0 in tests.
- **Risk:** low. The map must keep the per-kind narrowing; a typed record of `kind → (d, data, ctx) => SessionDialog | undefined` does that. Dialog tests in `test/sessions-view.test.ts` and `test/dashboard.test.ts` cover this.
- **Cross-area conflicts:** dialog modules keep their signatures; this is shared with the dialog area only by reading them.

## 4. Fleet mouse hit-testing and the per-frame hit-map fields
- **Files and functions:** `handleFleetMouse` (2164–2248), `handleDialogMouse` (1326–1345), and the hit-map fields (lines 177–191) that are reset twice in `renderFrame` (531–573) and copied one by one from `layout` (689–704).
- **Evidence:**
  - Five hand-written `event.x >= h.x && event.x < h.x + h.width && row === …` checks cover footer items, `usageHit`, `webHit`, `tierChips` and `cardCommandHits`. The shared helper `hitAt` already exists in `dialog-mouse.ts:54`.
  - Double-click detection (`elapsed >= 0 && <= DOUBLE_CLICK_MS`, setting `lastMouseClick`) is written twice.
  - About 12 layout outputs are copied into separate fields and reset field by field: `rowTargets`, `workspaceRowTargets`, `announcementRowTargets`, `listStartX`, `workspaceStartX`, `listWidth`, `footerRow`, `footerItems`, `tierChipRow`, `tierChips`, `usageHit`, `webHit`, `cardCommandHits` and `pane`.
- **Proposal:**
  - Keep one `lastLayout?: SessionsLayout`, or a `Pick` of it, assigned once and cleared once.
  - Reuse `hitAt`-style matching for the 5 range checks.
  - Add one `isDoubleClick(targetKey)` helper for both mouse handlers.
- **Net lines removed:** about 55 in src, 0 in tests.
- **Risk:** medium. The footer and tier hits must stay suppressed while a dialog or the conversation is open, because the footer currently updates only `if (!dialog && !conversationOpen)`. Footer-tap, tier-chip and card-hit tests cover this.
- **Cross-area conflicts:** this touches `SessionsLayout` from `layout.ts`, read only.

## 5. Dead code and compatibility leftovers (small, bundled)
- **Items:**
  - `actions.acknowledge` fallback: `sessions-view.ts:2496`, `dialog.ts:61` and `dialog.ts:230`. Production never sets it (`run-tui.ts:714` supplies `acknowledgeSession`); only tests 1921 and 2326 use it.
  - `liveCapability` in `dashboard-commands.ts:906` has no callers.
  - The `effectiveSessionLifecycle` import (`sessions-view.ts:19`) is unused.
  - The framed branch of `replaceFooter` (3206–3221): the dashboard is frameless, and dialogs return before this call.
  - `completeFullScreenReturn(key)` has a key check that can only be `"ctrl-q"`.
  - Exports used only inside their own module: `hasKeptPane`, `renderConversationHeading`, and the `archive-section` constants and types.
- **Net lines removed:** about 30 in src, about 0 in tests (2 tests switch to `acknowledgeSession`).
- **Risk:** low. Check that no ASCII-glyph layout ends with a `+` line, because the ASCII glyph set uses `bottomLeft: "+"`.
- **Cross-area conflicts:** `dialog.ts` (the `SessionsViewActions` type) and `run-tui.ts` tests.

**Skipped:**
- Moving `renderHelp` or `overlayCommandPalette` to other modules: this only relocates code.
- Rewriting the `viewCommands` object literals more compactly: this is style only.
- The `sessionById` and `boundTarget` helpers: they make lines shorter but do not remove them.

**Total estimated lines removable in this area: about 335 in src (tests about 0).**
