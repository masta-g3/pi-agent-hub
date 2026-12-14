# Dialogs/forms scout: src/tui dialog + picker modules (read-only)

The area has about 3,911 lines in 19 files. I found one clear parallel mechanism (candidate 1). Most of the rest is small repeated blocks spread over several files. Each such block is small on its own, but together they add up. Ranked by impact:

## 1. Delete the unused grouped action bags in `SessionsViewActions`
- **Files:** `src/tui/dialog.ts`
  - Interfaces: `SessionLifecycleActions` (42-63), `SidePaneActions` (79-93), `SkillsActions` (100-107), `McpActions` (109-113), `ThemeActions` (115-120), `NavigationActions` (130-137), `DashboardShortcutActions` (139-142).
  - Fields: `sessionLifecycle`, `sidePane`, `skillActions`, `mcpActions`, `themeActions`, `navigationActions`, `shortcutActions` (180-186).
  - Dead export: `ThemeDialogContext` (290).
- **Evidence:** I searched `src/` and `test/` with `rg`. No code supplies or reads `sessionLifecycle`, `skillActions`, `mcpActions`, `themeActions` or `shortcutActions`. The only `sidePane` hit is an unrelated test helper. `navigationActions` is only read, at `sessions-view.ts:1050` and `:1528` (`?.refreshStatusEvidence ?? this.actions.refreshStatusEvidence`), and nothing supplies it. The comment at 192 calls the flat fields "legacy", but the flat fields are the only shape in use (`run-tui.ts` and all 354 `new SessionsView` call sites). `theme-dialog.ts:29` declares its own local `ThemeDialogContext`, so the export at `dialog.ts:290` is dead.
- **Simplification:**
  1. Delete the 7 interfaces and 7 fields.
  2. Rewrite the 5 per-family context types as `DialogContextFor<Pick<SessionsViewActions, "forkSession" | ...>>`. The flat fields are already optional and have the same signatures.
  3. Inline `NavigationActions["sendMessage"]` and `["stopTurn"]`.
  4. Drop the `navigationActions?.` fallback in sessions-view.
- **Net lines:** src about −75; test 0.
- **Risk:** low. Only types change, so a typecheck proves it. No runtime path reads these bags.
- **Other areas:** `sessions-view.ts` (2 lines).

## 2. One async "pending → settle" helper for dialog actions
- **Files:**
  - `confirm-dialogs.ts` `runConfirmAction` (287-308)
  - `picker-dialog.ts` `handleSkillPoolInput` save branch (84-97) and `applyPickerSelection` (133-139)
  - `session-favorites-dialog.ts` `retryLoad` (48-67) and `submitMutation` (155-170)
  - `theme-dialog.ts` apply branch (67-86)
- **Evidence:** 6 copies of the same shape:
  1. Build `pending`, optionally `ctx.setDialog(pending)`.
  2. `try { r = run(); if (!isPromise(r)) return done(r); r.then(v => { if (ctx.dialog() !== pending) return; ctx.setDialog(done(v)) }).catch(e => { same guard; ctx.setDialog(fail(e)) }); return pending } catch (e) { return fail(e) }`.
- **Simplification:** add one `settleDialog(ctx, pending, run, done, fail)` to `dialog.ts`, next to `isPromise`/`errorMessage`. It returns the synchronous result or `pending`, and applies async results only while `ctx.dialog() === pending`. Convert favorites ×2, skill-pool save and the confirm actions to it.
- **Caveat:** the theme apply path has no identity guard, and `applyPickerSelection` writes to the message, not the dialog. Leave both as they are, or give the helper an explicit `guard: false` option.
- **Net lines:** src about −45 to −55; test 0.
- **Risk:** medium. Sync and async order must stay the same (for example, `retryLoad` calls `setDialog(loading)` before `load()`).
- **Tests:** `picker-dialog.test.ts`, `new-session-dialog.test.ts`, `dialog-polish.test.ts`, `theme-dialog.test.ts`, the confirm cases in `sessions-view.test.ts`.
- **Other areas:** `sessions-view.ts` has 10 more `isPromise` sites that could adopt the helper (another area's call).

## 3. Shared list-window and scroll-clamp math
- **Files and evidence:**
  - `windowStart` = `max(0, min(sel − ⌊cap/2⌋, len − cap))` is written 5 times:
    - `two-column-picker.ts:305` (and its caller `windowIndexes` 300-303, which computes it twice)
    - `repo-picker.ts` `visibleWindow` 176-181
    - `theme-dialog.ts:131`
    - `session-favorites-dialog.ts:275`
    - `command-palette-dialog.ts:290,300`
  - The clamp `max(0, min(min(off, max) + δ, max))` with `max = max(0, total − limit)` is written 6 times:
    - `form-dialogs.ts` `normalizeDetailOffset` 271-273
    - `theme-dialog.ts` `moveThemeDetail` 158-165
    - `repo-picker.ts` `moveRepoPickerDetail` 164-166
    - `two-column-picker.ts` 92 and 106
    - `session-favorites-dialog.ts` `detailViewport` 304-308, and 327
  - All forms are numerically equivalent, including the extra `max(0, …)` wrappers.
- **Simplification:**
  - Export `windowStart(len, sel, cap)` and `clampScroll(offset, delta, total, limit)` from `layout.ts` (it already hosts `wrapWords` and `truncate`).
  - Collapse `moveThemeDetail` to 3 lines.
  - Replace `visibleWindow` and `windowIndexes` with a slice.
  - Also dedupe in `session-favorites-dialog.ts`: the path-detail string (205-207 = 317-319) and the error-wrap rows (266, 298).
- **Net lines:** src about −35 to −45.
- **Risk:** low. Covered by `repo-picker.test.ts`, `two-column-picker.test.ts`, `theme-dialog.test.ts`, `command-palette-dialog.test.ts`, `dialog-polish.test.ts`.
- **Other areas:** `layout.ts` (shared with the layout scout).

## 4. One bordered-frame helper and one style set for the two pickers
- **Files:**
  - `two-column-picker.ts` `frame` 203-209, `createStyles` 268-275, `pad` 309-311
  - `repo-picker.ts` inline frame 144-148, `createStyles` 192-198, `pad`/`truncate` 200-208
  - `layout.ts` private `frame`/`pad`/`truncate`/`plainStyles` (3060-3085)
  - `usage-view.ts:210` and `sessions-view.ts:3179` draw the same box again.
- **Evidence:**
  - Box drawing is repeated 3 to 5 times, and the `{accent, border, muted, error}` style maker twice. Each picker's uncolored fallback restates the theme by hand (`{...darkTheme, accent:"", border:"", dim:"", muted:""}`).
  - `repo-picker`'s `pad`/`truncate` are byte-identical copies of `layout.ts`'s.
  - The only real difference: the picker inner width is `width − 2`, while `renderDialog` clamps it to 20..86.
- **Simplification:** export `frameBox(lines, inner, theme?)` from `layout.ts` with the inner width passed explicitly, and use it in both pickers. `renderDialog` keeps calling it with its own clamp. Export `pad` and reuse it.
- **Net lines:** src about −30 in this area, plus about −8 more if usage-view and sessions-view adopt it.
- **Risk:** low to medium, because the colorless output must stay byte-identical. Byte-level snapshots: `two-column-picker.test.ts`, `repo-picker.test.ts`, `color-roles.test.ts`.

## 5. Table-driven `form-dialogs.ts` open and submit functions
- **Files:** `form-dialogs.ts`
  - `openForkDialog`/`openForkCompactDialog` are pass-through wrappers (23-29).
  - `openForkForm`, `openMoveGroupDialog`, `openRenameSessionForm`, `openRenameGroupDialog` (31-102).
  - `submit*` functions (146-216); `formTarget`.
- **Evidence:** 4 openers repeat `selected(); if (!selected) return; if (subagent) { setMessage(X); return }` and then build `{kind:"form", purpose, targetId, form:createForm([...])}`. 4 submitters repeat re-reading the target, a guard message, and `validateRequired`.
- **Simplification:**
  - One `openFormDialog(ctx, purpose, returnTmuxSession?)`, driven by a per-purpose record that holds the subagent message, an extra guard, and the field factory.
  - Keep the purpose-specific submit bodies, but share a target-lookup-plus-validate prelude.
  - Update `sessions-view.ts`, `key-notation.test.ts` and `target-dialogs.test.ts` call sites to the single opener.
- **Net lines:** src about −35; test about −5.
- **Risk:** low to medium (message text must stay exact). Covered by `target-dialogs.test.ts`.

## 6. Make `form.ts` generic over the state type; reuse `validateRequired` in `new-form.ts`
- **Files:**
  - `new-form.ts` `moveFocus`/`setFocus` wrappers (32-38)
  - `validateNewForm` loop (116-131), which duplicates `form.ts` `validateRequired` (50-65)
  - `expandHome` exists twice (`new-form.ts:275`, `repo-picker.ts:183`; the repo-picker one also resolves)
  - The `editField(...) as NewFormState` casts
- **Simplification:**
  1. Type `moveFocus`/`setFocus`/`editField`/`setValue` as `<S extends FormState<K,F>>(s: S) => S`. They already spread `...state`, so the wrappers and casts can go.
  2. Give `validateRequired` an optional per-field check callback, so `validateNewForm` becomes the repo-directory check plus the group check.
- **Net lines:** src about −25.
- **Risk:** low. Covered by `new-form.test.ts`, `form.test.ts`, `new-session-dialog.test.ts`.

## 7. Let `renderDialog` own dialog hit offsets
- **Files:**
  - `confirm-dialogs.ts` 118-121
  - `theme-dialog.ts` 145-153 (uses a literal `2` instead of `DIALOG_CONTENT_X`)
  - `session-favorites-dialog.ts` 181-189 and 232
  - `phone-inbox-dialog.ts` 64 and 92
- **Evidence:** each dialog hand-computes rows such as `2 + rows.length`, `3 + index`, `4 + index` and `5 + itemRows.length + errors.length`, each with the comment "renderDialog adds the top border, title and rule".
- **Simplification:** give `renderDialog` an optional `hits` sink and a `footerRows` count. It offsets per-row hits (passed by body index) and runs `footerHits` itself, as `renderForm` already does at `layout.ts:2973`.
- **Net lines:** src about −20. The main gain is removing fragile offset math.
- **Risk:** medium (hit rows). Covered by `dialog-mouse.test.ts`.

## Not recommended
- **A generic "searchable list" component over the repo, theme, favorites and palette lists.** Their layouts and footers differ in exact bytes, so it would add an abstraction for little gain.
- **Merging Finish into the Delete confirm.** The text differs and must not change.

**Total estimated lines removable in this area: about 265–310 src lines (plus about 5 test lines), with no behavior change; candidate 1 is the only one at ≥60 lines by itself.**
