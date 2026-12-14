**Feature:** tidy-004 → Dialog primitives
**Branch:** `tidy-004` → `tidy-integration` (epic `agent-work/plans/tidy-000.md`)

# Dialog primitives

Behavior-frozen tidy of the TUI dialog, picker and form modules (scout reports `agent-work/tidy/scout/dialogs.md` and `layout.md` item 3).

## Result

- Tests: 2206 before, 2206 after; none removed.
- `src`: 29050 → 28892 lines (−158). In `git diff --shortstat` against `tidy-integration`, `src` has 107 insertions and 265 deletions. `test`: +2. `web` and `scripts`: unchanged.
- A temp script rendered the changed dialogs, pickers and forms from the old and new builds and compared 34,608 renders, hit rows and offsets. It covered widths 1–120, several heights, with and without a theme, and with and without `NO_COLOR`. All were byte-identical. The comparison ran before review; the review fixes were checked against the old code by the code critic.

## Kept

1. Removed the unused grouped action interfaces from `SessionsViewActions` (7 interfaces, 7 fields) and the dead `ThemeDialogContext` export. Dialog family contexts now `Pick` from `SessionsViewActions`.
2. `layout.ts` exports `windowStart`, `windowIndexes` and `clampScroll`. They replace copies of the same list-window and scroll-clamp math in two-column-picker, repo-picker, theme-dialog, form-dialogs, session-favorites and command-palette.
3. `layout.ts` exports `frameBox` and `pad`. They are used by `renderDialog`, `renderForm` and repo-picker. repo-picker and command-palette lost their own copies of `pad`/`truncate`.
4. `openFormDialog(ctx, purpose, returnTmuxSession?)` replaces the 5 form openers and 2 pass-through wrappers. The per-purpose guards sit in its `switch`.
5. The `form.ts` helpers (`moveFocus`, `setFocus`, `editField`, `setValue`) are generic over the state type. The `new-form.ts` wrappers and casts are gone.
6. A favorites `pathDetail`/`namePaths` helper replaces two copies of the path-detail string.

## Reverted or skipped

- `settleDialog` was reverted in review. The confirm site wrote in a different order on async settle, the skill-pool site let a throw from the target check escape, and the rule that a settled `undefined` closes the dialog was confirm-only.
- Theme apply and `applyPickerSelection` keep their own code; they settle differently.
- No shared submit prelude: each submitter has its own guard and message.
- `validateNewForm` does not go through `validateRequired`: it would need a flag-like callback.
- The two `expandHome` copies stay; they differ (`resolve`).
- `renderDialog` does not own hit offsets: each dialog's row layout differs.
- The two-column-picker and usage-view frame and `pad` stay; sharing them changes bytes at width 1.
- The sessions-view help frame is left for tidy-006.
- The pickers keep their own small style makers. Layout's `createStyles` would add work on every render.

## Discovered work

- `sessions-view.ts` `startRenameSessionDialog` repeats the subagent check that `openFormDialog` already applies. Left for tidy-006.

## Reflection

No doc names a removed symbol, so no doc changes were made.
